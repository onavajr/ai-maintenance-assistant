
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
        new Promise((resolve, reject) => {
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

    const originalGuard = Part.findOneAndUpdate;

    const ids = {
        admin: new mongoose.Types.ObjectId(),
        technician: new mongoose.Types.ObjectId(),
        part: new mongoose.Types.ObjectId(),
        balance: new mongoose.Types.ObjectId()
    };

    const runId = randomUUID();

    let signalEntered;
    let releaseGuard;

    const guardEntered = new Promise(resolve => {
        signalEntered = resolve;
    });

    const guardReleased = new Promise(resolve => {
        releaseGuard = resolve;
    });

    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Environment settings missing");
        }

        // Connect only to the isolated test database.
        const uri = new URL(process.env.MONGO_URI);
        uri.pathname = "/ai_maintenance_isolated_test";

        await mongoose.connect(uri.toString(), {
            dbName: "ai_maintenance_isolated_test",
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

        // Create temporary employees.
        await User.create([
            {
                _id: ids.admin,
                name: "Temporary Archive Admin",
                email: `archive-admin-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: company._id
            },
            {
                _id: ids.technician,
                name: "Temporary Archive Technician",
                email: `archive-tech-${runId}@example.invalid`,
                passwordHash,
                role: "technician",
                companyId: company._id
            }
        ]);

        // Create a temporary Part with 10 units.
        await Part.create({
            _id: ids.part,
            companyId: company._id,
            partNumber: `ARCHIVE-RACE-${runId}`,
            name: "Temporary Test Bearing",
            manufacturer: "Test Manufacturer",
            category: "Bearings",
            unitOfMeasure: "each"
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

        // Pause only the technician's transactional Part guard.
        Part.findOneAndUpdate = function(filter, update, options) {
            if (
                options?.session &&
                String(filter?._id) === String(ids.part) &&
                filter.active === true
            ) {
                signalEntered();

                return guardReleased.then(() =>
                    originalGuard.call(this, filter, update, options)
                );
            }

            return originalGuard.call(this, filter, update, options);
        };

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const baseUrl =
            `http://127.0.0.1:${server.address().port}`;

        // Start the technician withdrawal.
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
                    reason: "Archive concurrency test"
                })
            }
        );

        // Wait until the withdrawal reaches the Part guard.
        await withTimeout(
            guardEntered,
            "Part transaction guard"
        );

        console.log("PASS: Withdrawal paused at Part guard");

        // Archive while the technician is paused.
        const archiveResponse = await withTimeout(
            fetch(`${baseUrl}/api/parts/${ids.part}`, {
                method: "DELETE",
                headers: {
                    Authorization: `Bearer ${adminToken}`
                }
            }),
            "Archive request"
        );

        assert.equal(archiveResponse.status, 200);

        const archivedPart = await Part.findById(ids.part);

        assert.ok(archivedPart);
        assert.equal(archivedPart.active, false);

        console.log("PASS: Administrator archived Part");

        // Allow withdrawal to continue.
        releaseGuard();

        const withdrawalResponse = await withTimeout(
            pendingWithdrawal,
            "Withdrawal request"
        );

        assert.equal(
            withdrawalResponse.status,
            404,
            "Archived Part withdrawal must be rejected"
        );

        console.log("PASS: Withdrawal rejected after archive");

        // Stock must remain unchanged.
        const finalBalance = await InventoryBalance.findById(
            ids.balance
        );

        assert.ok(finalBalance);
        assert.equal(finalBalance.quantityOnHand, 10);

        console.log("PASS: Inventory remains at 10");

        // No transaction history should have been created.
        const historyCount =
            await InventoryTransaction.countDocuments({
                part: ids.part,
                companyId: company._id
            });

        assert.equal(historyCount, 0);

        console.log("PASS: No withdrawal history created");
        console.log("PASS: Archive concurrency test");

    } finally {
        // Release any paused request and restore Mongoose.
        releaseGuard();
        Part.findOneAndUpdate = originalGuard;

        try {
            if (pendingWithdrawal) {
                try {
                    await withTimeout(
                        pendingWithdrawal,
                        "Pending withdrawal cleanup"
                    );
                } catch (error) {
                    console.error("Cleanup warning:", error.message);
                }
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
                    // Delete only this test's temporary records.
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
                        _id: { $in: [ids.admin, ids.technician] }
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
