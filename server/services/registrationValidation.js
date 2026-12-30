const {
    text,
    email,
    password
} = require('./accountValidation');

function registrationInput(body) {
    if (!body || typeof body !== 'object' ||
        Array.isArray(body)) {
        return null;
    }

    const allowedFields = [
        'companyName',
        'adminName',
        'email',
        'password',
        'confirmPassword'
    ];

    if (Object.keys(body).some(
        field => !allowedFields.includes(field)
    )) {
        return null;
    }

    if (
        !text(body.companyName, 120) ||
        !text(body.adminName, 120) ||
        !email(body.email) ||
        !password(body.password) ||
        body.password !== body.confirmPassword
    ) {
        return null;
    }

    return {
        companyName: body.companyName.trim(),
        adminName: body.adminName.trim(),
        email: body.email.trim().toLowerCase(),
        password: body.password
    };
}

module.exports = { registrationInput };
