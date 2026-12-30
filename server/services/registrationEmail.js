const { email } = require('./accountValidation');

function deliveryConfig(env = process.env) {
    const key = env.MA_REGISTRATION_EMAIL_API_KEY;
    const from = env.MA_REGISTRATION_EMAIL_FROM;
    const daily = env.MA_REGISTRATION_DAILY_EMAIL_LIMIT || '20';
    let origin;
    try { origin = new URL(env.MA_REGISTRATION_ORIGIN); } catch { return null; }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
    if (origin.username || origin.password || origin.pathname !== '/' ||
        origin.search || origin.hash ||
        (env.NODE_ENV === 'production' && local) ||
        (origin.protocol !== 'https:' &&
         !(env.NODE_ENV !== 'production' && local && origin.protocol === 'http:'))) return null;
    if (!key || /\s/.test(key) || !email(from) || from !== from.trim() ||
        /[,;<>]/.test(from) || !/^[1-9]\d{0,2}$/.test(daily) ||
        Number(daily) > 100) return null;
    return { key, from, origin: origin.origin, dailyLimit: Number(daily) };
}

async function sendVerification(config, input, verification, send = fetch) {
    // Fragment stays out of normal HTTP request URLs. Never use the request Host.
    const link = config.origin + '/#verify-registration=' + verification.token;
    const response = await send('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        headers: {
            Authorization: 'Bearer ' + config.key,
            'Content-Type': 'application/json',
            'Idempotency-Key': 'registration/' + verification.tokenHash
        },
        body: JSON.stringify({
            from: config.from,
            to: [input.email],
            subject: 'Verify your Maintenance Assistant registration',
            text: [
                'A Maintenance Assistant company registration was requested.',
                'Company: ' + input.companyName,
                'Administrator: ' + input.adminName,
                '',
                'If you requested this registration and the details are correct, open this link to set your password:',
                link,
                '',
                'The link expires in 30 minutes. If you did not request this, ignore this email. Do not share the link.'
            ].join('\n')
        }),
        signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('Registration email delivery failed');
    const result = await response.json();
    if (typeof result.id !== 'string' || !result.id) throw new Error('Registration email confirmation missing');
}

module.exports = { deliveryConfig, sendVerification };
