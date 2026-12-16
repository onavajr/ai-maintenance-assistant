const mongoose = require('mongoose');
const schema = new mongoose.Schema({
    companyId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true, immutable: true },
    balance: { type: Number, default: 0, min: 0 },
    monthlyLimit: { type: Number, default: 0, min: 0 },
    period: { type: String, default: '' },
    periodUsed: { type: Number, default: 0, min: 0 },
    plan: { type: String, enum: ['development','pilot','paid'], default: 'development' },
    activeUntil: { type: Date, default: null }
}, { timestamps: true });
module.exports = mongoose.model('AICreditAccount', schema);
