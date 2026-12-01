
require("dotenv").config({ quiet: true });

const mongoose = require("mongoose");

const Supplier = require("./models/Supplier");
const SupplierPart = require("./models/SupplierPart");
const SupplierPriceHistory =
    require("./models/SupplierPriceHistory");

async function auditCollection(model) {
    const collection = mongoose.connection.db.collection(
        model.collection.name
    );

    // countDocuments performs read operations only.
    const total = await collection.countDocuments({});

    // Matches records with missing or null companyId.
    const unassigned = await collection.countDocuments({
        companyId: null
    });

    const missing = await collection.countDocuments({
        companyId: { $exists: false }
    });

    const assignedObjectIds =
        await collection.countDocuments({
            companyId: { $type: "objectId" }
        });

    const explicitNull = unassigned - missing;

    const unexpectedType =
        total - unassigned - assignedObjectIds;

    return {
        collection: model.collection.name,
        total,
        assignedObjectIds,
        missing,
        explicitNull,
        unexpectedType
    };
}

async function main() {
    if (!process.env.MONGO_URI) {
        throw new Error("MONGO_URI is missing");
    }

    try {
        await mongoose.connect(process.env.MONGO_URI, {
            autoIndex: false,
            autoCreate: false,
            serverSelectionTimeoutMS: 10000
        });

        console.log("================================");
        console.log("SUPPLIER LEGACY OWNERSHIP AUDIT");
        console.log("================================");

        console.log(
            "Database:",
            mongoose.connection.db.databaseName
        );

        console.log("Mode: READ ONLY");
        console.log("");

        const models = [
            Supplier,
            SupplierPart,
            SupplierPriceHistory
        ];

        let totalUnassigned = 0;

        for (const model of models) {
            const report = await auditCollection(model);

            totalUnassigned +=
                report.missing + report.explicitNull;

            console.log("Collection:", report.collection);
            console.log("  Total records:", report.total);
            console.log(
                "  Assigned ObjectId:",
                report.assignedObjectIds
            );
            console.log(
                "  Missing companyId:",
                report.missing
            );
            console.log(
                "  Null companyId:",
                report.explicitNull
            );
            console.log(
                "  Unexpected companyId type:",
                report.unexpectedType
            );
            console.log("");
        }

        console.log("================================");
        console.log(
            "Total unassigned records:",
            totalUnassigned
        );

        console.log("PASS: Read-only audit completed");
        console.log("PASS: No records modified");

    } finally {
        await mongoose.disconnect();
    }
}

main().catch(error => {
    console.error("FAIL:", error.message);
    process.exitCode = 1;
});
