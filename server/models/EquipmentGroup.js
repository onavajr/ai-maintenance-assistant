const mongoose = require("mongoose");

// A company-defined folder for machines: a line, cage, or other area.
// A group can have a parent group. Existing machines are unassigned by default.
const equipmentGroupSchema = new mongoose.Schema({
    companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Company",
        required: true,
        immutable: true
    },
    name: {
        type: String,
        required: true,
        trim: true,
        minlength: 1,
        maxlength: 100
    },
    normalizedName: {
        type: String,
        required: true,
        immutable: true
    },
    kind: {
        type: String,
        enum: ["line", "cage", "area"],
        default: "area"
    },
    parentId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "EquipmentGroup",
        default: null
    }
}, { timestamps: true });

// Uniqueness within the same parent and company. Requires index deployment
// for concurrency-level enforcement; the API also checks before creation.
equipmentGroupSchema.index(
    { companyId: 1, parentId: 1, normalizedName: 1 },
    { unique: true, name: "unique_equipment_group_in_parent" }
);

module.exports = mongoose.model("EquipmentGroup", equipmentGroupSchema);
