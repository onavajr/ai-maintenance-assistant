const mongoose = require('mongoose');

const supplierSchema = new mongoose.Schema({
    companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Company",
        default: null
    },

    name:{
        type: String,
        required: true
    },

    contactName: {
        type: String
    },

    email: {
        type: String
    },

    phone: {
        type: String
    },

    website: {
        type: String
    },

    supplierRevision: {
        type: Number,
        default: 0,
        min: 0
    },

    active: {
        type: Boolean,
        default: true
    }
},{
    timestamps: true
});

const Supplier = mongoose.model('Supplier', supplierSchema);

module.exports = Supplier;
