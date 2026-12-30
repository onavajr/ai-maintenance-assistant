const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
    completeRegistration
} = require('./services/registrationAccount');

async function runTests() {
    process.env.NODE_ENV = 'test';
    process.env.MA_ENABLE_PUBLIC_REGISTRATION = 'false';

    assert.deepEqual(
        await completeRegistration({}),
        { status: 'disabled' }
    );

    console.log('PASS: Disabled registration blocked');

    process.env.MA_ENABLE_PUBLIC_REGISTRATION = 'true';

    assert.deepEqual(
        await completeRegistration({}),
        { status: 'invalid' }
    );

    console.log('PASS: Invalid completion blocked');

    assert.equal(mongoose.connection.readyState, 0);

    console.log('PASS: No database connection required');
}

runTests().catch(error => {
    console.error('FAIL:', error.message);
    process.exitCode = 1;
});
