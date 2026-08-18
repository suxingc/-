const INTERNAL_FIELD_NAMES = new Set([
    'schemaVersion',
    '_novel_template'
]);

function isInternalField(key = '') {
    const name = String(key || '').trim();
    return !name || name.startsWith('_') || INTERNAL_FIELD_NAMES.has(name);
}

module.exports = { isInternalField };
