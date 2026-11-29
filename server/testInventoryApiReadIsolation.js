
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
        partB: new mongoose.Types.ObjectId(),
        balanceA: new mongoose.Types.ObjectId(),
        balanceB: new mongoose.Types.ObjectId(),
        transactionA: new mongoose.Types.ObjectId(),
        transactionB: new mongoose.Types.ObjectId()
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
            name: {
                $in: ["Test Factory A", "Test Factory B"]
            },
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
                name: "Temporary Inventory Test A",
                email: `inventory-a-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: companyA._id
            },
            {
                _id: ids.userB,
                name: "Temporary Inventory Test B",
                email: `inventory-b-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: companyB._id
            }
        ]);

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

        const tokenA = createToken(ids.userA);
        const tokenB = createToken(ids.userB);

        await Part.create([
            {
                _id: ids.partA,
                companyId: companyA._id,
                partNumber: `READ-A-${runId}`,
                name: "Test Bearing A",
                manufacturer: "Test Manufacturer",
                category: "Bearings",
                unitOfMeasure: "each"
            },
            {
                _id: ids.partB,
                companyId: companyB._id,
                partNumber: `READ-B-${runId}`,
                name: "Test Bearing B",
                manufacturer: "Test Manufacturer",
                category: "Bearings",
                unitOfMeasure: "each"
            }
        ]);

        await InventoryBalance.create([
            {
                _id: ids.balanceA,
                companyId: companyA._id,
                part: ids.partA,
                quantityOnHand: 15
            },
            {
                _id: ids.balanceB,
                companyId: companyB._id,
                part: ids.partB,
                quantityOnHand: 30
            }
        ]);

        await InventoryTransaction.create([
            {
                _id: ids.transactionA,
                companyId: companyA._id,
                part: ids.partA,
                type: "IN",
                quantity: 15,
                reason: "Isolated read test",
                performedBy: ids.userA
            },
            {
                _id: ids.transactionB,
                companyId: companyB._id,
                part: ids.partB,
                type: "IN",
                quantity: 30,
                reason: "Isolated read test",
                performedBy: ids.userB
            }
        ]);

        console.log("PASS: Temporary inventory fixtures created");

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const baseURL =
            `http://127.0.0.1:${server.address().port}`;

        async function get(token, path) {
            const response = await fetch(baseURL + path, {
                headers: {
                    Authorization: `Bearer ${token}`
                }
            });

            return {
                status: response.status,
                body: await response.json()
            };
        }

        async function checkCompany(
            token,
            companyId,
            ownPartId,
            ownTransactionId,
            otherPartId,
            otherTransactionId
        ) {
            const company = companyId.toString();

            // Test 1: Inventory balance listing.
            const balances = await get(
                token,
                "/api/inventory-balances"
            );

            assert.equal(balances.status, 200);
            assert.ok(Array.isArray(balances.body));

            assert.ok(balances.body.every(
                balance => balance.companyId === company
            ));

            assert.ok(balances.body.some(
                balance => balance.part === ownPartId.toString()
            ));

            assert.ok(!balances.body.some(
                balance => balance.part === otherPartId.toString()
            ));

            // Test 2: Own inventory balance.
            const ownBalance = await get(
                token,
                `/api/inventory-balances/part/${ownPartId}`
            );

            assert.equal(ownBalance.status, 200);
            assert.equal(ownBalance.body.companyId, company);

            // Test 3: Cross-company balance blocked.
            const blockedBalance = await get(
                token,
                `/api/inventory-balances/part/${otherPartId}`
            );

            assert.equal(blockedBalance.status, 404);

            // Test 4: Inventory transaction listing.
            const transactions = await get(
                token,
                "/api/inventory-transactions"
            );

            assert.equal(transactions.status, 200);
            assert.ok(Array.isArray(transactions.body));

            assert.ok(transactions.body.every(
                transaction => transaction.companyId === company
            ));

            assert.ok(transactions.body.some(
                transaction =>
                    transaction._id === ownTransactionId.toString()
            ));

            assert.ok(!transactions.body.some(
                transaction =>
                    transaction._id === otherTransactionId.toString()
            ));

            // Test 5: Own transaction lookup.
            const ownTransaction = await get(
                token,
                `/api/inventory-transactions/${ownTransactionId}`
            );

            assert.equal(ownTransaction.status, 200);
            assert.equal(ownTransaction.body.companyId, company);

            // Test 6: Cross-company transaction blocked.
            const blockedTransaction = await get(
                token,
                `/api/inventory-transactions/${otherTransactionId}`
            );

            assert.equal(blockedTransaction.status, 404);

            // Test 7: Own Part transaction history.
            const ownHistory = await get(
                token,
                `/api/inventory-transactions/part/${ownPartId}`
            );

            assert.equal(ownHistory.status, 200);
            assert.ok(ownHistory.body.some(
                item => item._id === ownTransactionId.toString()
            ));

            // Test 8: Cross-company history hidden.
            const blockedHistory = await get(
                token,
                `/api/inventory-transactions/part/${otherPartId}`
            );

            assert.equal(blockedHistory.status, 200);
            assert.deepEqual(blockedHistory.body, []);
        }

        await checkCompany(
            tokenA,
            companyA._id,
            ids.partA,
            ids.transactionA,
            ids.partB,
            ids.transactionB
        );

        console.log("PASS: Company A inventory read isolation");

        await checkCompany(
            tokenB,
            companyB._id,
            ids.partB,
            ids.transactionB,
            ids.partA,
            ids.transactionA
        );

        console.log("PASS: Company B inventory read isolation");
        console.log("PASS: All inventory read-isolation tests");

    } finally {
        if (server?.listening) {
            await new Promise(resolve => server.close(resolve));
            console.log("PASS: Test server closed");
        }

        if (databaseVerified) {
            await InventoryTransaction.deleteMany({
                _id: {
                    $in: [ids.transactionA, ids.transactionB]
                }
            });

            await InventoryBalance.deleteMany({
                _id: {
                    $in: [ids.balanceA, ids.balanceB]
                }
            });

            await Part.deleteMany({
                _id: {
                    $in: [ids.partA, ids.partB]
                }
            });

            await User.deleteMany({
                _id: {
                    $in: [ids.userA, ids.userB]
                }
            });

            console.log("PASS: Disposable test records cleaned");
        }

        await mongoose.disconnect();
    }
}

run().catch(error => {
    console.error("FAIL:", error.message);
    process.exitCode = 1;
});
