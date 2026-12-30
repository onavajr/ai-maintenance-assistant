const User = require('../models/User');
const Pending = require('../models/PendingRegistration');
const Quota = require('../models/RegistrationEmailQuota');
const { requestInput } = require('./registrationStages');
const { createVerificationToken } = require('./registrationToken');
const { deliveryConfig, sendVerification } = require('./registrationEmail');
const { registrationAvailable } = require('./registrationReadiness');

// Count attempted provider submissions, including failed or ambiguous deliveries.
// The bounded counter is shared between processes and survives restarts.
async function reserveEmail(limit, now = new Date()) {
    const day = now.toISOString().slice(0, 10);
    const expiresAt = new Date(Date.parse(day + 'T00:00:00.000Z') + 2 * 86400000);
    try {
        const counter = await Quota.findOneAndUpdate(
            { _id: day, count: { $lt: limit } },
            { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
            { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false }
        );
        return Boolean(counter);
    } catch (error) {
        if (error.code === 11000) return false;
        throw error;
    }
}

async function requestRegistration(body, deliver = sendVerification) {
    if (!registrationAvailable()) return { status: 'disabled' };
    const input = requestInput(body);
    if (!input) return { status: 'invalid' };
    // Do not disclose whether this email already has an account.
    if (await User.exists({ email: input.email })) return { status: 'accepted' };
    const verification = createVerificationToken();
    try {
        // Only one outstanding link per address. Expired records can be replaced
        // before MongoDB's asynchronous TTL sweep. Concurrent requests cannot
        // overwrite a still-valid token or send another message.
        await Pending.findOneAndUpdate(
            { email: input.email, expiresAt: { $lte: new Date() } },
            { $set: { ...input, tokenHash: verification.tokenHash, expiresAt: verification.expiresAt } },
            { upsert: true, runValidators: true, returnDocument: 'after' }
        );
    } catch (error) {
        if (error.code === 11000) return { status: 'accepted' };
        throw error;
    }
    const config = deliveryConfig();
    if (!config || !await reserveEmail(config.dailyLimit)) {
        await Pending.deleteOne({ email: input.email, tokenHash: verification.tokenHash });
        return { status: 'accepted' };
    }
    try {
        await deliver(config, input, verification);
    } catch {
        // A timeout can occur AFTER delivery. Keep the token usable and do not
        // automatically retry or disclose an address-specific send result.
        console.warn('Registration email provider did not confirm delivery');
    }
    return { status: 'accepted' };
}

module.exports = { requestRegistration, reserveEmail };
