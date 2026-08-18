const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const packageJson = require(path.join(root, 'package.json'));
const mainSource = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
const appId = packageJson.build.appId;

assert(appId && appId !== 'local.api.novel.writer', '必须使用新的稳定应用身份，避开旧任务栏图标缓存');
assert(mainSource.includes(`app.setAppUserModelId('${appId}')`), '运行时 AppUserModelID 必须与安装器 appId 一致');
assert(/^\d+\.\d+\.\d+-api$/.test(packageJson.version), 'API 纯净版必须使用可升级的语义版本号');
assert.strictEqual(packageJson.build.nsis.guid, 'a3ce3e73-8a54-575d-9b29-743fb89b0627', '升级安装必须沿用旧版卸载身份');

console.log('windows app identity tests passed');
