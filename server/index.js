require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const Machine = require('./models/Machine');
const WorkOrder = require('./models/WorkOrder');

const createMachineSearchLimiters =
    require('./middleware/machineSearchRateLimit');

const {
    userLimiter: machineSearchUserLimiter,
    companyLimiter: machineSearchCompanyLimiter
} = createMachineSearchLimiters();

const MACHINE_SEARCH_TIMEOUT_MS = 5000;
const {
    MAX_MACHINE_CURSOR_LENGTH,
    MACHINE_NAME_ERROR,
    isValidMachineName,
    isValidMachineCursorEncoding,
    decodeMachineCursor
} = require('./services/machineSearchValidation');
const EquipmentGroup = require('./models/EquipmentGroup');
const withEquipmentGroup = require('./services/withEquipmentGroup');
const Part = require('./models/Part');
const InventoryTransaction = require('./models/InventoryTransaction');
const InventoryBalance = require('./models/InventoryBalance');
const Supplier = require('./models/Supplier');
const SupplierPart = require('./models/SupplierPart');
const SupplierPriceHistory = require("./models/SupplierPriceHistory");
const authRoutes = require("./routes/authRoutes");
const createRegistrationRouter = require("./routes/registrationRoutes");
const { prepareRegistration } = require("./services/registrationReadiness");
const requireAuth = require("./middleware/requireAuth");
const requireRole = require("./middleware/requireRole");
const requireCompany = require("./middleware/requireCompany");
const workOrderRoutes = require("./routes/workOrderRoutes");
const equipmentGroupRoutes = require("./routes/equipmentGroupRoutes");
const equipmentNodeRoutes = require("./routes/equipmentNodeRoutes");
const EquipmentNode = require("./models/EquipmentNode");


const { productionConfig, proxyHops } = require("./services/deploymentConfig");
const app = express();
app.set("trust proxy", proxyHops());
app.disable('x-powered-by');
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (process.env.NODE_ENV === 'production') {
        // The platform terminates HTTPS. Protect the application without exposing errors from drivers.
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
        res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
        const originalJson = res.json.bind(res);
        res.json = body => {
            if (res.statusCode >= 500 && body && typeof body === 'object' && !Array.isArray(body) && ('error' in body || 'stack' in body)) {
                return originalJson({ message: 'The request could not be completed. Please try again or contact your administrator.' });
            }
            return originalJson(body);
        };
    }

    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
});
app.get('/healthz', (req, res) => {
    const ready = mongoose.connection.readyState === 1;
    return res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' });
});
// Only authenticated chat requests can use the larger photo payload.
const chatJson = express.json({ limit: '900kb', inflate: false });
app.post('/api/chat', requireAuth, (req, res, next) => {
    chatJson(req, res, err => {
        if (err) return res.status(err.status === 413 ? 413 : 400).json({ message: 'Invalid or oversized chat request.' });
        next();
    });
});
app.use(express.json());
app.use("/api/auth/registration", createRegistrationRouter());
app.use("/api/auth", authRoutes);
app.use("/api", requireAuth);
app.use("/api/work-orders", workOrderRoutes);
app.use("/api", equipmentGroupRoutes);
app.use("/api", equipmentNodeRoutes);
app.use("/api", require("./routes/equipmentClassificationRoutes"));
app.use("/api", require("./routes/companyDirectoryRoutes"));
app.use("/api", require("./routes/inventoryRestoreRoutes"));
app.use("/api", require("./routes/companyAdminRoutes"));
app.use("/api", require("./routes/assistantRoutes"));

app.get('/', (req, res, next) => {
    if (process.env.MA_SERVE_CLIENT === 'true') return next();
    res.send("AI assistance backend running");
})


app.get("/api/machines", requireCompany, async(req, res) => {
    try {
        const machines = await Machine.find({
            companyId: req.user.companyId
        });

        res.json(machines);
    } catch (err) {
        res.status(500).json({ message: "Error retrieving machines", error: err.message });
    }
});



