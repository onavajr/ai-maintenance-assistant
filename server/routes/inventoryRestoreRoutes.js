const express = require("express");
const mongoose = require("mongoose");
const Part = require("../models/Part");
const Supplier = require("../models/Supplier");
const requireCompany = require("../middleware/requireCompany");
const requireRole = require("../middleware/requireRole");
const router = express.Router();
for (const [resource, Model] of [["parts", Part], ["suppliers", Supplier]]) {
    router.patch(`/${resource}/:id/restore`, requireRole("admin"), requireCompany, async (req, res) => {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid record ID" });
        try {
            const record = await Model.findOneAndUpdate({ _id: req.params.id, companyId: req.user.companyId, active: false },
                { $set: { active: true } }, { returnDocument: "after", runValidators: true });
            if (!record) return res.status(404).json({ message: "Archived record not found" });
            return res.json(record);
        } catch (error) {
            console.error("Inventory restore error", error.name);
            return res.status(500).json({ message: "Unable to restore record" });
        }
    });
}
module.exports = router;
