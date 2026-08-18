const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const LicenseManager = require('../src/utils/license-manager');

// 构造合法 payload（与授权工具相同的 HMAC-SHA256 签名）
function makePayload(overrides = {}) {
    const base = {
        user: '测试用户', machine: 'PC-AAAA-BBBB-CCCC', version: 'v2.21.0', tier: '高级版',
        activated_at: '2026-08-07 12:00:00', expires_at: '2027-08-07 12:00:00', permissions: ['全部功能']
    };
    const p = { ...base, ...overrides };
    const data = [p.user, p.machine, p.version, p.tier, p.activated_at, p.expires_at].join('|');
    const sig = crypto.createHmac('sha256', LicenseManager.SECRET_KEY).update(data, 'utf8').digest('hex').toUpperCase().slice(0, 12);
    p.license_code = `AI-${sig.slice(0, 4)}-${sig.slice(4, 8)}-${sig.slice(8, 12)}`;
    return p;
}

// 1. 合法授权通过
let result = LicenseManager.verifyLicense(makePayload(), 'PC-AAAA-BBBB-CCCC');
assert(result.ok, '合法授权应通过: ' + result.message);

// 2. 篡改权限/类型 → 签名不匹配（合法生成后改字段，不重新签名）
const legit = makePayload();
result = LicenseManager.verifyLicense({ ...legit, tier: '专业版' }, 'PC-AAAA-BBBB-CCCC');
assert(!result.ok && result.message.includes('签名'), '篡改应被签名校验拦截');

// 3. 设备不匹配
result = LicenseManager.verifyLicense(makePayload(), 'PC-1111-2222-3333');
assert(!result.ok && result.message.includes('设备'), '设备不匹配应被拦截');

// 4. 过期
result = LicenseManager.verifyLicense(makePayload({ expires_at: '2020-01-01 00:00:00' }), 'PC-AAAA-BBBB-CCCC');
assert(!result.ok && result.message.includes('过期'), '过期授权应被拦截');

// 5. 永久授权通过
result = LicenseManager.verifyLicense(makePayload({ expires_at: '永久' }), 'PC-AAAA-BBBB-CCCC');
assert(result.ok, '永久授权应通过');

// 6. 损坏文件
result = LicenseManager.verifyLicense(null);
assert(!result.ok, 'null 应判为损坏');

// 7. activateFromFile：合法文件复制到 userdata/license.key
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-novel-license-'));
const oldCwd = process.cwd();
process.chdir(tempRoot);
fs.mkdirSync(path.join(tempRoot, 'userdata'), { recursive: true });
try {
    const realMachine = LicenseManager.getMachineCode();
    assert(/^PC-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(realMachine), `机器码格式错误: ${realMachine}`);
    const payload = makePayload({ machine: realMachine });
    const file = path.join(tempRoot, 'incoming.key');
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
    const act = LicenseManager.activateFromFile(file);
    assert(act.ok, '合法文件激活应成功: ' + act.message);
    assert(fs.existsSync(path.join(tempRoot, 'userdata', 'license.key')), '激活后应写入 userdata/license.key');

    // 篡改文件激活失败（合法生成后改字段）
    const legit2 = makePayload({ machine: realMachine });
    fs.writeFileSync(file, JSON.stringify({ ...legit2, tier: '专业版' }, null, 2), 'utf8');
    const actBad = LicenseManager.activateFromFile(file);
    assert(!actBad.ok, '篡改文件激活应失败');

    // loadLicense 读取激活状态
    const loaded = LicenseManager.loadLicense();
    assert(loaded.activated === false || loaded.activated === true, 'loadLicense 应返回激活状态字段');
} finally {
    process.chdir(oldCwd);
}

console.log('license manager tests passed');
