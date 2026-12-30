const assert = require('node:assert/strict');

const {
    registrationEnabled
} = require('./services/registrationPolicy');

assert.equal(registrationEnabled({}), false);

assert.equal(registrationEnabled({
    NODE_ENV: 'development'
}), false);

assert.equal(registrationEnabled({
    NODE_ENV: 'development',
    MA_ENABLE_PUBLIC_REGISTRATION: 'true'
}), true);

assert.equal(registrationEnabled({
    NODE_ENV: 'production',
    MA_ENABLE_PUBLIC_REGISTRATION: 'true',
    MA_PRODUCTION_DATABASE:
        'maintenance_assistant_beta'
}), false);

assert.equal(registrationEnabled({
    NODE_ENV: 'production',
    MA_ENABLE_PUBLIC_REGISTRATION: 'true',
    MA_PRODUCTION_DATABASE:
        'maintenance_assistant_production'
}), true);

assert.equal(registrationEnabled({
    MA_ENABLE_PUBLIC_REGISTRATION: 'true'
}), false);

console.log('PASS: Registration security policy');
