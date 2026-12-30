// Transactional integration test: established isolated database, no external emails or AI calls.
require('dotenv').config({ quiet: true });
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const express = require('express');
process.env.NODE_ENV = 'test';
process.env.MA_SERVE_CLIENT = 'false';
process.env.MA_ENABLE_PAID_AI = 'false';
process.env.MA_ENABLE_PUBLIC_REGISTRATION = 'true';
process.env.MA_REGISTRATION_ORIGIN = 'http://localhost:5173';
process.env.MA_REGISTRATION_EMAIL_API_KEY = 'mock-only-not-a-real-key';
process.env.MA_REGISTRATION_EMAIL_FROM = 'fixture@example.invalid';
process.env.MA_REGISTRATION_DAILY_EMAIL_LIMIT = '100';
const { prepareRegistration, registrationAvailable } = require('./services/registrationReadiness');
const { requestRegistration } = require('./services/registrationRequest');
const createRegistrationRouter = require('./routes/registrationRoutes');
const mainApp = require('./index');
const Company = require('./models/Company');
const User = require('./models/User');
const Pending = require('./models/PendingRegistration');
const Audit = require('./models/AuditEvent');
const Machine = require('./models/Machine');
const { verifyPassword } = require('./services/passwordService');
const { hashToken } = require('./services/registrationToken');
const id = randomUUID();
const emails = ['first', 'second', 'expired'].map(name => name + '-' + id + '@example.invalid');
const companyName = 'Registration fixture ' + id;
const password = 'Fixture registration password 123!';
const sent = new Map();
let server;
let verified = false;
async function run() {
    assert.ok(process.env.MONGO_URI && process.env.JWT_SECRET, 'Local isolated database configuration required');
    const uri = new URL(process.env.MONGO_URI);
    uri.pathname = '/ai_maintenance_isolated_test';
    await mongoose.connect(uri.toString(), { dbName: 'ai_maintenance_isolated_test', autoIndex: false, autoCreate: false });
    assert.equal(mongoose.connection.db.databaseName, 'ai_maintenance_isolated_test');
    verified = true;
    await prepareRegistration();
    assert.ok(registrationAvailable());
    try { await Machine.createCollection(); } catch (err) { if (err.code !== 48) throw err; }
    const app = express();
    app.use(express.json());
    app.use('/api/auth/registration', createRegistrationRouter({
        request: body => requestRegistration(body, async (_config, input, verification) => {
            assert.ok(emails.includes(input.email));
            assert.ok(!sent.has(input.email), 'Only one active token should be sent');
            sent.set(input.email, verification.token);
        })
    }));
    app.use(mainApp);
    server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    async function post(path, body) {
        const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return { status: r.status, body: await r.json() };
    }
    const request = email => post('/auth/registration/request', { companyName, adminName: 'Fixture admin', email });
    const complete = token => post('/auth/registration/complete', { token, password, confirmPassword: password });
    const requestResults = await Promise.all([request(emails[0]), request(emails[0])]);
    assert.ok(requestResults.every(r => r.status === 202));
    const token = sent.get(emails[0]);
    assert.ok(token, 'Email quota may already be exhausted in isolated database');
    const pending = await Pending.findOne({ email: emails[0] }).select('+tokenHash').lean();
    assert.equal(pending.tokenHash, hashToken(token));
    assert.ok(!JSON.stringify(pending).includes(token));
    assert.equal(await User.exists({ email: emails[0] }), null);
    assert.equal(await Company.countDocuments({ name: companyName }), 0);
    console.log('PASS: No account until verification; concurrent requests send one email');

    const results = await Promise.all([complete(token), complete(token)]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 400]);
    const admin = await User.findOne({ email: emails[0] }).select('+passwordHash');
    assert.equal(admin.role, 'admin');
    assert.ok(await verifyPassword(admin.passwordHash, password));
    assert.equal(await Audit.countDocuments({ companyId: admin.companyId, action: 'company.registration' }), 1);
    assert.equal(await Pending.exists({ email: emails[0] }), null);
    assert.equal((await request(emails[0])).status, 202);
    assert.equal(sent.size, 1);
    console.log('PASS: Single-use token, one company/admin, audit, no duplicate account');

    assert.equal((await request(emails[1])).status, 202);
    assert.equal((await complete(sent.get(emails[1]))).status, 201);
    const other = await User.findOne({ email: emails[1] });
    assert.notEqual(String(other.companyId), String(admin.companyId));
    const tool = await Machine.create({ name: 'Registration test tool', companyId: admin.companyId });
    const login = await post('/auth/login', { email: emails[1], password });
    assert.equal(login.status, 200);
    const foreign = await fetch(base + '/machines/' + tool._id, { headers: { Authorization: 'Bearer ' + login.body.token } });
    assert.equal(foreign.status, 404);
    console.log('PASS: New admin can log in, owns separate company and cannot view foreign machine');

    assert.equal((await request(emails[2])).status, 202);
    await Pending.updateOne({ email: emails[2] }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await complete(sent.get(emails[2]))).status, 400);
    assert.equal(await User.exists({ email: emails[2] }), null);
    console.log('PASS: Expired links rejected even before TTL cleanup');
    console.log('PASS: All isolated registration checks; no email or AI provider called');
}
run().catch(error => { console.error('FAIL:', error.name, error.message); process.exitCode = 1; }).finally(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (verified) {
        const companies = await Company.find({ name: companyName }).select('_id').lean();
        const ids = companies.map(company => company._id);
        await Machine.deleteMany({ companyId: { $in: ids } });
        await Audit.deleteMany({ companyId: { $in: ids } });
        await User.deleteMany({ email: { $in: emails }, companyId: { $in: ids } });
        await Company.deleteMany({ _id: { $in: ids } });
        await Pending.deleteMany({ email: { $in: emails } });
    }
    await mongoose.disconnect();
}).catch(error => { console.error('Test cleanup failed:', error.name); process.exitCode = 1; });
