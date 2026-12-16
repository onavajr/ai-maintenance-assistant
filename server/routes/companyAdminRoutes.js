const express = require('express');
const mongoose = require('mongoose');
const { rateLimit } = require('express-rate-limit');
const User = require('../models/User');
const Company = require('../models/Company');
const WorkOrder = require('../models/WorkOrder');
const Audit = require('../models/AuditEvent');
const requireCompany = require('../middleware/requireCompany');
const requireRole = require('../middleware/requireRole');
const { hashPassword, verifyPassword } = require('../services/passwordService');
const { employeeInput, password, text } = require('../services/accountValidation');
const router = express.Router();
const admin = requireRole('admin');
const limiter = rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: req => req.user.id, message: { message: 'Too many account changes. Try again later.' } });
const projection = 'name email role isActive createdAt updatedAt';
function fail(status, message) { const err = new Error(message); err.httpStatus = status; throw err; }
function handle(res, err) {
    if (err.httpStatus) return res.status(err.httpStatus).json({ message: err.message });
    if (err.code === 11000) return res.status(409).json({ message: 'Account could not be created or updated; email may already be in use.' });
    console.error('Company administration failed:', err.name);
    return res.status(500).json({ message: 'Company administration request failed.' });
}
async function locked(req, fn) {
    return mongoose.connection.transaction(async session => {
        const company = await Company.findOneAndUpdate({ _id: req.user.companyId, isActive: true }, { $inc: { __v: 1 } }, { session, returnDocument: 'after' });
        if (!company) fail(403, 'Company unavailable');
        const actor = await User.findOne({ _id: req.user.id, companyId: company._id, role: 'admin', isActive: true }).session(session);
        if (!actor) fail(403, 'Administrator access required');
        return fn(session, company);
    });
}
const audit = (req, session, action, targetId, detail = '') => Audit.create([{ companyId: req.user.companyId, actorId: req.user.id, action, targetId: String(targetId), detail }], { session });
router.get('/company/profile', requireCompany, async (req, res) => {
    try { return res.json(await Company.findById(req.user.companyId).select('name isActive').lean()); } catch (err) { return handle(res, err); }
});
router.patch('/company/profile', requireCompany, admin, limiter, async (req, res) => {
    try {
        if (!text(req.body?.name, 120)) fail(400, 'Company name is required');
        await locked(req, async (session, company) => {
            company.name = req.body.name.trim(); await company.save({ session }); await audit(req, session, 'company.rename', company._id);
        });
        return res.json({ message: 'Company updated' });
    } catch (err) { return handle(res, err); }
});
router.get('/company/employees', requireCompany, admin, async (req, res) => {
    try { return res.json(await User.find({ companyId: req.user.companyId }).select(projection).sort({ name: 1, _id: 1 }).limit(500).lean()); } catch (err) { return handle(res, err); }
});
router.post('/company/employees', requireCompany, admin, limiter, async (req, res) => {
    try {
        const input = employeeInput(req.body, true);
        if (!input) fail(400, 'Valid name, email, role and 12–128 character password required');
        const passwordHash = await hashPassword(req.body.password);
        const id = await locked(req, async (session, company) => {
            if (await User.countDocuments({ companyId: company._id }).session(session) >= 500) fail(409, 'Employee limit reached');
            const [user] = await User.create([{ ...input, passwordHash, companyId: company._id }], { session });
            await audit(req, session, 'employee.create', user._id, input.role); return user._id;
        });
        return res.status(201).json({ id });
    } catch (err) { return handle(res, err); }
});
router.patch('/company/employees/:id', requireCompany, admin, limiter, async (req, res) => {
    try {
        const input = employeeInput(req.body);
        if (!input || typeof req.body.isActive !== 'boolean' || !mongoose.isValidObjectId(req.params.id)) fail(400, 'Invalid employee details');
        await locked(req, async (session, company) => {
            const user = await User.findOne({ _id: req.params.id, companyId: company._id }).select('+authVersion').session(session);
            if (!user) fail(404, 'Employee not found');
            if (String(user._id) === req.user.id && (!req.body.isActive || input.role !== 'admin')) fail(409, 'You cannot remove your own administrator access');
            if (!req.body.isActive && await WorkOrder.exists({ companyId: company._id, assignedTo: user._id, status: { $ne: 'completed' } }).session(session)) fail(409, 'Reassign unfinished work orders before archiving this employee');
            const revoke = user.role !== input.role || user.isActive !== req.body.isActive || user.email !== input.email;
            Object.assign(user, input, { isActive: req.body.isActive });
            if (revoke) user.authVersion = (user.authVersion || 0) + 1;
            await user.save({ session }); await audit(req, session, 'employee.update', user._id, `${user.role}; active=${user.isActive}`);
        });
        return res.json({ message: 'Employee updated' });
    } catch (err) { return handle(res, err); }
});
router.post('/company/employees/:id/reset-password', requireCompany, admin, limiter, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id) || !password(req.body?.password)) fail(400, 'Valid employee and 12–128 character password required');
        if (req.params.id === req.user.id) fail(409, 'Use Change my password for your own account');
        const passwordHash = await hashPassword(req.body.password);
        await locked(req, async (session, company) => {
            const user = await User.findOneAndUpdate({ _id: req.params.id, companyId: company._id }, { $set: { passwordHash }, $inc: { authVersion: 1 } }, { session });
            if (!user) fail(404, 'Employee not found'); await audit(req, session, 'employee.password-reset', user._id);
        });
        return res.json({ message: 'Password reset; previous sessions revoked' });
    } catch (err) { return handle(res, err); }
});
router.post('/account/password', requireCompany, limiter, async (req, res) => {
    try {
        if (!password(req.body?.newPassword) || typeof req.body?.currentPassword !== 'string' || req.body.currentPassword.length > 1024) fail(400, 'Valid current and new password required');
        const user = await User.findOne({ _id: req.user.id, companyId: req.user.companyId, isActive: true }).select('+passwordHash');
        if (!user || !await verifyPassword(user.passwordHash, req.body.currentPassword)) fail(403, 'Current password incorrect');
        const passwordHash = await hashPassword(req.body.newPassword);
        await mongoose.connection.transaction(async session => {
            const updated = await User.updateOne({ _id: user._id, companyId: req.user.companyId, passwordHash: user.passwordHash, isActive: true }, { $set: { passwordHash }, $inc: { authVersion: 1 } }, { session });
            if (updated.modifiedCount !== 1) fail(409, 'Account changed. Sign in again.');
            await audit(req, session, 'account.password-change', user._id);
        });
        return res.json({ message: 'Password updated. Sign in again.' });
    } catch (err) { return handle(res, err); }
});
router.get('/company/audit', requireCompany, admin, async (req, res) => {
    try { return res.json(await Audit.find({ companyId: req.user.companyId }).sort({ createdAt: -1, _id: -1 }).limit(100).lean()); } catch (err) { return handle(res, err); }
});
module.exports = router;
