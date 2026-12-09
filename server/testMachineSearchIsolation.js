require('dotenv').config({ quiet: true });

const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');

const Company = require('./models/Company');
const Machine = require('./models/Machine');
const User = require('./models/User');
const { hashPassword } = require('./services/passwordService');
const app = require('./index');

const TEST_DB = 'ai_maintenance_isolated_test';
const INDEX_NAME = 'machine_company_name_ci';
const COLLATION = { locale: 'en', strength: 2 };

const prefix = `SearchTest${randomUUID().replace(/-/g, '')}`;
const machineIds = [];
const userIds = [];

let server;
let verified = false;

function createToken(id) {
    return jwt.sign(
        { sub: String(id) },
        process.env.JWT_SECRET,
        {
            algorithm: 'HS256',
            issuer: 'ai-maintenance-assistant',
            audience: 'ai-maintenance-assistant-users',
            expiresIn: '5m'
        }
    );
}

function collectPlanDetails(plan, indexes, stages) {
    if (!plan || typeof plan !== 'object') return;

    if (typeof plan.indexName === 'string') {
        indexes.add(plan.indexName);
    }

    if (typeof plan.stage === 'string') {
        stages.add(plan.stage);
    }

    for (const value of Object.values(plan)) {
        if (value && typeof value === 'object') {
            collectPlanDetails(value, indexes, stages);
        }
    }
}

