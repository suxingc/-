const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'src/ver.json'), 'utf8'));
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');

assert.strictEqual(pkg.version, '2.24.55-api');
assert.strictEqual(lock.version, pkg.version);
assert.strictEqual(lock.packages[''].version, pkg.version);
assert.strictEqual(manifest.version, pkg.version);
assert(html.includes(`id="app-version">v${pkg.version}</span>`));
assert(html.includes(`id="about-version">${pkg.version}</span>`));

console.log('version sync tests passed');
