const assert = require('node:assert/strict');
const { deliveryConfig, sendVerification } = require('./services/registrationEmail');
const { permittedDatabase } = require('./services/registrationReadiness');
const { createVerificationToken } = require('./services/registrationToken');

async function run() {
    const env = {
        NODE_ENV: 'development', MA_ENABLE_PUBLIC_REGISTRATION: 'true',
        MA_REGISTRATION_ORIGIN: 'http://localhost:5173',
        MA_REGISTRATION_EMAIL_API_KEY: 'test-not-real',
        MA_REGISTRATION_EMAIL_FROM: 'sender@example.invalid'
    };
    const config = deliveryConfig(env);
    assert.equal(config.origin, 'http://localhost:5173');
    assert.equal(config.dailyLimit, 20);
    for (const patch of [
        { MA_REGISTRATION_EMAIL_API_KEY: '' },
        { MA_REGISTRATION_EMAIL_FROM: 'attacker@example.invalid,victim@example.invalid' },
        { MA_REGISTRATION_ORIGIN: 'https://example.invalid/path' },
        { MA_REGISTRATION_ORIGIN: 'https://example.invalid?foo=1' },
        { MA_REGISTRATION_ORIGIN: 'https://user@example.invalid' },
        { MA_REGISTRATION_ORIGIN: 'http://example.invalid' },
        { NODE_ENV: 'production' },
        { MA_REGISTRATION_DAILY_EMAIL_LIMIT: '101' }
    ]) assert.equal(deliveryConfig({ ...env, ...patch }), null);
    assert.ok(deliveryConfig({ ...env, NODE_ENV: 'production', MA_REGISTRATION_ORIGIN: 'https://example.invalid' }));
    assert.equal(permittedDatabase(env, 'maintenance_assistant_dev'), true);
    assert.equal(permittedDatabase(env, 'maintenance_assistant_beta'), false);
    assert.equal(permittedDatabase(env, 'maintenance_assistant_production'), false);
    assert.equal(permittedDatabase({ ...env, NODE_ENV: 'test' }, 'ai_maintenance_isolated_test'), true);
    console.log('PASS: Email config, trusted origin, cap and database guards');

    const verification = createVerificationToken();
    const input = { companyName: 'Fixture', adminName: 'Admin', email: 'recipient@example.invalid' };
    let calls = 0;
    await sendVerification(config, input, verification, async (url, options) => {
        calls++;
        assert.equal(url, 'https://api.resend.com/emails');
        assert.equal(options.headers.Authorization, 'Bearer test-not-real');
        assert.equal(options.redirect, 'error');
        assert.equal(options.headers['Idempotency-Key'], 'registration/' + verification.tokenHash);
        const body = JSON.parse(options.body);
        assert.deepEqual(body.to, [input.email]);
        assert.match(body.text, new RegExp('/#verify-registration=' + verification.token));
        assert.ok(!body.text.includes(verification.tokenHash));
        assert.equal(body.html, undefined);
        return { ok: true, json: async () => ({ id: 'mock-mail-id' }) };
    });
    assert.equal(calls, 1);
    await assert.rejects(() => sendVerification(config, input, verification, async () => ({ ok: false })));
    console.log('PASS: Email payload and one provider attempt (mock only)');
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
