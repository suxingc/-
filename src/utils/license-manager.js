// 授权管理模块（机器码绑定授权激活系统）
// 与「AI小说机器码授权工具」(LicenseTool/license_tool.py) 算法保持一致：
// 机器码 = SHA256(CPU|硬盘|主板|系统标识|注册表设备标识) → PC-XXXX-XXXX-XXXX
// 设备标识统一存 HKCU\SOFTWARE\AINovelWriter\License\DeviceId（普通权限可读写，两边共享）
// 授权文件 license.key = JSON payload + license_code(HMAC-SHA256 签名，防篡改)
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SECRET_KEY = Buffer.from('AI-Novel-Writer-License-v1-2026#PrivateKey', 'utf8');
const MACHINE_PREFIX = 'PC';
const LICENSE_PREFIX = 'AI';

// 机器码缓存：硬件标识每次启动重算要跑 4 次 PowerShell（3-6 秒），
// 而硬件几乎不变 → 缓存到 userdata/.machine-cache，仅首次启动计算。
// 授权页点击「刷新机器码」时才强制重算。
const CACHE_FILE = () => path.join(process.cwd(), 'userdata', '.machine-cache');
let _machineCache = null;

function _ps(cmd) {
    try {
        const out = execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', timeout: 20000, windowsHide: true });
        return out.trim();
    } catch (_) {
        return '';
    }
}

function _registryId() {
    try {
        const out = execFileSync('reg', ['query', 'HKCU\\SOFTWARE\\AINovelWriter\\License', '/v', 'DeviceId'], { encoding: 'utf8', windowsHide: true });
        const match = out.match(/DeviceId\s+REG_SZ\s+([0-9a-fA-F]+)/);
        if (match && match[1]) return match[1];
    } catch (_) { /* 不存在则创建 */ }
    const id = crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex');
    try {
        execFileSync('reg', ['add', 'HKCU\\SOFTWARE\\AINovelWriter\\License', '/v', 'DeviceId', '/t', 'REG_SZ', '/d', id, '/f'], { encoding: 'utf8', windowsHide: true });
    } catch (_) { /* 写失败时机器码退化为仅硬件项 */ }
    return id;
}

/** 强制重算机器码（首次调用或授权页手动刷新时）。 */
function computeMachineCode() {
    const cpu = _ps('(Get-CimInstance Win32_Processor | Select-Object -First 1).ProcessorId');
    const hdd = _ps('(Get-CimInstance Win32_DiskDrive | Where-Object {$_.SerialNumber} | Select-Object -First 1).SerialNumber');
    const board = _ps('(Get-CimInstance Win32_BaseBoard).SerialNumber');
    const sysid = _ps('(Get-CimInstance Win32_ComputerSystemProduct).UUID');
    const device = _registryId();
    const raw = [cpu, hdd, board, sysid, device].join('|');
    const digest = crypto.createHash('sha256').update(raw, 'utf8').digest('hex').toUpperCase();
    return `${MACHINE_PREFIX}-${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}`;
}

/** 读取缓存机器码；不存在则计算并写缓存。 */
function readCachedMachineCode() {
    if (_machineCache) return _machineCache;
    const file = CACHE_FILE();
    try {
        if (fs.existsSync(file)) {
            const cached = fs.readFileSync(file, 'utf8').trim();
            if (/^PC-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(cached)) {
                _machineCache = cached;
                return cached;
            }
        }
    } catch (_) { /* 缓存损坏则重算 */ }
    const code = computeMachineCode();
    try {
        fs.writeFileSync(file, code, 'utf8');
    } catch (_) { /* 写失败仅影响下次启动速度 */ }
    _machineCache = code;
    return code;
}

/** 生成本机机器码（带缓存，启动快）。 */
function getMachineCode() {
    return readCachedMachineCode();
}

/** 验证授权 payload（与授权工具 verify_license 一致）。 */
function verifyLicense(payload, machineCode) {
    try {
        if (!payload || typeof payload !== 'object') return { ok: false, message: '授权文件格式无效。' };
        const data = [payload.user, payload.machine, payload.version, payload.tier, payload.activated_at, payload.expires_at].join('|');
        const expected = crypto.createHmac('sha256', SECRET_KEY).update(data, 'utf8').digest('hex').toUpperCase().slice(0, 12);
        const given = String(payload.license_code || '').replace(new RegExp(`^${LICENSE_PREFIX}-`), '').replace(/-/g, '');
        if (expected !== given) return { ok: false, message: '签名不匹配：授权文件可能被篡改。' };
        if (machineCode && payload.machine && payload.machine !== machineCode) {
            return { ok: false, message: '设备不匹配：授权绑定的是另一台设备。' };
        }
        if (payload.expires_at && payload.expires_at !== '永久') {
            const exp = new Date(String(payload.expires_at).replace(' ', 'T'));
            if (!isNaN(exp.getTime()) && Date.now() > exp.getTime()) {
                return { ok: false, message: `授权已过期（${payload.expires_at}）。` };
            }
        }
        return { ok: true, message: '授权有效。', payload };
    } catch (error) {
        return { ok: false, message: `授权文件损坏：${error.message}` };
    }
}

/** 本机授权文件路径：userdata/license.key */
function licenseFilePath() {
    return path.join(process.cwd(), 'userdata', 'license.key');
}

/** 读取并验证当前设备授权状态。 */
function loadLicense() {
    const file = licenseFilePath();
    if (!fs.existsSync(file)) return { ok: false, message: '尚未激活。', activated: false };
    try {
        const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
        const result = verifyLicense(payload, getMachineCode());
        return { ...result, activated: result.ok, payload: result.ok ? payload : null };
    } catch (_) {
        return { ok: false, message: '授权文件损坏，请重新导入。', activated: false, payload: null };
    }
}

/** 从外部 license.key 文件导入激活（验证通过后复制到 userdata/license.key）。 */
function activateFromFile(filePath) {
    try {
        if (!fs.existsSync(filePath)) return { ok: false, message: '授权文件不存在。' };
        const payload = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const machine = getMachineCode();
        const result = verifyLicense(payload, machine);
        if (!result.ok) return result;
        const dir = path.dirname(licenseFilePath());
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(licenseFilePath(), JSON.stringify(payload, null, 2), 'utf8');
        return { ok: true, message: '激活成功，本机已绑定该授权。', payload };
    } catch (error) {
        return { ok: false, message: `激活失败：${error.message}` };
    }
}

module.exports = { getMachineCode, computeMachineCode, verifyLicense, loadLicense, activateFromFile, licenseFilePath, SECRET_KEY };
