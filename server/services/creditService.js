const mongoose = require('mongoose');
const Account = require('../models/AICreditAccount');
const Event = require('../models/AICreditEvent');
const Budget = require('../models/AIGlobalBudget');
const { config, reservation } = require('./creditPolicy');
function fail(status, message) { const e = new Error(message); e.httpStatus = status; throw e; }
async function reserve(companyId, actorId, requestId, cfg) {
    // Fail closed unless the database actually enforces replay and account uniqueness.
    for (const [Model, field] of [[Account, 'companyId'], [Event, 'key']]) {
        const indexes = await Model.collection.indexes();
        if (!indexes.some(i => i.unique && !i.sparse && !i.partialFilterExpression && Object.keys(i.key).length === 1 && i.key[field] === 1)) fail(503, 'Billing uniqueness indexes are unavailable.');
    }
    const now = new Date();
    const key = `request:${companyId}:${requestId}`;
    return mongoose.connection.transaction(async session => {
        if (await Event.exists({ key }).session(session)) fail(409, 'Request already submitted. No second AI call was made.');
        const account = await Account.findOne({ companyId }).session(session);
        const next = reservation(account, cfg.requestCredits, now);
        if (!next) fail(402, 'Paid AI requires an active funded account and available monthly credits.');
        const day = now.toISOString().slice(0,10);
        const budget = await Budget.findOneAndUpdate({ _id: day }, { $setOnInsert: { used: 0 } }, { upsert: true, returnDocument: 'after', session });
        if (!Number.isSafeInteger(budget.used) || budget.used < 0 || budget.used + cfg.requestCredits > cfg.globalDailyLimit) fail(429, 'Global AI spending limit reached. Try another day or use local assistance.');
        budget.used += cfg.requestCredits; await budget.save({ session });
        Object.assign(account, next); await account.save({ session });
        const [event] = await Event.create([{ companyId, actorId, key, kind: 'request', credits: -cfg.requestCredits, state: 'reserved' }], { session });
        return event._id;
    });
}
async function settle(id, state, usage = null) {
    await Event.updateOne({ _id: id, state: 'reserved' }, { $set: { state, usage } });
}
async function status(companyId) {
    const account = await Account.findOne({ companyId }).lean();
    const cfg = config();
    const now = new Date();
    return { plan: account?.plan || 'development', activeUntil: account?.activeUntil || null, balance: account?.balance || 0, monthlyLimit: account?.monthlyLimit || 0, periodUsed: account?.period === now.toISOString().slice(0,7) ? account.periodUsed : 0, requestCredits: cfg.requestCredits, providerEnabled: cfg.enabled, visionEnabled: cfg.visionEnabled, visionCredits: cfg.visionCredits, webSearchEnabled: cfg.webSearchEnabled, webSearchCredits: cfg.webSearchCredits, maxRequestCredits: cfg.globalDailyLimit, available: cfg.enabled && Boolean(reservation(account, cfg.requestCredits, now)) };
}
module.exports = { reserve, settle, status };
