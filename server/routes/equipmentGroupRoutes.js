const express = require("express");
const mongoose = require("mongoose");
const EquipmentGroup = require("../models/EquipmentGroup");
const Machine = require("../models/Machine");
const ArchiveWorkOrder = require("../models/WorkOrder");
const withEquipmentGroup = require("../services/withEquipmentGroup");
const requireCompany = require("../middleware/requireCompany");
const requireRole = require("../middleware/requireRole");

const router = express.Router();
const canManage = (user) => ["admin", "manager"].includes(user.role);
const normalize = (name) => name.trim().replace(/\s+/g, " ").toLowerCase();

router.get("/equipment-groups", requireCompany, async (req, res) => {
    try {
        const groups = await EquipmentGroup.find({
            companyId: req.user.companyId
        }).sort({ name: 1, _id: 1 });

        return res.json({
            groups,
            canManage: canManage(req.user),
            canDeleteMachines: req.user.role === "admin"
        });
    } catch (err) {
        console.error("Equipment group list error:", err.message);
        return res.status(500).json({ message: "Unable to list equipment areas" });
    }
});

router.post(
    "/equipment-groups",
    requireRole("admin", "manager"),
    requireCompany,
    async (req, res) => {
        try {
            const { name, kind = "area", parentId = null } = req.body || {};
            if (typeof name !== "string" ||
                !name.trim() || name.trim().length > 100) {
                return res.status(400).json({ message: "Area name must be 1–100 characters" });
            }
            if (!["line", "cage", "area"].includes(kind)) {
                return res.status(400).json({ message: "Invalid area type" });
            }
            if (parentId !== null && !mongoose.isValidObjectId(parentId)) {
                return res.status(400).json({ message: "Invalid parent area" });
            }
            if (parentId) {
                const parent = await EquipmentGroup.exists({
                    _id: parentId, companyId: req.user.companyId
                });
                if (!parent) {
                    return res.status(404).json({ message: "Parent area not found" });
                }
            }
            const count = await EquipmentGroup.countDocuments({ companyId: req.user.companyId });
            if (count >= 500) {
                return res.status(409).json({ message: "Maximum of 500 areas reached" });
            }
            const normalizedName = normalize(name);
            const duplicate = await EquipmentGroup.exists({
                companyId: req.user.companyId,
                parentId,
                normalizedName
            });
            if (duplicate) {
                return res.status(409).json({ message: "An area with this name already exists here" });
            }
            let equipmentWriteResult;
            try {
                equipmentWriteResult = await withEquipmentGroup(
                    req.user.companyId,
                    parentId,
                    async session => {
                        const payload = {
                companyId: req.user.companyId,
                name: name.trim().replace(/\s+/g, " "),
                normalizedName,
                kind,
                parentId
            };
                        if (!session) return EquipmentGroup.create(payload);
                        const [created] = await EquipmentGroup.create([payload], { session });
                        return created;
                    }
                );
            } catch (err) {
                if (err.code === 11000) {
                    return res.status(409).json({ message: "Name already exists" });
                }
                console.error("Equipment creation error:", err.message);
                return res.status(500).json({ message: "Unable to create equipment" });
            }
            if (equipmentWriteResult.groupMissing) {
                return res.status(404).json({ message: "Equipment area not found" });
            }
            const group = equipmentWriteResult.value;
            return res.status(201).json(group);
        } catch (err) {
            if (err.code === 11000) {
                return res.status(409).json({ message: "An area with this name already exists here" });
            }
            console.error("Equipment group create error:", err.message);
            return res.status(500).json({ message: "Unable to create equipment area" });
        }
    }
);

// Moving a machine changes only its area assignment. Its ID and work-order
// references remain exactly the same. No machine or work order is deleted.
router.patch(
    "/machines/:id/group",
    requireRole("admin", "manager"),
    requireCompany,
    async (req, res) => {
        try {
            if (!mongoose.isValidObjectId(req.params.id)) {
                return res.status(400).json({ message: "Invalid machine ID" });
            }
            if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, "groupId")) {
                return res.status(400).json({ message: "groupId is required" });
            }
            const { groupId } = req.body;
            if (groupId !== null && !mongoose.isValidObjectId(groupId)) {
                return res.status(400).json({ message: "Invalid area ID" });
            }
            if (groupId !== null) {
                const ownGroup = await EquipmentGroup.exists({
                    _id: groupId,
                    companyId: req.user.companyId
                });
                if (!ownGroup) {
                    return res.status(404).json({ message: "Area not found" });
                }
            }
            const equipmentWriteResult = await withEquipmentGroup(
                req.user.companyId,
                groupId,
                session => Machine.findOneAndUpdate(
                    { _id: req.params.id, companyId: req.user.companyId },
                    { $set: { groupId } },
                    { returnDocument: "after", runValidators: true, session }
                )
            );

            if (equipmentWriteResult.groupMissing) {
                return res.status(404).json({ message: "Area not found" });
            }

            const machine = equipmentWriteResult.value;
            if (!machine) {
                return res.status(404).json({ message: "Machine not found" });
            }
            return res.json(machine);
        } catch (err) {
            console.error("Machine area update error:", err.message);
            return res.status(500).json({ message: "Unable to assign machine area" });
        }
    }
);


