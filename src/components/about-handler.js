(function() {
    const { ipcRenderer } = require('electron');

    let currentVersion = '';
    let latestManifest = null;
    let pendingInstallerPath = '';

    const byId = id => document.getElementById(id);

    function setState(message, type = '') {
        const element = byId('updater-state');
        if (!element) return;
        element.textContent = message;
        element.className = `updater-state${type ? ` ${type}` : ''}`;
    }

    function setResult(message) {
        const element = byId('updater-result');
        if (element) element.textContent = message;
    }

    async function saveSettings(showMessage = true) {
        const saved = await ipcRenderer.invoke('updater:save-settings', {
            manifestUrl: byId('updater-manifest-url')?.value.trim() || '',
            autoCheck: Boolean(byId('updater-auto-check')?.checked)
        });
        if (showMessage) {
            setState('设置已保存', 'success');
            setResult(saved.manifestUrl ? '远程更新地址已保存。' : '已保存；未填写远程地址时仍可使用本地安装包更新。');
        }
        return saved;
    }

    async function checkUpdate(automatic = false) {
        const manifestUrl = byId('updater-manifest-url')?.value.trim() || '';
        if (!manifestUrl) {
            if (!automatic) await Modal.alert('请先填写远程更新清单地址，或者选择本地安装包。', '没有更新地址');
            setState('未配置远程地址', 'warning');
            return null;
        }
        setState('正在检查…');
        setResult('正在连接更新服务器。');
        const result = await ipcRenderer.invoke('updater:check', manifestUrl);
        latestManifest = result.manifest;
        if (!result.hasUpdate) {
            byId('btn-download-update').disabled = true;
            setState('已经是最新版', 'success');
            setResult(`当前版本：${result.currentVersion}\n远程版本：${result.manifest.version}\n\n${result.manifest.notes || '暂无更新说明。'}`);
            return result;
        }

        byId('btn-download-update').disabled = false;
        setState(`发现 ${result.manifest.version}`, 'warning');
        setResult(`当前版本：${result.currentVersion}\n发现新版：${result.manifest.version}\n\n${result.manifest.notes || '暂无更新说明。'}`);
        if (automatic && await Modal.confirm(`发现新版 ${result.manifest.version}。\n\n${result.manifest.notes || ''}\n\n是否立即下载？`, '发现软件更新')) {
            await downloadUpdate();
        }
        return result;
    }

    async function downloadUpdate() {
        if (!latestManifest) throw new Error('请先检查远程更新。');
        const button = byId('btn-download-update');
        button.disabled = true;
        button.textContent = '下载中…';
        setState('正在下载…');
        setResult(`正在下载 ${latestManifest.version}，请勿关闭软件。`);
        try {
            const result = await ipcRenderer.invoke('updater:download', latestManifest);
            pendingInstallerPath = result.path;
            byId('btn-install-update').disabled = false;
            setState(result.verified ? '下载并校验完成' : '下载完成', 'success');
            setResult(`安装包已保存：\n${result.path}\n\n${result.verified ? 'SHA-256 校验通过。' : '清单未提供 SHA-256，请确认更新来源可信。'}`);
            if (await Modal.confirm('新版已下载完成，是否关闭软件并开始覆盖安装？', '准备安装更新')) {
                await installUpdate();
            }
        } finally {
            button.textContent = '下载新版';
            button.disabled = !latestManifest;
        }
    }

    async function installUpdate() {
        if (!pendingInstallerPath) throw new Error('尚未选择或下载新版安装包。');
        if (!await Modal.confirm('安装更新会关闭当前软件。请先确认所有正文均已保存。\n\n确定开始覆盖安装吗？', '覆盖安装确认')) return;
        setState('即将启动安装程序', 'warning');
        await ipcRenderer.invoke('updater:install', pendingInstallerPath);
    }

    ipcRenderer.invoke('get-version').then(verData => {
        if (!verData) return;
        currentVersion = verData.version || '';
        if (byId('about-version') && currentVersion) byId('about-version').textContent = currentVersion;
        if (byId('about-build-date') && verData.buildDate) byId('about-build-date').textContent = verData.buildDate;
    });

    ipcRenderer.invoke('updater:get-settings').then(settings => {
        currentVersion = settings.currentVersion || currentVersion;
        if (byId('updater-manifest-url')) byId('updater-manifest-url').value = settings.manifestUrl || '';
        if (byId('updater-auto-check')) byId('updater-auto-check').checked = Boolean(settings.autoCheck);
        setState(settings.autoCheck ? '已开启自动检查' : '手动检查');
        if (settings.autoCheck && settings.manifestUrl) {
            setTimeout(() => checkUpdate(true).catch(error => {
                setState('自动检查失败', 'error');
                setResult(error.message);
            }), 1800);
        }
    }).catch(error => {
        setState('读取设置失败', 'error');
        setResult(error.message);
    });

    ipcRenderer.on('updater:download-progress', (_event, progress) => {
        const percent = Number(progress?.percent || 0);
        if (byId('update-progress-bar')) byId('update-progress-bar').style.width = `${percent}%`;
        setState(progress?.total ? `下载 ${percent}%` : '正在下载…');
    });

    byId('btn-save-update-settings')?.addEventListener('click', () => saveSettings().catch(error => Modal.alert(error.message, '保存失败')));
    byId('btn-check-update')?.addEventListener('click', async () => {
        try { await saveSettings(false); await checkUpdate(false); } catch (error) { setState('检查失败', 'error'); setResult(error.message); await Modal.alert(error.message, '检查更新失败'); }
    });
    byId('btn-select-local-update')?.addEventListener('click', async () => {
        try {
            const result = await ipcRenderer.invoke('updater:select-installer');
            if (result.canceled) return;
            pendingInstallerPath = result.path;
            byId('btn-install-update').disabled = false;
            setState('已选择本地安装包', 'success');
            setResult(`待安装文件：\n${result.path}`);
        } catch (error) { await Modal.alert(error.message, '选择失败'); }
    });
    byId('btn-download-update')?.addEventListener('click', () => downloadUpdate().catch(error => { setState('下载失败', 'error'); setResult(error.message); Modal.alert(error.message, '下载更新失败'); }));
    byId('btn-install-update')?.addEventListener('click', () => installUpdate().catch(error => Modal.alert(error.message, '启动安装失败')));
})();
