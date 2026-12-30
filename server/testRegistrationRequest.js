// Simulate database operations to exercise the real request orchestration.
const assert = require('node:assert/strict');
const { mock } = require('node:test');
const readiness = require('./services/registrationReadiness');
const User = require('./models/User');
const Pending = require('./models/PendingRegistration');
const Quota = require('./models/RegistrationEmailQuota');
const { hashToken } = require('./services/registrationToken');

process.env.NODE_ENV = 'test';
process.env.MA_REGISTRATION_ORIGIN = 'http://localhost:5173';
process.env.MA_REGISTRATION_EMAIL_API_KEY = 'fake-key';
process.env.MA_REGISTRATION_EMAIL_FROM = 'sender@example.invalid';
process.env.MA_REGISTRATION_DAILY_EMAIL_LIMIT = '2';
let ready = false;
mock.method(readiness, 'registrationAvailable', () => ready);
const { requestRegistration } = require('./services/registrationRequest');
let existing = false;
let pending;
let quota = 0;
let delivered = 0;
mock.method(User, 'exists', async () => existing ? { _id: 'mock' } : null);
mock.method(Pending, 'findOneAndUpdate', async (filter, update) => {
    assert.ok(filter.expiresAt.$lte instanceof Date);
    if (pending?.email === filter.email) throw Object.assign(new Error('duplicate'), { code: 11000 });
    pending = update.$set;
    return pending;
});
mock.method(Pending, 'deleteOne', async filter => {
    assert.equal(filter.tokenHash, pending.tokenHash);
    pending = null;
});
mock.method(Quota, 'findOneAndUpdate', async (filter, update) => {
    assert.equal(filter.count.$lt, 2);
    assert.equal(update.$inc.count, 1);
    assert.ok(update.$setOnInsert.expiresAt instanceof Date);
    if (quota >= 2) throw Object.assign(new Error('cap'), { code: 11000 });
    quota++;
    return { count: quota };
});
const input = { companyName: 'Fixture', adminName: 'Admin', email: 'recipient@example.invalid' };
const deliver = async (_config, body, verification) => {
    delivered++;
    assert.equal(pending.email, body.email);
    assert.equal(pending.tokenHash, hashToken(verification.token));
    assert.ok(!JSON.stringify(pending).includes(verification.token));
    assert.equal(pending.password, undefined);
};
async function run() {
    assert.deepEqual(await requestRegistration(input, deliver), { status: 'disabled' });
    ready = true;
    assert.deepEqual(await requestRegistration({ ...input, companyId: 'foreign' }, deliver), { status: 'invalid' });
    assert.deepEqual(await requestRegistration({ ...input, adminName: 'Name\nSpoof' }, deliver), { status: 'invalid' });
    existing = true;
    assert.deepEqual(await requestRegistration(input, deliver), { status: 'accepted' });
    existing = false;
    assert.deepEqual(await requestRegistration(input, deliver), { status: 'accepted' });
    assert.deepEqual(await requestRegistration(input, deliver), { status: 'accepted' });
    assert.equal(delivered, 1);
    assert.equal(quota, 1);
    assert.deepEqual(await requestRegistration({ ...input, email: 'other@example.invalid' }, async () => {
        delivered++;
        throw new Error('Mock uncertain delivery');
    }), { status: 'accepted' });
    assert.ok(pending, 'Ambiguous delivery must retain the verification token');
    assert.equal(quota, 2);
    assert.deepEqual(await requestRegistration({ ...input, email: 'third@example.invalid' }, deliver), { status: 'accepted' });
    assert.equal(pending, null, 'No undelivered token when quota is exhausted');
    assert.equal(delivered, 2);
    console.log('PASS: Real request orchestration, existing address, one active link, ambiguous delivery and quota (mock database)');
}
run().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => mock.restoreAll());