app.post("/api/machines", requireRole("admin", "manager"), requireCompany, async(req, res) => {

    try {
        if (!isValidMachineName(req.body?.name)) {
            return res.status(400).json({
                message: MACHINE_NAME_ERROR
            });
        }

    // Optional group selected when creating a new machine. Verify ownership.
    const groupId = req.body.groupId ?? null;
    if (groupId !== null) {
        if (typeof groupId !== "string" || !mongoose.isValidObjectId(groupId)) {
            return res.status(400).json({ message: "Invalid area ID" });
        }
        const ownGroup = await EquipmentGroup.exists({
            _id: groupId, companyId: req.user.companyId
        });
        if (!ownGroup) {
            return res.status(404).json({ message: "Area not found" });
        }
    }

    let equipmentWriteResult;
    try {
        equipmentWriteResult = await withEquipmentGroup(
            req.user.companyId,
            groupId,
            async session => {
                const payload = {
        name: req.body.name,
        companyId: req.user.companyId,
        groupId
    };
                if (!session) return Machine.create(payload);
                const [created] = await Machine.create([payload], { session });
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
    const newMachine = equipmentWriteResult.value;

        res.status(201).json(newMachine);
    } catch (err) {
        res.status(500).json({
        message: "Error creating machine",
        error: err.message
        });
    }
});


// Paginated company-scoped machine search for large equipment lists.
// This endpoint is additive: existing GET /api/machines remains unchanged.
// Indexed NAME-PREFIX search (case-insensitive); exact MongoDB ID also supported.
app.get(
    "/api/machines/search",
    requireCompany,
    machineSearchUserLimiter,
    machineSearchCompanyLimiter,
    async (req, res) => {
    try {
        const q = req.query.q ?? '';
        const rawLimit = req.query.limit ?? '25';
        const rawCursor = req.query.cursor;

        if (typeof q !== 'string' || q.trim().length > 80) {
            return res.status(400).json({ message: 'Search must be 80 characters or fewer' });
        }
        if (typeof rawLimit !== 'string' || !/^\d{1,2}$/.test(rawLimit) ||
            Number(rawLimit) < 1 || Number(rawLimit) > 50) {
            return res.status(400).json({ message: 'Limit must be from 1 to 50' });
        }
        if (
            rawCursor !== undefined &&
            !isValidMachineCursorEncoding(rawCursor)
        ) {
            return res.status(400).json({ message: 'Invalid search cursor' });
        }

        const term = q.trim();
        const limit = Number(rawLimit);
        const companyId = req.user.companyId;

        // Search by complete MongoDB machine ID, restricted to this company.
        if (mongoose.isValidObjectId(term) && /^[a-f0-9]{24}$/i.test(term)) {
            if (rawCursor) return res.status(400).json({ message: 'Invalid search cursor' });
            const machine = await Machine.findOne({ _id: term, companyId, archivedAt: null })
                .select('_id name groupId')
                .maxTimeMS(MACHINE_SEARCH_TIMEOUT_MS)
                .lean();
            return res.json({ items: machine ? [machine] : [], hasMore: false, nextCursor: null });
        }

        const filters = [{ companyId, archivedAt: null }];
        if (term) {
            // Case-insensitive range using the matching collation index.
            // Unlike /regex/i, this can use the name index for prefix lookup.
            filters.push({ name: { $gte: term, $lt: term + '\uffff' } });
        }

        if (rawCursor) {
            const cursor = decodeMachineCursor(
                rawCursor,
                term
            );

            if (!cursor) {
                return res.status(400).json({
                    message: 'Invalid search cursor'
                });
            }

            filters.push({
                $or: [
                    { name: { $gt: cursor.name } },
                    { name: cursor.name, _id: { $gt: new mongoose.Types.ObjectId(cursor.id) } }
                ]
            });
        }

        const matches = await Machine.find({ $and: filters })
            .select('_id name groupId')
            .collation({ locale: 'en', strength: 2 })
            .sort({ name: 1, _id: 1 })
            .limit(limit + 1)
            .maxTimeMS(MACHINE_SEARCH_TIMEOUT_MS)
            .lean();

        const hasMore = matches.length > limit;
        const items = matches.slice(0, limit);
        const last = items[items.length - 1];
        const nextCursor = hasMore && last
            ? Buffer.from(JSON.stringify({
                v: 1, q: term, name: last.name, id: String(last._id)
              })).toString('base64url')
            : null;

        if (
            nextCursor &&
            nextCursor.length > MAX_MACHINE_CURSOR_LENGTH
        ) {
            return res.status(409).json({
                message:
                    'A legacy machine name exceeds the pagination limit. Contact an administrator.'
            });
        }

        res.json({ items, hasMore, nextCursor });
    } catch (err) {
        if (err?.code === 50) {
            res.set('Retry-After', '2');

            return res.status(503).json({
                message: 'Machine search timed out. Please try again.'
            });
        }

        return res.status(500).json({
            message: 'Error searching machines'
        });
    }
});


app.get("/api/machines/count", requireCompany, async (req, res) => {

    try {

    const count = await Machine.countDocuments({
        companyId: req.user.companyId
    });

        res.json({ count });
    } catch (err) {
        res.status(500).json({
            message: "Error counting machines",
            error: err.message
        });
    }
});



app.get("/api/machines/:id", requireCompany, async (req, res) => {

    try {

        const machine = await Machine.findOne({
            _id: req.params.id,
            companyId: req.user.companyId
        });


        if (!machine) {
            return res.status(404).json({ message:
                "Machine not found"
            });
        }

        res.json(machine);

    } catch (err) {
        res.status(500).json({ message:
            "Error retrieving machine", error: err.message
        });
    }
});




app.delete("/api/machines/:id",
    requireRole("admin"),
    requireCompany,
    async (req, res) => {

    const machineId = req.params.id;
    const companyId = req.user.companyId;

    if (!mongoose.isValidObjectId(machineId)) {
        return res.status(400).json({
            message: "Invalid machine ID"
        });
    }

    try {
        const machine = await mongoose.connection.transaction(
            async session => {

                const deleted = await Machine.findOneAndDelete(
                    { _id: machineId, companyId },
                    { session }
                );

                if (!deleted) return null;

                const hasHistory = await WorkOrder.exists({
                    machine: deleted._id
                }).session(session);

                if (hasHistory) {
                    const error = new Error(
                        "Machine has maintenance history"
                    );

                    error.code = "MACHINE_HAS_HISTORY";
                    throw error;
                }

                const hasEquipmentNodes = await EquipmentNode.exists({
                    companyId,
                    machineId: deleted._id
                }).session(session);

                if (hasEquipmentNodes) {
                    const error = new Error(
                        "Machine contains equipment nodes"
                    );

                    error.code = "MACHINE_HAS_EQUIPMENT";
                    throw error;
                }

                return deleted;
            }
        );

        if (!machine) {
            return res.status(404).json({
                message: "Machine not found"
            });
        }

        return res.json(machine);

    } catch (err) {
        if (err.code === "MACHINE_HAS_HISTORY") {
            return res.status(409).json({
                message:
                    "Cannot delete a machine with existing work orders."
            });
        }

        if (err.code === "MACHINE_HAS_EQUIPMENT") {
            return res.status(409).json({
                message:
                    "Cannot delete a machine containing stations or components. Archive the machine instead."
            });
        }

        return res.status(500).json({
            message: "Error deleting machine"
        });
    }
});

app.patch("/api/machines/:id", requireRole("admin", "manager"), requireCompany, async (req, res) => {
    if (
        Object.prototype.hasOwnProperty.call(
            req.body ?? {},
            'name'
        ) &&
        !isValidMachineName(req.body.name)
    ) {
        return res.status(400).json({
            message: MACHINE_NAME_ERROR
        });
    }


    try {

        const machine = await Machine.findOneAndUpdate(
            {
                _id: req.params.id,
                companyId: req.user.companyId
            },
            {
                name: req.body.name
            },
            {
                returnDocument: "after"
            }
        );


        if (!machine) {
            return res.status(404).json({
                message: "Machine not found"
            });
        }

        res.json(machine);

    } catch (err) {
        res.status(500).json({
            message: "Error updating machine",
            error: err.message
        });
    }
});

app.post("/api/parts", requireRole("admin", "manager"), requireCompany, async (req, res) => {
    try {
        if(
            !req.body.partNumber ||
            !req.body.name ||
            !req.body.manufacturer ||
            !req.body.category ||
            !req.body.unitOfMeasure
        ){
            return res.status(400).json({
                message: "Required parts information is missing"
            });
        }

        const newPart = await Part.create({
            companyId: req.user.companyId,
            partNumber: req.body.partNumber,
            name: req.body.name,
            manufacturer: req.body.manufacturer,
            category: req.body.category,
            description: req.body.description,
            unitOfMeasure: req.body.unitOfMeasure,
            minimumStock: req.body.minimumStock,
            reorderPoint: req.body.reorderPoint,
            lastPurchasePrice: req.body.lastPurchasePrice,
            averageCost: req.body.averageCost
        });

          res.status(201).json(newPart);

    } catch (err) {
        res.status(500).json({
            message: "Error creating part",
            error: err.message
        });
    }
});


app.get("/api/parts", requireCompany, async (req, res) => {

    try {
        const parts = await Part.find({
            companyId: req.user.companyId
        });

        res.json(parts);

    } catch (err) {
        res.status(500).json({
            message: "Error retrieving parts",
            error: err.message
        });
    }
});


app.get("/api/parts/:id", requireCompany, async (req, res) => {

    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)){
            return res.status(400).json({
                message: "Invalid part ID, please enter the correct ID"
            });
        }

        const part = await Part.findOne({
            _id: req.params.id,
            companyId: req.user.companyId
        });

        if (!part) {
            return res.status(404).json({
                message: "Part not found"
            });
        }

        res.json(part);

    } catch (err) {
        res.status(500).json({
            message: "Error retrieving part",
            error: err.message
        });
    }
});


