
require("dotenv").config({ quiet: true });

const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

const app = require("./index");
const Company = require("./models/Company");
const User = require("./models/User");
const Machine = require("./models/Machine");
const WorkOrder = require("./models/WorkOrder");
const { hashPassword } = require("./services/passwordService");

async function run() {
    let server;
    let verified = false;

    const tag = randomUUID();

    const ids = {
        techA: new mongoose.Types.ObjectId(),
        managerA: new mongoose.Types.ObjectId(),
        techB: new mongoose.Types.ObjectId(),
        machineA: new mongoose.Types.ObjectId(),
        machineB: new mongoose.Types.ObjectId()
    };

    try {
        assert.ok(process.env.MONGO_URI);
        assert.ok(process.env.JWT_SECRET);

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

        verified = true;
        console.log("PASS: Isolated database verified");

        const companyA = await Company.findOne({
            name: "Test Factory A",
            isActive: true
        });

        const companyB = await Company.findOne({
            name: "Test Factory B",
            isActive: true
        });

        assert.ok(companyA && companyB);
        assert.notEqual(String(companyA._id), String(companyB._id));

        const passwordHash = await hashPassword(
            randomBytes(32).toString("hex")
        );

        await User.create([
            {
                _id: ids.techA,
                name: "Work Order Technician A",
                email: `wo-a-${tag}@example.invalid`,
                passwordHash,
                companyId: companyA._id,
                role: "technician"
            },
            {
                _id: ids.managerA,
                name: "Work Order Manager A",
                email: `wo-manager-${tag}@example.invalid`,
                passwordHash,
                companyId: companyA._id,
                role: "manager"
            },
            {
                _id: ids.techB,
                name: "Work Order Technician B",
                email: `wo-b-${tag}@example.invalid`,
                passwordHash,
                companyId: companyB._id,
                role: "technician"
            }
        ]);

        await Machine.create([
            {
                _id: ids.machineA,
                name: `Conveyor A ${tag}`,
                companyId: companyA._id
            },
            {
                _id: ids.machineB,
                name: `Conveyor B ${tag}`,
                companyId: companyB._id
            }
        ]);

        console.log("PASS: Temporary users and machines created");

        function token(userId) {
            return jwt.sign(
                { sub: String(userId) },
                process.env.JWT_SECRET,
                {
                    algorithm: "HS256",
                    issuer: "ai-maintenance-assistant",
                    audience: "ai-maintenance-assistant-users",
                    expiresIn: "5m"
                }
            );
        }

        server = app.listen(0, "127.0.0.1");

        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });

        const base = `http://127.0.0.1:${server.address().port}`;

        async function request(method, path, userId, body) {
            const response = await fetch(base + path, {
                method,
                headers: {
                    ...(userId
                        ? { Authorization: `Bearer ${token(userId)}` }
                        : {}),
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

        const orderA = await request(
            "POST",
            "/api/work-orders",
            ids.techA,
            {
                machine: String(ids.machineA),
                title: "Conveyor motor overheating",
                description: "Motor overheats during production",
                priority: "high",
                companyId: String(companyB._id),
                createdBy: String(ids.techB),
                status: "completed"
            }
        );

        assert.equal(orderA.status, 201);
        assert.equal(orderA.body.status, "open");
        assert.equal(String(orderA.body.companyId), String(companyA._id));
        assert.equal(String(orderA.body.createdBy), String(ids.techA));

        console.log("PASS: Technician created company-owned work order");
        console.log("PASS: Client cannot override owner or initial status");

        const orderB = await request(
            "POST",
            "/api/work-orders",
            ids.techB,
            {
                machine: String(ids.machineB),
                title: "Conveyor belt inspection",
                description: "Inspect belt alignment"
            }
        );

        assert.equal(orderB.status, 201);

        const listA = await request(
            "GET", "/api/work-orders", ids.techA
        );

        assert.equal(listA.status, 200);
        assert.ok(listA.body.some(x => x._id === orderA.body._id));
        assert.ok(!listA.body.some(x => x._id === orderB.body._id));

        console.log("PASS: Company A listing excludes Company B");

        const forbiddenRead = await request(
            "GET",
            `/api/work-orders/${orderA.body._id}`,
            ids.techB
        );

        assert.equal(forbiddenRead.status, 404);

        console.log("PASS: Cross-company Work Order read blocked");

        const wrongMachine = await request(
            "POST",
            "/api/work-orders",
            ids.techB,
            {
                machine: String(ids.machineA),
                title: "Unauthorized work order",
                description: "Cross-company reference attempt"
            }
        );

        assert.equal(wrongMachine.status, 404);

        console.log("PASS: Cross-company Machine reference blocked");

        const unauthorizedAssignment = await request(
            "POST",
            "/api/work-orders",
            ids.techA,
            {
                machine: String(ids.machineA),
                title: "Unauthorized assignment",
                description: "Technician tries to assign employee",
                assignedTo: String(ids.techA)
            }
        );

        assert.equal(unauthorizedAssignment.status, 403);

        console.log("PASS: Technician assignment permission enforced");

        const foreignAssignment = await request(
            "POST",
            "/api/work-orders",
            ids.managerA,
            {
                machine: String(ids.machineA),
                title: "Foreign employee assignment",
                description: "Manager attempts cross-company assignment",
                assignedTo: String(ids.techB)
            }
        );

        assert.equal(foreignAssignment.status, 404);

        console.log("PASS: Cross-company employee assignment blocked");

        const validAssignment = await request(
            "POST",
            "/api/work-orders",
            ids.managerA,
            {
                machine: String(ids.machineA),
                title: "Bearing replacement",
                description: "Replace damaged motor bearing",
                priority: "critical",
                assignedTo: String(ids.techA)
            }
        );

        assert.equal(validAssignment.status, 201);
        assert.equal(
            String(validAssignment.body.assignedTo),
            String(ids.techA)
        );

        console.log("PASS: Manager assigned work order to own employee");

        const noLogin = await request(
            "GET", "/api/work-orders", null
        );

        assert.equal(noLogin.status, 401);

        console.log("PASS: Unauthenticated access blocked");
// PHASE 2: Work Order status and completion tests.

        const orderAPath =
            "/api/work-orders/" + orderA.body._id;

        // Company B cannot change Company A's order.
        const foreignStatusUpdate = await request(
            "PATCH",
            orderAPath,
            ids.techB,
            { status: "in_progress" }
        );

        assert.equal(foreignStatusUpdate.status, 404);
        console.log("PASS: Cross-company status update blocked");

        // Ownership and other protected fields cannot change.
        const ownershipUpdate = await request(
            "PATCH",
            orderAPath,
            ids.techA,
            {
                status: "in_progress",
                companyId: String(companyB._id)
            }
        );

        assert.equal(ownershipUpdate.status, 400);
        console.log("PASS: Work Order ownership update rejected");

        // An unassigned order created by a manager belongs
        // to that manager, not to an unrelated technician.
        const managerOrder = await request(
            "POST",
            "/api/work-orders",
            ids.managerA,
            {
                machine: String(ids.machineA),
                title: "Manager inspection order",
                description: "Inspect equipment condition"
            }
        );

        assert.equal(managerOrder.status, 201);

        const unauthorizedStatusUpdate = await request(
            "PATCH",
            "/api/work-orders/" + managerOrder.body._id,
            ids.techA,
            { status: "in_progress" }
        );

        assert.equal(unauthorizedStatusUpdate.status, 403);
        console.log("PASS: Unauthorized technician update blocked");

        // The creator may start their unassigned work order.
        const started = await request(
            "PATCH",
            orderAPath,
            ids.techA,
            { status: "in_progress" }
        );

        assert.equal(started.status, 200);
        assert.equal(started.body.status, "in_progress");
        assert.equal(started.body.completedAt, null);
        console.log("PASS: Technician started repair");

        // A repair may be placed on hold.
        const onHold = await request(
            "PATCH",
            orderAPath,
            ids.techA,
            { status: "on_hold" }
        );

        assert.equal(onHold.status, 200);
        assert.equal(onHold.body.status, "on_hold");
        console.log("PASS: Repair placed on hold");

        // Resume work after the hold.
        const resumed = await request(
            "PATCH",
            orderAPath,
            ids.techA,
            { status: "in_progress" }
        );

        assert.equal(resumed.status, 200);
        assert.equal(resumed.body.status, "in_progress");
        console.log("PASS: Repair resumed");

        // The same status cannot be submitted as a transition.
        const repeatStatus = await request(
            "PATCH",
            orderAPath,
            ids.techA,
            { status: "in_progress" }
        );

        assert.equal(repeatStatus.status, 409);
        console.log("PASS: Invalid status transition rejected");

        // Completing without repair notes must fail.
        const incompleteResolution = await request(
            "PATCH",
            orderAPath,
            ids.techA,
            { status: "completed" }
        );

        assert.equal(incompleteResolution.status, 400);
        console.log("PASS: Missing resolution rejected");

        // Complete the maintenance task.
        const completed = await request(
            "PATCH",
            orderAPath,
            ids.techA,
            {
                status: "completed",
                resolution:
                    "Replaced damaged bearing and verified operation"
            }
        );

        assert.equal(completed.status, 200);
        assert.equal(completed.body.status, "completed");

        assert.equal(
            completed.body.resolution,
            "Replaced damaged bearing and verified operation"
        );

        assert.ok(completed.body.completedAt);

        assert.ok(
            Number.isFinite(
                Date.parse(completed.body.completedAt)
            )
        );

        console.log("PASS: Work Order completed with resolution");
        console.log("PASS: Work Order completion timestamp recorded");

        // Completed work orders must retain their history.
        const completedAgain = await request(
            "PATCH",
            orderAPath,
            ids.techA,
            {
                status: "completed",
                resolution: "Attempted second completion"
            }
        );

        assert.equal(completedAgain.status, 409);

        const savedOrder = await WorkOrder.findById(
            orderA.body._id
        );

        assert.ok(savedOrder);
        assert.equal(savedOrder.status, "completed");

        assert.equal(
            savedOrder.resolution,
            "Replaced damaged bearing and verified operation"
        );

        console.log("PASS: Completed Work Order protected");

        // An assigned technician can work on a manager's order.
        const assignedUpdate = await request(
            "PATCH",
            "/api/work-orders/" + validAssignment.body._id,
            ids.techA,
            { status: "in_progress" }
        );

        assert.equal(assignedUpdate.status, 200);
        assert.equal(assignedUpdate.body.status, "in_progress");

        console.log("PASS: Assigned technician can update repair");

// MACHINE MAINTENANCE HISTORY TESTS

        const historyPathA =
            "/api/work-orders/machine/" + ids.machineA;

        const historyA = await request(
            "GET", historyPathA, ids.techA
        );

        assert.equal(historyA.status, 200);
        assert.ok(Array.isArray(historyA.body));

        const repairedOrder = historyA.body.find(
            item => item._id === orderA.body._id
        );

        assert.ok(repairedOrder);
        assert.equal(repairedOrder.status, "completed");
        assert.ok(repairedOrder.completedAt);
        assert.equal(
            repairedOrder.resolution,
            "Replaced damaged bearing and verified operation"
        );

        assert.ok(
            !historyA.body.some(
                item => item._id === orderB.body._id
            )
        );

        console.log("PASS: Machine maintenance history isolated");
        console.log("PASS: Completed repair history retrieved");

        // Verify assigned employee details.
        const assignedHistory = historyA.body.find(
            item => item._id === validAssignment.body._id
        );

        assert.ok(assignedHistory);
        assert.ok(assignedHistory.assignedTo);
        assert.equal(
            assignedHistory.assignedTo.name,
            "Work Order Technician A"
        );
        assert.equal(
            assignedHistory.assignedTo.role,
            "technician"
        );
        assert.equal(
            assignedHistory.assignedTo.email,
            undefined
        );

        console.log("PASS: Assigned employee details limited");

        // Company B cannot access Company A's machine.
        const foreignHistory = await request(
            "GET", historyPathA, ids.techB
        );

        assert.equal(foreignHistory.status, 404);
        console.log("PASS: Cross-company machine history blocked");

        // Invalid IDs must be rejected.
        const invalidHistory = await request(
            "GET",
            "/api/work-orders/machine/not-valid",
            ids.techA
        );

        assert.equal(invalidHistory.status, 400);
        console.log("PASS: Invalid machine ID rejected");

        // A valid machine with no orders returns an empty list.
        const emptyMachineId = new mongoose.Types.ObjectId();

        try {
            await Machine.create({
                _id: emptyMachineId,
                name: "Empty History Test " + tag,
                companyId: companyA._id
            });

            const emptyHistory = await request(
                "GET",
                "/api/work-orders/machine/" + emptyMachineId,
                ids.techA
            );

            assert.equal(emptyHistory.status, 200);
            assert.deepEqual(emptyHistory.body, []);

            console.log("PASS: Machine without work orders returns []");
        } finally {
            await Machine.deleteOne({
                _id: emptyMachineId,
                companyId: companyA._id
            });
        }

        // Company B can read its own machine's history.
        const historyB = await request(
            "GET",
            "/api/work-orders/machine/" + ids.machineB,
            ids.techB
        );

        assert.equal(historyB.status, 200);
        assert.ok(
            historyB.body.some(
                item => item._id === orderB.body._id
            )
        );
        assert.ok(
            !historyB.body.some(
                item => item._id === orderA.body._id
            )
        );

        console.log("PASS: Company B sees only its machine history");

        console.log("PASS: All Work Order API isolation tests");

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
                if (verified) {
                    await WorkOrder.deleteMany({
                        machine: {
                            $in: [ids.machineA, ids.machineB]
                        },
                        createdBy: {
                            $in: [ids.techA, ids.managerA, ids.techB]
                        }
                    });

                    await Machine.deleteMany({
                        _id: { $in: [ids.machineA, ids.machineB] }
                    });

                    await User.deleteMany({
                        _id: {
                            $in: [ids.techA, ids.managerA, ids.techB]
                        }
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
