const roles = ['admin', 'manager', 'technician'];
const text = (value, max, min = 1) => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
const email = value => text(value, 254) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const password = value => typeof value === 'string' && value.length >= 12 && value.length <= 128 && !/^\s+$/.test(value);
function employeeInput(body, creating = false) {
    if (!body || !text(body.name, 120) || !email(body.email) || !roles.includes(body.role) || (creating && !password(body.password))) return null;
    return { name: body.name.trim(), email: body.email.trim().toLowerCase(), role: body.role };
}
module.exports = { roles, text, email, password, employeeInput };
