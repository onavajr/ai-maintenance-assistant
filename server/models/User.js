const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
    },

    email: {
        type: String,
        required: true,
        unique: true,
        lowercase: true,
        trim: true

    },

    passwordHash: {
        type: String,
        required: true,
        select: false
    },

    role: {
    type: String,
    enum: ["admin", "manager", "technician"],
    default: "technician"
},

    authVersion: { type: Number, default: 0, min: 0, select: false },

    isActive: {
        type: Boolean,
        default: true
    },
    
    companyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Company",
    default: null
}

},{
    timestamps: true
});

const User = mongoose.model('User', userSchema);

module.exports = User;