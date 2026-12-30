const assert = require('node:assert/strict');

const PendingRegistration =
    require('./models/PendingRegistration');

const {
    createVerificationToken
} = require('./services/registrationToken');

async function runTests() {
const verification = createVerificationToken();

const pending = new PendingRegistration({
    companyName: ' Demo Manufacturing ',
    adminName: 'Demo Administrator',
    email: 'ADMIN@example.invalid',
    tokenHash: verification.tokenHash,
    expiresAt: verification.expiresAt
});

await pending.validate();
assert.equal(pending.companyName, 'Demo Manufacturing');
assert.equal(pending.email, 'admin@example.invalid');

console.log('PASS: Pending registration model');

assert.equal(
    PendingRegistration.schema.path('tokenHash')
        .options.select,
    false
);

assert.equal(
    PendingRegistration.schema.path('password'),
    undefined
);

assert.equal(
    PendingRegistration.schema.path('passwordHash'),
    undefined
);

console.log('PASS: Sensitive field protection');

const indexes = PendingRegistration.schema.indexes();

assert.ok(indexes.some(([fields, options]) =>
    fields.expiresAt === 1 &&
    options.expireAfterSeconds === 0
));

assert.ok(indexes.some(([fields, options]) =>
    fields.email === 1 &&
    options.unique === true
));

assert.ok(indexes.some(([fields, options]) =>
    fields.tokenHash === 1 &&
    options.unique === true
));

console.log('PASS: Expiration index configured');
console.log('PASS: Unique email and token indexes');

const invalid = new PendingRegistration({});

await assert.rejects(() => invalid.validate(), { name: 'ValidationError' });

console.log('PASS: Required fields enforced');

}

runTests().catch(error => {
    console.error('FAIL:', error.message);
    process.exitCode = 1;
});
