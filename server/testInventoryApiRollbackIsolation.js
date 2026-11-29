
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

async function run() {
    let server;
    let databaseVerified = false;
    let historyWriteReached = false;

    const runId = randomUUID();

    const ids = {
        user: new mongoose.Types.ObjectId(),
        part: new mongoose.Types.ObjectId(),
        balance: new mongoose.Types.ObjectId()
    };

    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Required environment settings missing");
        }

        // Force this test to use our isolated database.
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

        // Find the existing test company.
        const company = await Company.findOne({
            name: "Test Factory A",
            isActive: true
        });

        assert.ok(company, "Test Factory A not found");

        // Create a disposable technician.
        const passwordHash = await hashPassword(
            randomBytes(32).toString("hex")
        );

        await User.create({
            _id: ids.user,
            name: "Rollback Test Technician",
            email: `rollback-${runId}@example.invalid`,
            passwordHash,
            role: "technician",
            companyId: company._id
        });

        // Create a disposable inventory Part.
        await Part.create({
            _id: ids.part,
            companyId: company._id,
            partNumber: `ROLLBACK-${runId}`,
            name: "Temporary Rollback Bearing",
            manufacturer: "Test Manufacturer",
            category: "Bearings",
            unitOfMeasure: "each"
        });

        // Give the Part 10 units.
        await InventoryBalance.create({
            _id: ids.balance,
            part: ids.part,
            companyId: company._id,
            quantityOnHand: 10
        });

        console.log("PASS: Starting inventory is 10");

        // Authenticate our disposable technician.
        const token = jwt.sign(
            { sub: ids.user.toString() },
            process.env.JWT_SECRET,
            {
                algorithm: "HS256",
                issuer: "ai-maintenance-assistant",
                audience: "ai-maintenance-assistant-users",
                expiresIn: "5m"
            }
        );

        // Start the API on an available local test port.
        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const url =
            `http://127.0.0.1:${server.address().port}` +
            "/api/inventory-transactions";

        // Save the original Mongoose method.
        const originalCreate = InventoryTransaction.create;

        let response;

        try {
            // Temporarily replace the history-saving method.
            InventoryTransaction.create = async function (
                documents,
                options
            ) {
                if (
                    Array.isArray(documents) &&
                    documents[0] &&
                    String(documents[0].part) === String(ids.part)
                ) {
                    assert.ok(
                        options?.session,
                        "History write must use a MongoDB session"
                    );

                    // Read the updated balance inside
                    // the same transaction.
                    const stagedBalance =
                        await InventoryBalance.findById(
                            ids.balance
                        ).session(options.session);

                    assert.ok(stagedBalance);

                    // The withdrawal should temporarily
                    // reduce inventory from 10 to 5.
                    assert.equal(
                        stagedBalance.quantityOnHand,
                        5
                    );

                    historyWriteReached = true;

                    // Force the history write to fail.
                    throw new Error(
                        "Simulated history-write failure"
                    );
                }

                return originalCreate.call(
                    this,
                    documents,
                    options
                );
            };

            // Send an actual HTTP request to the API.
            response = await fetch(url, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    part: ids.part.toString(),
                    type: "OUT",
                    quantity: 5,
                    reason: "Rollback integration test"
                })
            });

        } finally {
            // Always restore the original Mongoose method.
            InventoryTransaction.create = originalCreate;
        }

        // The API should report the simulated failure.
        assert.equal(response.status, 500);
        assert.equal(historyWriteReached, true);

        console.log("PASS: Simulated history failure reached");

        // Verify the inventory was rolled back.
        const finalBalance = await InventoryBalance.findById(
            ids.balance
        );

        assert.ok(finalBalance);
        assert.equal(finalBalance.quantityOnHand, 10);

        console.log("PASS: Inventory restored to 10");

        // Verify no incomplete history was saved.
        const historyCount =
            await InventoryTransaction.countDocuments({
                part: ids.part
            });

        assert.equal(historyCount, 0);

        console.log("PASS: No incomplete history created");
        console.log("PASS: Transaction rollback test");

    } finally {
        try {
            // Close the temporary API server.
            if (server?.listening) {
                await new Promise((resolve, reject) => {
                    server.close(err =>
                        err ? reject(err) : resolve()
                    );
                });

                console.log("PASS: Test server closed");
            }
        } finally {
            try {
                // Clean up only records created by this test.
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

                    await User.deleteOne({
                        _id: ids.user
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
