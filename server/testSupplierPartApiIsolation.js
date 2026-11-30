
require("dotenv").config({ quiet: true });

const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const app = require("./index");
const Company = require("./models/Company");
const User = require("./models/User");
const Supplier = require("./models/Supplier");
const Part = require("./models/Part");
const SupplierPart = require("./models/SupplierPart");
const SupplierPriceHistory = require("./models/SupplierPriceHistory");
const { hashPassword } = require("./services/passwordService");

async function run() {
    let server;
    let databaseVerified = false;

    const runId = randomUUID();

    const ids = {
        adminA: new mongoose.Types.ObjectId(),
        adminB: new mongoose.Types.ObjectId(),
        supplierA: new mongoose.Types.ObjectId(),
        supplierB: new mongoose.Types.ObjectId(),
        partA: new mongoose.Types.ObjectId(),
        partB: new mongoose.Types.ObjectId()
    };

    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Required environment settings missing");
        }

        // Force the isolated database.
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
            name: { $in: ["Test Factory A", "Test Factory B"] },
            isActive: true
        });

        assert.equal(companies.length, 2);

        const companyA = companies.find(
            c => c.name === "Test Factory A"
        );

        const companyB = companies.find(
            c => c.name === "Test Factory B"
        );

        assert.ok(companyA && companyB);

        const passwordHash = await hashPassword(
            randomBytes(32).toString("hex")
        );

        // Create temporary administrators.
        await User.create([
            {
                _id: ids.adminA,
                name: "Supplier Part Test Admin A",
                email: `sp-a-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: companyA._id
            },
            {
                _id: ids.adminB,
                name: "Supplier Part Test Admin B",
                email: `sp-b-${runId}@example.invalid`,
                passwordHash,
                role: "admin",
                companyId: companyB._id
            }
        ]);

        // Create temporary suppliers.
        await Supplier.create([
            {
                _id: ids.supplierA,
                companyId: companyA._id,
                name: `Test Supplier A ${runId}`
            },
            {
                _id: ids.supplierB,
                companyId: companyB._id,
                name: `Test Supplier B ${runId}`
            }
        ]);

        // Create temporary Parts.
        await Part.create([
            {
                _id: ids.partA,
                companyId: companyA._id,
                partNumber: `SP-A-${runId}`,
                name: "Test Bearing A",
                manufacturer: "Test Manufacturer",
                category: "Bearings",
                unitOfMeasure: "each"
            },
            {
                _id: ids.partB,
                companyId: companyB._id,
                partNumber: `SP-B-${runId}`,
                name: "Test Bearing B",
                manufacturer: "Test Manufacturer",
                category: "Bearings",
                unitOfMeasure: "each"
            }
        ]);

        console.log("PASS: Temporary company fixtures created");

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

        const tokenA = tokenFor(ids.adminA);
        const tokenB = tokenFor(ids.adminB);

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const baseUrl =
            `http://127.0.0.1:${server.address().port}`;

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

        // Company A creates its supplier-part relationship.
        const createdA = await request(
            "POST",
            "/api/supplier-parts",
            tokenA,
            {
                supplier: ids.supplierA.toString(),
                part: ids.partA.toString(),
                price: 20,
                leadTimeDays: 5,
                preferred: true,
                companyId: companyB._id.toString()
            }
        );

        assert.equal(createdA.status, 201);
        assert.ok(createdA.body._id);

        assert.equal(
            String(createdA.body.companyId),
            String(companyA._id)
        );

        console.log("PASS: Company A relationship ownership enforced");

        // Company B creates an independent relationship.
        const createdB = await request(
            "POST",
            "/api/supplier-parts",
            tokenB,
            {
                supplier: ids.supplierB.toString(),
                part: ids.partB.toString(),
                price: 30,
                leadTimeDays: 7
            }
        );

        assert.equal(createdB.status, 201);
        assert.ok(createdB.body._id);

        console.log("PASS: Company B relationship created");

        const linkA = createdA.body._id;
        const linkB = createdB.body._id;

        // Company B cannot use Company A's supplier.
        const wrongSupplier = await request(
            "POST",
            "/api/supplier-parts",
            tokenB,
            {
                supplier: ids.supplierA.toString(),
                part: ids.partB.toString(),
                price: 99,
                leadTimeDays: 3
            }
        );

        assert.equal(wrongSupplier.status, 404);

        console.log("PASS: Cross-company supplier reference blocked");

        // Company B cannot use Company A's Part.
        const wrongPart = await request(
            "POST",
            "/api/supplier-parts",
            tokenB,
            {
                supplier: ids.supplierB.toString(),
                part: ids.partA.toString(),
                price: 99,
                leadTimeDays: 3
            }
        );

        assert.equal(wrongPart.status, 404);

        console.log("PASS: Cross-company Part reference blocked");

        // Listing results must be company-isolated.
        const listA = await request(
            "GET", "/api/supplier-parts", tokenA
        );

        const listB = await request(
            "GET", "/api/supplier-parts", tokenB
        );

        assert.equal(listA.status, 200);
        assert.equal(listB.status, 200);

        assert.ok(listA.body.some(r => r._id === linkA));
        assert.ok(!listA.body.some(r => r._id === linkB));

        assert.ok(listB.body.some(r => r._id === linkB));
        assert.ok(!listB.body.some(r => r._id === linkA));

        console.log("PASS: Supplier-Part lists isolated");

        // Company B cannot read Company A's relationship.
        const forbiddenRead = await request(
            "GET",
            `/api/supplier-parts/${linkA}`,
            tokenB
        );

        assert.equal(forbiddenRead.status, 404);

        console.log("PASS: Cross-company relationship read blocked");

        // Company B cannot update Company A's price.
        const forbiddenUpdate = await request(
            "PATCH",
            `/api/supplier-parts/${linkA}`,
            tokenB,
            { price: 999 }
        );

        assert.equal(forbiddenUpdate.status, 404);

        console.log("PASS: Cross-company price update blocked");

        // Company A cannot replace its supplier relationship.
        const ownershipChange = await request(
            "PATCH",
            `/api/supplier-parts/${linkA}`,
            tokenA,
            { supplier: ids.supplierB.toString() }
        );

        assert.equal(ownershipChange.status, 400);

        console.log("PASS: Relationship ownership change rejected");

        // Check that price history initially is empty.
        const initialHistory = await request(
            "GET",
            `/api/supplier-parts/${linkA}/price-history`,
            tokenA
        );

        assert.equal(initialHistory.status, 200);
        assert.equal(initialHistory.body.length, 0);

        // Company A changes its price from 20 to 25.
        const authorizedUpdate = await request(
            "PATCH",
            `/api/supplier-parts/${linkA}`,
            tokenA,
            { price: 25 }
        );

        assert.equal(authorizedUpdate.status, 200);
        assert.equal(authorizedUpdate.body.price, 25);

        console.log("PASS: Authorized price update succeeded");

        // Price history must record the change.
        const historyA = await request(
            "GET",
            `/api/supplier-parts/${linkA}/price-history`,
            tokenA
        );

        assert.equal(historyA.status, 200);
        assert.equal(historyA.body.length, 1);

        assert.equal(historyA.body[0].oldPrice, 20);
        assert.equal(historyA.body[0].newPrice, 25);

        assert.equal(
            String(historyA.body[0].companyId),
            String(companyA._id)
        );

        console.log("PASS: Price history recorded correctly");

        // Company B cannot view Company A's price history.
        const forbiddenHistory = await request(
            "GET",
            `/api/supplier-parts/${linkA}/price-history`,
            tokenB
        );

        assert.equal(forbiddenHistory.status, 404);

        console.log("PASS: Cross-company price history blocked");

        // Archiving a Supplier must not erase linked records.

        // CONCURRENCY TEST: Supplier archive wins.
        //
        // Execution order:
        // 1. A price update starts.
        // 2. Pause it just before its Supplier write guard.
        // 3. Archive the Supplier.
        // 4. Resume the price update.
        // 5. Verify no price change was saved.

        const originalSupplierUpdate =
            Supplier.findOneAndUpdate;

        let notifyGuardReached;
        let releaseGuard;
        let intercepted = false;

        const guardReached = new Promise(resolve => {
            notifyGuardReached = resolve;
        });

        const resumeGuard = new Promise(resolve => {
            releaseGuard = resolve;
        });

        Supplier.findOneAndUpdate = function (
            filter,
            update,
            options
        ) {
            const isPriceUpdateGuard =
                String(filter?._id) ===
                    String(ids.supplierA) &&
                update?.$inc?.supplierRevision === 1;

            if (isPriceUpdateGuard && !intercepted) {
                intercepted = true;
                notifyGuardReached();

                return resumeGuard.then(() =>
                    originalSupplierUpdate.call(
                        this,
                        filter,
                        update,
                        options
                    )
                );
            }

            return originalSupplierUpdate.call(
                this,
                filter,
                update,
                options
            );
        };

        let archive;
        let pendingPriceUpdate;
        let timeoutId;

        try {
            // Start the price update without awaiting it.
            pendingPriceUpdate = request(
                "PATCH",
                `/api/supplier-parts/${linkA}`,
                tokenA,
                { price: 50 }
            );

            // Confirm it reached the paused write guard.
            await Promise.race([
                guardReached,
                new Promise((_, reject) => {
                    timeoutId = setTimeout(() => {
                        reject(new Error(
                            "Price update did not reach Supplier guard"
                        ));
                    }, 10000);
                })
            ]);

            console.log(
                "PASS: Price update paused at Supplier guard"
            );

            // Archive the Supplier while the update is paused.
            archive = await request(
                "DELETE",
                `/api/suppliers/${ids.supplierA}`,
                tokenA
            );

            assert.equal(archive.status, 200);

            console.log(
                "PASS: Supplier archived before price update"
            );

        } finally {
            clearTimeout(timeoutId);

            // Always release the paused operation.
            releaseGuard();

            // Restore the original Mongoose method.
            Supplier.findOneAndUpdate =
                originalSupplierUpdate;
        }

        // The price update now resumes after archiving.
        const blockedPriceUpdate = await pendingPriceUpdate;

        assert.equal(blockedPriceUpdate.status, 404);

        const supplierAfterRace = await Supplier.findById(
            ids.supplierA
        );

        assert.ok(supplierAfterRace);
        assert.equal(supplierAfterRace.active, false);

        const linkAfterRace = await SupplierPart.findById(
            linkA
        );

        assert.ok(linkAfterRace);
        assert.equal(linkAfterRace.price, 25);

        const historyAfterRace =
            await SupplierPriceHistory.countDocuments({
                supplierPart: linkA
            });

        assert.equal(historyAfterRace, 1);

        console.log(
            "PASS: Price update rejected after Supplier archive"
        );

        console.log(
            "PASS: No extra price history created"
        );

        console.log(
            "PASS: Supplier archive-first concurrency test"
        );


        const preservedLink = await SupplierPart.findById(linkA);
        assert.ok(preservedLink);

        const preservedHistory =
            await SupplierPriceHistory.countDocuments({
                supplierPart: linkA
            });

        assert.equal(preservedHistory, 1);

        console.log("PASS: Supplier archive preserved link and history");

        // Company B's data must remain independent.
        const unchangedB = await SupplierPart.findById(linkB);

        assert.ok(unchangedB);
        assert.equal(unchangedB.price, 30);

        console.log("PASS: Company B price remains unchanged");
        console.log("PASS: All Supplier-Part isolation tests");


        // An archived supplier must reject price updates.
        const archivedSupplierUpdate = await request(
            "PATCH",
            `/api/supplier-parts/${linkA}`,
            tokenA,
            { price: 50 }
        );

        assert.equal(archivedSupplierUpdate.status, 404);

        const unchangedLinkA = await SupplierPart.findById(
            linkA
        );

        assert.ok(unchangedLinkA);
        assert.equal(unchangedLinkA.price, 25);

        console.log(
            "PASS: Archived Supplier price update blocked"
        );

        // Historical prices must remain accessible.
        const historyAfterArchive = await request(
            "GET",
            `/api/supplier-parts/${linkA}/price-history`,
            tokenA
        );

        assert.equal(historyAfterArchive.status, 200);
        assert.equal(historyAfterArchive.body.length, 1);
        assert.equal(historyAfterArchive.body[0].oldPrice, 20);
        assert.equal(historyAfterArchive.body[0].newPrice, 25);

        console.log(
            "PASS: Archived Supplier price history preserved"
        );

        // Archive Company B's temporary Part.
        await Part.updateOne(
            {
                _id: ids.partB,
                companyId: companyB._id
            },
            {
                $set: { active: false }
            }
        );

        // An archived Part must also reject price updates.
        const archivedPartUpdate = await request(
            "PATCH",
            `/api/supplier-parts/${linkB}`,
            tokenB,
            { price: 40 }
        );

        assert.equal(archivedPartUpdate.status, 404);

        const unchangedLinkB = await SupplierPart.findById(
            linkB
        );

        assert.ok(unchangedLinkB);
        assert.equal(unchangedLinkB.price, 30);

        const historyCountB =
            await SupplierPriceHistory.countDocuments({
                supplierPart: linkB
            });

        assert.equal(historyCountB, 0);

        console.log(
            "PASS: Archived Part price update blocked"
        );
        console.log(
            "PASS: Failed updates created no price history"
        );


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
                    // Find only links referencing our temporary Parts.
                    const links = await SupplierPart.find({
                        part: { $in: [ids.partA, ids.partB] }
                    }).select("_id");

                    const linkIds = links.map(link => link._id);

                    // Delete only this test's disposable records.
                    await SupplierPriceHistory.deleteMany({
                        supplierPart: { $in: linkIds }
                    });

                    await SupplierPart.deleteMany({
                        _id: { $in: linkIds }
                    });

                    await Supplier.deleteMany({
                        _id: {
                            $in: [ids.supplierA, ids.supplierB]
                        }
                    });

                    await Part.deleteMany({
                        _id: { $in: [ids.partA, ids.partB] }
                    });

                    await User.deleteMany({
                        _id: { $in: [ids.adminA, ids.adminB] }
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
