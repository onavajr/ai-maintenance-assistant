require("dotenv").config({ quiet: true });
const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Company = require("./models/Company");
const User = require("./models/User");
const Machine = require("./models/Machine");
const WorkOrder = require("./models/WorkOrder");
const EquipmentGroup = require("./models/EquipmentGroup");
const { hashPassword } = require("./services/passwordService");
const app = require("./index");

async function main() {
    const created = { companies: [], users: [], machines: [], orders: [], groups: [] };
    let connectedToTest = false;
    let server;
    try {
        if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
            throw new Error("Missing test environment configuration");
        }
        const uri = new URL(process.env.MONGO_URI);
        uri.pathname = "/ai_maintenance_isolated_test";
        await mongoose.connect(uri.toString(), { autoCreate: false, autoIndex: false });
        if (mongoose.connection.db.databaseName !== "ai_maintenance_isolated_test") {
            throw new Error("Unsafe test database");
        }
        connectedToTest = true;
        const runId = randomUUID();
        const a = await Company.create({ name: `Group Test A ${runId}` });
        created.companies.push(a._id);
        const b = await Company.create({ name: `Group Test B ${runId}` });
        created.companies.push(b._id);
        const passwordHash = await hashPassword(randomBytes(32).toString("hex"));

        async function newUser(company, role) {
            const user = await User.create({
                name: "Group Test User",
                email: `group-${randomUUID()}@example.invalid`,
                companyId: company._id,
                role,
                passwordHash
            });
            created.users.push(user._id);
            return jwt.sign({}, process.env.JWT_SECRET, {
                subject: user._id.toString(), algorithm: "HS256",
                issuer: "ai-maintenance-assistant",
                audience: "ai-maintenance-assistant-users", expiresIn: "5m"
            });
        }
        const adminA = await newUser(a, "admin");
        const techA = await newUser(a, "technician");
        const adminB = await newUser(b, "admin");
        const companyAdminUser = await User.findOne({companyId: a._id, role: "admin"});

        const machineA = await Machine.create({ name: "Equipment group test A", companyId: a._id });
        const machineB = await Machine.create({ name: "Equipment group test B", companyId: b._id });
        created.machines.push(machineA._id, machineB._id);
        const order = await WorkOrder.create({
            companyId: a._id, machine: machineA._id, title: "Group test repair",
            description: "Verify maintenance history survives area assignment",
            createdBy: companyAdminUser._id
        });
        created.orders.push(order._id);

        server = app.listen(0, "127.0.0.1");
        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });
        const base = `http://127.0.0.1:${server.address().port}`;
        async function request(method, path, token, body) {
            return fetch(`${base}${path}`, {
                method,
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                ...(body === undefined ? {} : { body: JSON.stringify(body) })
            });
        }
        let response = await request("POST", "/api/equipment-groups", adminA, {
            name: "Line 1", kind: "line"
        });
        assert.equal(response.status, 201);
        const lineA = await response.json();
        created.groups.push(lineA._id);

        response = await request("POST", "/api/equipment-groups", adminA, {
            name: "Cage 1", kind: "cage", parentId: lineA._id
        });
        assert.equal(response.status, 201);
        const cageA = await response.json();
        created.groups.push(cageA._id);
        assert.equal(cageA.parentId, lineA._id);

        response = await request("POST", "/api/equipment-groups", adminB, {
            name: "Line B", kind: "line"
        });
        assert.equal(response.status, 201);
        const lineB = await response.json();
        created.groups.push(lineB._id);

        // New machines can be created directly inside an area.
        response = await request("POST", "/api/machines", adminA, {
            name: `Equipment group nested ${runId}`, groupId: cageA._id
        });
        assert.equal(response.status, 201);
        const nestedMachine = await response.json();
        created.machines.push(nestedMachine._id);
        assert.equal(nestedMachine.groupId, cageA._id);
        assert.equal(nestedMachine.companyId, a._id.toString());

        // But Company A cannot assign a new machine to Company B's group.
        response = await request("POST", "/api/machines", adminA, {
            name: `Cross-tenant forbidden ${runId}`, groupId: lineB._id
        });
        assert.equal(response.status, 404);

        response = await request("GET", "/api/equipment-groups", adminA);
        assert.equal(response.status, 200);
        const listingA = await response.json();
        assert.equal(listingA.groups.length, 2);
        assert.equal(listingA.canManage, true);

        response = await request("GET", "/api/equipment-groups", techA);
        assert.equal(response.status, 200);
        assert.equal((await response.json()).canManage, false);
        response = await request("POST", "/api/equipment-groups", techA, {
            name: "Unauthorized area"
        });
        assert.equal(response.status, 403);

        response = await request("POST", "/api/equipment-groups", adminA, {
            name: "Line 1", kind: "line"
        });
        assert.equal(response.status, 409);
        response = await request("POST", "/api/equipment-groups", adminA, {
            name: "Foreign parent", parentId: lineB._id
        });
        assert.equal(response.status, 404);

        response = await request("PATCH", `/api/machines/${machineB._id}/group`, adminA, {
            groupId: lineA._id
        });
        assert.equal(response.status, 404);
        response = await request("PATCH", `/api/machines/${machineA._id}/group`, adminA, {
            groupId: lineB._id
        });
        assert.equal(response.status, 404);
        response = await request("PATCH", `/api/machines/${machineA._id}/group`, techA, {
            groupId: cageA._id
        });
        assert.equal(response.status, 403);

        response = await request("PATCH", `/api/machines/${machineA._id}/group`, adminA, {
            groupId: cageA._id
        });
        assert.equal(response.status, 200);
        const assigned = await response.json();
        assert.equal(assigned._id, machineA._id.toString());
        assert.equal(assigned.groupId, cageA._id);
        const originalOrder = await WorkOrder.findById(order._id);
        assert.equal(originalOrder.machine.toString(), machineA._id.toString());
        response = await request("GET", `/api/work-orders/machine/${machineA._id}`, adminA);
        assert.equal(response.status, 200);
        assert.ok((await response.json()).some((item) => item._id === order._id.toString()));

        response = await request("PATCH", `/api/machines/${machineA._id}/group`, adminA, {
            groupId: null
        });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).groupId, null);
        console.log("PASS: Equipment hierarchy, roles, company isolation, history preservation");
    } finally {
        if (server?.listening) await new Promise((resolve) => server.close(resolve));
        if (connectedToTest) {
            await WorkOrder.deleteMany({ _id: { $in: created.orders } });
            await Machine.deleteMany({ _id: { $in: created.machines } });
            await EquipmentGroup.deleteMany({ _id: { $in: created.groups } });
            await User.deleteMany({ _id: { $in: created.users } });
            await Company.deleteMany({ _id: { $in: created.companies } });
        }
        await mongoose.disconnect();
    }
}
main().catch((err) => { console.error("FAIL:", err.message); process.exitCode = 1; });
