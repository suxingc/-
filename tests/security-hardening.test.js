const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');
const main = read('src/main.js');
const modal = read('src/components/modal.js');
const license = read('src/components/license-handler.js');
const ipImport = read('src/components/ip-import-handler.js');

assert(main.includes('const approvedInstallerPaths = new Set()'));
assert(main.includes('approvedInstallerPaths.add(selectedPath.toLowerCase())'));
assert(main.includes('approvedInstallerPaths.add(path.resolve(destination).toLowerCase())'));
assert(main.includes('if (!approvedInstallerPaths.has(resolved.toLowerCase()))'));
assert(main.includes('approvedInstallerPaths.delete(resolved.toLowerCase())'));

assert(modal.includes('const escapeHtml = value'));
assert(modal.includes('${escapeHtml(message)}'));
assert(modal.includes('${escapeHtml(title)}'));
assert(modal.includes('${escapeHtml(defaultValue)}'));
assert(modal.includes('${escapeHtml(JSON.stringify(stateJson, null, 2))}'));
assert(!license.includes('${p.user ||'));
assert(ipImport.includes('<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>'));

console.log('security hardening tests passed');
