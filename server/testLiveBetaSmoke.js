// Operator-only smoke test against the controlled beta. No real customer data or paid AI.
'use strict';
const assert = require('node:assert/strict');
const {randomUUID, randomBytes} = require('node:crypto');
const mongoose = require('mongoose');
const Company = require('./models/Company');
const User = require('./models/User');
const Machine = require('./models/Machine');
const WorkOrder = require('./models/WorkOrder');
const Part = require('./models/Part');
const Balance = require('./models/InventoryBalance');
const Stock = require('./models/InventoryTransaction');
const Audit = require('./models/AuditEvent');
const Account = require('./models/AICreditAccount');
const Event = require('./models/AICreditEvent');
const {hashPassword} = require('./services/passwordService');
const {productionConfig} = require('./services/deploymentConfig');
const base = 'https://mymaintenanceai-beta.onrender.com';
const runId = randomUUID();
const ids = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
const email = name => name + '-' + runId + '@example.invalid';
const password = () => randomBytes(32).toString('hex');
const secretA = password(), secretB = password(), secretT = password();
let connected = false, fixtureStarted = false;
async function request(path, status, token, method='GET', body) {
    const response = await fetch(base + path, {method, redirect:'error', signal:AbortSignal.timeout(90000), headers:{'Content-Type':'application/json', ...(token?{Authorization:'Bearer '+token}:{})}, ...(body?{body:JSON.stringify(body)}:{})});
    assert.equal(response.status, status, method+' '+path+' returned unexpected status');
    return response.json();
}
const login = async (name, secret) => (await request('/api/auth/login',200,null,'POST',{email:email(name),password:secret})).token;
const api = (path,status,token,method,body) => request('/api'+path,status,token,method,body);
async function main() {
    assert.equal(process.env.MA_RUN_LIVE_BETA_SMOKE,'true','Explicit opt-in required');
    assert.equal(process.env.MA_ENABLE_PAID_AI,'false');
    assert.equal(productionConfig()?.database,'maintenance_assistant_beta');
    assert.equal((await request('/healthz',200)).status,'ready');
    await api('/machines',401); await api('/chat',401,null,'POST',{message:'history'});
    console.log('PASS: public health and authentication guard');
    await mongoose.connect(process.env.MONGO_URI,{dbName:'maintenance_assistant_beta',autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:20000});
    assert.equal(mongoose.connection.db.databaseName,'maintenance_assistant_beta'); connected=true;
    fixtureStarted=true;
    await mongoose.connection.transaction(async session => {
        await Company.create(ids.map((_id,i)=>({_id,name:'Synthetic release '+runId+' '+i})),{session,ordered:true});
        await User.create([{name:'Smoke Admin A',email:email('admin-a'),role:'admin',passwordHash:await hashPassword(secretA),companyId:ids[0]},{name:'Smoke Admin B',email:email('admin-b'),role:'admin',passwordHash:await hashPassword(secretB),companyId:ids[1]}],{session,ordered:true});
    });
    await request('/api/auth/login',401,null,'POST',{email:email('admin-a'),password:'invalid synthetic password'});
    const a=await login('admin-a',secretA), b=await login('admin-b',secretB);
    assert.equal((await api('/session',200,a)).role,'admin');
    const employee=await api('/company/employees',201,a,'POST',{name:'Smoke Technician',email:email('tech'),role:'technician',password:secretT});
    const t=await login('tech',secretT); assert.equal((await api('/session',200,t)).role,'technician');
    await api('/company/employees',403,t);
    await api('/company/employees',400,a,'POST',{name:'Invalid',email:'invalid',role:'admin',password:'short'});
    console.log('PASS: login, invalid credentials, employee registration, roles and validation');
    const m=await api('/machines',201,a,'POST',{name:'Synthetic tool '+runId});
    await api('/machines/'+m._id,404,b); await api('/machines',403,t,'POST',{name:'Forbidden'});
    assert.equal((await api('/machines/'+m._id,200,a,'PATCH',{name:'Synthetic updated '+runId})).name,'Synthetic updated '+runId);
    const disposable=await api('/machines',201,a,'POST',{name:'Synthetic disposable '+runId});
    await api('/machines/'+disposable._id,200,a,'DELETE'); await api('/machines/'+disposable._id,404,a);
    console.log('PASS: equipment CRUD and tenant isolation');
    const w=await api('/work-orders',201,a,'POST',{machine:m._id,title:'Synthetic maintenance',description:'Fixture only',assignedTo:employee.id});
    await api('/work-orders/'+w._id,404,b);
    await api('/work-orders/'+w._id,200,t,'PATCH',{status:'in_progress'});
    const part=await api('/parts',201,a,'POST',{partNumber:'SMOKE-'+runId,name:'Synthetic part',manufacturer:'Fixture',category:'Fixture',unitOfMeasure:'each'});
    const receipt={part:part._id,type:'IN',quantity:5,reason:'Synthetic receipt',requestId:randomUUID()};
    await api('/inventory-transactions',201,a,'POST',receipt); await api('/inventory-transactions',200,a,'POST',receipt);
    await api('/inventory-transactions',409,a,'POST',{...receipt,quantity:6});
    await api('/inventory-transactions',201,t,'POST',{part:part._id,type:'OUT',quantity:2,reason:'Synthetic issue',requestId:randomUUID(),workOrder:w._id});
    assert.equal((await api('/inventory-balances/part/'+part._id,200,a)).quantityOnHand,3);
    await api('/inventory-balances/part/'+part._id,404,b);
    console.log('PASS: inventory receipt/issue, replay protection, work-order linkage and isolation');
    assert.equal((await api('/work-orders/'+w._id,200,t,'PATCH',{status:'completed',resolution:'Synthetic resolution'})).status,'completed');
    await api('/work-orders/'+w._id,409,t,'PATCH',{status:'in_progress'});
    await api('/machines/'+m._id,409,a,'DELETE');
    console.log('PASS: work-order lifecycle and history protection');
    const bill=await api('/billing/status',200,a); assert.equal(bill.available,false); assert.equal(bill.balance,0);
    const local=await api('/chat',200,t,'POST',{message:'show maintenance history',machineId:m._id,mode:'local'}); assert.equal(local.credits,0);
    await api('/chat',404,b,'POST',{message:'show history',machineId:m._id,mode:'local'});
    await api('/chat',503,t,'POST',{message:'Synthetic no-charge test',mode:'paid',confirmPaid:true,requestId:randomUUID()});
    assert.equal(await Event.countDocuments({companyId:{$in:ids}}),0);
    await api('/company/employees/'+employee.id+'/reset-password',200,a,'POST',{password:password()}); await api('/session',401,t);
    console.log('PASS: free guidance, foreign data denied, paid AI disabled, no credit events, token revocation');
}
main().catch(err=>{console.error('FAIL: '+(err.code==='ERR_ASSERTION'?err.message:err.name));process.exitCode=1}).finally(async()=>{
    try { if(connected&&fixtureStarted){
        await User.updateMany({companyId:{$in:ids}},{$set:{isActive:false},$inc:{authVersion:1}});
        for(const Model of [Stock,Balance,Part,WorkOrder,Machine,Audit,Event,Account,User]) await Model.deleteMany({companyId:{$in:ids}});
        await Company.deleteMany({_id:{$in:ids},name:{$regex:'^Synthetic release '+runId}});
        console.log('PASS: synthetic fixtures cleaned');
    }} catch(err){console.error('FAIL: synthetic cleanup '+err.name);process.exitCode=1} finally {await mongoose.disconnect()}
});
