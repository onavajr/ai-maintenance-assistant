// Fail closed for public beta startup. Never allow implicit/default or dev/test databases.
function productionConfig(env = process.env) {
    if (env.NODE_ENV !== 'production') return null;
    if (env.MA_SERVE_CLIENT !== 'true') throw new Error('Production must serve the built frontend');
    if (!['maintenance_assistant_beta','maintenance_assistant_production'].includes(env.MA_PRODUCTION_DATABASE)) throw new Error('Explicit production database name required');
    let uri;
    try { uri = new URL(env.MONGO_URI); } catch { throw new Error('Invalid production MongoDB URI'); }
    if (!['mongodb:','mongodb+srv:'].includes(uri.protocol) || uri.pathname !== '/' + env.MA_PRODUCTION_DATABASE) throw new Error('MongoDB URI must explicitly target the selected production database');
    if (!/^[a-fA-F0-9]{64}$/.test(env.JWT_SECRET || '')) throw new Error('Production JWT secret must be 32 random bytes encoded as hex');
    return { database: env.MA_PRODUCTION_DATABASE };
}
function proxyHops(env = process.env) {
    // Set to 1 only after confirming the service is behind exactly one trusted ingress.
    const value = env.MA_TRUST_PROXY_HOPS || '0';
    if (!['0','1'].includes(value)) throw new Error('Invalid trusted proxy hop count');
    return Number(value);
}
module.exports = { productionConfig, proxyHops };
