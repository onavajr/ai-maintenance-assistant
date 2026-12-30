function registrationEnabled(env = process.env) {
    if (env.MA_ENABLE_PUBLIC_REGISTRATION !== 'true') {
        return false;
    }

    if (env.NODE_ENV === 'production') {
        return (
            env.MA_PRODUCTION_DATABASE ===
            'maintenance_assistant_production'
        );
    }

    return (
        env.NODE_ENV === 'development' ||
        env.NODE_ENV === 'test'
    );
}

module.exports = { registrationEnabled };
