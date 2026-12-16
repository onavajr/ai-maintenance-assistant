require('dotenv').config({ quiet: true });
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { randomUUID, randomBytes } = require('node:crypto');
// Explicitly disable paid AI for every integration test request.
process.env.MA_ENABLE_PAID_AI = 'false';
const app = require('./index');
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
const { hashPassword } = require('./services/passwordService');
const runId = randomUUID();
const oid = () => new mongoose.Types.ObjectId();
const a = oid(), b = oid(), admin = oid(), tech = oid(), outsider = oid(), tool = oid(), foreignTool = oid(), job = oid(), part = oid();
let server, verified = false;
async function run(){
    if(!process.env.MONGO_URI||!process.env.JWT_SECRET) throw new Error('Local test environment required');
    const uri = new URL(process.env.MONGO_URI); uri.pathname='/ai_maintenance_isolated_test';
    await mongoose.connect(uri.toString(),{dbName:'ai_maintenance_isolated_test',autoCreate:false,autoIndex:false});
    assert.equal(mongoose.connection.db.databaseName,'ai_maintenance_isolated_test'); verified=true;
    for(const Model of [Company,User,Machine,WorkOrder,Part,Balance,Stock,Audit,Account,Event]){try{await Model.createCollection()}catch(e){if(e.code!==48)throw e} if([Stock,User,Account,Event].includes(Model))await Model.createIndexes()}
    const hash=await hashPassword(randomBytes(32).toString('hex'));
    await Company.create([{_id:a,name:'Platform Test '+runId+' A'},{_id:b,name:'Platform Test '+runId+' B'}]);
    await User.create([{_id:admin,name:'Admin',email:`a-${runId}@example.invalid`,passwordHash:hash,role:'admin',companyId:a},{_id:tech,name:'Tech',email:`t-${runId}@example.invalid`,passwordHash:hash,role:'technician',companyId:a},{_id:outsider,name:'Other',email:`b-${runId}@example.invalid`,passwordHash:hash,role:'admin',companyId:b}]);
    await Machine.create([{_id:tool,name:'Fixture Tool',companyId:a},{_id:foreignTool,name:'Foreign Tool',companyId:b}]);
    await WorkOrder.create({_id:job,companyId:a,machine:tool,title:'Fixture maintenance',description:'Fixture only',createdBy:admin,assignedTo:tech});
    await Part.create({_id:part,companyId:a,partNumber:'PLATFORM-'+runId,name:'Fixture part',manufacturer:'Fixture',category:'Fixture',unitOfMeasure:'each'});
    server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener))});
    const base=`http://127.0.0.1:${server.address().port}`;
    const token=id=>jwt.sign({},process.env.JWT_SECRET,{subject:String(id),algorithm:'HS256',issuer:'ai-maintenance-assistant',audience:'ai-maintenance-assistant-users',expiresIn:'5m'});
    async function req(id,path,method='GET',body){const r=await fetch(base+'/api'+path,{method,headers:{Authorization:'Bearer '+token(id),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()}}
    assert.equal((await req(tech,'/company/employees')).status,403); console.log('PASS: technician cannot administer employees');
    assert.equal((await req(admin,`/company/employees/${outsider}`,'PATCH',{name:'Other',email:`b-${runId}@example.invalid`,role:'admin',isActive:true})).status,404); console.log('PASS: cross-company employee edit denied');
    assert.equal((await req(admin,`/company/employees/${admin}`,'PATCH',{name:'Admin',email:`a-${runId}@example.invalid`,role:'technician',isActive:true})).status,409); console.log('PASS: administrator cannot demote self');
    assert.equal((await req(admin,`/company/employees/${tech}`,'PATCH',{name:'Tech',email:`t-${runId}@example.invalid`,role:'technician',isActive:false})).status,409); console.log('PASS: employee archive protects unfinished jobs');
    const history=await req(tech,'/chat','POST',{message:'show maintenance history',machineId:String(tool),mode:'local'}); assert.equal(history.status,200); assert.match(history.body.reply,/Fixture maintenance/); assert.equal(history.body.credits,0); console.log('PASS: company-scoped no-cost chat');
    assert.equal((await req(tech,'/chat','POST',{message:'history',machineId:String(foreignTool),mode:'local'})).status,404); console.log('PASS: foreign equipment rejected by assistant');
    assert.equal((await req(tech,'/chat','POST',{message:'hi',mode:'paid',confirmPaid:true,requestId:randomUUID()})).status,503); console.log('PASS: paid AI disabled');
    const billing=await req(admin,'/billing/status'); assert.equal(billing.status,200); assert.equal(billing.body.balance,0); assert.equal(billing.body.available,false); console.log('PASS: no unfunded paid access');
    const receipt={part:String(part),type:'IN',quantity:5,reason:'Test receipt',requestId:randomUUID()};
    assert.equal((await req(admin,'/inventory-transactions','POST',receipt)).status,201);
    assert.equal((await req(admin,'/inventory-transactions','POST',receipt)).status,200);
    assert.equal((await req(admin,'/inventory-transactions','POST',{...receipt,quantity:6})).status,409);
    assert.equal((await Balance.findOne({companyId:a,part})).quantityOnHand,5); console.log('PASS: replay did not increase stock twice');
    const firstStock = await req(tech,'/chat','POST',{message:'check stock PLATFORM-'+runId});
    assert.equal(firstStock.status,200);
    assert.match(firstStock.body.reply,/Fixture part: 5 each/);
    const followupStock = await req(tech,'/chat','POST',{message:'How many are left?',history:[{role:'user',content:'check stock PLATFORM-'+runId},{role:'assistant',content:firstStock.body.reply}]});
    assert.equal(followupStock.status,200);
    assert.match(followupStock.body.reply,/Fixture part: 5 each/);
    console.log('PASS: Real inventory follow-up keeps part search context');
    const issue={part:String(part),type:'OUT',quantity:2,reason:'Fixture issue',requestId:randomUUID(),workOrder:String(job)};
    const issued=await req(tech,'/inventory-transactions','POST',issue); assert.equal(issued.status,201); assert.equal(String(issued.body.workOrder),String(job));
    assert.equal((await req(tech,'/inventory-transactions','POST',issue)).status,200);
    assert.equal((await Balance.findOne({companyId:a,part})).quantityOnHand,3); console.log('PASS: exact work-order stock issue and retry');
    await req(admin,`/company/employees/${tech}/reset-password`,'POST',{password:'Fixture new strong password'}).then(r=>assert.equal(r.status,200));
    assert.equal((await req(tech,'/session')).status,401); console.log('PASS: old token invalidated by reset');
}
run().catch(e=>{console.error('FAIL:',e.message);process.exitCode=1}).finally(async()=>{
    if(server)await new Promise(resolve=>server.close(resolve));
    if(verified){for(const Model of [Stock,Balance,Part,WorkOrder,Machine,Audit,Event,Account,User])await Model.deleteMany({companyId:{$in:[a,b]}});await Company.deleteMany({_id:{$in:[a,b]}})}
    await mongoose.disconnect();
});
