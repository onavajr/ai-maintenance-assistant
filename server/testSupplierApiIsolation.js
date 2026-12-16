
require("dotenv").config({ quiet: true });

const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const app = require("./index");
const Company = require("./models/Company");
const User = require("./models/User");
const Supplier = require("./models/Supplier");
const { hashPassword } = require("./services/passwordService");

async function run() {
    let server;
    let databaseVerified = false;

    const runId = randomUUID();

    const ids = {
        adminA: new mongoose.Types.ObjectId(),
        adminB: new mongoose.Types.ObjectId()
    };

    const createdSupplierIds = [];

    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Required environment settings missing");
        }

        // Force the isolated test database.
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

        // Create one temporary admin for each company.
        await User.create([
            {
                _id: ids.adminA,
                name: "Temporary Supplier Admin A",
                email: `supplier-a-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: companyA._id
            },
            {
                _id: ids.adminB,
                name: "Temporary Supplier Admin B",
                email: `supplier-b-${runId}@example.invalid`,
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

        const tokenA = createToken(ids.adminA);
        const tokenB = createToken(ids.adminB);

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const baseUrl =
            `http://127.0.0.1:${server.address().port}`;

        // Helper for authenticated HTTP requests.
        async function request(method, path, token, body) {
            const response = await fetch(baseUrl + path, {
                method,
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                ...(body === undefined
                    ? {}
                    : { body: JSON.stringify(body) })
            });

            return {
                status: response.status,
                body: await response.json()
            };
        }

        const nameA = `Supplier A ${runId}`;
        const nameB = `Supplier B ${runId}`;

        // Company A creates its own supplier.
        // A malicious companyId in the request must be ignored.
        const createdA = await request(
            "POST",
            "/api/suppliers",
            tokenA,
            {
                name: nameA,
                contactName: "Temporary Contact A",
                companyId: companyB._id.toString()
            }
        );

        assert.equal(createdA.status, 201);
        assert.ok(createdA.body._id);

        createdSupplierIds.push(createdA.body._id);

        assert.equal(
            String(createdA.body.companyId),
            String(companyA._id)
        );

        console.log("PASS: Company A supplier ownership enforced");

        // Company B creates an independent supplier.
        const createdB = await request(
            "POST",
            "/api/suppliers",
            tokenB,
            {
                name: nameB,
                contactName: "Temporary Contact B"
            }
        );

        assert.equal(createdB.status, 201);
        assert.ok(createdB.body._id);

        createdSupplierIds.push(createdB.body._id);

        assert.equal(
            String(createdB.body.companyId),
            String(companyB._id)
        );

        console.log("PASS: Company B supplier created");

        const supplierAId = createdA.body._id;
        const supplierBId = createdB.body._id;

        // Each company should see only its own supplier.
        const listA = await request(
            "GET",
            "/api/suppliers",
            tokenA
        );

        const listB = await request(
            "GET",
            "/api/suppliers",
            tokenB
        );

        assert.equal(listA.status, 200);
        assert.equal(listB.status, 200);

        assert.ok(
            listA.body.some(s => s._id === supplierAId)
        );

        assert.ok(
            !listA.body.some(s => s._id === supplierBId)
        );

        assert.ok(
            listB.body.some(s => s._id === supplierBId)
        );

        assert.ok(
            !listB.body.some(s => s._id === supplierAId)
        );

        console.log("PASS: Supplier lists company-isolated");

        // Company B cannot read Company A's supplier.
        const forbiddenRead = await request(
            "GET",
            `/api/suppliers/${supplierAId}`,
            tokenB
        );

        assert.equal(forbiddenRead.status, 404);

        console.log("PASS: Cross-company supplier read blocked");

        // Company B cannot update Company A's supplier.
        const forbiddenUpdate = await request(
            "PATCH",
            `/api/suppliers/${supplierAId}`,
            tokenB,
            { name: "Unauthorized Update" }
        );

        assert.equal(forbiddenUpdate.status, 404);

        console.log("PASS: Cross-company supplier update blocked");

        // Company A cannot transfer ownership through PATCH.
        const ownershipChange = await request(
            "PATCH",
            `/api/suppliers/${supplierAId}`,
            tokenA,
            { companyId: companyB._id.toString() }
        );

        assert.equal(ownershipChange.status, 400);

        console.log("PASS: Supplier ownership change rejected");

        // Company A can update its own supplier.
        const authorizedUpdate = await request(
            "PATCH",
            `/api/suppliers/${supplierAId}`,
            tokenA,
            { name: `Updated Supplier A ${runId}` }
        );

        assert.equal(authorizedUpdate.status, 200);
        assert.equal(
            authorizedUpdate.body.name,
            `Updated Supplier A ${runId}`
        );

        console.log("PASS: Authorized supplier update succeeded");

        // Company B cannot archive Company A's supplier.
        const forbiddenArchive = await request(
            "DELETE",
            `/api/suppliers/${supplierAId}`,
            tokenB
        );

        assert.equal(forbiddenArchive.status, 404);

        console.log("PASS: Cross-company supplier archive blocked");

        // Company A archives its own supplier.
        const authorizedArchive = await request(
            "DELETE",
            `/api/suppliers/${supplierAId}`,
            tokenA
        );

        assert.equal(authorizedArchive.status, 200);

        const archivedSupplier = await Supplier.findById(
            supplierAId
        );

        assert.ok(archivedSupplier);
        assert.equal(archivedSupplier.active, false);

        console.log("PASS: Supplier archived without deletion");

        // Repeated archiving must fail.
        const repeatedArchive = await request(
            "DELETE",
            `/api/suppliers/${supplierAId}`,
            tokenA
        );

        assert.equal(repeatedArchive.status, 404);

        console.log("PASS: Repeated archive rejected");

        const foreignRestore = await request("PATCH", `/api/suppliers/${supplierAId}/restore`, tokenB);
        assert.equal(foreignRestore.status, 404);
        const ownRestore = await request("PATCH", `/api/suppliers/${supplierAId}/restore`, tokenA);
        assert.equal(ownRestore.status, 200);
        assert.equal((await Supplier.findById(supplierAId)).active, true);
        console.log("PASS: Supplier restore preserves ID and rejects foreign company");

        // Company B's supplier must remain unchanged.
        const supplierB = await Supplier.findById(supplierBId);

        assert.ok(supplierB);
        assert.equal(supplierB.active, true);
        assert.equal(
            String(supplierB.companyId),
            String(companyB._id)
        );

        console.log("PASS: Company B supplier remains independent");

        console.log("PASS: All Supplier API isolation tests");

    } finally {
        try {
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
                    // Delete only records made by this test.
                    await Supplier.deleteMany({
                        _id: { $in: createdSupplierIds }
                    });

                    await User.deleteMany({
                        _id: {
                            $in: [ids.adminA, ids.adminB]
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
