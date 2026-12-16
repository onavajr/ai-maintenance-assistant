// Explicitly opt-in, billable end-to-end smoke test. Never part of npm test.
// Uses the actual chat route and disposable fixtures in the established isolated test database.
// Nothing is sent from existing tenants; exactly one provider attempt is allowed.
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

async function run() {
    if (process.env.MA_LIVE_AI_TEST !== 'APPROVE_ONE_REQUEST') {
        throw new Error('Live AI test not authorized. No provider request made.');
    }
    dotenv.config({ quiet: true });
    if (!process.env.OPENAI_API_KEY?.trim()) throw new Error('OPENAI_API_KEY is missing. No provider request made.');
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI is missing. No provider request made.');
    // Do not allow arbitrary provider URLs or inherited paid settings.
    process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1';
    process.env.OPENAI_LOG = 'off';
    process.env.MA_SERVE_CLIENT = 'false';
    process.env.MA_ENABLE_PAID_AI = 'true';
    process.env.MA_AI_PRICE_REVIEWED = 'true';
    process.env.MA_AI_REQUEST_CREDITS = '1';
    process.env.MA_AI_GLOBAL_DAILY_LIMIT = '1';
    process.env.JWT_SECRET = randomBytes(32).toString('hex');
    // The test-only provider wrapper refuses all but the first Responses call,
    // irrespective of application limits. The first call uses the real SDK.
    const sdkPath = require.resolve('openai');
    const RealOpenAI = require(sdkPath);
    let providerAttempts = 0;
    class SingleRequestOpenAI extends RealOpenAI {
        constructor(options) {
            super({ ...options, baseURL: 'https://api.openai.com/v1', maxRetries: 0 });
            const actual = this.responses.create.bind(this.responses);
            this.responses.create = async (params, options) => {
                if (providerAttempts !== 0) throw new Error('Test one-request guard blocked another provider call');
                assert.equal(params.model, 'gpt-6-luna');
                assert.equal(params.max_output_tokens, 600);
                assert.equal(params.store, false);
                assert.equal(params.tools, undefined);
                assert.equal(params.reasoning?.effort, 'none');
                assert.ok(Buffer.byteLength(params.instructions + params.input, 'utf8') <= 14000);
                providerAttempts++;
                try { return await actual(params, options); }
                catch(error) {
                    console.error('Provider failure:', error.status ?? 'unknown', error.code || error.name);
                    throw error;
                }
            };
        }
    }
    require.cache[sdkPath].exports = SingleRequestOpenAI;
    const app = require('./index');
    const Company = require('./models/Company');
    const User = require('./models/User');
    const Machine = require('./models/Machine');
    const WorkOrder = require('./models/WorkOrder');
    const Part = require('./models/Part');
    const Balance = require('./models/InventoryBalance');
    const Account = require('./models/AICreditAccount');
    const Event = require('./models/AICreditEvent');
    const Budget = require('./models/AIGlobalBudget');
    const { hashPassword } = require('./services/passwordService');

    const dbName = 'ai_maintenance_isolated_test';
    const companyId = new mongoose.Types.ObjectId();
    const today = new Date().toISOString().slice(0,10);
    const uri = new URL(process.env.MONGO_URI);
    uri.pathname = '/' + dbName;
    let server, verified = false, fixtureStarted = false, successful = false;
    try {
        console.log('Connecting to the established isolated test database...');
        await mongoose.connect(uri.toString(), { dbName, autoCreate: false, autoIndex: false, serverSelectionTimeoutMS: 15000 });
        assert.equal(mongoose.connection.db.databaseName, dbName);
        verified = true;
        console.log('PASS: Established isolated test database:', dbName);
        for (const Model of [Company, User, Machine, WorkOrder, Part, Balance, Account, Event, Budget]) {
            try { await Model.createCollection(); } catch (error) { if (error.code !== 48) throw error; }
            if ([User, Account, Event].includes(Model)) await Model.createIndexes();
        }
        const previousBudget = await Budget.findById(today).lean();
        assert.ok(!previousBudget || previousBudget.used === 0, 'The isolated database daily AI budget has already been used. Do not reset it to retry.');
        fixtureStarted = true;
        const company = await Company.create({ _id: companyId, name: 'Disposable Live AI Test '+companyId });
        const user = await User.create({ name: 'Test technician', email: randomUUID()+'@example.invalid', passwordHash: await hashPassword(randomBytes(32).toString('hex')), role: 'technician', companyId: company._id });
        const tool = await Machine.create({ name: 'Synthetic Test Tool', companyId: company._id });
        await WorkOrder.create({ companyId: company._id, machine: tool._id, title: 'Inspect test conveyor', description: 'Synthetic staging record, not a real machine.', createdBy: user._id, status: 'completed' });
        // Test-only credit for the new synthetic company, NOT a payment or customer receipt.
        await Account.create({ companyId: company._id, plan: 'paid', balance: 1, monthlyLimit: 1, activeUntil: new Date(Date.now()+15*60*1000) });

        server = app.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const base = 'http://127.0.0.1:' + server.address().port + '/api';
        const token = jwt.sign({av:0}, process.env.JWT_SECRET, { subject: String(user._id), algorithm:'HS256', issuer:'ai-maintenance-assistant', audience:'ai-maintenance-assistant-users', expiresIn:'5m' });
        async function request(path, body) {
            const response = await fetch(base+path, {
                method: body ? 'POST' : 'GET',
                headers: { Authorization: 'Bearer '+token, 'Content-Type':'application/json' },
                ...(body ? {body: JSON.stringify(body)} : {}),
                signal: AbortSignal.timeout(45000)
            });
            return { status: response.status, data: await response.json() };
        }
        const before = await request('/billing/status');
        assert.equal(before.status, 200);
        assert.equal(before.data.balance, 1);
        assert.equal(before.data.available, true);
        const payload = { message: 'Using only the provided records, give the exact title of the completed work order and one sensible safety-conscious follow-up question.', machineId: String(tool._id), mode: 'paid', requestId: randomUUID(), confirmPaid: true };
        const unconfirmed = await request('/chat',{...payload, confirmPaid: false});
        assert.equal(unconfirmed.status, 503);
        assert.equal(providerAttempts, 0);
        console.log('PASS: Explicit paid confirmation required');
        console.log('Submitting ONE billable OpenAI request. No automatic retry.');
        const result = await request('/chat',payload);
        assert.equal(result.status,200,'Live provider did not return a confirmed successful response');
        assert.equal(result.data.mode,'paid');
        assert.equal(result.data.credits,1);
        assert.ok(typeof result.data.reply === 'string' && result.data.reply.trim());
        console.log('LIVE AI REPLY:', result.data.reply);
        const event = await Event.findOne({companyId:company._id, key:'request:'+company._id+':'+payload.requestId}).lean();
        assert.equal(event?.state,'completed');
        assert.equal(event.credits,-1);
        assert.ok(Number.isSafeInteger(event.usage?.inputTokens));
        assert.ok(Number.isSafeInteger(event.usage?.outputTokens));
        assert.ok(event.usage.outputTokens <= 600);
        const estimatedCost = (event.usage.inputTokens * 0.10 + event.usage.outputTokens * 0.50) / 1000000;
        console.log('USAGE:', JSON.stringify(event.usage));
        console.log('Estimated model token cost (USD):', estimatedCost.toFixed(6));
        console.log('PASS: Completed paid response recorded in credit ledger');
        const after = await request('/billing/status');
        assert.equal(after.status,200);
        assert.equal(after.data.balance,0);
        assert.equal(after.data.periodUsed,1);
        assert.equal(after.data.available,false);
        const replay = await request('/chat',payload);
        assert.equal(replay.status,409);
        const second = await request('/chat',{...payload,requestId:randomUUID()});
        assert.equal(second.status,402);
        assert.equal(providerAttempts,1);
        assert.equal(await Event.countDocuments({companyId:company._id,kind:'request'}),1);
        assert.match(result.data.reply,/Inspect test conveyor/i,'The real reply did not include the synthetic work-order title');
        console.log('PASS: Real response grounded in synthetic work order');
        console.log('PASS: One credit deducted, repeat and unfunded calls blocked');
        successful = true;
        console.log('PASS: All live AI smoke checks');
    } finally {
        if (server) await new Promise(resolve=>server.close(resolve));
        if (verified && fixtureStarted && mongoose.connection.db?.databaseName === dbName) {
            if (successful) {
                try {
                    // Remove only this run's synthetic company records; never drop
                    // the shared test database or reset its daily AI budget.
                    for (const Model of [Event, Account, WorkOrder, Machine, User]) await Model.deleteMany({companyId});
                    await Company.deleteOne({_id:companyId});
                    console.log('PASS: Temporary company fixtures removed; daily budget retained');
                } catch {
                    console.log('Temporary fixture cleanup incomplete:', String(companyId));
                }
            } else {
                console.log('Synthetic company retained for investigation:', String(companyId));
            }
        }
        console.log('Provider attempts:', providerAttempts);
        require.cache[sdkPath].exports = RealOpenAI;
        await mongoose.disconnect();
    }
}
run().catch(error=>{
    // Never log credentials, connection URI, provider response headers or request payloads.
    const message = error.message || '';
    const safe = /not authorized|missing/.test(message) && error.name !== 'MongoServerError'
        ? message
        : /authentication failed|bad auth|auth failed/i.test(message)
            ? 'MongoDB authentication failed.'
            : /not authorized|unauthorized|permission/i.test(message)
                ? 'MongoDB denied access to the requested operation.'
                : /daily AI budget/.test(message)
                    ? 'The isolated test database already consumed its daily paid AI allowance.'
                    : 'See test output above; do not retry a possibly billable request without checking usage.';
    console.error('FAIL:',error.name, error.code || '', safe);
    process.exitCode=1;
});
