// 设备授权激活页：显示本机机器码 + 授权状态 + 导入 license.key
(function () {
    const LicenseManager = require('../utils/license-manager');
    const byId = id => document.getElementById(id);
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
    if (!byId('lic-machine')) return;

    function refreshStatus(forceRecalc) {
        let machine = '';
        try {
            machine = forceRecalc ? LicenseManager.computeMachineCode() : LicenseManager.getMachineCode();
        } catch (_) { }
        byId('lic-machine').textContent = machine || '（读取失败，请以管理员身份运行）';
        byId('lic-machine').dataset.machine = machine;

        const state = LicenseManager.loadLicense();
        const box = byId('lic-status');
        if (state.activated) {
            const p = state.payload || {};
            box.className = 'license-status activated';
            box.innerHTML = `<b>✅ 已激活</b><span>用户：${escapeHtml(p.user)} ｜ 版本：${escapeHtml(p.version)} ｜ 类型：${escapeHtml(p.tier)} ｜ 有效期至：${escapeHtml(p.expires_at)}</span><small>授权绑定本机：${escapeHtml(p.machine)}</small>`;
        } else {
            box.className = 'license-status inactive';
            box.innerHTML = `<b>🔒 未激活</b><span>${escapeHtml(state.message || '尚未激活。')}</span><small>将本机机器码发给管理员，导入 license.key 后解锁全部功能。</small>`;
        }
    }

    byId('btn-lic-refresh')?.addEventListener('click', () => {
        byId('btn-lic-refresh').textContent = '🔄 采集中…';
        byId('btn-lic-refresh').disabled = true;
        // 强制重算较慢（PowerShell 采集硬件），异步执行不卡界面
        setTimeout(() => {
            try {
                refreshStatus(true);
                Modal.alert('机器码已刷新。', '设备授权');
            } catch (_) {
                Modal.alert('采集失败，请以管理员身份运行。', '设备授权');
            } finally {
                byId('btn-lic-refresh').textContent = '🔄 刷新';
                byId('btn-lic-refresh').disabled = false;
            }
        }, 30);
    });

    byId('btn-lic-copy')?.addEventListener('click', () => {
        const machine = byId('lic-machine').textContent.trim();
        if (!machine || machine.includes('读取失败')) return;
        try {
            navigator.clipboard.writeText(machine);
            Modal.alert('机器码已复制。', '设备授权');
        } catch (_) {
            Modal.alert(machine, '本机机器码');
        }
    });

    byId('btn-lic-import')?.addEventListener('click', () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.key,.json';
        input.onchange = async () => {
            const file = input.files && input.files[0];
            if (!file) return;
            const result = LicenseManager.activateFromFile(file.path);
            refreshStatus();
            Modal.alert(result.message, result.ok ? '激活成功' : '激活失败');
        };
        input.click();
    });

    refreshStatus();
    window.addEventListener('focus', () => {
        if (byId('page-license')?.classList.contains('active')) refreshStatus();
    });
})();
