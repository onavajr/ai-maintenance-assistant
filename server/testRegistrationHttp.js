const assert = require('node:assert/strict');
const express = require('express');
const createRegistrationRouter = require('./routes/registrationRoutes');
const { requestInput, completionInput } = require('./services/registrationStages');
const { createVerificationToken } = require('./services/registrationToken');

async function run() {
    let available = false;
    let requests = 0;
    const app = express();
    app.use(express.json());
    app.use('/registration', createRegistrationRouter({
        available: () => available,
        request: async body => {
            requests++;
            return { status: requestInput(body) ? 'accepted' : 'invalid' };
        },
        complete: async body => ({ status: completionInput(body) ? 'created' : 'invalid' })
    }));
    const server = await new Promise(resolve => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    const base = 'http://127.0.0.1:' + server.address().port + '/registration';
    const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const valid = { companyName: 'Test', adminName: 'Admin', email: 'test@example.invalid' };
    try {
        assert.deepEqual(await (await fetch(base + '/status')).json(), { available: false });
        assert.equal((await post('/request', valid)).status, 503);
        assert.equal((await post('/complete', {})).status, 503);
        assert.equal(requests, 0);
        available = true;
        assert.deepEqual(await (await fetch(base + '/status')).json(), { available: true });
        assert.equal((await post('/request', { ...valid, role: 'admin' })).status, 400);
        const accepted = await post('/request', valid);
        assert.equal(accepted.status, 202);
        const body = await accepted.json();
        assert.deepEqual(Object.keys(body), ['message']);
        assert.equal((await post('/complete', {})).status, 400);
        const { token } = createVerificationToken();
        assert.equal((await post('/complete', { token, password: 'Strong password 123', confirmPassword: 'Strong password 123' })).status, 201);
        for (let i = 0; i < 3; i++) assert.equal((await post('/request', valid)).status, 202);
        const blocked = await post('/request', valid);
        assert.equal(blocked.status, 429);
        assert.ok(blocked.headers.get('retry-after'));
        assert.equal(requests, 5);
        console.log('PASS: Registration HTTP gate, validation, generic response, completion, rate limit (mock services)');
    } finally { await new Promise(resolve => server.close(resolve)); }

    // Actual app route remains off without a prepared database.
    const realApp = require('./index');
    const listener = await new Promise(resolve => {
        const s = realApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
        const base = 'http://127.0.0.1:' + listener.address().port;
        assert.deepEqual(await (await fetch(base + '/api/auth/registration/status')).json(), { available: false });
        assert.equal((await fetch(base + '/api/machines')).status, 401);
        console.log('PASS: Actual app mounts registration before auth; protected APIs still require login');
    } finally { await new Promise(resolve => listener.close(resolve)); }
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