app.patch("/api/parts/:id", requireRole("admin", "manager"), requireCompany, async (req, res) => {

    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)){
            return res.status(400).json({
                message: "Invalid part ID, please enter the correct ID"
            });
        }

        const allowedFields = [
            "partNumber", "name", "manufacturer",
            "category", "description", "unitOfMeasure",
            "minimumStock", "reorderPoint",
            "lastPurchasePrice", "averageCost"
        ];

        const updates = {};

        for (const field of allowedFields) {
            if (Object.hasOwn(req.body || {}, field)) {
                updates[field] = req.body[field];
            }
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                message: "No valid update fields provided"
            });
        }

        const part = await Part.findOneAndUpdate(
            {
                _id: req.params.id,
                companyId: req.user.companyId
            },
            { $set: updates },
            { returnDocument: 'after', runValidators: true }
        );

        if (!part) {
            return res.status(404).json({
                message: "Part not found"
            });
        }

        res.json(part);
    } catch (err) {
        res.status(500).json({
            message: "Error updating part",
            error: err.message
        });
    }
});


app.delete(
    "/api/parts/:id",
    requireRole("admin"),
    requireCompany,
    async (req, res) => {
        try {
            if (!mongoose.isValidObjectId(req.params.id)) {
                return res.status(400).json({
                    message: "Invalid part ID"
                });
            }

            const part = await Part.findOneAndUpdate(
                {
                    _id: req.params.id,
                    companyId: req.user.companyId,
                    active: true
                },
                {
                    $set: { active: false }
                },
                {
                    returnDocument: "after",
                    runValidators: true
                }
            );

            if (!part) {
                return res.status(404).json({
                    message: "Part not found"
                });
            }

            return res.json({
                message: "Part archived successfully"
            });

        } catch (err) {
            console.error("Part archive error:", err.message);

            return res.status(500).json({
                message: "Error archiving part"
            });
        }
    }
);



