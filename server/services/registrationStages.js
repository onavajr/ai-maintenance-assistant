const {
    text,
    email,
    password
} = require('./accountValidation');

const {
    hashToken
} = require('./registrationToken');

function allowed(body, fields) {
    return body &&
        typeof body === 'object' &&
        !Array.isArray(body) &&
        Object.keys(body).every(
            key => fields.includes(key)
        );
}

function requestInput(body) {
    if (!allowed(body, [
        'companyName',
        'adminName',
        'email'
    ])) return null;

    if (
        !text(body.companyName, 120) ||
        !text(body.adminName, 120) ||
        /[\x00-\x1f\x7f]/.test(body.companyName + body.adminName) ||
        !email(body.email) ||
        /[,;<>]/.test(body.email)
    ) return null;

    return {
        companyName: body.companyName.trim(),
        adminName: body.adminName.trim(),
        email: body.email.trim().toLowerCase()
    };
}

function completionInput(body) {
    if (!allowed(body, [
        'token',
        'password',
        'confirmPassword'
    ])) return null;

    const tokenHash = hashToken(body.token);

    if (
        !tokenHash ||
        !password(body.password) ||
        body.password !== body.confirmPassword
    ) return null;

    return {
        tokenHash,
        password: body.password
    };
}

module.exports = {
    requestInput,
    completionInput
};
