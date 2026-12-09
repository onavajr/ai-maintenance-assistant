const MAX_MACHINE_NAME_LENGTH = 160;
const MAX_MACHINE_CURSOR_LENGTH = 4096;

const MACHINE_NAME_ERROR =
    'Machine name must be a non-blank string of at most ' +
    MAX_MACHINE_NAME_LENGTH +
    ' characters without control characters';

function isValidMachineName(name) {
    return (
        typeof name === 'string' &&
        name.trim().length > 0 &&
        name.length <= MAX_MACHINE_NAME_LENGTH &&
        !/[\u0000-\u001f\u007f-\u009f]/.test(name)
    );
}

function isValidMachineCursorEncoding(value) {
    if (
        typeof value !== 'string' ||
        value.length === 0 ||
        value.length > MAX_MACHINE_CURSOR_LENGTH ||
        !/^[A-Za-z0-9_-]+$/.test(value)
    ) {
        return false;
    }

    return Buffer.from(value, 'base64url')
        .toString('base64url') === value;
}

function decodeMachineCursor(value, term) {
    if (!isValidMachineCursorEncoding(value)) {
        return null;
    }

    try {
        const decoded = new TextDecoder(
            'utf-8',
            { fatal: true }
        ).decode(Buffer.from(value, 'base64url'));

        const cursor = JSON.parse(decoded);

        if (
            !cursor ||
            typeof cursor !== 'object' ||
            Array.isArray(cursor) ||
            Object.keys(cursor).length !== 4 ||
            cursor.v !== 1 ||
            cursor.q !== term ||
            typeof cursor.name !== 'string' ||
            typeof cursor.id !== 'string' ||
            !/^[a-f0-9]{24}$/i.test(cursor.id)
        ) {
            return null;
        }

        return cursor;

    } catch {
        return null;
    }
}

module.exports = {
    MAX_MACHINE_NAME_LENGTH,
    MAX_MACHINE_CURSOR_LENGTH,
    MACHINE_NAME_ERROR,
    isValidMachineName,
    isValidMachineCursorEncoding,
    decodeMachineCursor
};