app.post("/api/inventory-transactions", requireCompany, async (req, res) => {

    try {
        const requestId = req.body?.requestId;
        const workOrder = req.body?.workOrder ?? null;
        if (requestId !== undefined && (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId))) return res.status(400).json({ message: 'Invalid stock request ID' });
        if (workOrder !== null && (typeof workOrder !== 'string' || !mongoose.isValidObjectId(workOrder) || req.body.type !== 'OUT')) return res.status(400).json({ message: 'Only issued stock can link to a valid work order' });
        const sameRequest = existing => String(existing.part) === String(req.body.part) && existing.type === req.body.type && existing.quantity === req.body.quantity && existing.reason === req.body.reason && (existing.notes || '') === (req.body.notes || '') && String(existing.workOrder || '') === String(workOrder || '') && String(existing.performedBy) === req.user.id;
        if (requestId !== undefined) {
            const indexes = await InventoryTransaction.collection.indexes();
            if (!indexes.some(i => i.name === 'inventory_request_id_unique' && i.unique && i.key.companyId === 1 && i.key.requestId === 1 && i.partialFilterExpression?.requestId?.$type === 'string')) return res.status(503).json({ message: 'Stock replay protection index not ready. Contact administrator.' });
            const existing = await InventoryTransaction.findOne({ companyId: req.user.companyId, requestId });
            if (existing) return sameRequest(existing) ? res.status(200).json(existing) : res.status(409).json({ message: 'Request ID already used for different stock details' });
        }
        if (
            !req.body.part ||
            !req.body.type ||
            !req.body.quantity ||
            !req.body.reason
        ) {
            return res.status(400).json({
                message: "Required inventory transaction information is missing"
            });
        }

        if (!["IN", "OUT"].includes(req.body.type)){
            return res.status(400).json({
                message: "Transaction type must be IN or OUT"
            });
        }

        if(!Number.isSafeInteger(req.body.quantity) || req.body.quantity <= 0 ){
            return res.status(400).json({
                message: "Quantity must be a postive whole number"
            });
        }

        if (typeof req.body.reason !== "string" || !req.body.reason.trim()){
            return res.status(400).json({
                message: "A valid transaction reason is required"
            });
        }

        if(!mongoose.Types.ObjectId.isValid(req.body.part)){
            return res.status(400).json({
                message: "Invalid part ID"
            });
        }

    const part = await Part.findOne({
            _id: req.body.part,
            companyId: req.user.companyId,
            active: true
        });

        if(!part){
            return res.status (404).json({
                message: "Part not found"
            });
        }

        let quantityChange = req.body.quantity;

        const stockFilter = {
            part: req.body.part,
            companyId: req.user.companyId
        };

        if (req.body.type === "OUT") {
            stockFilter.quantityOnHand = {
                $gte: req.body.quantity
            };
        }

        if (req.body.type === "OUT") {
            quantityChange = -req.body.quantity;
        }

        const stockUpdate = {
            $inc: {
                quantityOnHand: quantityChange
            },
            $setOnInsert: {
                part: part._id,
                companyId: req.user.companyId
            }
        };

    const newTransaction = await mongoose.connection.transaction(
        async (session) => {
                if (requestId !== undefined) {
                    const existing = await InventoryTransaction.findOne({ companyId: req.user.companyId, requestId }).session(session);
                    if (existing) {
                        if (!sameRequest(existing)) { const e = new Error('Request ID already used'); e.statusCode = 409; throw e; }
                        return existing;
                    }
                }
                if (workOrder) {
                    const order = await WorkOrder.findOneAndUpdate({ _id: workOrder, companyId: req.user.companyId, status: { $ne: 'completed' }, ...(['admin','manager'].includes(req.user.role) ? {} : { $or: [{ assignedTo: req.user.id }, { assignedTo: null, createdBy: req.user.id }] }) }, { $inc: { __v: 1 } }, { session });
                    if (!order) { const e = new Error('Work order unavailable or not assigned to you'); e.statusCode = 409; throw e; }
                }
                const partInTransaction = await Part.findOneAndUpdate(
                    {
                        _id: req.body.part,
                        companyId: req.user.companyId,
                        active: true
                    },
                    { $inc: { inventoryRevision: 1 } },
                    { returnDocument: "after", session }
                );

                if (!partInTransaction) {
                    const error = new Error("Part not found");
                    error.statusCode = 404;
                    throw error;
                }
                const updatedBalance = await InventoryBalance.findOneAndUpdate(
                    stockFilter,
                    stockUpdate,
                    {
                        returnDocument: "after",
                        upsert: req.body.type === "IN",
                        session
                    }
                );

                if (!updatedBalance) {
                    return null;
                }

                const [transaction] = await InventoryTransaction.create(
                    [{
                        part: req.body.part,
                        companyId: req.user.companyId,
                        type: req.body.type,
                        quantity: req.body.quantity,
                        reason: req.body.reason,
                        notes: req.body.notes,
                        performedBy: req.user.id,
                        ...(requestId !== undefined ? { requestId } : {}),
                        workOrder
                    }],
                    { session }
                );

                return transaction;
            }
        );

        if (!newTransaction) {
            return res.status(400).json({
                message: "Insufficient inventory"
            });
        }

res.status(201).json(newTransaction);

    } catch (err) {
        if (err.statusCode === 409 || err.code === 11000) return res.status(409).json({ message: 'Stock request conflicts with an existing record or unavailable work order. Check the ledger; retry only with the same request ID.' });
        if (err.statusCode === 404) {
            return res.status(404).json({ message: "Part not found" });
        }
        return res.status(500).json({
            message: "Error creating inventory transaction",
            error: err.message
        });
    }
});

