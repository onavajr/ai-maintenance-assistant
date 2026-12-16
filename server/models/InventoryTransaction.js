const mongoose = require('mongoose');

const inventoryTransactionSchema = new mongoose.Schema({
    part: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Part",
        required: true
    },


    companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Company",
        default: null
    },


    type: {
        type: String,
        enum: ["IN", "OUT"],
        required: true
    },

    quantity: {
        type: Number,
        required: true
    },

    reason: {
        type: String,
        required: true
    },

    notes: {
        type: String
    },

    workOrder: { type: mongoose.Schema.Types.ObjectId, ref: "WorkOrder", default: null },
    requestId: { type: String, default: undefined, maxlength: 36 },
    performedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
    },

},{
    timestamps: true
});

inventoryTransactionSchema.index({ companyId: 1, requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: 'string' } }, name: 'inventory_request_id_unique' });

const InventoryTransaction = mongoose.model(
    "InventoryTransaction",
    inventoryTransactionSchema
);

module.exports = InventoryTransaction;