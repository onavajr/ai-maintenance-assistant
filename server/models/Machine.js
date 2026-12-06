const mongoose = require("mongoose");

const machineSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true
    },

    companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Company",
        default: null
    },

    // Optional equipment area. Legacy machines remain unassigned.
    groupId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "EquipmentGroup",
        default: null
    }
});

const Machine = mongoose.model("Machine", machineSchema);

module.exports = Machine;