app.get("/api/inventory-transactions", requireCompany, async (req, res) => {
    try {
        const transactions = await InventoryTransaction.find({
            companyId: req.user.companyId
        });

        return res.json(transactions);

    } catch (err) {
        return res.status(500).json({
            message: "Error retrieving inventory transaction",
            error: err.message
        });
    }
});


app.get("/api/inventory-transactions/part/:partId", requireCompany, async (req, res) => {

    try {
        const partId = req.params.partId;

        if (!mongoose.Types.ObjectId.isValid(partId)) {
            return res.status(400).json({
                message: "Invalid part ID"
            });
        }


        const transactionHistory = await InventoryTransaction.find({
            part: partId,
            companyId: req.user.companyId
        });

        res.json(transactionHistory);

    } catch (err) {
        return res.status(500).json({
            message: "Error retrieving inventory transaction history",
            error: err.message
        });
    }
});


app.get("/api/inventory-transactions/:id", requireCompany, async (req, res) => {
    try {
        if(!mongoose.Types.ObjectId.isValid(req.params.id)){
            return res.status(400).json({
                message:"Invalid inventory transaction ID"
            });
        }

        const transaction = await InventoryTransaction.findOne({
            _id: req.params.id,
            companyId: req.user.companyId
        });

        if(!transaction){
            return res.status(404).json({
                message: "Inventory transaction not found"
            });
        }

        res.json(transaction);

        } catch (err) {
            return res.status(500).json({
                message: "Error retrieving inventory transaction",
                error: err.message
            });
        }
});


app.get("/api/inventory-balances", requireCompany, async (req, res) => {
    try {
        const balances = await InventoryBalance.find({
            companyId: req.user.companyId
        });

        return res.json(balances);

    } catch (err) {
        return res.status(500).json({
            message: "Error retrieving inventory balances",
            error: err.message
        });
    }
});



app.get("/api/inventory-balances/part/:partId", requireCompany, async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.partId)) {
            return res.status(400).json({
                message: "Invalid part ID"
            });
        }


        const balance = await InventoryBalance.findOne({
            part: req.params.partId,
            companyId: req.user.companyId
        });


        if (!balance) {
            return res.status(404).json({
                message: "Inventory balance not found"
            });
        }

        res.json(balance);

    } catch (err) {
        res.status(500).json({
            message: "Error retrieving inventory balance",
            error: err.message
        });
    }
});


app.post("/api/inventory-balances", (req, res) => {
    res.set("Allow", "GET");

    return res.status(405).json({
        message: "Direct inventory balance creation is disabled. Use POST /api/inventory-transactions."
    });
});

app.post(
    "/api/suppliers",
    requireRole("admin", "manager"),
    requireCompany,
    async (req, res) => {
        try {
            if (
                typeof req.body?.name !== "string" ||
                !req.body.name.trim()
            ) {
                return res.status(400).json({
                    message: "Supplier name is required"
                });
            }

            const supplier = await Supplier.create({
                companyId: req.user.companyId,
                name: req.body.name.trim(),
                contactName: req.body.contactName,
                email: req.body.email,
                phone: req.body.phone,
                website: req.body.website
            });

            return res.status(201).json(supplier);

        } catch (err) {
            console.error("Supplier creation error:", err.message);

            return res.status(500).json({
                message: "Error creating supplier"
            });
        }
    }
);

