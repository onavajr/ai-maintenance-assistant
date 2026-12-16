const express = require("express");
const User = require("../models/User");
const requireCompany = require("../middleware/requireCompany");
const requireRole = require("../middleware/requireRole");
const router = express.Router();
router.get("/session", requireCompany, (req, res) => res.json({ id: req.user.id, role: req.user.role }));
router.get("/employees/assignable", requireCompany, requireRole("admin", "manager"), async (req, res) => {
    try {
        const employees = await User.find({ companyId: req.user.companyId, isActive: true }).select("name role").sort({ name: 1, _id: 1 }).lean();
        return res.json(employees);
    } catch (error) {
        console.error("Employee directory error", error.name);
        return res.status(500).json({ message: "Unable to load employees" });
    }
});
module.exports = router;
