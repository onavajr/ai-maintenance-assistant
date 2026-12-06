const express = require("express");
const mongoose = require("mongoose");
const EquipmentGroup = require("../models/EquipmentGroup");
const Machine = require("../models/Machine");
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

        return res.json({ groups, canManage: canManage(req.user) });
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
            const group = await EquipmentGroup.create({
                companyId: req.user.companyId,
                name: name.trim().replace(/\s+/g, " "),
                normalizedName,
                kind,
                parentId
            });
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
            const machine = await Machine.findOneAndUpdate(
                { _id: req.params.id, companyId: req.user.companyId },
                { $set: { groupId } },
                { returnDocument: "after", runValidators: true }
            );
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

module.exports = router;
