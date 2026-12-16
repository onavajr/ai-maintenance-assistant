const express = require("express");
const mongoose = require("mongoose");
const Machine = require("../models/Machine");
const EquipmentNode = require("../models/EquipmentNode");
const requireCompany = require("../middleware/requireCompany");
const requireRole = require("../middleware/requireRole");
const { validateMove } = require("../services/equipmentHierarchy");
const router = express.Router();
const validId = value => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
router.patch("/machines/:machineId/equipment-nodes/:nodeId/classification",
    requireRole("admin"), requireCompany, async (req, res) => {
        const { machineId, nodeId } = req.params;
        const { kind, parentId, name } = req.body || {};
        if (!validId(machineId) || !validId(nodeId) ||
            !["station", "component", "subcomponent"].includes(kind) ||
            !(parentId === null || validId(parentId)) ||
            typeof name !== "string" || !name.trim() || name.trim().length > 100) {
            return res.status(400).json({ message: "Invalid equipment classification" });
        }
        const companyId = req.user.companyId;
        const scope = { companyId, machineId };
        try {
            const result = await mongoose.connection.transaction(async session => {
                const machine = await Machine.findOneAndUpdate(
                    { _id: machineId, companyId, archivedAt: null },
                    { $inc: { __v: 1 } }, { session });
                if (!machine) return { status: 404, message: "Active tool not found" };
                const nodes = await EquipmentNode.find(scope).session(session).lean();
                if (!nodes.some(node => String(node._id) === nodeId)) return { status: 404, message: "Equipment not found" };
                if (!validateMove(nodes, nodeId, kind, parentId)) return { status: 409, message: "Invalid parent, inactive equipment, cycle or incompatible children" };
                const foreignChild = await EquipmentNode.exists({ parentId: nodeId, $or: [{ companyId: { $ne: companyId } }, { machineId: { $ne: machineId } }] }).session(session);
                if (foreignChild) return { status: 409, message: "Invalid existing equipment references" };
                const normalizedName = name.trim().normalize("NFKC").toLowerCase();
                if (nodes.some(node => String(node._id) !== nodeId && String(node.parentId || '') === String(parentId || '') && node.normalizedName === normalizedName)) return { status: 409, message: "Name already exists under this parent" };
                const node = await EquipmentNode.findOne({ ...scope, _id: nodeId }).session(session);
                node.kind = kind;
                node.parentId = parentId;
                node.name = name.trim();
                await node.save({ session });
                return { status: 200, node };
            });
            return res.status(result.status).json(result.node || { message: result.message });
        } catch (error) {
            if (error.code === 11000) return res.status(409).json({ message: "Duplicate equipment name" });
            if (error.name === "ValidationError") return res.status(400).json({ message: "Invalid equipment classification" });
            console.error("Equipment classification error", error.name);
            return res.status(500).json({ message: "Unable to change equipment classification" });
        }
    });
module.exports = router;
