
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

        if (existingMachine.archivedAt) {
            return res.status(409).json({
                message: "Restore this machine before creating a work order."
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
        
const workOrder = await mongoose.connection.transaction(
    async session => {
        const lockedMachine = await Machine.findOneAndUpdate(
            {
                _id: existingMachine._id,
                companyId, archivedAt: null
            },
            { $inc: { __v: 1 } },
            { session }
        ).select("_id");

        if (!lockedMachine) return null;

        const [created] = await WorkOrder.create(
            [{
            companyId,
            machine: existingMachine._id,
            title: title.trim(),
            description: description.trim(),
            priority,
            status: "open",
            assignedTo: technicianId,
            createdBy: req.user.id
            }],
            { session }
        );

        return created;
    }
);

if (!workOrder) {
    return res.status(404).json({
        message: "Machine not found"
    });
}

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



/**
 * UPDATE WORK ORDER STATUS
 *
 * Admins and managers can manage company work orders.
 * Technicians can update work orders assigned to them,
 * or their own work orders while still unassigned.
 */
router.patch("/:id", async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                message: "Invalid work order ID"
            });
        }

        const body = req.body;

        if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body)
        ) {
            return res.status(400).json({
                message: "Invalid update information"
            });
        }

        // Prevent changes to ownership and other protected fields.
        const allowedFields = ["status", "resolution"];

        if (
            Object.keys(body).some(
                field => !allowedFields.includes(field)
            )
        ) {
            return res.status(400).json({
                message: "Unsupported work order update field"
            });
        }

        const nextStatus = body.status;

        if (
            !["in_progress", "on_hold", "completed"]
                .includes(nextStatus)
        ) {
            return res.status(400).json({
                message: "Invalid work order status"
            });
        }

        // Resolution notes are required when completing a job.
        if (nextStatus === "completed") {
            if (
                typeof body.resolution !== "string" ||
                !body.resolution.trim()
            ) {
                return res.status(400).json({
                    message: "Resolution is required for completion"
                });
            }
        } else if (body.resolution !== undefined) {
            return res.status(400).json({
                message: "Resolution can only be set on completion"
            });
        }

        const companyId = req.user.companyId;

        const existing = await WorkOrder.findOne({
            _id: req.params.id,
            companyId
        });

        if (!existing) {
            return res.status(404).json({
                message: "Work order not found"
            });
        }

        const isManager = ["admin", "manager"].includes(
            req.user.role
        );

        const isAssignedTechnician =
            existing.assignedTo &&
            String(existing.assignedTo) === String(req.user.id);

        const isUnassignedCreator =
            !existing.assignedTo &&
            String(existing.createdBy) === String(req.user.id);

        if (
            !isManager &&
            !isAssignedTechnician &&
            !isUnassignedCreator
        ) {
            return res.status(403).json({
                message: "Not authorized to update this work order"
            });
        }

        // Completed work orders are historical records.
        if (existing.status === "completed") {
            return res.status(409).json({
                message: "Completed work orders cannot be changed"
            });
        }

        const transitions = {
            open: ["in_progress", "on_hold", "completed"],
            in_progress: ["on_hold", "completed"],
            on_hold: ["in_progress", "completed"]
        };

        if (!transitions[existing.status]?.includes(nextStatus)) {
            return res.status(409).json({
                message: "Invalid work order status transition"
            });
        }

        const updates = {
            status: nextStatus
        };

        if (nextStatus === "completed") {
            updates.resolution = body.resolution.trim();
            updates.completedAt = new Date();
        }

        // Conditional update prevents two requests based on
        // the same old status from both succeeding.
        const updated = await WorkOrder.findOneAndUpdate(
            {
                _id: existing._id,
                companyId,
                status: existing.status
            },
            { $set: updates },
            {
                returnDocument: "after",
                runValidators: true
            }
        );

        if (!updated) {
            return res.status(409).json({
                message: "Work order changed. Refresh and retry"
            });
        }

        return res.json(updated);

    } catch (error) {
        console.error("Work order update error:", error.message);

        return res.status(500).json({
            message: "Error updating work order"
        });
    }
});


/**
 * GET MACHINE MAINTENANCE HISTORY
 *
 * Returns work orders for one machine
 * belonging to the authenticated company.
 */
router.get("/machine/:machineId", async (req, res) => {
    try {
        const companyId = req.user.companyId;
        const machineId = req.params.machineId;

        // Validate the supplied machine ID.
        if (!mongoose.isValidObjectId(machineId)) {
            return res.status(400).json({
                message: "Invalid machine ID"
            });
        }

        // Verify that the machine belongs to this company.
        const machine = await Machine.findOne({
            _id: machineId,
            companyId
        });

        if (!machine) {
            return res.status(404).json({
                message: "Machine not found"
            });
        }

        // Retrieve only this company's work orders
        // for the verified machine.
        const history = await WorkOrder.find({
            companyId,
            machine: machine._id
        })
            .sort({ createdAt: -1 })
            .populate({
                path: "assignedTo",
                select: "name role",
                match: { companyId }
            });

        return res.status(200).json(history);

    } catch (error) {
        console.error(
            "Machine maintenance history error:",
            error.message
        );

        return res.status(500).json({
            message: "Error retrieving maintenance history"
        });
    }
});

module.exports = router;
