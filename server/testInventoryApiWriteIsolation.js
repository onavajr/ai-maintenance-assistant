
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
        userA: new mongoose.Types.ObjectId(),
        userB: new mongoose.Types.ObjectId(),
        partA: new mongoose.Types.ObjectId(),
        partB: new mongoose.Types.ObjectId()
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

        if (
            mongoose.connection.db.databaseName !==
            "ai_maintenance_isolated_test"
        ) {
            throw new Error("Wrong database");
        }

        databaseVerified = true;
        console.log("PASS: Isolated database verified");

        const companies = await Company.find({
            name: { $in: ["Test Factory A", "Test Factory B"] },
            isActive: true
        });

        assert.equal(companies.length, 2);

        const companyA = companies.find(
            company => company.name === "Test Factory A"
        );

        const companyB = companies.find(
            company => company.name === "Test Factory B"
        );

        assert.ok(companyA && companyB);

        const passwordHash = await hashPassword(
            randomBytes(32).toString("hex")
        );

        await User.create([
            {
                _id: ids.userA,
                name: "Temporary Inventory Write A",
                email: `write-a-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: companyA._id
            },
            {
                _id: ids.userB,
                name: "Temporary Inventory Write B",
                email: `write-b-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: companyB._id
            }
        ]);

        await Part.create([
            {
                _id: ids.partA,
                companyId: companyA._id,
                partNumber: `WRITE-A-${runId}`,
                name: "Temporary Bearing A",
                manufacturer: "Test Manufacturer",
                category: "Bearings",
                unitOfMeasure: "each"
            },
            {
                _id: ids.partB,
                companyId: companyB._id,
                partNumber: `WRITE-B-${runId}`,
                name: "Temporary Bearing B",
                manufacturer: "Test Manufacturer",
                category: "Bearings",
                unitOfMeasure: "each"
            }
        ]);

        console.log("PASS: Disposable test Parts created");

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

        const tokenA = tokenFor(ids.userA);
        const tokenB = tokenFor(ids.userB);

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const baseURL =
            `http://127.0.0.1:${server.address().port}`;

        async function postTransaction(token, part, type, quantity) {
            const response = await fetch(
                `${baseURL}/api/inventory-transactions`,
                {
                    method: "POST",
                    headers: {
                        Authorization: `Bearer ${token}`,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        part: part.toString(),
                        type,
                        quantity,
                        reason: "Isolated inventory write test"
                    })
                }
            );

            return {
                status: response.status,
                body: await response.json()
            };
        }

        async function assertInventory(partId, quantity, historyCount) {
            const balance = await InventoryBalance.findOne({
                part: partId
            });

            assert.ok(balance);
            assert.equal(balance.quantityOnHand, quantity);

            const count = await InventoryTransaction.countDocuments({
                part: partId
            });

            assert.equal(count, historyCount);
        }

        // Test 1: Company A receives 10 bearings.
        const incomingA = await postTransaction(
            tokenA, ids.partA, "IN", 10
        );

        assert.equal(incomingA.status, 201);
        assert.equal(
            incomingA.body.companyId,
            companyA._id.toString()
        );

        await assertInventory(ids.partA, 10, 1);
        console.log("PASS: Company A received 10 bearings");

        // Test 2: Company B cannot withdraw Company A's stock.
        const blocked = await postTransaction(
            tokenB, ids.partA, "OUT", 2
        );

        assert.equal(blocked.status, 404);
        await assertInventory(ids.partA, 10, 1);

        console.log("PASS: Cross-company inventory write blocked");

        // Test 3: Company A withdraws 5 bearings.
        const outgoingA = await postTransaction(
            tokenA, ids.partA, "OUT", 5
        );

        assert.equal(outgoingA.status, 201);

        await assertInventory(ids.partA, 5, 2);
        console.log("PASS: Authorized withdrawal succeeded");

        // Test 4: Withdrawal exceeding stock must fail.
        const insufficient = await postTransaction(
            tokenA, ids.partA, "OUT", 6
        );

        assert.equal(insufficient.status, 400);
        await assertInventory(ids.partA, 5, 2);

        console.log("PASS: Insufficient inventory rejected");
        console.log("PASS: Failed withdrawal preserved stock and history");

        // Test 5: Company B receives its own stock.
        const incomingB = await postTransaction(
            tokenB, ids.partB, "IN", 7
        );

        assert.equal(incomingB.status, 201);
        assert.equal(
            incomingB.body.companyId,
            companyB._id.toString()
        );

        await assertInventory(ids.partB, 7, 1);
        await assertInventory(ids.partA, 5, 2);

        console.log("PASS: Company B inventory remains independent");

        // Test 6: Archived Part must reject new movements.
        const archiveResponse = await fetch(
            `${baseURL}/api/parts/${ids.partA}`,
            {
                method: "DELETE",
                headers: {
                    Authorization: `Bearer ${tokenA}`
                }
            }
        );

        assert.equal(archiveResponse.status, 200);

        const archivedMovement = await postTransaction(
            tokenA, ids.partA, "IN", 1
        );

        assert.equal(archivedMovement.status, 404);

        await assertInventory(ids.partA, 5, 2);

        console.log("PASS: Archived Part rejected");
        console.log("PASS: All inventory write-isolation tests");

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

            if (databaseVerified) {
                const partIds = [ids.partA, ids.partB];

                await InventoryTransaction.deleteMany({
                    part: { $in: partIds }
                });

                await InventoryBalance.deleteMany({
                    part: { $in: partIds }
                });

                await Part.deleteMany({
                    _id: { $in: partIds }
                });

                await User.deleteMany({
                    _id: { $in: [ids.userA, ids.userB] }
                });

                console.log("PASS: Disposable test records cleaned");
            }
        } finally {
            await mongoose.disconnect();
        }
    }
}

run().catch(error => {
    console.error("FAIL:", error.message);
    process.exitCode = 1;
});
