
const mongoose = require("mongoose");

const workOrderSchema = new mongoose.Schema(
    {
        companyId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Company",
            required: true
        },

        machine: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Machine",
            required: true
        },

        equipmentNode: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "EquipmentNode",
            default: null
        },
        equipmentPath: {
            type: [String],
            default: []
        },

        title: {
            type: String,
            required: true,
            trim: true,
            minlength: 3
        },

        description: {
            type: String,
            required: true,
            trim: true
        },

        priority: {
            type: String,
            enum: ["low", "medium", "high", "critical"],
            default: "medium"
        },

        status: {
            type: String,
            enum: [
                "open",
                "in_progress",
                "on_hold",
                "completed"
            ],
            default: "open"
        },

        assignedTo: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },

        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        resolution: {
            type: String,
            trim: true,
            default: ""
        },

        completedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true
    }
);

const WorkOrder = mongoose.model(
    "WorkOrder",
    workOrderSchema
);

module.exports = WorkOrder;
