require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const Machine = require('./models/Machine');
const getAIResponse = require('./services/aiService');
const Part = require('./models/Part');
const InventoryTransaction = require('./models/InventoryTransaction');
const InventoryBalance = require('./models/InventoryBalance');
const Supplier = require('./models/Supplier');
const SupplierPart = require('./models/SupplierPart');
const SupplierPriceHistory = require("./models/SupplierPriceHistory");
const authRoutes = require("./routes/authRoutes");
const requireAuth = require("./middleware/requireAuth");
const requireRole = require("./middleware/requireRole");
const requireCompany = require("./middleware/requireCompany");


const app = express();

app.use(express.json());
app.use("/api/auth", authRoutes);
app.use("/api", requireAuth);

app.get('/', (req, res) => {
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
        if(!req.body.name) {
        return res.status(400).json({
            message: "Machine name is required"
        });
    }

    const newMachine = await Machine.create({
        name: req.body.name,
        companyId: req.user.companyId
    });

        res.status(201).json(newMachine);
    } catch (err) {
        res.status(500).json({
        message: "Error creating machine",
        error: err.message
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



app.delete("/api/machines/:id", requireRole("admin"), requireCompany, async (req, res) => {

    try {

        const machine = await Machine.findOneAndDelete({
            _id: req.params.id,
            companyId: req.user.companyId
        });

        if (!machine) {
            return res.status(404).json({ message: "Machine not found" });
        }
        res.json(machine);
    } catch (err) {
        res.status(500).json({ message: "Error deleting machine", error: err.message });
    }
});



app.patch("/api/machines/:id", requireRole("admin", "manager"), requireCompany, async (req, res) => {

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

app.post("/api/chat", async (req, res) => {
    try {
        const message = req.body?.message;

        if (typeof message !== "string" || !message.trim()) {
            return res.status(400).json({
                message: "A valid message is required"
            });
        }

        if (message.length > 2000) {
            return res.status(400).json({
                message: "Message cannot exceed 2000 characters"
            });
        }

        const aiResult = await getAIResponse(message);

        res.json({
            reply: aiResult.reply
        });

    } catch (err) {
        res.status(500).json({
            message: "Error processing chat",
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

        if(!Number.isInteger(req.body.quantity) || req.body.quantity <= 0 ){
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
                        performedBy: req.user.id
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

app.post("/api/suppliers", requireRole("admin", "manager"), async (req, res) => {
    try {
        if (!req.body.name) {
            return res.status(400).json({
                message: "Supplier name is required"
            });
        }

        const suppliers = await Supplier.create({
            name: req.body.name,
            contactName: req.body.contactName,
            email: req.body.email,
            phone: req.body.phone,
            website: req.body.website,
        });

        res.status(201).json(suppliers);

    } catch (err) {
        res.status(500).json({
            message: "Error creating supplier",
            error: err.message
        });
    }
});

app.get("/api/suppliers", async (req, res) => {
    try {
        const suppliers = await Supplier.find();

        res.status(200).json(suppliers);

    } catch (err) {
        res.status(500).json({
            message: "Error retrieving suppliers",
            error: err.message
        });
    }
});

app.get("/api/suppliers/:id", async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
            return res.status(400).json({
                message: "Invalid supplier ID"
            });
        }

        const supplier = await Supplier.findById(req.params.id);

        if (!supplier) {
            return res.status(404).json({
                message: "Supplier not found"
            });
        }

        res.json(supplier);

    } catch (err) {
        res.status(500).json({
            message: "Error retrieving supplier",
            error: err.message
        });
    }

});

app.patch("/api/suppliers/:id", requireRole("admin", "manager"), async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)){
            return res.status(400).json({
                message: "Invalid supplier ID"
            });
        }

        const supplier = await Supplier.findByIdAndUpdate(
            req.params.id,
            req.body,
            { returnDocument: "after" }
        );

        if (!supplier) {
            return res.status(404).json({
                message: "Supplier not found"
            });
        }

        res.json(supplier);

    } catch (err) {
        res.status(500).json({
            message: "Error updating supplier",
            error: err.message
        });
    }
});

app.delete("/api/suppliers/:id", requireRole("admin"), async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)){
            return res.status(400).json({
                message: "Invalid supplier ID"
            });
        }

        const supplier = await Supplier.findByIdAndDelete(req.params.id);

        if (!supplier) {
            return res.status(404).json({
                message: "Supplier not found"
            });
        }

        res.json({
            message: "Supplier deleted successfully"
        });

    } catch (err) {
        res.status(500).json({
            message: "Error deleting supplier",
            error: err.message
        });
    }
});

app.post("/api/supplier-parts", requireRole("admin", "manager"), async (req, res) => {
    try {
        if (
            !req.body.supplier ||
            !req.body.part ||
            req.body.price === undefined ||
            req.body.leadTimeDays === undefined
        ){
            return res.status(400).json({
                message: "Required supplier part information is missing"
            });
        }

        if(!mongoose.Types.ObjectId.isValid(req.body.supplier) ||
        !mongoose.Types.ObjectId.isValid(req.body.part)
    ) {
        return res.status(400).json({
            message: "Invalid supplier or part ID"
        });
    }
        const supplier = await Supplier.findById(req.body.supplier);

        if (!supplier) {
            return res.status(404).json({
                message: "Supplier not found"
            });
        }

        const part = await Part.findById(req.body.part);

        if (!part) {
            return res.status(404).json({
                message: "Part not found"
            });
        }

        const newSupplierPart = await SupplierPart.create({
            supplier: req.body.supplier,
            part: req.body.part,
            supplierPartNumber: req.body.supplierPartNumber,
            price: req.body.price,
            leadTimeDays: req.body.leadTimeDays,
            preferred: req.body.preferred,
            active: req.body.active
        });

        res.status(201).json(newSupplierPart);

    } catch (err) {
        res.status(500).json({
            message: "Error creating supplier part",
            error: err.message
        });
    }
});

app.get("/api/supplier-parts", async (req, res) => {
    try {
        const supplierParts = await SupplierPart.find()
        .populate("supplier")
        .populate("part");

        res.json(supplierParts);
    } catch (err) {
        res.status(500).json({
            message: "Error retrieving supplier parts",
            error: err.message
        });
    }
});

app.get("/api/supplier-parts/:id", async (req, res) => {
    try {
        if (!mongoose.Types.ObjectId.isValid(req.params.id)){
            return res.status(400).json({
                message: "Invalid supplier part ID"
            });
        }

        const supplierPart = await SupplierPart.findById(req.params.id)
        .populate("supplier")
        .populate("part");

        if (!supplierPart) {
            return res.status(404).json({
                message: "Supplier part not found"
            });
        }

        return res.json(supplierPart);

    } catch (err) {
        res.status(500).json({
            message: "Error retrieving supplier part",
            error: err.message
        });
    }
});

app.patch("/api/supplier-parts/:id", requireRole("admin", "manager"), async (req, res) => {
    try {
        if(!mongoose.Types.ObjectId.isValid(req.params.id)){
            return res.status(400).json({
                message: "Invalid supplier part ID"
            });
        }

        if (
            req.body.price !== undefined &&
            (
                typeof req.body.price !== "number" ||
                !Number.isFinite(req.body.price) ||
                req.body.price < 0
            )
        ) {
            return res.status(400).json({
                message: "Supplier price must be a non-negative number"
            });
        }

        if (
            req.body.leadTimeDays !== undefined &&
            (
                !Number.isInteger(req.body.leadTimeDays) ||
                req.body.leadTimeDays < 0
            )
        ) {
            return res.status(400).json(
            {message: "Lead time must be a non-negative whole number"}
            );
        }

        if(
            req.body.preferred !== undefined &&
            typeof req.body.preferred !== "boolean"
        ){
            return res.status(400).json({
                message: "Preferred must be true or false"
            });
        }

         if(
            req.body.active !== undefined &&
            typeof req.body.active !== "boolean"
        ){
            return res.status(400).json({
                message: "Active must be true or false"
            });
        }

        const updates = {};

        if (req.body.price !== undefined) {
            updates.price = req.body.price;
        }

        if (req.body.leadTimeDays !== undefined) {
            updates.leadTimeDays = req.body.leadTimeDays;
        }

        if (req.body.preferred !== undefined) {
            updates.preferred = req.body.preferred;
        }

        if (req.body.active !== undefined) {
            updates.active = req.body.active;
        }

        if (Object.keys(updates).length === 0) {
            return res.status(400).json({
                message: "No valid fields provided for update"
            });
        }

        const supplierPart = await mongoose.connection.transaction(
            async (session) => {

            const existingSupplierPart = await SupplierPart.findById(
                req.params.id
            ).session(session);

            if (!existingSupplierPart) {
                return null;
            }

            const priceChanged =
                req.body.price !== undefined &&
                req.body.price !== existingSupplierPart.price;

            const updatedSupplierPart = await SupplierPart.findByIdAndUpdate(
                req.params.id,
                updates,
                { returnDocument: "after", runValidators: true, session }
            );

            if (!updatedSupplierPart) {
                return null;
            }

            if (priceChanged) {
                const historyData = {
                    supplierPart: existingSupplierPart._id,
                    oldPrice: existingSupplierPart.price,
                    newPrice: req.body.price
                };

                await SupplierPriceHistory.create(
                    [historyData],
                    { session }
                );
            }

            return updatedSupplierPart;
        }
    );

    if (!supplierPart) {
        return res.status(404).json({
            message: "Supplier part not found"
        });
    }

    res.json(supplierPart);

    } catch (err) {
        res.status(500).json({
            message: "Error updating supplier part",
            error: err.message
        });
    }
});

app.get("/api/supplier-parts/:id/price-history", async(req, res) =>{
    try {
        if(!mongoose.Types.ObjectId.isValid(req.params.id)){
            return res.status(400).json({
                message: "Invalid supplier part ID"
            });
        }

        const history = await SupplierPriceHistory.find({
            supplierPart: req.params.id
        }).sort({ createdAt: -1 });

        res.json(history);

    } catch (err) {
        res.status(500).json({
            message: "Error retrieving supplier price history",
            error: err.message
        });
    }
});

if (require.main === module) {
    mongoose.connect(process.env.MONGO_URI)
        .then(() => {
            console.log("Connected to MongoDB");

            app.listen(5000, () => {
                console.log("server running on port 5000");
            });
        })
        .catch((err) => {
            console.error("Connection error:", err.message);
            process.exitCode = 1;
        });
}

module.exports = app;


