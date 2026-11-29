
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

    const runId = randomUUID();

    const ids = {
        technician1: new mongoose.Types.ObjectId(),
        technician2: new mongoose.Types.ObjectId(),
        part: new mongoose.Types.ObjectId(),
        balance: new mongoose.Types.ObjectId()
    };

    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Required environment settings missing");
        }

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
                _id: ids.technician1,
                name: "Concurrency Technician 1",
                email: `concurrent-1-${runId}@example.invalid`,
                passwordHash,
                role: "technician",
                companyId: company._id
            },
            {
                _id: ids.technician2,
                name: "Concurrency Technician 2",
                email: `concurrent-2-${runId}@example.invalid`,
                passwordHash,
                role: "technician",
                companyId: company._id
            }
        ]);

        await Part.create({
            _id: ids.part,
            companyId: company._id,
            partNumber: `CONCURRENT-${runId}`,
            name: "Concurrency Test Bearing",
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

        console.log("PASS: Starting inventory is 10");

        function createToken(userId) {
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

        const token1 = createToken(ids.technician1);
        const token2 = createToken(ids.technician2);

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const url =
            `http://127.0.0.1:${server.address().port}` +
            "/api/inventory-transactions";

        async function withdraw(token) {
            const response = await fetch(url, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    part: ids.part.toString(),
                    type: "OUT",
                    quantity: 7,
                    reason: "Concurrency test withdrawal"
                })
            });

            return {
                status: response.status,
                body: await response.json()
            };
        }

        // Start both requests without awaiting either one first.
        const [result1, result2] = await Promise.all([
            withdraw(token1),
            withdraw(token2)
        ]);

        const statuses = [
            result1.status,
            result2.status
        ].sort((a, b) => a - b);

        console.log("HTTP statuses:", statuses.join(", "));

        assert.deepEqual(
            statuses,
            [201, 400],
            "Expected one successful and one rejected withdrawal"
        );

        console.log("PASS: Only one withdrawal succeeded");

        const balance = await InventoryBalance.findOne({
            _id: ids.balance,
            companyId: company._id
        });

        assert.ok(balance);
        assert.equal(balance.quantityOnHand, 3);

        console.log("PASS: Remaining inventory is 3");

        const history = await InventoryTransaction.find({
            part: ids.part,
            companyId: company._id
        });

        assert.equal(history.length, 1);
        assert.equal(history[0].type, "OUT");
        assert.equal(history[0].quantity, 7);

        assert.ok([
            ids.technician1.toString(),
            ids.technician2.toString()
        ].includes(history[0].performedBy.toString()));

        console.log("PASS: Exactly one withdrawal recorded");
        console.log("PASS: Inventory concurrency test");

    } finally {
        try {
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
                            $in: [
                                ids.technician1,
                                ids.technician2
                            ]
                        }
                    });

                    console.log(
                        "PASS: Disposable test records cleaned"
                    );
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