router.patch(
    "/equipment-groups/:id/name",
    requireRole("admin", "manager"),
    requireCompany,
    async (req, res) => {
        try {
            const { name } = req.body || {};
            const id = req.params.id;
            const companyId = req.user.companyId;

            if (!mongoose.isValidObjectId(id)) {
                return res.status(400).json({ message: "Invalid area ID" });
            }

            if (typeof name !== "string" ||
                !name.trim() || name.trim().length > 100) {
                return res.status(400).json({
                    message: "Name must be 1–100 characters"
                });
            }

            const cleanName = name.trim().replace(/\s+/g, " ");
            const normalizedName = normalize(cleanName);

            const group = await EquipmentGroup.findOne({
                _id: id, companyId
            });

            if (!group) {
                return res.status(404).json({ message: "Area not found" });
            }

            const duplicate = await EquipmentGroup.exists({
                _id: { $ne: group._id },
                companyId,
                parentId: group.parentId,
                normalizedName
            });

            if (duplicate) {
                return res.status(409).json({
                    message: "An area with this name already exists here"
                });
            }

            const updated = await EquipmentGroup.findOneAndUpdate(
                { _id: id, companyId, parentId: group.parentId },
                { $set: { name: cleanName, normalizedName } },
                { returnDocument: "after", runValidators: true }
            );

            if (!updated) {
                return res.status(404).json({ message: "Area not found or changed" });
            }

            return res.json(updated);

        } catch (err) {
            if (err.code === 11000) {
                return res.status(409).json({ message: "Name already exists" });
            }

            console.error("Area rename error:", err.message);

            return res.status(500).json({
                message: "Unable to rename area"
            });
        }
    }
);

