const express = require("express");
const mongoose = require("mongoose");

const EquipmentNode = require("../models/EquipmentNode");
const Machine = require("../models/Machine");
const requireCompany = require("../middleware/requireCompany");

const router = express.Router();

function validId(value) {
    return typeof value === "string" &&
        /^[a-fA-F0-9]{24}$/.test(value);
}

// GET EQUIPMENT HIERARCHY FOR ONE MACHINE

router.get(
    "/machines/:machineId/equipment-nodes",
    requireCompany,
    async (req, res) => {
        try {
            const companyId = req.user.companyId;
            const machineId = req.params.machineId;

            if (!validId(machineId)) {
                return res.status(400).json({
                    message: "Invalid machine ID"
                });
            }

            const machine = await Machine.findOne({
                _id: machineId,
                companyId
            }).select("_id archivedAt").lean();

            if (!machine) {
                return res.status(404).json({
                    message: "Machine not found"
                });
            }

            const nodes = await EquipmentNode.find({
                companyId,
                machineId
            }).sort({
                sortOrder: 1,
                name: 1,
                _id: 1
            }).lean();

            return res.json({
                machineId,
                archived: Boolean(machine.archivedAt),
                nodes,
                canManage:
                    ["admin", "manager"].includes(req.user.role)
            });

        } catch (error) {
            console.error(
                "Equipment hierarchy error:", error.name
            );

            return res.status(500).json({
                message: "Unable to retrieve equipment hierarchy"
            });
        }
    }
);

// CREATE STATION, COMPONENT OR SUBCOMPONENT

router.post(
    "/machines/:machineId/equipment-nodes",
    requireCompany,
    async (req, res) => {
        try {
            if (!["admin", "manager"].includes(req.user.role)) {
                return res.status(403).json({
                    message: "Equipment management permission required"
                });
            }

            const companyId = req.user.companyId;
            const machineId = req.params.machineId;

            if (!validId(machineId)) {
                return res.status(400).json({
                    message: "Invalid machine ID"
                });
            }

            const body = req.body;

            if (
                !body ||
                typeof body !== "object" ||
                Array.isArray(body)
            ) {
                return res.status(400).json({
                    message: "Invalid equipment information"
                });
            }

            const allowedFields = [
                "name", "kind", "parentId", "sortOrder"
            ];

            if (
                Object.keys(body).some(
                    key => !allowedFields.includes(key)
                )
            ) {
                return res.status(400).json({
                    message: "Unsupported equipment field"
                });
            }

            const {
                name,
                kind,
                parentId = null,
                sortOrder = 0
            } = body;

            if (
                typeof name !== "string" ||
                !name.trim() ||
                name.trim().length > 100
            ) {
                return res.status(400).json({
                    message: "Equipment name must contain 1–100 characters"
                });
            }

            if (
                !["station", "component", "subcomponent"]
                    .includes(kind)
            ) {
                return res.status(400).json({
                    message: "Invalid equipment type"
                });
            }

            if (parentId !== null && !validId(parentId)) {
                return res.status(400).json({
                    message: "Invalid parent ID"
                });
            }

            if (
                !Number.isSafeInteger(sortOrder) ||
                sortOrder < 0
            ) {
                return res.status(400).json({
                    message: "Invalid equipment sort order"
                });
            }

            const result = await mongoose.connection.transaction(
                async session => {

                    // Lock the machine during equipment creation.
                    const machine = await Machine.findOneAndUpdate(
                        {
                            _id: machineId,
                            companyId,
                            archivedAt: null
                        },
                        { $inc: { __v: 1 } },
                        { session }
                    ).select("_id");

                    if (!machine) {
                        return {
                            status: 404,
                            body: {
                                message: "Active machine not found"
                            }
                        };
                    }

                    let parentKind = "machine";

                    if (parentId !== null) {
                        const parent = await EquipmentNode.findOne({
                            _id: parentId,
                            companyId,
                            machineId,
                            archivedAt: null
                        }).session(session);

                        if (!parent) {
                            return {
                                status: 404,
                                body: {
                                    message: "Active equipment parent not found"
                                }
                            };
                        }

                        parentKind = parent.kind;
                    }

                    const allowedChildren = {
                        machine: ["station", "component"],
                        station: ["component"],
                        component: ["subcomponent"],
                        subcomponent: ["subcomponent"]
                    };

                    if (
                        !allowedChildren[parentKind]?.includes(kind)
                    ) {
                        return {
                            status: 400,
                            body: {
                                message:
                                    "Invalid parent and equipment type combination"
                            }
                        };
                    }

                    const normalizedName = name.trim()
                        .normalize("NFKC")
                        .toLowerCase();

                    const duplicate = await EquipmentNode.exists({
                        companyId,
                        machineId,
                        parentId,
                        normalizedName
                    }).session(session);

                    if (duplicate) {
                        return {
                            status: 409,
                            body: {
                                message:
                                    "Equipment with this name already exists under this parent"
                            }
                        };
                    }

                    const [node] = await EquipmentNode.create(
                        [{
                            companyId,
                            machineId,
                            parentId,
                            name: name.trim(),
                            kind,
                            sortOrder
                        }],
                        { session }
                    );

                    return {
                        status: 201,
                        body: node
                    };
                }
            );

            return res.status(result.status).json(result.body);

        } catch (error) {
            if (error.code === 11000) {
                return res.status(409).json({
                    message: "Duplicate equipment name"
                });
            }

            if (error.name === "ValidationError") {
                return res.status(400).json({
                    message: "Equipment validation failed"
                });
            }

            console.error(
                "Equipment creation error:", error.name
            );

            return res.status(500).json({
                message: "Unable to create equipment"
            });
        }
    }
);

module.exports = router;
