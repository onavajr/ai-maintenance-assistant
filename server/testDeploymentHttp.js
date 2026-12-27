// Requires client/dist; no database access or paid AI requests are made.
const assert = require('node:assert/strict');
process.env.NODE_ENV='production';
process.env.MA_SERVE_CLIENT='true';
process.env.MA_ENABLE_PAID_AI='false';
process.env.MA_TRUST_PROXY_HOPS='0';
const app=require('./index');
app.get('/__test_only_error', (req,res)=>res.status(500).json({message:'Database error',error:'test-driver-private-detail'}));
const server=app.listen(0,'127.0.0.1',async()=>{
 try {
    const base='http://127.0.0.1:'+server.address().port;
    const frontend=await fetch(base+'/');
    assert.equal(frontend.status,200);
    const html=await frontend.text();
    assert.ok(html.includes('id="root"'));
    assert.match(frontend.headers.get('content-security-policy'),/default-src 'self'/);
    const script=html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
    assert.equal((await fetch(base+script)).status,200);
    assert.equal((await fetch(base+'/api/machines')).status,401);
    assert.equal((await fetch(base+'/healthz')).status,503);
    assert.equal((await fetch(base+'/server/.env')).status,404);
    const failed=await fetch(base+'/__test_only_error');assert.equal(failed.status,500);
    assert.ok(!(await failed.text()).includes('test-driver-private-detail'));
    console.log('PASS: same-origin frontend and bundle, unauthenticated API blocked, disconnected health check, no environment file, internal error redacted');
 } catch(e){console.error('FAIL:',e.message);process.exitCode=1}finally{server.close()}
});
