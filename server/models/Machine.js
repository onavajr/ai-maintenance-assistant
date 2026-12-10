const mongoose = require("mongoose");
const {
    MACHINE_NAME_ERROR,
    isValidMachineName
} = require('../services/machineSearchValidation');

const machineSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        validate: {
            validator: isValidMachineName,
            message: MACHINE_NAME_ERROR
        }
    },

    companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Company",
        default: null
    },

    // Null or missing means active.
    archivedAt: {
        type: Date,
        default: null
    },

    // Optional equipment area. Legacy machines remain unassigned.
    groupId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "EquipmentGroup",
        default: null
    }
});

// Supports company-isolated, case-insensitive machine name-prefix searches.
// Index creation is managed by MongoDB/Mongoose (verify it exists before load testing).
machineSchema.index(
    { companyId: 1, name: 1, _id: 1 },
    { name: 'machine_company_name_ci', collation: { locale: 'en', strength: 2 } }
);

const Machine = mongoose.model("Machine", machineSchema);

module.exports = Machine;