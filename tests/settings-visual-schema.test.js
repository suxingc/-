const assert = require('assert');
const { isInternalField } = require('../src/utils/settings-visual-schema');

assert.strictEqual(isInternalField('_novel_template'), true);
assert.strictEqual(isInternalField('schemaVersion'), true);
assert.strictEqual(isInternalField('_internal'), true);
assert.strictEqual(isInternalField('relationships'), false);
assert.strictEqual(isInternalField('personality'), false);

console.log('settings visual schema tests passed');
