const { rateLimit } = require('express-rate-limit');

function createMachineSearchLimiters({
    userLimit = 120,
    companyLimit = 1200,
    windowMs = 60000
} = {}) {

    const common = {
        windowMs,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        statusCode: 429,
        passOnStoreError: false
    };

    const userLimiter = rateLimit({
        ...common,
        limit: userLimit,
        identifier: 'machine-search-user',
        keyGenerator: req => 'user:' + req.user.id,
        message: {
            message: 'Too many machine searches. Try again shortly.'
        }
    });

    const companyLimiter = rateLimit({
        ...common,
        limit: companyLimit,
        identifier: 'machine-search-company',
        keyGenerator: req => 'company:' + req.user.companyId,
        message: {
            message: 'Company search is temporarily busy. Try again shortly.'
        }
    });

    return { userLimiter, companyLimiter };
}

module.exports = createMachineSearchLimiters;
