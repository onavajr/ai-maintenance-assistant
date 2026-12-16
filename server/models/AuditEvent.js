const mongoose = require('mongoose');
const schema = new mongoose.Schema({
    companyId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
    action: { type: String, required: true },
    targetId: { type: String, required: true },
    detail: { type: String, default: '', maxlength: 300 }
}, { timestamps: true });
schema.index({ companyId: 1, createdAt: -1 });
module.exports = mongoose.model('AuditEvent', schema);
