// Operator-only provisioning. No public self-signup or self-funded credits.
// Read credentials and confirmation from stdin, never command-line arguments.
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const Company = require('./models/Company');
const User = require('./models/User');
const Account = require('./models/AICreditAccount');
const Event = require('./models/AICreditEvent');
const Audit = require('./models/AuditEvent');
const { hashPassword } = require('./services/passwordService');
const { employeeInput, text } = require('./services/accountValidation');
const { positive } = require('./services/creditPolicy');
async function run() {
    const mode = process.argv[2];
    const db = process.argv[3];
    if (!['create-company','fund','refund'].includes(mode) || !db || !/^[a-zA-Z0-9_-]{1,64}$/.test(db)) throw new Error('Usage: node operatorAccount.js create-company|fund|refund DATABASE (JSON on stdin)');
    let raw = ''; for await (const chunk of process.stdin) { raw += chunk; if (raw.length > 10000) throw new Error('Input too large'); }
    const input = JSON.parse(raw);
    if (input.confirm !== `APPLY ${mode} ${db}`) throw new Error('Explicit confirmation required');
    const uri = new URL(process.env.MONGO_URI); uri.pathname = '/' + db;
    await mongoose.connect(uri.toString(), { dbName: db, autoIndex: false, autoCreate: false });
    if (mongoose.connection.db.databaseName !== db) throw new Error('Wrong database');
    // Create/verify only the new collections and their unique indexes before the transaction.
    for (const Model of [Company, User, Account, Event, Audit]) { try { await Model.createCollection(); } catch (err) { if (err.code !== 48) throw err; } await Model.createIndexes(); }
    if (mode === 'create-company') {
        const employee = employeeInput({ name: input.adminName, email: input.email, role: 'admin', password: input.password }, true);
        if (!employee || !text(input.companyName,120)) throw new Error('Invalid company or admin details');
        const passwordHash = await hashPassword(input.password);
        const company = await mongoose.connection.transaction(async session => {
            const [company] = await Company.create([{ name: input.companyName.trim() }], { session });
            const [admin] = await User.create([{ ...employee, passwordHash, companyId: company._id }], { session });
            await Audit.create([{ companyId: company._id, actorId: admin._id, action: 'operator.company-created', targetId: String(company._id) }], { session });
            return company;
        });
        console.log('Company created:', String(company._id)); return;
    }
    if (!mongoose.isValidObjectId(input.companyId)) throw new Error('Invalid company ID');
    if (mode === 'fund') {
        if (!text(input.receipt,100,8) || input.paymentVerified !== true || !positive(input.credits) || !positive(input.monthlyLimit) || !input.activeUntil || Number.isNaN(Date.parse(input.activeUntil)) || new Date(input.activeUntil) <= new Date()) throw new Error('Verified receipt, positive credits, monthly cap and future expiry required');
        // Global unique receipt protects against replay across tenants. No customer API can invoke this.
        const key = 'funding:' + input.receipt.trim();
        await mongoose.connection.transaction(async session => {
            if (!await Company.exists({ _id: input.companyId, isActive: true }).session(session)) throw new Error('Company unavailable');
            if (await Event.exists({ key }).session(session)) throw new Error('Receipt already recorded');
            const account = await Account.findOneAndUpdate({ companyId: input.companyId }, { $setOnInsert: { balance: 0, period: '', periodUsed: 0 } }, { upsert: true, returnDocument: 'after', session });
            const nextBalance = account.balance + Number(input.credits);
            if (!positive(nextBalance)) throw new Error('Balance exceeds supported limit');
            account.balance = nextBalance; account.monthlyLimit = Number(input.monthlyLimit); account.plan = 'paid'; account.activeUntil = new Date(input.activeUntil); await account.save({ session });
            await Event.create([{ companyId: input.companyId, key, kind: 'funding', credits: Number(input.credits), state: 'confirmed' }], { session });
            await Audit.create([{ companyId: input.companyId, action: 'operator.fund', targetId: String(account._id) }], { session });
        });
        console.log('Confirmed external payment credits recorded. This does not process a payment.'); return;
    }
    if (!mongoose.isValidObjectId(input.eventId) || input.reconciledNoCharge !== true) throw new Error('Confirmed provider reconciliation and request ID required');
    await mongoose.connection.transaction(async session => {
        const event = await Event.findOne({ _id: input.eventId, companyId: input.companyId, kind: 'request', state: { $in: ['reserved','uncertain'] }, credits: { $lt: 0 } }).session(session);
        if (!event) throw new Error('Uncertain request not found');
        // Only refund after verifying the provider did not charge; global cap stays consumed.
        const key = `refund:${event._id}`;
        if (await Event.exists({ key }).session(session)) throw new Error('Request already refunded');
        const account = await Account.findOne({ companyId: input.companyId }).session(session);
        if (!account || !positive(account.balance - event.credits)) throw new Error('Invalid refund balance');
        account.balance -= event.credits; await account.save({ session });
        await Event.create([{ companyId: input.companyId, key, kind: 'refund', credits: -event.credits, state: 'confirmed' }], { session });
        await Audit.create([{ companyId: input.companyId, action: 'operator.refund', targetId: String(event._id) }], { session });
    });
    console.log('Credit refund recorded.');
}
run().catch(err => { console.error('Operator request failed:', err.name, err.code || '', ''); process.exitCode = 1; }).finally(() => mongoose.disconnect());
