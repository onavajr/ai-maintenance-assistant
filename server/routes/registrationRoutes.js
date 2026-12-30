const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { registrationAvailable } = require('../services/registrationReadiness');
const { requestRegistration } = require('../services/registrationRequest');
const { completeRegistration } = require('../services/registrationAccount');

function createRegistrationRouter({
    available = registrationAvailable,
    request = requestRegistration,
    complete = completeRegistration
} = {}) {
    const router = express.Router();
    const limiter = (limit) => rateLimit({
        windowMs: 15 * 60 * 1000, limit,
        standardHeaders: 'draft-7', legacyHeaders: false,
        message: { message: 'Too many registration attempts. Try again later.' }
    });
    const unavailable = (res) => res.status(503).json({ message: 'Company registration is currently unavailable.' });
    const gate = (req, res, next) => available() ? next() : unavailable(res);
    router.get('/status', (req, res) => res.json({ available: available() }));
    router.post('/request', gate, limiter(5), async (req, res) => {
        try {
            if (!req.is('application/json')) return res.status(415).json({ message: 'JSON required.' });
            const result = await request(req.body);
            if (result.status === 'disabled') return unavailable(res);
            if (result.status === 'invalid') return res.status(400).json({ message: 'Enter a valid company, administrator name and email.' });
            if (result.status !== 'accepted') throw new Error('Unexpected registration result');
            return res.status(202).json({ message: 'If registration is available for this address, check your email for a verification link. Allow a few minutes; if no email arrives, check spam or try again after 30 minutes.' });
        } catch {
            console.error('Registration request failed');
            return res.status(503).json({ message: 'Registration could not be processed. Try again later.' });
        }
    });
    router.post('/complete', gate, limiter(8), async (req, res) => {
        try {
            if (!req.is('application/json')) return res.status(415).json({ message: 'JSON required.' });
            const result = await complete(req.body);
            if (result.status === 'disabled') return unavailable(res);
            if (result.status === 'invalid') return res.status(400).json({ message: 'Invalid or expired link, email already registered, or invalid password. Request a new link or sign in.' });
            if (result.status !== 'created') throw new Error('Unexpected registration result');
            return res.status(201).json({ message: 'Your company account is ready. Sign in with your verified email and new password.' });
        } catch {
            console.error('Registration completion failed');
            return res.status(503).json({ message: 'Registration could not be completed. Try signing in or request a new link later.' });
        }
    });
    return router;
}
module.exports = createRegistrationRouter;
