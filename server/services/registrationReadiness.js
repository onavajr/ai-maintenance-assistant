const mongoose = require('mongoose');
const { registrationEnabled } = require('./registrationPolicy');
const { deliveryConfig } = require('./registrationEmail');
const Pending = require('../models/PendingRegistration');
const Quota = require('../models/RegistrationEmailQuota');
const User = require('../models/User');
const Company = require('../models/Company');
const Audit = require('../models/AuditEvent');

let preparedDatabase;
function permittedDatabase(env = process.env, name = mongoose.connection.db?.databaseName) {
    if (!registrationEnabled(env)) return false;
    if (env.NODE_ENV === 'production') return name === 'maintenance_assistant_production';
    if (env.NODE_ENV === 'test') return name === 'ai_maintenance_isolated_test';
    return env.NODE_ENV === 'development' && name === 'maintenance_assistant_dev';
}

async function prepareRegistration() {
    preparedDatabase = undefined;
    if (!registrationEnabled()) return;
    if (!permittedDatabase() || !deliveryConfig()) {
        console.warn('Public registration disabled: database or email configuration not ready');
        return;
    }
    for (const Model of [Pending, Quota, User, Company, Audit]) {
        try { await Model.createCollection(); } catch (error) { if (error.code !== 48) throw error; }
        await Model.createIndexes();
    }
    preparedDatabase = mongoose.connection.db;
}

function registrationAvailable() {
    return Boolean(mongoose.connection.readyState === 1 && preparedDatabase &&
        preparedDatabase === mongoose.connection.db && permittedDatabase() && deliveryConfig());
}

module.exports = { prepareRegistration, registrationAvailable, permittedDatabase };
