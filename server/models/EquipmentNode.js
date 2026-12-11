const mongoose = require("mongoose");

const equipmentNodeSchema = new mongoose.Schema(
    {
        companyId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Company",
            required: true,
            immutable: true
        },

        machineId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Machine",
            required: true,
            immutable: true
        },

        parentId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "EquipmentNode",
            default: null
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
            required: true
        },

        kind: {
            type: String,
            enum: [
                "station",
                "component",
                "subcomponent"
            ],
            required: true
        },

        archivedAt: {
            type: Date,
            default: null
        },

        sortOrder: {
            type: Number,
            default: 0,
            min: 0,
            validate: Number.isSafeInteger
        }
    },
    {
        timestamps: true
    }
);

// Normalize names before validation.

equipmentNodeSchema.pre("validate", function () {
    if (typeof this.name === "string") {
        this.normalizedName = this.name
            .trim()
            .normalize("NFKC")
            .toLowerCase();
    }
});

// Stations belong directly to machines.
// Subcomponents require a parent equipment node.

equipmentNodeSchema.path("parentId").validate(
    function (parentId) {
        if (this.kind === "station" && parentId) {
            return false;
        }

        if (this.kind === "subcomponent" && !parentId) {
            return false;
        }

        if (
            parentId &&
            String(parentId) === String(this._id)
        ) {
            return false;
        }

        return true;
    },
    "Invalid equipment parent"
);

// Prevent duplicate names within the same parent.

equipmentNodeSchema.index(
    {
        companyId: 1,
        machineId: 1,
        parentId: 1,
        normalizedName: 1
    },
    {
        unique: true,
        name: "unique_equipment_node_in_parent"
    }
);

// Support efficient equipment hierarchy retrieval.

equipmentNodeSchema.index(
    {
        companyId: 1,
        machineId: 1,
        parentId: 1,
        sortOrder: 1
    },
    {
        name: "equipment_node_hierarchy"
    }
);

module.exports = mongoose.model(
    "EquipmentNode",
    equipmentNodeSchema
);