app.get("/api/suppliers", requireCompany, async (req, res) => {
    try {
        const suppliers = await Supplier.find({
            companyId: req.user.companyId
        });

        return res.status(200).json(suppliers);

    } catch (err) {
        console.error("Supplier listing error:", err.message);

        return res.status(500).json({
            message: "Error retrieving suppliers"
        });
    }
});

app.get("/api/suppliers/:id", requireCompany, async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({
                message: "Invalid supplier ID"
            });
        }

        const supplier = await Supplier.findOne({
            _id: req.params.id,
            companyId: req.user.companyId
        });

        if (!supplier) {
            return res.status(404).json({
                message: "Supplier not found"
            });
        }

        return res.json(supplier);

    } catch (err) {
        console.error("Supplier lookup error:", err.message);

        return res.status(500).json({
            message: "Error retrieving supplier"
        });
    }
});

app.patch(
    "/api/suppliers/:id",
    requireRole("admin", "manager"),
    requireCompany,
    async (req, res) => {
        try {
            if (!mongoose.isValidObjectId(req.params.id)) {
                return res.status(400).json({
                    message: "Invalid supplier ID"
                });
            }

            const body = req.body || {};

            if (
                Object.prototype.hasOwnProperty.call(body, "companyId") ||
                Object.prototype.hasOwnProperty.call(body, "active")
            ) {
                return res.status(400).json({
                    message: "Supplier ownership and archive status cannot be changed here"
                });
            }

            const allowedFields = [
                "name",
                "contactName",
                "email",
                "phone",
                "website"
            ];

            const updates = {};

            for (const field of allowedFields) {
                if (!Object.prototype.hasOwnProperty.call(body, field)) {
                    continue;
                }

                const value = body[field];

                if (
                    typeof value !== "string" &&
                    !(value === null && field !== "name")
                ) {
                    return res.status(400).json({
                        message: "Invalid supplier field: " + field
                    });
                }

                if (field === "name" && !value.trim()) {
                    return res.status(400).json({
                        message: "Supplier name cannot be empty"
                    });
                }

                updates[field] =
                    typeof value === "string" ? value.trim() : null;
            }

            if (Object.keys(updates).length === 0) {
                return res.status(400).json({
                    message: "No valid fields provided for update"
                });
            }

            const supplier = await Supplier.findOneAndUpdate(
                {
                    _id: req.params.id,
                    companyId: req.user.companyId,
                    active: true
                },
                { $set: updates },
                {
                    returnDocument: "after",
                    runValidators: true
                }
            );

            if (!supplier) {
                return res.status(404).json({
                    message: "Supplier not found"
                });
            }

            return res.json(supplier);

        } catch (err) {
            console.error("Supplier update error:", err.message);

            return res.status(500).json({
                message: "Error updating supplier"
            });
        }
    }
);

app.delete(
    "/api/suppliers/:id",
    requireRole("admin"),
    requireCompany,
    async (req, res) => {
        try {
            if (!mongoose.isValidObjectId(req.params.id)) {
                return res.status(400).json({
                    message: "Invalid supplier ID"
                });
            }

            const supplier = await Supplier.findOneAndUpdate(
                {
                    _id: req.params.id,
                    companyId: req.user.companyId,
                    active: true
                },
                { $set: { active: false } },
                {
                    returnDocument: "after",
                    runValidators: true
                }
            );

            if (!supplier) {
                return res.status(404).json({
                    message: "Supplier not found"
                });
            }

            return res.json({
                message: "Supplier archived successfully"
            });

        } catch (err) {
            console.error("Supplier archive error:", err.message);

            return res.status(500).json({
                message: "Error archiving supplier"
            });
        }
    }
);

