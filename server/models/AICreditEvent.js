const mongoose = require('mongoose');
const schema = new mongoose.Schema({
    companyId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
    key: { type: String, required: true, unique: true, immutable: true },
    kind: { type: String, enum: ['funding','request','refund'], required: true },
    credits: { type: Number, required: true },
    state: { type: String, enum: ['confirmed','reserved','completed','uncertain'], required: true },
    usage: { type: Object, default: null }
}, { timestamps: true });
schema.index({ companyId: 1, createdAt: -1 });
module.exports = mongoose.model('AICreditEvent', schema);
