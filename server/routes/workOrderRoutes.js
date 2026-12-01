
const express = require("express");
const mongoose = require("mongoose");

const WorkOrder = require("../models/WorkOrder");
const Machine = require("../models/Machine");
const User = require("../models/User");

const requireCompany = require("../middleware/requireCompany");

const router = express.Router();

// All routes require a verified company.
// Authentication will be applied when we mount this router.
router.use(requireCompany);

// CREATE WORK ORDER
router.post("/", async (req, res) => {
    try {
        const body = req.body || {};

        const {
            machine,
            title,
            description,
            priority = "medium",
            assignedTo
        } = body;

        if (
            !mongoose.isValidObjectId(machine) ||
            typeof title !== "string" ||
            title.trim().length < 3 ||
            typeof description !== "string" ||
            !description.trim()
        ) {
            return res.status(400).json({
                message: "Valid machine, title and description are required"
            });
        }

        const allowedPriorities = [
            "low",
            "medium",
            "high",
            "critical"
        ];

        if (!allowedPriorities.includes(priority)) {
            return res.status(400).json({
                message: "Invalid work order priority"
            });
        }

        const companyId = req.user.companyId;

        // Verify that the machine belongs to this company.
        const existingMachine = await Machine.findOne({
            _id: machine,
            companyId
        });

        if (!existingMachine) {
            return res.status(404).json({
                message: "Machine not found"
            });
        }

        let technicianId = null;

        if (assignedTo != null) {
            // Only managers and administrators may assign technicians.
            if (!["admin", "manager"].includes(req.user.role)) {
                return res.status(403).json({
                    message: "Only managers and administrators can assign work orders"
                });
            }

            if (!mongoose.isValidObjectId(assignedTo)) {
                return res.status(400).json({
                    message: "Invalid technician ID"
                });
            }

            const technician = await User.findOne({
                _id: assignedTo,
                companyId,
                isActive: true
            });

            if (!technician) {
                return res.status(404).json({
                    message: "Assigned employee not found"
                });
            }

            technicianId = technician._id;
        }

        // Ownership, creator and initial status are server-controlled.
        const workOrder = await WorkOrder.create({
            companyId,
            machine: existingMachine._id,
            title: title.trim(),
            description: description.trim(),
            priority,
            status: "open",
            assignedTo: technicianId,
            createdBy: req.user.id
        });

        return res.status(201).json(workOrder);

    } catch (error) {
        console.error("Work order creation error:", error.message);

        return res.status(500).json({
            message: "Error creating work order"
        });
    }
});

// LIST WORK ORDERS
router.get("/", async (req, res) => {
    try {
        const workOrders = await WorkOrder.find({
            companyId: req.user.companyId
        }).sort({ createdAt: -1 });

        return res.json(workOrders);

    } catch (error) {
        console.error("Work order listing error:", error.message);

        return res.status(500).json({
            message: "Error retrieving work orders"
        });
    }
});

// VIEW ONE WORK ORDER
router.get("/:id", async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                message: "Invalid work order ID"
            });
        }

        const workOrder = await WorkOrder.findOne({
            _id: req.params.id,
            companyId: req.user.companyId
        });

        if (!workOrder) {
            return res.status(404).json({
                message: "Work order not found"
            });
        }

        return res.json(workOrder);

    } catch (error) {
        console.error("Work order lookup error:", error.message);

        return res.status(500).json({
            message: "Error retrieving work order"
        });
    }
});

module.exports = router;