app.post(
    "/api/supplier-parts",
    requireRole("admin", "manager"),
    requireCompany,
    async (req, res) => {
        try {
            const body = req.body || {};

            if (
                !body.supplier ||
                !body.part ||
                body.price === undefined ||
                body.leadTimeDays === undefined
            ) {
                return res.status(400).json({
                    message: "Required supplier part information is missing"
                });
            }

            if (
                !mongoose.isValidObjectId(body.supplier) ||
                !mongoose.isValidObjectId(body.part)
            ) {
                return res.status(400).json({
                    message: "Invalid supplier or part ID"
                });
            }

            if (
                typeof body.price !== "number" ||
                !Number.isFinite(body.price) ||
                body.price < 0
            ) {
                return res.status(400).json({
                    message: "Invalid supplier price"
                });
            }

            if (
                !Number.isInteger(body.leadTimeDays) ||
                body.leadTimeDays < 0
            ) {
                return res.status(400).json({
                    message: "Invalid supplier lead time"
                });
            }

            if (
                (body.preferred !== undefined &&
                    typeof body.preferred !== "boolean") ||
                (body.active !== undefined &&
                    typeof body.active !== "boolean") ||
                (body.supplierPartNumber !== undefined &&
                    typeof body.supplierPartNumber !== "string")
            ) {
                return res.status(400).json({
                    message: "Invalid supplier part information"
                });
            }

            let supplierPart;

            try {
                supplierPart = await mongoose.connection.transaction(
                    async session => {
                        const supplier = await Supplier.findOneAndUpdate(
                            {
                                _id: body.supplier,
                                companyId: req.user.companyId,
                                active: true
                            },
                            { $inc: { supplierRevision: 1 } },
                            {
                                returnDocument: "after",
                                session
                            }
                        );

                        if (!supplier) {
                            const error = new Error("Supplier not found");
                            error.statusCode = 404;
                            throw error;
                        }

                        const part = await Part.findOneAndUpdate(
                            {
                                _id: body.part,
                                companyId: req.user.companyId,
                                active: true
                            },
                            { $inc: { inventoryRevision: 1 } },
                            {
                                returnDocument: "after",
                                session
                            }
                        );

                        if (!part) {
                            const error = new Error("Part not found");
                            error.statusCode = 404;
                            throw error;
                        }

                        const [created] = await SupplierPart.create(
                            [{
                                companyId: req.user.companyId,
                                supplier: supplier._id,
                                part: part._id,
                                supplierPartNumber: body.supplierPartNumber,
                                price: body.price,
                                leadTimeDays: body.leadTimeDays,
                                preferred: body.preferred,
                                active: body.active
                            }],
                            { session }
                        );

                        return created;
                    }
                );

            } catch (error) {
                if (error.statusCode === 404) {
                    return res.status(404).json({
                        message: error.message
                    });
                }

                throw error;
            }

            return res.status(201).json(supplierPart);

        } catch (err) {
            console.error("Supplier-Part creation error:", err.message);

            return res.status(500).json({
                message: "Error creating supplier part"
            });
        }
    }
);

app.get(
    "/api/supplier-parts",
    requireCompany,
    async (req, res) => {
        try {
            const companyId = req.user.companyId;

            const records = await SupplierPart.find({
                companyId
            })
                .populate({
                    path: "supplier",
                    match: { companyId }
                })
                .populate({
                    path: "part",
                    match: { companyId }
                });

            // Do not expose records with mismatched references.
            const supplierParts = records.filter(
                record => record.supplier && record.part
            );

            return res.json(supplierParts);

        } catch (err) {
            console.error("Supplier-Part listing error:", err.message);

            return res.status(500).json({
                message: "Error retrieving supplier parts"
            });
        }
    }
);

app.get(
    "/api/supplier-parts/:id",
    requireCompany,
    async (req, res) => {
        try {
            if (!mongoose.isValidObjectId(req.params.id)) {
                return res.status(400).json({
                    message: "Invalid supplier part ID"
                });
            }

            const companyId = req.user.companyId;

            const supplierPart = await SupplierPart.findOne({
                _id: req.params.id,
                companyId
            })
                .populate({
                    path: "supplier",
                    match: { companyId }
                })
                .populate({
                    path: "part",
                    match: { companyId }
                });

            if (
                !supplierPart ||
                !supplierPart.supplier ||
                !supplierPart.part
            ) {
                return res.status(404).json({
                    message: "Supplier part not found"
                });
            }

            return res.json(supplierPart);

        } catch (err) {
            console.error("Supplier-Part lookup error:", err.message);

            return res.status(500).json({
                message: "Error retrieving supplier part"
            });
        }
    }
);

