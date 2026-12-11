require("dotenv").config({ quiet: true });

const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const Company = require("./models/Company");
const Machine = require("./models/Machine");
const User = require("./models/User");
const EquipmentNode = require("./models/EquipmentNode");
const WorkOrder = require("./models/WorkOrder");

const { hashPassword } = require("./services/passwordService");

const TEST_DB = "ai_maintenance_isolated_test";

const machineIds = [];
const userIds = [];

async function run() {
    let server;
    let databaseVerified = false;

    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Required environment settings missing");
        }

        const uri = new URL(process.env.MONGO_URI);
        uri.pathname = "/" + TEST_DB;

        process.env.MONGO_URI = uri.toString();

        await mongoose.connect(uri.toString(), {
            dbName: TEST_DB,
            autoIndex: false,
            autoCreate: false
        });

        // Never execute tests against the development database.

        if (mongoose.connection.db.databaseName !== TEST_DB) {
            throw new Error("Wrong database. Test aborted.");
        }

        databaseVerified = true;

        console.log("PASS: Isolated database verified");

        const app = require("./index");

        const companies = await Company.find({
            name: {
                $in: ["Test Factory A", "Test Factory B"]
            },
            isActive: true
        });

        const companyA = companies.find(
            c => c.name === "Test Factory A"
        );

        const companyB = companies.find(
            c => c.name === "Test Factory B"
        );

        assert.equal(companies.length, 2);
        assert.ok(companyA && companyB);

        // Prepare the new collection in the test database only.

        if (!(await mongoose.connection.db.listCollections({
            name: EquipmentNode.collection.name
        }).hasNext())) {
            await EquipmentNode.createCollection();
        }

        await EquipmentNode.createIndexes();

        const passwordHash = await hashPassword(
            randomBytes(32).toString("hex")
        );

        async function makeUser(company, role) {
            const id = new mongoose.Types.ObjectId();
            userIds.push(id);

            await User.create({
                _id: id,
                name: "Temporary Equipment Test",
                email: `equipment-${randomUUID()}@example.invalid`,
                passwordHash,
                role,
                companyId: company._id,
                isActive: true
            });

            return jwt.sign(
                { sub: id.toString() },
                process.env.JWT_SECRET,
                {
                    algorithm: "HS256",
                    issuer: "ai-maintenance-assistant",
                    audience: "ai-maintenance-assistant-users",
                    expiresIn: "5m"
                }
            );
        }

        async function makeMachine(company, archived = false) {
            const id = new mongoose.Types.ObjectId();
            machineIds.push(id);

            return Machine.create({
                _id: id,
                name: `Equipment Test ${randomUUID()}`,
                companyId: company._id,
                archivedAt: archived ? new Date() : null
            });
        }

        const admin = await makeUser(companyA, "admin");
        const manager = await makeUser(companyA, "manager");
        const technician = await makeUser(companyA, "technician");
        const foreignAdmin = await makeUser(companyB, "admin");

        const machineA = await makeMachine(companyA);
        const machineB = await makeMachine(companyB);
        const archived = await makeMachine(companyA, true);
        const otherMachine = await makeMachine(companyA);
        const historyMachine = await makeMachine(companyA);

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const baseURL =
            `http://127.0.0.1:${server.address().port}`;

        function endpoint(machine) {
            return `/api/machines/${machine._id}/equipment-nodes`;
        }

        async function request(method, path, token, body) {
            const response = await fetch(baseURL + path, {
                method,
                headers: {
                    ...(token
                        ? { Authorization: `Bearer ${token}` }
                        : {}),
                    "Content-Type": "application/json"
                },
                ...(body !== undefined
                    ? { body: JSON.stringify(body) }
                    : {})
            });

            return {
                status: response.status,
                data: await response.json().catch(() => null)
            };
        }

        async function expect(
            label, status, method, path, token, body
        ) {
            const result = await request(
                method, path, token, body
            );

            assert.equal(result.status, status, label);

            console.log("PASS: " + label);

            return result.data;
        }

        // TEST 1: Authentication.

        await expect(
            "Unauthenticated access blocked",
            401, "GET", endpoint(machineA), null
        );

        // TEST 2: Create a station.

        const station = await expect(
            "Admin creates station",
            201, "POST", endpoint(machineA), admin,
            { name: "Cobra", kind: "station" }
        );

        assert.equal(
            station.companyId,
            companyA._id.toString()
        );

        assert.equal(
            station.machineId,
            machineA._id.toString()
        );

        // TEST 3: Create a component.

        const motor = await expect(
            "Manager creates component",
            201, "POST", endpoint(machineA), manager,
            {
                name: "Motor",
                kind: "component",
                parentId: station._id
            }
        );

        // TEST 4: Create subcomponents.

        const bearing = await expect(
            "Create subcomponent",
            201, "POST", endpoint(machineA), admin,
            {
                name: "Bearing",
                kind: "subcomponent",
                parentId: motor._id
            }
        );

        await expect(
            "Create nested subcomponent",
            201, "POST", endpoint(machineA), admin,
            {
                name: "Bearing Seal",
                kind: "subcomponent",
                parentId: bearing._id
            }
        );

        // TEST 5: Reject duplicate names.

        await expect(
            "Duplicate name rejected",
            409, "POST", endpoint(machineA), admin,
            { name: " COBRA ", kind: "station" }
        );

        // TEST 6: Validate hierarchy relationships.

        await expect(
            "Invalid station parent rejected",
            400, "POST", endpoint(machineA), admin,
            {
                name: "Invalid Station",
                kind: "station",
                parentId: motor._id
            }
        );

        await expect(
            "Missing subcomponent parent rejected",
            400, "POST", endpoint(machineA), admin,
            { name: "Invalid", kind: "subcomponent" }
        );

        await expect(
            "Cross-machine parent rejected",
            404, "POST", endpoint(otherMachine), admin,
            {
                name: "Invalid Component",
                kind: "component",
                parentId: station._id
            }
        );

        // TEST 7: Technician permissions.

        await expect(
            "Technician creation blocked",
            403, "POST", endpoint(machineA), technician,
            { name: "Unauthorized", kind: "station" }
        );

        const hierarchy = await expect(
            "Technician can view hierarchy",
            200, "GET", endpoint(machineA), technician
        );

        assert.equal(hierarchy.nodes.length, 4);
        assert.equal(hierarchy.canManage, false);

        // TEST 8: Company isolation.

        await expect(
            "Cross-company read blocked",
            404, "GET", endpoint(machineA), foreignAdmin
        );

        await expect(
            "Cross-company creation blocked",
            404, "POST", endpoint(machineB), admin,
            { name: "Unauthorized", kind: "station" }
        );

        await expect(
            "Company ownership override rejected",
            400, "POST", endpoint(machineA), admin,
            {
                name: "Unauthorized",
                kind: "station",
                companyId: companyB._id.toString()
            }
        );

        // TEST 9: Archived machine protection.

        await expect(
            "Archived machine creation blocked",
            404, "POST", endpoint(archived), admin,
            { name: "Unauthorized", kind: "station" }
        );

        // TEST 10: Machine deletion protection.

        await expect(
            "Machine containing equipment cannot be deleted",
            409, "DELETE",
            `/api/machines/${machineA._id}`, admin
        );

        assert.ok(await Machine.findById(machineA._id));

        assert.equal(
            await EquipmentNode.countDocuments({
                machineId: machineA._id,
                companyId: companyA._id
            }),
            4
        );

        // TEST 11: Existing work order history protection.

        await expect(
            "Existing work order creation still works",
            201, "POST", "/api/work-orders", technician,
            {
                machine: historyMachine._id.toString(),
                title: "Temporary test work order",
                description: "Equipment regression test",
                priority: "medium"
            }
        );

        await expect(
            "Machine with work order history protected",
            409, "DELETE",
            `/api/machines/${historyMachine._id}`, admin
        );

        assert.ok(
            await WorkOrder.exists({
                machine: historyMachine._id
            })
        );

        // TEST 12: Empty machines can still be deleted.

        await expect(
            "Empty machine deletion still works",
            200, "DELETE",
            `/api/machines/${otherMachine._id}`, admin
        );

        assert.equal(
            await Machine.findById(otherMachine._id),
            null
        );

        // TEST 13: Concurrent creation and deletion.

        const raceMachine = await makeMachine(companyA);

        const [creation, deletion] = await Promise.all([
            request(
                "POST",
                endpoint(raceMachine),
                admin,
                { name: "Race Station", kind: "station" }
            ),
            request(
                "DELETE",
                `/api/machines/${raceMachine._id}`,
                admin
            )
        ]);

        assert.ok(
            (creation.status === 201 &&
                deletion.status === 409) ||
            (creation.status === 404 &&
                deletion.status === 200),
            "Concurrent creation/deletion protection"
        );

        const remainingMachine = await Machine.findById(
            raceMachine._id
        );

        const remainingNodes = await EquipmentNode.countDocuments({
            machineId: raceMachine._id
        });

        assert.equal(
            remainingNodes,
            remainingMachine ? 1 : 0
        );

        console.log("PASS: Concurrent deletion protection");
        console.log("PASS: No orphaned equipment nodes");

        console.log("\nALL EQUIPMENT API TESTS PASSED");

    } finally {
        try {
            if (server?.listening) {
                await new Promise(resolve => server.close(resolve));
                console.log("PASS: Temporary server closed");
            }

            // Clean only records owned by this test run.

            if (
                databaseVerified &&
                mongoose.connection.db.databaseName === TEST_DB
            ) {
                await WorkOrder.deleteMany({
                    machine: { $in: machineIds }
                });

                await EquipmentNode.deleteMany({
                    machineId: { $in: machineIds }
                });

                await Machine.deleteMany({
                    _id: { $in: machineIds }
                });

                await User.deleteMany({
                    _id: { $in: userIds }
                });

                console.log("PASS: Temporary test records cleaned");
            }
        } finally {
            await mongoose.disconnect();
        }
    }
}

run().catch(error => {
    if (error.name === "AssertionError") {
        console.error("FAIL:", error.message);
    } else {
        console.error("FAIL:", error.name);
    }

    process.exitCode = 1;
});
