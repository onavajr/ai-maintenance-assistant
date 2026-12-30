const mongoose = require('mongoose');

// One shared counter per UTC day. The default _id index is unique.
const schema = new mongoose.Schema({
    _id: { type: String, required: true },
    count: { type: Number, required: true, min: 0 },
    expiresAt: { type: Date, required: true }
});
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model('RegistrationEmailQuota', schema);