router.delete(
    "/equipment-groups/:id",
    requireRole("admin"),
    requireCompany,
    async (req, res) => {
        const id = req.params.id;
        const companyId = req.user.companyId;
        const mode = req.body?.mode ?? "empty";
        const destinationId = req.body?.destinationId ?? null;

        function fail(status, message) {
            const error = new Error(message);
            error.areaStatus = status;
            throw error;
        }

        try {
            if (!mongoose.isValidObjectId(id)) {
                fail(400, "Invalid area ID");
            }

            if (!["empty", "detach", "move"].includes(mode)) {
                fail(400, "Invalid deletion option");
            }

            if (mode === "move" && (
                typeof destinationId !== "string" ||
                !mongoose.isValidObjectId(destinationId)
            )) {
                fail(400, "Select a valid destination area");
            }

            if (mode !== "move" && destinationId !== null) {
                fail(400, "Unexpected destination area");
            }

            // Relocation requires the existing unique-name index.

            if (mode !== "empty") {
                const indexes = await EquipmentGroup.collection.indexes();

                const uniqueIndex = indexes.some(index =>
                    index.unique === true &&
                    !index.sparse &&
                    !index.partialFilterExpression &&
                    Object.keys(index.key).length === 3 &&
                    index.key.companyId === 1 &&
                    index.key.parentId === 1 &&
                    index.key.normalizedName === 1
                );

                if (!uniqueIndex) {
                    fail(503,
                        "Equipment uniqueness index is unavailable. Relocation was cancelled."
                    );
                }
            }

            const result = await mongoose.connection.transaction(
                async session => {
                    // Lock the source area against concurrent assignments.

                    const source = await EquipmentGroup.findOneAndUpdate(
                        { _id: id, companyId },
                        { $inc: { __v: 1 } },
                        { session }
                    );

                    if (!source) {
                        fail(404, "Equipment area not found");
                    }

                    // Reject invalid cross-company references.

                    const foreignChild = await EquipmentGroup.exists({
                        parentId: source._id,
                        companyId: { $ne: companyId }
                    }).session(session);

                    const foreignMachine = await Machine.exists({
                        groupId: source._id,
                        companyId: { $ne: companyId }
                    }).session(session);

                    if (foreignChild || foreignMachine) {
                        fail(409, "Invalid equipment references. No changes were made.");
                    }

                    const childFilter = {
                        companyId,
                        parentId: source._id
                    };

                    const machineFilter = {
                        companyId,
                        groupId: source._id
                    };

                    const childCount = await EquipmentGroup
                        .countDocuments(childFilter)
                        .session(session);

                    const machineCount = await Machine
                        .countDocuments(machineFilter)
                        .session(session);

                    if (
                        mode === "empty" &&
                        (childCount > 0 || machineCount > 0)
                    ) {
                        fail(409, "This area is not empty. Choose a relocation option.");
                    }

                    let destination = null;

                    if (mode === "move") {
                        // Validate and lock the destination's ancestry.
                        // Never move contents into their own branch.

                        const visited = new Set();
                        let currentId = destinationId;

                        while (currentId) {
                            const key = String(currentId);

                            if (
                                key === String(source._id) ||
                                visited.has(key)
                            ) {
                                fail(409, "Cannot move contents into this area's own branch.");
                            }

                            visited.add(key);

                            const current = await EquipmentGroup.findOneAndUpdate(
                                { _id: currentId, companyId },
                                { $inc: { __v: 1 } },
                                { session }
                            );

                            if (!current) {
                                fail(404, "Destination or parent area not found");
                            }

                            if (!destination) {
                                destination = current._id;
                            }

                            currentId = current.parentId;
                        }
                    }

                    let movedMachines = 0;
                    let movedAreas = 0;

                    if (mode !== "empty") {
                        // Preserve every child area and its descendants.

                        const children = await EquipmentGroup.updateMany(
                            childFilter,
                            {
                                $set: { parentId: destination },
                                $inc: { __v: 1 }
                            },
                            { session, runValidators: true }
                        );

                        movedAreas = children.modifiedCount;

                        // Change only directly assigned machine locations.

                        const machines = await Machine.updateMany(
                            machineFilter,
                            { $set: { groupId: destination } },
                            { session, runValidators: true }
                        );

                        movedMachines = machines.modifiedCount;
                    }

                    // Remove the source only after successful relocation.

                    const deleted = await EquipmentGroup.deleteOne(
                        { _id: source._id, companyId },
                        { session }
                    );

                    if (deleted.deletedCount !== 1) {
                        fail(409, "Area changed during deletion. Try again.");
                    }

                    return {
                        id: source._id,
                        movedMachines,
                        movedAreas
                    };
                }
            );

            return res.json({
                message: "Equipment area deleted",
                ...result
            });

        } catch (err) {
            if (err.areaStatus) {
                return res.status(err.areaStatus).json({
                    message: err.message
                });
            }

            if (err.code === 11000) {
                return res.status(409).json({
                    message: "The destination contains a conflicting area name. Relocation was cancelled."
                });
            }

            console.error("Area relocation error:", err.message);

            return res.status(500).json({
                message: "Unable to complete area deletion. Refresh and verify the equipment tree before retrying."
            });
        }
    }
);


router.patch(
    "/machines/:id/archive",
    requireRole("admin"),
    requireCompany,
    async (req, res) => {
        const id = req.params.id;
        const companyId = req.user.companyId;
        const archived = req.body?.archived;

        if (!mongoose.isValidObjectId(id)) {
            return res.status(400).json({
                message: "Invalid machine ID"
            });
        }

        if (typeof archived !== "boolean") {
            return res.status(400).json({
                message: "archived must be true or false"
            });
        }

        try {
            const machine = await mongoose.connection.transaction(
                async session => {
                    // Lock the machine against new work-order creation.

                    const updated = await Machine.findOneAndUpdate(
                        { _id: id, companyId },
                        {
                            $set: {
                                archivedAt: archived ? new Date() : null
                            },
                            $inc: { __v: 1 }
                        },
                        {
                            session,
                            returnDocument: "after",
                            runValidators: true
                        }
                    );

                    if (!updated) return null;

                    if (archived) {
                        const unfinished = await ArchiveWorkOrder.exists({
                            machine: updated._id,
                            status: { $ne: "completed" }
                        }).session(session);

                        if (unfinished) {
                            const error = new Error(
                                "Complete all unfinished work orders before archiving this machine."
                            );

                            error.code = "MACHINE_HAS_ACTIVE_ORDERS";
                            throw error;
                        }
                    }

                    return updated;
                }
            );

            if (!machine) {
                return res.status(404).json({
                    message: "Machine not found"
                });
            }

            return res.json({
                message: archived
                    ? "Machine archived successfully"
                    : "Machine restored successfully",
                machine
            });

        } catch (err) {
            if (err.code === "MACHINE_HAS_ACTIVE_ORDERS") {
                return res.status(409).json({
                    message: err.message
                });
            }

            console.error("Machine archive error:", err.message);

            return res.status(500).json({
                message: "Unable to update machine archive status"
            });
        }
    }
);

module.exports = router;
