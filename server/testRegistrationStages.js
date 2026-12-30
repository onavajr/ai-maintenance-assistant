const assert = require('node:assert/strict');

const {
    requestInput,
    completionInput
} = require('./services/registrationStages');

const {
    createVerificationToken
} = require('./services/registrationToken');

const request = {
    companyName: 'Demo Manufacturing',
    adminName: 'Demo Administrator',
    email: 'ADMIN@example.invalid'
};

assert.equal(
    requestInput(request).email,
    'admin@example.invalid'
);

assert.equal(requestInput({
    ...request,
    password: 'TestPassword123!'
}), null);

assert.equal(requestInput({
    ...request,
    role: 'owner'
}), null);

console.log('PASS: Registration request validation');
console.log('PASS: Premature passwords rejected');
console.log('PASS: Unauthorized roles rejected');

const verification = createVerificationToken();

const completion = {
    token: verification.token,
    password: 'TestPassword123!',
    confirmPassword: 'TestPassword123!'
};

assert.equal(
    completionInput(completion).tokenHash,
    verification.tokenHash
);

assert.equal(completionInput({
    ...completion,
    token: 'invalid'
}), null);

assert.equal(completionInput({
    ...completion,
    confirmPassword: 'different'
}), null);

assert.equal(completionInput({
    ...completion,
    companyId: 'existing-company'
}), null);

console.log('PASS: Registration completion validation');
console.log('PASS: Invalid verification tokens rejected');
console.log('PASS: Password mismatch rejected');
console.log('PASS: Unauthorized company assignment rejected');
