const assert = require('assert');
const { compareVersions, isAllowedRemoteUrl, validateManifest } = require('../src/utils/update-manager');

assert.strictEqual(compareVersions('2.7.0-api', '2.6.0-api'), 1);
assert.strictEqual(compareVersions('2.6.0-api', '2.6.0-api'), 0);
assert.strictEqual(compareVersions('2.5.9', '2.6.0'), -1);
assert.strictEqual(isAllowedRemoteUrl('https://example.com/update.json'), true);
assert.strictEqual(isAllowedRemoteUrl('http://example.com/update.json'), false);
assert.strictEqual(isAllowedRemoteUrl('http://127.0.0.1:8080/update.json'), true);
const manifest = validateManifest({ version: '2.7.0-api', url: 'https://example.com/app.exe', sha256: 'a'.repeat(64), notes: '更新说明' });
assert.strictEqual(manifest.version, '2.7.0-api');
assert.throws(() => validateManifest({ version: '2.7', url: 'https://example.com/app.exe' }), /版本号/);
assert.throws(() => validateManifest({ version: '2.7.0', url: 'http://example.com/app.exe' }), /HTTPS/);
console.log('update manager tests passed');
