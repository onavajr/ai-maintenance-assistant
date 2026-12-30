const assert = require('node:assert/strict');

const {
    hashToken,
    createVerificationToken,
    TOKEN_TTL_MS
} = require('./services/registrationToken');

const first = createVerificationToken();
const second = createVerificationToken();

assert.equal(first.token.length, 64);
assert.equal(first.tokenHash.length, 64);

assert.notEqual(first.token, second.token);
assert.notEqual(first.token, first.tokenHash);

assert.equal(
    hashToken(first.token),
    first.tokenHash
);

console.log('PASS: Secure token generation');
console.log('PASS: Token hashing');

assert.ok(first.expiresAt.getTime() > Date.now());

assert.ok(
    first.expiresAt.getTime() <=
    Date.now() + TOKEN_TTL_MS
);

console.log('PASS: Token expiration timestamp');

for (const invalid of [
    null,
    undefined,
    '',
    'invalid-token',
    'a'.repeat(63),
    'z'.repeat(64)
]) {
    assert.equal(hashToken(invalid), null);
}

console.log('PASS: Invalid tokens rejected');
