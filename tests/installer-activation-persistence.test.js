const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const installer = fs.readFileSync(path.join(root, 'build', 'activation.nsh'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

assert(installer.includes('Function CheckPreviousActivation'), '安装器必须检查当前电脑已有激活记录');
assert(installer.includes('ReadRegStr') && installer.includes('"license"'), '安装器必须读取旧激活码');
assert(installer.includes('ReadRegDWORD') && installer.includes('"activated"'), '安装器必须读取旧激活状态');
assert(installer.includes('verify-license.ps1'), '旧激活码必须按当前机器码重新验证，不能只相信标记');
assert(installer.includes('StrCpy $ActPreviousValid "1"'), '验证成功必须记录为已激活');
assert(/\$ActPreviousValid\s*==\s*"1"[\s\S]{0,160}Abort/.test(installer), '已有有效激活时必须跳过输入页面');
assert(installer.includes('WriteRegStr HKCU') && installer.includes('"license" "$1"'), '首次激活仍需持久保存激活码');
assert.strictEqual(pkg.build.nsis.deleteAppDataOnUninstall, false, '卸载升级不得删除用户授权数据');
assert(!/DeleteRegKey[\s\S]*AI小说IP孵化平台/.test(installer), '卸载或升级不得删除激活注册表');
assert(!installer.includes('activation-debug.log'), '安装器不得把激活码写入临时调试日志');

console.log('installer activation persistence tests passed');
