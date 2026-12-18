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


        // EQUIPMENT LIFECYCLE TESTS

        const nodePath = node =>
            endpoint(machineA) + "/" + node._id;

        // Verify permissions.

        const adminHierarchy = await expect(
            "Admin can manage equipment",
            200, "GET", endpoint(machineA), admin
        );

        assert.equal(adminHierarchy.canManage, true);
        assert.equal(adminHierarchy.canDelete, true);

        const managerHierarchy = await expect(
            "Manager can manage equipment",
            200, "GET", endpoint(machineA), manager
        );

        assert.equal(managerHierarchy.canManage, true);
        assert.equal(managerHierarchy.canDelete, false);
        assert.equal(hierarchy.canDelete, false);

        // Rename equipment.

        await expect(
            "Manager can rename equipment",
            200, "PATCH", nodePath(station), manager,
            { name: "Cobra Updated" }
        );

        assert.equal(
            (await EquipmentNode.findById(station._id)).name,
            "Cobra Updated"
        );

        // Reject unauthorized changes.

        await expect(
            "Unauthenticated editing blocked",
            401, "PATCH", nodePath(station), null,
            { name: "Unauthorized" }
        );

        await expect(
            "Technician cannot edit equipment",
            403, "PATCH", nodePath(station), technician,
            { name: "Unauthorized" }
        );

        await expect(
            "Technician cannot archive equipment",
            403, "PATCH", nodePath(station), technician,
            { archived: true }
        );

        await expect(
            "Cross-company editing blocked",
            404, "PATCH", nodePath(station), foreignAdmin,
            { name: "Unauthorized" }
        );

        await expect(
            "Cross-company deletion blocked",
            404, "DELETE", nodePath(station), foreignAdmin
        );

        await expect(
            "Equipment ownership override blocked",
            400, "PATCH", nodePath(station), admin,
            { companyId: companyB._id.toString() }
        );

        await expect(
            "Manager cannot delete equipment",
            403, "DELETE", nodePath(station), manager
        );

        await expect(
            "Technician cannot delete equipment",
            403, "DELETE", nodePath(station), technician
        );

        // Protect equipment containing children.

        await expect(
            "Station containing children protected",
            409, "DELETE", nodePath(station), admin
        );

        await expect(
            "Component containing children protected",
            409, "DELETE", nodePath(motor), admin
        );

        assert.ok(
            await EquipmentNode.findById(station._id)
        );

        assert.ok(
            await EquipmentNode.findById(motor._id)
        );

        // Create disposable equipment for deletion testing.

        const leaf = await expect(
            "Create disposable component",
            201, "POST", endpoint(machineA), admin,
            {
                name: "Disposable Component",
                kind: "component"
            }
        );

        await expect(
            "Duplicate equipment rename blocked",
            409, "PATCH", nodePath(leaf), admin,
            { name: " Cobra Updated " }
        );

        await expect(
            "Empty equipment name rejected",
            400, "PATCH", nodePath(leaf), admin,
            { name: " " }
        );

        await expect(
            "Admin can delete empty component",
            200, "DELETE", nodePath(leaf), admin
        );

        assert.equal(
            await EquipmentNode.findById(leaf._id),
            null
        );

        // Archive and restore equipment.

        await expect(
            "Archive subcomponent",
            200, "PATCH", nodePath(bearing), admin,
            { archived: true }
        );

        assert.ok(
            (await EquipmentNode.findById(bearing._id)).archivedAt
        );

        await expect(
            "Manager can archive station",
            200, "PATCH", nodePath(station), manager,
            { archived: true }
        );

        await expect(
            "Editing archived equipment blocked",
            409, "PATCH", nodePath(station), admin,
            { name: "Archived Rename" }
        );

        await expect(
            "Creation beneath archived ancestor blocked",
            409, "POST", endpoint(machineA), admin,
            {
                name: "Blocked Child",
                kind: "subcomponent",
                parentId: motor._id
            }
        );

        await expect(
            "Restoration beneath archived ancestor blocked",
            409, "PATCH", nodePath(bearing), admin,
            { archived: false }
        );

        assert.equal(
            await EquipmentNode.countDocuments({
                machineId: machineA._id
            }),
            4
        );

        console.log("PASS: Archived equipment records preserved");

        await expect(
            "Restore station",
            200, "PATCH", nodePath(station), admin,
            { archived: false }
        );

        assert.equal(
            (await EquipmentNode.findById(station._id)).archivedAt,
            null
        );

        assert.ok(
            (await EquipmentNode.findById(bearing._id)).archivedAt
        );

        console.log("PASS: Individual archive state preserved");

        await expect(
            "Restore subcomponent",
            200, "PATCH", nodePath(bearing), admin,
            { archived: false }
        );

        assert.equal(
            (await EquipmentNode.findById(bearing._id)).archivedAt,
            null
        );

        // Protect existing maintenance history.

        const protectedNode = await expect(
            "Create equipment on machine with history",
            201, "POST", endpoint(historyMachine), admin,
            {
                name: "Protected Component",
                kind: "component"
            }
        );

        await expect(
            "Equipment with maintenance history protected",
            409, "DELETE",
            endpoint(historyMachine) + "/" + protectedNode._id,
            admin
        );

        assert.ok(
            await EquipmentNode.findById(protectedNode._id)
        );

        assert.ok(
            await WorkOrder.exists({
                machine: historyMachine._id
            })
        );

        console.log("PASS: Maintenance history preserved");

        console.log("PASS: Equipment lifecycle tests completed");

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

        // Release integration: reclassify a leaf within the same machine.
        const releaseMachine = await makeMachine(companyA);
        const wrongReleaseMachine = await makeMachine(companyA);
        const releaseStation = await expect("Create release station", 201, "POST", endpoint(releaseMachine), admin,
            { name: "Release station", kind: "station" });
        const releaseLeaf = await expect("Create release component", 201, "POST", endpoint(releaseMachine), admin,
            { name: "Release component", kind: "component" });
        const classificationPath = endpoint(releaseMachine) + "/" + releaseLeaf._id + "/classification";
        const move = { name: "Moved component", kind: "component", parentId: releaseStation._id };
        await expect("Manager cannot reclassify", 403, "PATCH", classificationPath, manager, move);
        await expect("Foreign admin cannot reclassify", 404, "PATCH", classificationPath, foreignAdmin, move);
        const moved = await expect("Admin reclassifies without new ID", 200, "PATCH", classificationPath, admin, move);
        assert.equal(moved._id, releaseLeaf._id);
        assert.equal(moved.parentId, releaseStation._id);
        await expect("Self parent blocked", 409, "PATCH", classificationPath, admin, { ...move, parentId: releaseLeaf._id });
        const orderInput = { machine: String(releaseMachine._id), equipmentNode: moved._id, title: "Exact target test", description: "Isolated test" };
        await expect("Cross-machine node blocked", 409, "POST", "/api/work-orders", admin, { ...orderInput, machine: String(wrongReleaseMachine._id) });
        const exactOrder = await expect("Create exact target work order", 201, "POST", "/api/work-orders", admin, orderInput);
        assert.equal(exactOrder.machine, String(releaseMachine._id));
        assert.equal(exactOrder.equipmentNode, moved._id);
        assert.deepEqual(exactOrder.equipmentPath, ["Release station", "Moved component"]);
        const details = { title: "Edited exact target", description: "Updated test", priority: "high", assignedTo: null, expectedUpdatedAt: exactOrder.updatedAt };
        await expect("Technician cannot edit manager details", 403, "PATCH", "/api/work-orders/" + exactOrder._id + "/details", technician, details);
        const edited = await expect("Manager edits details", 200, "PATCH", "/api/work-orders/" + exactOrder._id + "/details", manager, details);
        assert.equal(edited.equipmentNode, moved._id);
        assert.equal(edited.priority, "high");
        await expect("Foreign work order details blocked", 409, "PATCH", "/api/work-orders/" + exactOrder._id + "/details", foreignAdmin, details);
        await expect("History prevents exact node deletion", 409, "DELETE", endpoint(releaseMachine) + "/" + moved._id, admin);
        await expect("Archive target", 200, "PATCH", endpoint(releaseMachine) + "/" + moved._id, admin, { archived: true });
        await expect("Archived target blocked", 409, "POST", "/api/work-orders", admin, orderInput);
        const local = await expect("Free local guidance allowed", 200, "POST", "/api/chat", admin, { message: "Test only" });
        assert.equal(local.mode, "local");
        assert.equal(local.credits, 0);

        await expect("Unconfirmed paid AI blocked", 503, "POST", "/api/chat", admin, {
            message: "Test only",
            mode: "paid"
        });

        await expect("Disabled paid AI blocked", 503, "POST", "/api/chat", admin, {
            message: "Test only",
            mode: "paid",
            confirmPaid: true,
            requestId: randomUUID()
        });
        const directory = await expect("Manager can see company employee directory", 200, "GET", "/api/employees/assignable", manager);
        assert.ok(directory.every(person => person.email === undefined && person.passwordHash === undefined));
        await expect("Technician cannot list directory", 403, "GET", "/api/employees/assignable", technician);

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
