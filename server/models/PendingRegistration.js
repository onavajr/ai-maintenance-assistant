const mongoose = require('mongoose');

const schema = new mongoose.Schema({
    companyName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120
    },
    adminName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120
    },
    email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        maxlength: 254,
        unique: true
    },
    tokenHash: {
        type: String,
        required: true,
        unique: true,
        select: false,
        match: /^[a-f0-9]{64}$/
    },
    expiresAt: {
        type: Date,
        required: true
    }
}, {
    timestamps: true
});

schema.index(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
);

module.exports = mongoose.model(
    'PendingRegistration',
    schema
);
