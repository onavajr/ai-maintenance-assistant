
require("dotenv").config({ quiet: true });

const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const app = require("./index");
const Company = require("./models/Company");
const User = require("./models/User");
const Part = require("./models/Part");
const InventoryBalance = require("./models/InventoryBalance");
const InventoryTransaction = require("./models/InventoryTransaction");
const { hashPassword } = require("./services/passwordService");

function withTimeout(promise, label) {
    let timer;

    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(
                () => reject(new Error(`${label} timed out`)),
                15000
            );
        })
    ]).finally(() => clearTimeout(timer));
}

async function run() {
    let server;
    let databaseVerified = false;
    let pendingWithdrawal;
    let pendingArchive;

    const originalBalanceUpdate =
        InventoryBalance.findOneAndUpdate;
    const originalPartUpdate =
        Part.findOneAndUpdate;

    const runId = randomUUID();

    const ids = {
        admin: new mongoose.Types.ObjectId(),
        technician: new mongoose.Types.ObjectId(),
        part: new mongoose.Types.ObjectId(),
        balance: new mongoose.Types.ObjectId()
    };

    let signalBalanceReached;
    let signalArchiveReached;
    let releaseBalance;

    const balanceReached = new Promise(resolve => {
        signalBalanceReached = resolve;
    });

    const archiveReached = new Promise(resolve => {
        signalArchiveReached = resolve;
    });

    const balanceReleased = new Promise(resolve => {
        releaseBalance = resolve;
    });

    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Required environment settings missing");
        }

        // Connect only to our isolated test database.
        const uri = new URL(process.env.MONGO_URI);
        uri.pathname = "/ai_maintenance_isolated_test";

        await mongoose.connect(uri.toString(), {
            autoIndex: false,
            autoCreate: false
        });

        assert.equal(
            mongoose.connection.db.databaseName,
            "ai_maintenance_isolated_test"
        );

        databaseVerified = true;
        console.log("PASS: Isolated database verified");

        const company = await Company.findOne({
            name: "Test Factory A",
            isActive: true
        });

        assert.ok(company, "Test Factory A not found");

        const passwordHash = await hashPassword(
            randomBytes(32).toString("hex")
        );

        await User.create([
            {
                _id: ids.admin,
                name: "Withdrawal First Admin",
                email: `wf-admin-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: company._id
            },
            {
                _id: ids.technician,
                name: "Withdrawal First Technician",
                email: `wf-tech-${runId}@example.invalid`,
                passwordHash,
                role: "technician",
                companyId: company._id
            }
        ]);

        await Part.create({
            _id: ids.part,
            partNumber: `WITHDRAW-FIRST-${runId}`,
            name: "Withdrawal First Test Bearing",
            manufacturer: "Test Manufacturer",
            category: "Bearings",
            unitOfMeasure: "each",
            companyId: company._id
        });

        await InventoryBalance.create({
            _id: ids.balance,
            part: ids.part,
            companyId: company._id,
            quantityOnHand: 10
        });

        console.log("PASS: Temporary inventory created");

        function tokenFor(userId) {
            return jwt.sign(
                { sub: userId.toString() },
                process.env.JWT_SECRET,
                {
                    algorithm: "HS256",
                    issuer: "ai-maintenance-assistant",
                    audience: "ai-maintenance-assistant-users",
                    expiresIn: "5m"
                }
            );
        }

        const adminToken = tokenFor(ids.admin);
        const technicianToken = tokenFor(ids.technician);

        // The inventory route writes to Part first.
        // Pause just before its inventory balance update.
        InventoryBalance.findOneAndUpdate = function (
            filter,
            update,
            options
        ) {
            if (
                options?.session &&
                String(filter?.part) === String(ids.part)
            ) {
                signalBalanceReached();

                return balanceReleased.then(() =>
                    originalBalanceUpdate.call(
                        this, filter, update, options
                    )
                );
            }

            return originalBalanceUpdate.call(
                this, filter, update, options
            );
        };

        // Detect when the admin's archive route is reached.
        Part.findOneAndUpdate = function (
            filter,
            update,
            options
        ) {
            if (
                !options?.session &&
                String(filter?._id) === String(ids.part) &&
                update?.$set?.active === false
            ) {
                signalArchiveReached();
            }

            return originalPartUpdate.call(
                this, filter, update, options
            );
        };

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const baseUrl =
            `http://127.0.0.1:${server.address().port}`;

        // Technician starts withdrawing five bearings.
        pendingWithdrawal = fetch(
            `${baseUrl}/api/inventory-transactions`,
            {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${technicianToken}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    part: ids.part.toString(),
                    type: "OUT",
                    quantity: 5,
                    reason: "Withdrawal-first concurrency test"
                })
            }
        );

        // This point is reached AFTER the transaction's
        // Part write guard has executed successfully.
        await withTimeout(
            balanceReached,
            "Inventory balance operation"
        );

        console.log(
            "PASS: Withdrawal acquired Part write guard"
        );

        // Start archive while the transaction is paused.
        pendingArchive = fetch(
            `${baseUrl}/api/parts/${ids.part}`,
            {
                method: "DELETE",
                headers: {
                    Authorization: `Bearer ${adminToken}`
                }
            }
        );

        await withTimeout(
            archiveReached,
            "Archive operation"
        );

        console.log("PASS: Archive request reached database operation");

        // Allow the technician's transaction to finish.
        releaseBalance();

        const [withdrawalResponse, archiveResponse] =
            await withTimeout(
                Promise.all([pendingWithdrawal, pendingArchive]),
                "Concurrent API responses"
            );

        console.log(
            "HTTP statuses:",
            withdrawalResponse.status,
            archiveResponse.status
        );

        assert.equal(
            withdrawalResponse.status,
            201,
            "Withdrawal should commit before archive"
        );

        assert.equal(
            archiveResponse.status,
            200,
            "Archive should complete after withdrawal"
        );

        console.log("PASS: Both operations completed in order");

        const part = await Part.findById(ids.part);

        assert.ok(part);
        assert.equal(part.active, false);

        console.log("PASS: Part is archived");

        const balance = await InventoryBalance.findById(
            ids.balance
        );

        assert.ok(balance);
        assert.equal(balance.quantityOnHand, 5);

        console.log("PASS: Remaining inventory is 5");

        const history = await InventoryTransaction.find({
            part: ids.part,
            companyId: company._id
        });

        assert.equal(history.length, 1);
        assert.equal(history[0].type, "OUT");
        assert.equal(history[0].quantity, 5);
        assert.equal(
            String(history[0].performedBy),
            String(ids.technician)
        );

        console.log("PASS: Exactly one withdrawal recorded");
        console.log("PASS: Withdrawal-first concurrency test");

    } finally {
        // Release any paused operation.
        releaseBalance();

        try {
            // Restore the original model methods.
            InventoryBalance.findOneAndUpdate =
                originalBalanceUpdate;
            Part.findOneAndUpdate = originalPartUpdate;

            const pending = [
                pendingWithdrawal,
                pendingArchive
            ].filter(Boolean);

            if (pending.length) {
                await withTimeout(
                    Promise.allSettled(pending),
                    "Request cleanup"
                );
            }

            if (server?.listening) {
                await new Promise((resolve, reject) => {
                    server.close(error =>
                        error ? reject(error) : resolve()
                    );
                });

                console.log("PASS: Test server closed");
            }
        } finally {
            try {
                if (databaseVerified) {
                    await InventoryTransaction.deleteMany({
                        part: ids.part
                    });

                    await InventoryBalance.deleteOne({
                        _id: ids.balance
                    });

                    await Part.deleteOne({
                        _id: ids.part
                    });

                    await User.deleteMany({
                        _id: {
                            $in: [ids.admin, ids.technician]
                        }
                    });

                    console.log("PASS: Disposable records cleaned");
                }
            } finally {
                await mongoose.disconnect();
            }
        }
    }
}

run().catch(error => {
    console.error("FAIL:", error.message);
    process.exitCode = 1;
});
