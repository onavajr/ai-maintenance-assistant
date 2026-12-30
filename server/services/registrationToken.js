const crypto = require('node:crypto');

const TOKEN_TTL_MS = 30 * 60 * 1000;

function hashToken(token) {
    if (
        typeof token !== 'string' ||
        !/^[a-f0-9]{64}$/.test(token)
    ) {
        return null;
    }

    return crypto
        .createHash('sha256')
        .update(token)
        .digest('hex');
}

function createVerificationToken() {
    const token = crypto
        .randomBytes(32)
        .toString('hex');

    return {
        token,
        tokenHash: hashToken(token),
        expiresAt: new Date(
            Date.now() + TOKEN_TTL_MS
        )
    };
}

module.exports = {
    hashToken,
    createVerificationToken,
    TOKEN_TTL_MS
};
