const mongoose = require('mongoose');

const Company = require('../models/Company');
const User = require('../models/User');
const AuditEvent = require('../models/AuditEvent');
const PendingRegistration =
    require('../models/PendingRegistration');

const { hashPassword } = require('./passwordService');
const { completionInput } = require('./registrationStages');
const { registrationEnabled } = require('./registrationPolicy');
const { registrationAvailable } = require('./registrationReadiness');

async function completeRegistration(body) {
    if (!registrationEnabled()) {
        return { status: 'disabled' };
    }

    const input = completionInput(body);

    if (!input) {
        return { status: 'invalid' };
    }

    if (!registrationAvailable()) return { status: 'disabled' };

    const existing = await PendingRegistration.exists({
        tokenHash: input.tokenHash,
        expiresAt: { $gt: new Date() }
    });

    if (!existing) {
        return { status: 'invalid' };
    }

    const passwordHash = await hashPassword(
        input.password
    );

    const session = await mongoose.startSession();

    try {
        return await session.withTransaction(async () => {
            const pending =
                await PendingRegistration.findOneAndDelete(
                    {
                        tokenHash: input.tokenHash,
                        expiresAt: { $gt: new Date() }
                    },
                    { session }
                );

            if (!pending) {
                return { status: 'invalid' };
            }

            const duplicate = await User.exists({
                email: pending.email
            }).session(session);

            if (duplicate) {
                return { status: 'invalid' };
            }

            const [company] = await Company.create([
                {
                    name: pending.companyName,
                    isActive: true
                }
            ], { session });

            const [admin] = await User.create([
                {
                    name: pending.adminName,
                    email: pending.email,
                    passwordHash,
                    role: 'admin',
                    companyId: company._id,
                    isActive: true,
                    authVersion: 0
                }
            ], { session });

            await AuditEvent.create([
                {
                    companyId: company._id,
                    actorId: admin._id,
                    action: 'company.registration',
                    targetId: company._id.toString(),
                    detail: 'Company registered through email verification'
                }
            ], { session });

            return { status: 'created' };
        });
    } catch (error) {
        if (error.code === 11000) {
            return { status: 'invalid' };
        }

        throw error;
    } finally {
        await session.endSession();
    }
}

module.exports = { completeRegistration };
