const assert = require('node:assert/strict');

const {
    registrationInput
} = require('./services/registrationValidation');

const valid = {
    companyName: '  Demo Manufacturing  ',
    adminName: 'Demo Administrator',
    email: 'ADMIN@example.invalid',
    password: 'TestPassword123!',
    confirmPassword: 'TestPassword123!'
};

const result = registrationInput(valid);

assert.equal(result.companyName, 'Demo Manufacturing');
assert.equal(result.email, 'admin@example.invalid');
assert.equal(result.adminName, 'Demo Administrator');

console.log('PASS: Valid registration normalized');

for (const invalid of [
    null,
    {},
    { ...valid, companyName: '' },
    { ...valid, adminName: '' },
    { ...valid, email: 'invalid-email' },
    { ...valid, password: 'short' },
    { ...valid, confirmPassword: 'different' },
    { ...valid, role: 'owner' },
    { ...valid, companyId: 'existing-company' },
    { ...valid, credits: 100000 },
    { ...valid, isActive: true }
]) {
    assert.equal(registrationInput(invalid), null);
}

console.log('PASS: Invalid registration rejected');
console.log('PASS: Unauthorized fields rejected');
