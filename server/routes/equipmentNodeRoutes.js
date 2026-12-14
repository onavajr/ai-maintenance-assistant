const express = require("express");
const mongoose = require("mongoose");

const EquipmentNode = require("../models/EquipmentNode");
const Machine = require("../models/Machine");
const WorkOrder = require("../models/WorkOrder");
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
                    ["admin", "manager"].includes(req.user.role),
                canDelete: req.user.role === "admin"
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

                        if (!(await ancestorsAreActive(
                            { companyId, machineId },
                            parentId,
                            session
                        ))) {
                            return {
                                status: 409,
                                body: {
                                    message: "Equipment has an inactive ancestor"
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



// Check all ancestor equipment.

async function ancestorsAreActive(scope, parentId, session) {
    const visited = new Set();
    let current = parentId;

    while (current) {
        const id = String(current);

        if (visited.has(id)) return false;
        visited.add(id);

        const parent = await EquipmentNode.findOne({
            ...scope,
            _id: current,
            archivedAt: null
        }).select("parentId").session(session).lean();

        if (!parent) return false;

        current = parent.parentId;
    }

    return true;
}

// EDIT, ARCHIVE, RESTORE AND DELETE

async function mutateEquipmentNode(req, res) {
    try {
        const deleting = req.method === "DELETE";
        const companyId = req.user.companyId;
        const { machineId, nodeId } = req.params;

        const allowed = deleting
            ? req.user.role === "admin"
            : ["admin", "manager"].includes(req.user.role);

        if (!allowed) {
            return res.status(403).json({
                message: "Equipment management permission required"
            });
        }

        if (!validId(machineId) || !validId(nodeId)) {
            return res.status(400).json({
                message: "Invalid equipment ID"
            });
        }

        const body = req.body;
        let renaming = false;

        if (!deleting) {
            if (
                !body ||
                typeof body !== "object" ||
                Array.isArray(body) ||
                Object.keys(body).length !== 1
            ) {
                return res.status(400).json({
                    message: "Invalid equipment change"
                });
            }

            renaming = Object.prototype.hasOwnProperty.call(
                body, "name"
            );

            if (renaming) {
                if (
                    typeof body.name !== "string" ||
                    !body.name.trim() ||
                    body.name.trim().length > 100
                ) {
                    return res.status(400).json({
                        message: "Enter a name of 1–100 characters"
                    });
                }
            } else if (
                typeof body.archived !== "boolean"
            ) {
                return res.status(400).json({
                    message: "Unsupported equipment change"
                });
            }
        }

        function result(status, message) {
            return { status, body: { message } };
        }

        const outcome = await mongoose.connection.transaction(
            async session => {

                // Lock the machine to prevent conflicting operations.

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
                    return result(404, "Active machine not found");
                }

                const scope = { companyId, machineId };

                const node = await EquipmentNode.findOne({
                    ...scope,
                    _id: nodeId
                }).session(session);

                if (!node) {
                    return result(404, "Equipment not found");
                }

                // PERMANENT DELETE

                if (deleting) {
                    const children = await EquipmentNode.exists({
                        parentId: node._id
                    }).session(session);

                    if (children) {
                        return result(
                            409,
                            "Cannot delete equipment containing children."
                        );
                    }

                    const history = await WorkOrder.exists({
                        machine: machine._id
                    }).session(session);

                    if (history) {
                        return result(
                            409,
                            "Machine has maintenance history. Archive equipment instead."
                        );
                    }

                    await EquipmentNode.deleteOne({
                        ...scope,
                        _id: node._id
                    }).session(session);

                    return result(200, "Equipment deleted");
                }

                if (!(await ancestorsAreActive(
                    scope, node.parentId, session
                ))) {
                    return result(
                        409,
                        "Restore parent equipment first."
                    );
                }

                // EDIT EQUIPMENT NAME

                if (renaming) {
                    if (node.archivedAt) {
                        return result(
                            409,
                            "Restore equipment before editing."
                        );
                    }

                    const name = body.name.trim();

                    const normalizedName = name
                        .normalize("NFKC")
                        .toLowerCase();

                    const duplicate = await EquipmentNode.exists({
                        ...scope,
                        parentId: node.parentId,
                        normalizedName,
                        _id: { $ne: node._id }
                    }).session(session);

                    if (duplicate) {
                        return result(
                            409,
                            "Equipment name already exists."
                        );
                    }

                    node.name = name;
                    await node.save({ session });

                    return { status: 200, body: node };
                }

                // ARCHIVE OR RESTORE

                if (Boolean(node.archivedAt) !== body.archived) {
                    node.archivedAt = body.archived
                        ? new Date()
                        : null;

                    await node.save({ session });
                }

                return { status: 200, body: node };
            }
        );

        return res.status(outcome.status).json(outcome.body);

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

        console.error("Equipment update error:", error.name);

        return res.status(500).json({
            message: "Unable to update equipment"
        });
    }
}

router.patch(
    "/machines/:machineId/equipment-nodes/:nodeId",
    requireCompany,
    mutateEquipmentNode
);

router.delete(
    "/machines/:machineId/equipment-nodes/:nodeId",
    requireCompany,
    mutateEquipmentNode
);

module.exports = router;
