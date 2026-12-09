const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');

const createMachineSearchLimiters =
    require('./middleware/machineSearchRateLimit');

async function run() {
    const app = express();

    const { userLimiter, companyLimiter } =
        createMachineSearchLimiters({
            userLimit: 2,
            companyLimit: 3,
            windowMs: 60000
        });

    let handlerExecutions = 0;

    app.get(
        '/test/:company/:user',

        (req, res, next) => {
            req.user = {
                id: req.params.user,
                companyId: req.params.company
            };

            next();
        },

        userLimiter,
        companyLimiter,

        (req, res) => {
            handlerExecutions++;
            res.json({ success: true });
        }
    );

    const server = app.listen(0, '127.0.0.1');

    try {
        await once(server, 'listening');

        const base =
            'http://127.0.0.1:' +
            server.address().port;

        async function request(company, user, expected) {
            const previous = handlerExecutions;

            const response = await fetch(
                base + '/test/' + company + '/' + user,
                {
                    signal: AbortSignal.timeout(5000)
                }
            );

            const body = await response.json();

            assert.equal(response.status, expected);

            if (expected === 429) {
                assert.ok(
                    response.headers.get('retry-after')
                );

                assert.equal(
                    handlerExecutions,
                    previous
                );

                assert.equal(
                    typeof body.message,
                    'string'
                );
            } else {
                assert.equal(
                    handlerExecutions,
                    previous + 1
                );

                assert.equal(body.success, true);
            }
        }

        await request('A', 'employee1', 200);
        await request('A', 'employee1', 200);
        await request('A', 'employee1', 429);

        console.log('PASS: Employee rate limit enforced');
        console.log('PASS: HTTP 429 and Retry-After returned');

        await request('A', 'employee2', 200);

        console.log('PASS: Independent employee allowances');

        await request('A', 'employee2', 429);

        console.log('PASS: Company rate limit enforced');

        await request('B', 'employee3', 200);

        console.log('PASS: Independent company allowances');
        console.log('PASS: Blocked requests cannot reach handler');

        assert.equal(handlerExecutions, 4);

        console.log('PASS: All rate limiter tests');

    } finally {
        await new Promise(
            resolve => server.close(resolve)
        );
    }
}

run().catch(error => {
    console.error('FAIL:', error.message);
    process.exitCode = 1;
});
