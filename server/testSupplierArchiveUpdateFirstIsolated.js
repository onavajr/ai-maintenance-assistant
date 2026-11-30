
require("dotenv").config({ quiet: true });

const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const app = require("./index");
const Company = require("./models/Company");
const User = require("./models/User");
const Supplier = require("./models/Supplier");
const Part = require("./models/Part");
const SupplierPart = require("./models/SupplierPart");
const SupplierPriceHistory = require("./models/SupplierPriceHistory");

const { hashPassword } =
    require("./services/passwordService");

async function withTimeout(promise, label, milliseconds = 10000) {
    let timer;

    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    reject(new Error(`Timeout: ${label}`));
                }, milliseconds);
            })
        ]);
    } finally {
        clearTimeout(timer);
    }
}

async function run() {
    let server;
    let databaseVerified = false;

    const runId = randomUUID();

    const ids = {
        admin: new mongoose.Types.ObjectId(),
        supplier: new mongoose.Types.ObjectId(),
        part: new mongoose.Types.ObjectId()
    };

    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Required environment settings missing");
        }

        // Never run this test on the application database.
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

        assert.ok(company, "Test Factory A is required");

        const passwordHash = await hashPassword(
            randomBytes(32).toString("hex")
        );

        await User.create({
            _id: ids.admin,
            name: "Temporary Concurrency Admin",
            email: `supplier-race-${runId}@example.invalid`,
            passwordHash,
            role: "admin",
            companyId: company._id
        });

        await Supplier.create({
            _id: ids.supplier,
            companyId: company._id,
            name: `Race Supplier ${runId}`
        });

        await Part.create({
            _id: ids.part,
            companyId: company._id,
            partNumber: `RACE-${runId}`,
            name: "Concurrency Test Bearing",
            manufacturer: "Test Manufacturer",
            category: "Bearings",
            unitOfMeasure: "each"
        });

        console.log("PASS: Disposable test fixtures created");

        const token = jwt.sign(
            { sub: ids.admin.toString() },
            process.env.JWT_SECRET,
            {
                algorithm: "HS256",
                issuer: "ai-maintenance-assistant",
                audience: "ai-maintenance-assistant-users",
                expiresIn: "5m"
            }
        );

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const baseUrl =
            `http://127.0.0.1:${server.address().port}`;

        async function request(method, path, body) {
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

        // Start with an active relationship priced at $30.
        const created = await request(
            "POST",
            "/api/supplier-parts",
            {
                supplier: ids.supplier.toString(),
                part: ids.part.toString(),
                price: 30,
                leadTimeDays: 5
            }
        );

        assert.equal(created.status, 201);

        const linkId = created.body._id;
        assert.ok(linkId);

        console.log("PASS: Starting price is $30");

        // Intercept the relationship update AFTER the
        // Supplier's transactional write guard has executed.
        const originalLinkUpdate =
            SupplierPart.findOneAndUpdate;

        const originalSupplierUpdate =
            Supplier.findOneAndUpdate;

        let notifyUpdatePaused;
        let notifyArchiveStarted;
        let releaseUpdate = () => {};

        const updatePaused = new Promise(resolve => {
            notifyUpdatePaused = resolve;
        });

        const archiveStarted = new Promise(resolve => {
            notifyArchiveStarted = resolve;
        });

        const resumeUpdate = new Promise(resolve => {
            releaseUpdate = resolve;
        });

        let updateIntercepted = false;
        let archiveIntercepted = false;

        SupplierPart.findOneAndUpdate = function (
            filter,
            update,
            options
        ) {
            const isTargetUpdate =
                String(filter?._id) === String(linkId) &&
                update?.$set?.price === 35;

            if (isTargetUpdate && !updateIntercepted) {
                updateIntercepted = true;

                notifyUpdatePaused();

                return resumeUpdate.then(() =>
                    originalLinkUpdate.call(
                        this,
                        filter,
                        update,
                        options
                    )
                );
            }

            return originalLinkUpdate.call(
                this,
                filter,
                update,
                options
            );
        };

        Supplier.findOneAndUpdate = function (
            filter,
            update,
            options
        ) {
            const isTargetArchive =
                String(filter?._id) ===
                    String(ids.supplier) &&
                update?.$set?.active === false;

            if (isTargetArchive && !archiveIntercepted) {
                archiveIntercepted = true;
                notifyArchiveStarted();
            }

            return originalSupplierUpdate.call(
                this,
                filter,
                update,
                options
            );
        };

        let pendingPriceUpdate;
        let pendingArchive;

        try {
            // 1. Start the price update.
            pendingPriceUpdate = request(
                "PATCH",
                `/api/supplier-parts/${linkId}`,
                { price: 35 }
            );

            // 2. Wait until it reaches the paused operation.
            await withTimeout(
                updatePaused,
                "Price update did not reach pause point"
            );

            console.log(
                "PASS: Price update acquired Supplier guard"
            );

            // 3. Start the archive before releasing the price update.
            pendingArchive = request(
                "DELETE",
                `/api/suppliers/${ids.supplier}`
            );

            await withTimeout(
                archiveStarted,
                "Supplier archive did not reach database call"
            );

            console.log(
                "PASS: Supplier archive attempted during price update"
            );

            // 4. Let the transaction finish.
            releaseUpdate();

            const [priceResult, archiveResult] =
                await withTimeout(
                    Promise.all([
                        pendingPriceUpdate,
                        pendingArchive
                    ]),
                    "Concurrent requests did not complete",
                    20000
                );

            console.log(
                "HTTP statuses:",
                priceResult.status,
                archiveResult.status
            );

            assert.equal(priceResult.status, 200);
            assert.equal(archiveResult.status, 200);

            console.log(
                "PASS: Price update and archive both completed"
            );

        } finally {
            // Prevent the test from leaving a paused operation.
            releaseUpdate();

            SupplierPart.findOneAndUpdate =
                originalLinkUpdate;

            Supplier.findOneAndUpdate =
                originalSupplierUpdate;
        }

        // 5. Verify final Supplier state.
        const supplier = await Supplier.findById(ids.supplier);

        assert.ok(supplier);
        assert.equal(supplier.active, false);

        console.log("PASS: Supplier is archived");

        // 6. Verify the price update was preserved.
        const supplierPart = await SupplierPart.findById(linkId);

        assert.ok(supplierPart);
        assert.equal(supplierPart.price, 35);

        console.log("PASS: Final price is $35");

        // 7. Exactly one price-history record must exist.
        const history = await SupplierPriceHistory.find({
            supplierPart: linkId
        });

        assert.equal(history.length, 1);
        assert.equal(history[0].oldPrice, 30);
        assert.equal(history[0].newPrice, 35);

        assert.equal(
            String(history[0].companyId),
            String(company._id)
        );

        console.log(
            "PASS: Exactly one price-history entry recorded"
        );

        // 8. Further updates must be rejected after archive.
        const rejectedUpdate = await request(
            "PATCH",
            `/api/supplier-parts/${linkId}`,
            { price: 40 }
        );

        assert.equal(rejectedUpdate.status, 404);

        const historyAfterRejection =
            await SupplierPriceHistory.countDocuments({
                supplierPart: linkId
            });

        assert.equal(historyAfterRejection, 1);

        console.log(
            "PASS: Further updates rejected after archive"
        );

        console.log(
            "PASS: Supplier update-first concurrency test"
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
                    // Look up only relationships attached to
                    // this test's unique, disposable Part ID.
                    const links = await SupplierPart.find({
                        part: ids.part
                    }).select("_id");

                    const linkIds = links.map(link => link._id);

                    if (linkIds.length) {
                        await SupplierPriceHistory.deleteMany({
                            supplierPart: { $in: linkIds }
                        });

                        await SupplierPart.deleteMany({
                            _id: { $in: linkIds }
                        });
                    }

                    await Supplier.deleteOne({
                        _id: ids.supplier
                    });

                    await Part.deleteOne({
                        _id: ids.part
                    });

                    await User.deleteOne({
                        _id: ids.admin
                    });

                    console.log(
                        "PASS: Disposable records cleaned"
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