async function run() {
    try {
        assert.ok(
            process.env.MONGO_URI && process.env.JWT_SECRET,
            'Required environment settings missing'
        );

        const uri = new URL(process.env.MONGO_URI);
        uri.pathname = `/${TEST_DB}`;

        await mongoose.connect(uri.toString(), {
            autoIndex: false,
            autoCreate: false
        });

        assert.equal(
            mongoose.connection.db.databaseName,
            TEST_DB,
            'Wrong database: stop before writing'
        );

        verified = true;
        console.log('PASS: Isolated database verified');

        const companies = await Company.find({
            name: {
                $in: ['Test Factory A', 'Test Factory B']
            },
            isActive: true
        });

        const a = companies.find(
            c => c.name === 'Test Factory A'
        );

        const b = companies.find(
            c => c.name === 'Test Factory B'
        );

        assert.ok(
            a && b && companies.length === 2,
            'Expected two existing test companies'
        );

        await Machine.collection.createIndex(
            { companyId: 1, name: 1, _id: 1 },
            {
                name: INDEX_NAME,
                collation: COLLATION
            }
        );

        console.log('PASS: Search index present');

        const passwordHash = await hashPassword(
            randomBytes(32).toString('hex')
        );

        for (const company of [a, b]) {
            const id = new mongoose.Types.ObjectId();
            userIds.push(id);

            await User.create({
                _id: id,
                name: 'Temporary Search Test',
                email: `search-${randomUUID()}@example.invalid`,
                passwordHash,
                role: 'technician',
                companyId: company._id
            });
        }

        function fixture(company, name) {
            const _id = new mongoose.Types.ObjectId();

            machineIds.push(_id);

            return {
                _id,
                name,
                companyId: company._id,
                groupId: null
            };
        }

        const own = Array.from(
            { length: 1000 },
            (_, i) => fixture(
                a,
                i < 2
                    ? `${prefix}Alpha0000`
                    : i === 2
                    ? `${prefix}alpha0000`
                    : `${prefix}Alpha${String(i).padStart(4, '0')}`
            )
        );

        const other = fixture(
            b,
            `${prefix}Alpha0000`
        );

        const distractors = [
            fixture(a, `${prefix}Beta`),
            fixture(a, `${prefix}Alphb`),
            fixture(a, `${prefix}Aardvark`),
            fixture(a, `Z${prefix}Alpha`)
        ];

        await Machine.insertMany([
            ...own,
            other,
            ...distractors
        ]);

        console.log(
            'PASS: Created 1,005 temporary synthetic machines'
        );

        server = app.listen(0, '127.0.0.1');

        await new Promise((resolve, reject) => {
            server.once('listening', resolve);
            server.once('error', reject);
        });

        const base =
            `http://127.0.0.1:${server.address().port}`;

        const tokenA = createToken(userIds[0]);
        const tokenB = createToken(userIds[1]);

        async function request(params, token, expected = 200) {
            const response = await fetch(
                `${base}/api/machines/search?${params}`,
                {
                    headers: token
                        ? { Authorization: `Bearer ${token}` }
                        : {},
                    signal: AbortSignal.timeout(20000)
                }
            );

            assert.equal(
                response.status,
                expected,
                `Unexpected HTTP status (expected ${expected})`
            );

            return response.json();
        }

        const query = `${prefix}Alpha`.toLowerCase();

        function params(q, limit = 25, cursor) {
            const p = new URLSearchParams({
                q,
                limit: String(limit)
            });

            if (cursor !== undefined) {
                p.set('cursor', cursor);
            }

            return p;
        }

        const ownIds = new Set(
            own.map(m => String(m._id))
        );

        const otherId = String(other._id);

        await request(params(query), null, 401);

        console.log(
            'PASS: Unauthenticated search rejected'
        );

        const first = await request(
            params(query, 2),
            tokenA
        );

        assert.equal(first.items.length, 2);
        assert.equal(first.hasMore, true);
        assert.ok(first.nextCursor);

        const second = await request(
            params(query, 2, first.nextCursor),
            tokenA
        );

        const duplicateIds = new Set(
            own.slice(0, 3).map(m => String(m._id))
        );

        const firstThree = [
            ...first.items,
            ...second.items.slice(0, 1)
        ].map(m => String(m._id));

        assert.equal(new Set(firstThree).size, 3);

        assert.ok(
            firstThree.every(id => duplicateIds.has(id)),
            'Duplicate-name pagination failed'
        );

        console.log(
            'PASS: Case-insensitive duplicate-name pagination'
        );

        const seen = new Set();

        let cursor;
        let pageCount = 0;

        do {
            const page = await request(
                params(query, 50, cursor),
                tokenA
            );

            assert.ok(Array.isArray(page.items));
            assert.equal(page.items.length, 50);

            for (const machine of page.items) {
                const id = String(machine._id);

                assert.ok(
                    ownIds.has(id),
                    'Unexpected match or cross-company machine'
                );

                assert.ok(
                    !seen.has(id),
                    'Duplicate machine across pages'
                );

                seen.add(id);
            }

            pageCount++;

            assert.ok(
                pageCount <= 20,
                'Pagination did not terminate'
            );

            if (!page.hasMore) {
                assert.equal(page.nextCursor, null);
                break;
            }

            assert.ok(
                typeof page.nextCursor === 'string' &&
                page.nextCursor !== cursor
            );

            cursor = page.nextCursor;

        } while (true);

        assert.equal(seen.size, 1000);
        assert.equal(pageCount, 20);

        console.log(
            'PASS: 1,000 machines across 20 pages'
        );

        const resultB = await request(
            params(query),
            tokenB
        );

        assert.deepEqual(
            resultB.items.map(m => String(m._id)),
            [otherId]
        );

        assert.equal(resultB.hasMore, false);

        const ownById = await request(
            params(String(own[0]._id)),
            tokenA
        );

        assert.deepEqual(
            ownById.items.map(m => String(m._id)),
            [String(own[0]._id)]
        );

        assert.deepEqual(
            (await request(params(otherId), tokenA)).items,
            []
        );

        assert.deepEqual(
            (await request(
                params(String(own[0]._id)),
                tokenB
            )).items,
            []
        );

        assert.deepEqual(
            (await request(
                params(`${prefix}NoMatch`),
                tokenA
            )).items,
            []
        );

        const reused = await request(
            params(query, 50, first.nextCursor),
            tokenB
        );

        assert.ok(
            reused.items.every(
                m => String(m._id) === otherId
            )
        );

        console.log(
            'PASS: Company isolation and exact ID search'
        );

        const defaultPage = await request(
            new URLSearchParams({ q: query }),
            tokenA
        );

        assert.equal(defaultPage.items.length, 25);
        assert.equal(defaultPage.hasMore, true);

        const finalPage = await request(
            params(`${prefix}Alpha099`, 25),
            tokenA
        );

        assert.equal(finalPage.items.length, 10);
        assert.equal(finalPage.hasMore, false);
        assert.equal(finalPage.nextCursor, null);

        for (const bad of [
            params(query, 0),
            params(query, 51),
            params(query, 'abc'),
            params('x'.repeat(81)),
            params(query, 25, 'not-a-cursor'),
            params(`${prefix}Beta`, 25, first.nextCursor),
            params(String(own[0]._id), 25, first.nextCursor),
            'q=a&q=b'
        ]) {
            await request(bad, tokenA, 400);
        }

        console.log(
            'PASS: Page limits and invalid input protection'
        );

        const explanation = await Machine.find({
            $and: [
                { companyId: a._id },
                {
                    name: {
                        $gte: query,
                        $lt: query + '\uffff'
                    }
                }
            ]
        })
            .select('_id name groupId')
            .collation(COLLATION)
            .sort({ name: 1, _id: 1 })
            .limit(51)
            .lean()
            .explain('executionStats');

        const indexes = new Set();
        const stages = new Set();

        collectPlanDetails(
            explanation.queryPlanner?.winningPlan,
            indexes,
            stages
        );

        const stats = explanation.executionStats;

        assert.ok(stats, 'Execution statistics unavailable');

        console.log('PLAN:', JSON.stringify({
            indexes: [...indexes],
            stages: [...stages],
            returned: stats.nReturned,
            keysExamined: stats.totalKeysExamined,
            documentsExamined: stats.totalDocsExamined
        }));

        assert.ok(
            indexes.has(INDEX_NAME),
            'Optimizer did not choose intended index'
        );

        assert.equal(stats.nReturned, 51);

        assert.ok(
            stats.totalDocsExamined <= 100 &&
            stats.totalKeysExamined <= 150,
            'First page examined too many records'
        );

        console.log('PASS: MongoDB search index utilization');
        console.log('PASS: All machine search integration tests');

    } finally {
        try {
            if (server?.listening) {
                await new Promise(
                    resolve => server.close(resolve)
                );
            }

            if (verified) {
                if (machineIds.length) {
                    await Machine.deleteMany({
                        _id: { $in: machineIds }
                    });
                }

                if (userIds.length) {
                    await User.deleteMany({
                        _id: { $in: userIds }
                    });
                }

                console.log(
                    'PASS: Temporary test records removed'
                );
            }
        } finally {
            await mongoose.disconnect();
        }
    }
}

run().catch(error => {
    const message = String(
        error.message || 'Unknown test error'
    );

    console.error(
        'FAIL:',
        message.replace(
            /mongodb(?:\+srv)?:\/\/[^\s]+/gi,
            '[redacted MongoDB URI]'
        )
    );

    process.exitCode = 1;
});