app.patch(
    "/api/supplier-parts/:id",
    requireRole("admin", "manager"),
    requireCompany,
    async (req, res) => {
        try {
            if (!mongoose.isValidObjectId(req.params.id)) {
                return res.status(400).json({
                    message: "Invalid supplier part ID"
                });
            }

            const body = req.body || {};

            for (const field of ["companyId", "supplier", "part"]) {
                if (
                    Object.prototype.hasOwnProperty.call(body, field)
                ) {
                    return res.status(400).json({
                        message: "Supplier part ownership cannot be changed"
                    });
                }
            }

            const updates = {};

            if (body.price !== undefined) {
                if (
                    typeof body.price !== "number" ||
                    !Number.isFinite(body.price) ||
                    body.price < 0
                ) {
                    return res.status(400).json({
                        message: "Invalid supplier price"
                    });
                }

                updates.price = body.price;
            }

            if (body.leadTimeDays !== undefined) {
                if (
                    !Number.isInteger(body.leadTimeDays) ||
                    body.leadTimeDays < 0
                ) {
                    return res.status(400).json({
                        message: "Invalid supplier lead time"
                    });
                }

                updates.leadTimeDays = body.leadTimeDays;
            }

            if (body.supplierPartNumber !== undefined) {
                if (typeof body.supplierPartNumber !== "string" || body.supplierPartNumber.length > 200) {
                    return res.status(400).json({ message: "Invalid supplier part number" });
                }
                updates.supplierPartNumber = body.supplierPartNumber.trim();
            }

            for (const field of ["preferred", "active"]) {
                if (body[field] !== undefined) {
                    if (typeof body[field] !== "boolean") {
                        return res.status(400).json({
                            message: "Invalid field: " + field
                        });
                    }

                    updates[field] = body[field];
                }
            }

            if (!Object.keys(updates).length) {
                return res.status(400).json({
                    message: "No valid fields provided for update"
                });
            }

            const companyId = req.user.companyId;

            const supplierPart =
                await mongoose.connection.transaction(
                    async session => {
                        const existing = await SupplierPart.findOne({
                            _id: req.params.id,
                            companyId
                        }).session(session);

                        if (!existing) {
                            return null;
                        }

                        // Verify both linked records belong
                        // to the same company.
                        const supplier = await Supplier.findOneAndUpdate(
                            {
                                _id: existing.supplier,
                                companyId,
                                active: true
                            },
                            { $inc: { supplierRevision: 1 } },
                            { returnDocument: "after", session }
                        );

                        if (!supplier) {
                            return null;
                        }

                        const part = await Part.findOne({
                            _id: existing.part,
                            companyId,
                            active: true
                        }).session(session);

                        if (!part) {
                            return null;
                        }

                        const priceChanged =
                            updates.price !== undefined &&
                            updates.price !== existing.price;

                        const updated = await SupplierPart.findOneAndUpdate(
                            {
                                _id: existing._id,
                                companyId
                            },
                            { $set: updates },
                            {
                                returnDocument: "after",
                                runValidators: true,
                                session
                            }
                        );

                        if (!updated) {
                            return null;
                        }

                        if (priceChanged) {
                            await SupplierPriceHistory.create(
                                [{
                                    companyId,
                                    supplierPart: existing._id,
                                    oldPrice: existing.price,
                                    newPrice: updates.price
                                }],
                                { session }
                            );
                        }

                        return updated;
                    }
                );

            if (!supplierPart) {
                return res.status(404).json({
                    message: "Supplier part not found"
                });
            }

            return res.json(supplierPart);

        } catch (err) {
            console.error("Supplier-Part update error:", err.message);

            return res.status(500).json({
                message: "Error updating supplier part"
            });
        }
    }
);

app.get(
    "/api/supplier-parts/:id/price-history",
    requireCompany,
    async (req, res) => {
        try {
            if (!mongoose.isValidObjectId(req.params.id)) {
                return res.status(400).json({
                    message: "Invalid supplier part ID"
                });
            }

            const companyId = req.user.companyId;

            const supplierPart = await SupplierPart.findOne({
                _id: req.params.id,
                companyId
            })
                .populate({
                    path: "supplier",
                    match: { companyId }
                })
                .populate({
                    path: "part",
                    match: { companyId }
                });

            if (
                !supplierPart ||
                !supplierPart.supplier ||
                !supplierPart.part
            ) {
                return res.status(404).json({
                    message: "Supplier part not found"
                });
            }

            const history = await SupplierPriceHistory.find({
                supplierPart: req.params.id,
                companyId
            }).sort({ createdAt: -1 });

            return res.json(history);

        } catch (err) {
            console.error("Supplier price history error:", err.message);

            return res.status(500).json({
                message: "Error retrieving supplier price history"
            });
        }
    }
);

// Opt-in same-origin deployment. No hosting service is provisioned by this code.
if (process.env.MA_SERVE_CLIENT === 'true') {
    const path = require('node:path');
    const dist = path.resolve(__dirname, '../client/dist');
    if (!require('node:fs').existsSync(path.join(dist, 'index.html'))) throw new Error('Build the frontend before enabling MA_SERVE_CLIENT');
    app.use('/api', (req,res) => res.status(404).json({ message: 'API route not found' }));
    app.use(express.static(dist, { index: 'index.html', dotfiles: 'deny' }));
}

if (require.main === module) {
    if (!process.env.MONGO_URI || !process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' && process.env.JWT_SECRET.length < 32)) throw new Error('Database and secure JWT configuration required');
    const production = productionConfig();
    mongoose.connect(process.env.MONGO_URI, production ? { dbName: production.database } : {})
        .then(async () => {
            if (production) {
                if (mongoose.connection.db.databaseName !== production.database) throw new Error('Unexpected database');
                // On a fresh beta database, create/verify collections and indexes before accepting transactions.
                await Promise.all(Object.values(mongoose.models).map(model => model.init()));
                console.log('Production database and model indexes ready');
            }
            await prepareRegistration();
            console.log("Connected to MongoDB");

            const port = Number(process.env.PORT || 5000);
            if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
            app.listen(port, process.env.MA_BIND_HOST || '127.0.0.1', () => {
                console.log(`server running on port ${port}`);
            });
        })
        .catch((err) => {
            console.error("Connection/startup error:", err.name);
            mongoose.disconnect().catch(() => {});
            process.exitCode = 1;
        });
}

module.exports = app;


