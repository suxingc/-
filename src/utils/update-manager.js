const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');

function versionParts(value) {
    const match = String(value || '').match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
    return match ? match.slice(1, 5).map(part => Number(part || 0)) : [0, 0, 0, 0];
}

function compareVersions(left, right) {
    const a = versionParts(left);
    const b = versionParts(right);
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        if ((a[index] || 0) > (b[index] || 0)) return 1;
        if ((a[index] || 0) < (b[index] || 0)) return -1;
    }
    return 0;
}

function isAllowedRemoteUrl(value) {
    try {
        const url = new URL(String(value || ''));
        return url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname));
    } catch (_) {
        return false;
    }
}

function validateManifest(manifest) {
    if (!manifest || typeof manifest !== 'object') throw new Error('更新清单格式无效。');
    if (!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/i.test(String(manifest.version || ''))) {
        throw new Error('更新清单缺少有效版本号。');
    }
    if (!isAllowedRemoteUrl(manifest.url)) throw new Error('安装包地址必须使用 HTTPS。');
    if (!/\.exe(?:$|[?#])/i.test(manifest.url)) throw new Error('远程安装包必须是 .exe 文件。');
    if (manifest.sha256 && !/^[a-f0-9]{64}$/i.test(manifest.sha256)) throw new Error('SHA-256 校验值格式错误。');
    return {
        version: String(manifest.version),
        url: String(manifest.url),
        sha256: String(manifest.sha256 || '').toLowerCase(),
        notes: String(manifest.notes || ''),
        publishedAt: String(manifest.publishedAt || '')
    };
}

function sha256File(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('error', reject);
        stream.on('data', chunk => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

function downloadFile(url, destination, onProgress = () => {}, redirects = 0) {
    if (redirects > 5) return Promise.reject(new Error('更新地址重定向次数过多。'));
    if (!isAllowedRemoteUrl(url)) return Promise.reject(new Error('拒绝从不安全地址下载安装包。'));
    const client = String(url).startsWith('https:') ? https : http;
    return new Promise((resolve, reject) => {
        const request = client.get(url, { headers: { 'User-Agent': 'AI-Novel-Writer-Updater' } }, response => {
            if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
                response.resume();
                const redirected = new URL(response.headers.location, url).toString();
                downloadFile(redirected, destination, onProgress, redirects + 1).then(resolve, reject);
                return;
            }
            if (response.statusCode !== 200) {
                response.resume();
                reject(new Error(`下载安装包失败：HTTP ${response.statusCode}`));
                return;
            }
            const total = Number(response.headers['content-length'] || 0);
            let received = 0;
            const tempPath = `${destination}.download`;
            fs.mkdirSync(path.dirname(destination), { recursive: true });
            const output = fs.createWriteStream(tempPath);
            response.on('data', chunk => {
                received += chunk.length;
                onProgress({ received, total, percent: total ? Math.round(received / total * 100) : 0 });
            });
            response.pipe(output);
            output.on('finish', () => {
                output.close(() => {
                    fs.copyFileSync(tempPath, destination);
                    fs.unlinkSync(tempPath);
                    resolve(destination);
                });
            });
            output.on('error', error => {
                response.destroy();
                reject(error);
            });
        });
        request.setTimeout(30000, () => request.destroy(new Error('下载安装包超时。')));
        request.on('error', reject);
    });
}

module.exports = {
    versionParts,
    compareVersions,
    isAllowedRemoteUrl,
    validateManifest,
    sha256File,
    downloadFile
};
