
require("dotenv").config({ quiet: true });

const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const app = require("./index");
const Company = require("./models/Company");
const Part = require("./models/Part");
const User = require("./models/User");
const InventoryTransaction = require("./models/InventoryTransaction");
const { hashPassword } = require("./services/passwordService");

async function run() {
    let server;
    let databaseVerified = false;
    let testPartId = null;

    const temporaryUserIds = [];
    const runId = randomUUID();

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

        const historyBefore =
            await InventoryTransaction.countDocuments();

        const passwordHash = await hashPassword(
            randomBytes(32).toString("hex")
        );

        async function createTestAdmin(company) {
            const user = await User.create({
                name: "Temporary Archive Test",
                email: `archive-${randomUUID()}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: company._id
            });

            temporaryUserIds.push(user._id);

            return jwt.sign(
                { sub: user._id.toString() },
                process.env.JWT_SECRET,
                {
                    algorithm: "HS256",
                    issuer: "ai-maintenance-assistant",
                    audience: "ai-maintenance-assistant-users",
                    expiresIn: "5m"
                }
            );
        }

        const tokenA = await createTestAdmin(companyA);
        const tokenB = await createTestAdmin(companyB);

        const part = await Part.create({
            partNumber: `ARCHIVE-${runId}`,
            name: "Temporary Test Bearing",
            manufacturer: "Test Manufacturer",
            category: "Bearings",
            unitOfMeasure: "each",
            companyId: companyA._id
        });

        testPartId = part._id;

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const url =
            `http://127.0.0.1:${server.address().port}` +
            `/api/parts/${testPartId}`;

        // Company B must not archive Company A's part.
        const blocked = await fetch(url, {
            method: "DELETE",
            headers: {
                Authorization: `Bearer ${tokenB}`
            }
        });

        assert.equal(blocked.status, 404);

        const stillActive = await Part.findById(testPartId);
        assert.equal(stillActive.active, true);

        console.log("PASS: Cross-company archive blocked");

        // Company A can archive its own part.
        const allowed = await fetch(url, {
            method: "DELETE",
            headers: {
                Authorization: `Bearer ${tokenA}`
            }
        });

        assert.equal(allowed.status, 200);

        const archived = await Part.findById(testPartId);

        assert.ok(archived);
        assert.equal(archived.active, false);

        console.log("PASS: Authorized archive succeeded");
        console.log("PASS: Archived part record preserved");

        // Repeating an archive must not change anything.
        const repeated = await fetch(url, {
            method: "DELETE",
            headers: {
                Authorization: `Bearer ${tokenA}`
            }
        });

        assert.equal(repeated.status, 404);

        console.log("PASS: Repeated archive rejected");

        const foreignRestore = await fetch(url + "/restore", { method: "PATCH", headers: { Authorization: `Bearer ${tokenB}` } });
        assert.equal(foreignRestore.status, 404);
        const ownRestore = await fetch(url + "/restore", { method: "PATCH", headers: { Authorization: `Bearer ${tokenA}` } });
        assert.equal(ownRestore.status, 200);
        assert.equal((await Part.findById(testPartId)).active, true);
        console.log("PASS: Part restoration preserves ID and rejects foreign company");

        const historyAfter =
            await InventoryTransaction.countDocuments();

        assert.equal(historyAfter, historyBefore);

        console.log("PASS: Existing transaction count unchanged");
        console.log("PASS: All Part archive tests");

    } finally {
        if (server?.listening) {
            await new Promise(resolve => server.close(resolve));
            console.log("PASS: Test server closed");
        }

        if (databaseVerified) {
            if (testPartId) {
                await Part.deleteOne({ _id: testPartId });
            }

            if (temporaryUserIds.length > 0) {
                await User.deleteMany({
                    _id: { $in: temporaryUserIds }
                });
            }

            console.log("PASS: Disposable test records cleaned");
        }

        await mongoose.disconnect();
    }
}

run().catch(error => {
    console.error("FAIL:", error.message);
    process.exitCode = 1;
});
