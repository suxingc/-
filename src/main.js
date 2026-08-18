const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { installOutputGuards, safeWriteLine } = require('./utils/safe-output');
const { preparePersistentWorkspace } = require('./utils/persistent-data');
const {
    compareVersions,
    isAllowedRemoteUrl,
    validateManifest,
    sha256File,
    downloadFile
} = require('./utils/update-manager');

// Electron may outlive the terminal/launcher that started it.  A closed stdout
// pipe must never terminate the GUI process.
installOutputGuards();

let mainWindow = null;
let splashWindow = null;
let continuityPlannerWindow = null;
let persistentData = null;
const approvedInstallerPaths = new Set();
const originalWorkingDirectory = process.cwd();
const gotTheLock = app.requestSingleInstanceLock();

// 设置应用图标路径
const iconPath = path.join(__dirname, 'logo.ico');

if (!gotTheLock) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
        }
    });

    app.whenReady().then(() => {
        const storageSettings = loadStorageSettings();
        persistentData = preparePersistentWorkspace({
            userDataDir: app.getPath('userData'),
            originalCwd: originalWorkingDirectory,
            appPath: app.getAppPath(),
            workspaceDir: storageSettings.workspaceDir,
            logger: message => safeWriteLine(process.stdout, message)
        });
        safeWriteLine(process.stdout, `写作数据目录：${persistentData.dataDir}`);

        // Windows 系统设置任务栏图标
        if (process.platform === 'win32') {
            app.setAppUserModelId('com.ainovel.writer.desktop.v2');
        }
        
        createSplashWindow();
        // 主窗口立即并行加载；启动页只展示真实加载状态，不再人为等待。
        createMainWindow();
    });
}

// 更新启动画面进度
function updateSplashProgress(progress, message) {
    if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.webContents.send('splash-progress', { progress, message });
    }
}

function createSplashWindow() {
    splashWindow = new BrowserWindow({
        width: 600,
        height: 400,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        webPreferences: {
            nodeIntegration: true,
            // 现有渲染组件依赖 CommonJS require；外部导航已由 applyWindowSecurity 封锁。
            contextIsolation: false,
            enableRemoteModule: false
        },
        icon: iconPath
    });

    splashWindow.loadFile(path.join(__dirname, 'pages', 'splash.html'));
    splashWindow.webContents.once('did-finish-load', () => {
        updateSplashProgress(20, '正在载入创作界面…');
    });
    applyWindowSecurity(splashWindow);
}

function applyWindowSecurity(window) {
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => {
        const currentUrl = window.webContents.getURL();
        if (currentUrl && url !== currentUrl) {
            event.preventDefault();
        }
    });
}

function installGlobalRefreshMenu(window) {
    window.webContents.on('context-menu', (_event, params) => {
        const template = [];
        if (params.isEditable) {
            template.push(
                { label: '撤销', role: 'undo', enabled: params.editFlags.canUndo },
                { label: '重做', role: 'redo', enabled: params.editFlags.canRedo },
                { type: 'separator' },
                { label: '剪切', role: 'cut', enabled: params.editFlags.canCut },
                { label: '复制', role: 'copy', enabled: params.editFlags.canCopy },
                { label: '粘贴', role: 'paste', enabled: params.editFlags.canPaste },
                { label: '全选', role: 'selectAll', enabled: params.editFlags.canSelectAll },
                { type: 'separator' }
            );
        } else if (params.selectionText) {
            template.push({ label: '复制', role: 'copy' }, { type: 'separator' });
        }

        template.push(
            {
                label: '刷新当前界面',
                accelerator: 'F5',
                click: () => {
                    if (!window.isDestroyed()) window.webContents.reload();
                }
            },
            {
                label: '强制刷新（忽略缓存）',
                accelerator: 'Ctrl+F5',
                click: () => {
                    if (!window.isDestroyed()) window.webContents.reloadIgnoringCache();
                }
            }
        );
        Menu.buildFromTemplate(template).popup({ window });
    });

    window.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown' || String(input.key).toUpperCase() !== 'F5') return;
        event.preventDefault();
        if (input.control) window.webContents.reloadIgnoringCache();
        else window.webContents.reload();
    });
}

function createMainWindow() {
    const aspectRatio = 16 / 9;
    const width = 1280;
    const height = Math.round(width / aspectRatio);

    mainWindow = new BrowserWindow({
        width: width,
        height: height,
        minWidth: 1024,
        minHeight: Math.round(1024 / aspectRatio),
        frame: false,
        show: false,
        webPreferences: {
            nodeIntegration: true,
            // 兼容现有本地组件；禁止远程模块并阻止任何外部页面导航。
            contextIsolation: false,
            enableRemoteModule: false,
            webviewTag: false,
            // UI-PERF-001：避免窗口闲置/失焦后第一次侧栏点击需要唤醒渲染器。
            backgroundThrottling: false
        },
        icon: iconPath
    });

    mainWindow.loadFile(path.join(__dirname, 'pages', 'index.html'));
    mainWindow.webContents.once('did-finish-load', () => {
        updateSplashProgress(95, '创作空间即将开启…');
    });
    applyWindowSecurity(mainWindow);
    installGlobalRefreshMenu(mainWindow);


    // 将渲染进程的日志重定向到主进程控制台
    mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
        // 过滤掉 Electron 安全警告
        if (message.includes('Electron Security Warning')) {
            return;
        }
        
        const levels = ['LOG', 'WARNING', 'ERROR'];
        safeWriteLine(process.stdout, `[渲染进程] ${levels[level] || 'LOG'}: ${message}`);
    });

    mainWindow.once('ready-to-show', () => {
        if (splashWindow) {
            splashWindow.close();
            splashWindow = null;
        }
        mainWindow.maximize();
        mainWindow.show();
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

function openContinuityPlanner(payload = {}) {
    const project = String(payload.project || '').trim();
    const chapter = Math.max(1, Number(payload.chapter) || 1);
    if (!project) throw new Error('请先选择小说项目');
    if (!continuityPlannerWindow || continuityPlannerWindow.isDestroyed()) {
        continuityPlannerWindow = new BrowserWindow({
            width: 1220,
            height: 840,
            minWidth: 820,
            minHeight: 620,
            parent: mainWindow || undefined,
            modal: false,
            show: false,
            backgroundColor: '#fbf7ff',
            webPreferences: {
                nodeIntegration: true,
                contextIsolation: false,
                enableRemoteModule: false,
                webviewTag: false,
                backgroundThrottling: false
            },
            icon: iconPath
        });
        applyWindowSecurity(continuityPlannerWindow);
        installGlobalRefreshMenu(continuityPlannerWindow);
        continuityPlannerWindow.once('ready-to-show', () => continuityPlannerWindow?.show());
        continuityPlannerWindow.on('closed', () => { continuityPlannerWindow = null; });
    }
    continuityPlannerWindow.loadFile(path.join(__dirname, 'pages', 'continuity-planner.html'), {
        query: { project, chapter: String(chapter) }
    });
    if (continuityPlannerWindow.isMinimized()) continuityPlannerWindow.restore();
    continuityPlannerWindow.focus();
    return { opened: true, project, chapter };
}

ipcMain.on('window-minimize', () => {
    if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window-maximize', () => {
    if (mainWindow) {
        if (mainWindow.isMaximized()) {
            mainWindow.unmaximize();
        } else {
            mainWindow.maximize();
        }
    }
});

ipcMain.on('window-close', () => {
    if (mainWindow) mainWindow.close();
});

ipcMain.handle('get-version', async () => {
    try {
        const verPath = path.join(__dirname, 'ver.json');
        const verData = fs.readFileSync(verPath, 'utf-8');
        return JSON.parse(verData);
    } catch (error) {
        return { version: '1.0.0', error: error.message };
    }
});

ipcMain.handle('continuity-planner:open', async (_event, payload) => openContinuityPlanner(payload));
ipcMain.on('continuity-planner:updated', (event, payload) => {
    if (!continuityPlannerWindow || event.sender !== continuityPlannerWindow.webContents) return;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('continuity-planner:updated', payload);
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

function storageSettingsPath() {
    return path.join(app.getPath('userData'), 'storage-settings.json');
}

function loadStorageSettings() {
    try {
        const parsed = JSON.parse(fs.readFileSync(storageSettingsPath(), 'utf8'));
        return { workspaceDir: String(parsed.workspaceDir || '').trim() };
    } catch (_) {
        return { workspaceDir: '' };
    }
}

function saveStorageSettings(workspaceDir) {
    const target = storageSettingsPath();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify({
        workspaceDir: String(workspaceDir || '').trim(),
        updatedAt: new Date().toISOString()
    }, null, 2), 'utf8');
}

function copyWritingData(sourceWorkspace, targetWorkspace) {
    const sourceData = path.join(sourceWorkspace, 'userdata');
    const targetData = path.join(targetWorkspace, 'userdata');
    if (!fs.existsSync(sourceData)) {
        fs.mkdirSync(targetData, { recursive: true });
        return;
    }
    fs.mkdirSync(targetData, { recursive: true });
    const sameLocation = (source, destination) => {
        try {
            if (!fs.existsSync(destination)) return false;
            return fs.realpathSync.native(source).toLowerCase() === fs.realpathSync.native(destination).toLowerCase();
        } catch (_) {
            return path.resolve(source).toLowerCase() === path.resolve(destination).toLowerCase();
        }
    };
    const copyEntry = (source, destination) => {
        if (sameLocation(source, destination)) return;
        fs.cpSync(source, destination, { recursive: true, dereference: true, force: true });
    };
    for (const name of fs.readdirSync(sourceData)) {
        const sourceEntry = path.join(sourceData, name);
        const targetEntry = path.join(targetData, name);
        if (name !== 'projects' || !fs.statSync(sourceEntry).isDirectory()) {
            copyEntry(sourceEntry, targetEntry);
            continue;
        }
        fs.mkdirSync(targetEntry, { recursive: true });
        for (const projectName of fs.readdirSync(sourceEntry)) {
            copyEntry(path.join(sourceEntry, projectName), path.join(targetEntry, projectName));
        }
    }
}

ipcMain.handle('storage:get-settings', async () => ({
    workspaceDir: persistentData?.workspaceDir || process.cwd(),
    defaultWorkspaceDir: persistentData?.defaultWorkspaceDir || path.join(app.getPath('userData'), 'workspace'),
    projectsDir: path.join(persistentData?.workspaceDir || process.cwd(), 'userdata', 'projects'),
    isCustom: Boolean(persistentData?.isCustom)
}));

ipcMain.handle('storage:select-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: '选择作品数据保存根目录',
        defaultPath: persistentData?.workspaceDir || app.getPath('documents'),
        properties: ['openDirectory', 'createDirectory']
    });
    return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('novel:select-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: '选择要导入的小说',
        properties: ['openFile', 'multiSelections'],
        filters: [
            { name: '小说文件', extensions: ['txt', 'docx', 'epub'] },
            { name: '所有文件', extensions: ['*'] }
        ]
    });
    return result.canceled ? [] : result.filePaths;
});

ipcMain.handle('storage:apply-directory', async (_event, requestedDirectory) => {
    const raw = String(requestedDirectory || '').trim();
    if (!raw || !path.isAbsolute(raw)) throw new Error('请输入完整的绝对路径，例如 D:\\AI小说作品。');
    const sourceWorkspace = path.resolve(persistentData?.workspaceDir || process.cwd());
    const targetWorkspace = path.resolve(raw);
    if (targetWorkspace === sourceWorkspace) return { changed: false, workspaceDir: sourceWorkspace };
    if (targetWorkspace.startsWith(sourceWorkspace + path.sep)) {
        throw new Error('新目录不能放在当前作品目录内部，请选择其他位置。');
    }
    fs.mkdirSync(targetWorkspace, { recursive: true });
    copyWritingData(sourceWorkspace, targetWorkspace);
    saveStorageSettings(targetWorkspace);
    return { changed: true, workspaceDir: targetWorkspace, projectsDir: path.join(targetWorkspace, 'userdata', 'projects') };
});

ipcMain.handle('storage:restore-default', async () => {
    const sourceWorkspace = path.resolve(persistentData?.workspaceDir || process.cwd());
    const defaultWorkspace = path.resolve(persistentData?.defaultWorkspaceDir || path.join(app.getPath('userData'), 'workspace'));
    if (sourceWorkspace !== defaultWorkspace) copyWritingData(sourceWorkspace, defaultWorkspace);
    saveStorageSettings('');
    return { changed: sourceWorkspace !== defaultWorkspace, workspaceDir: defaultWorkspace, projectsDir: path.join(defaultWorkspace, 'userdata', 'projects') };
});

ipcMain.handle('storage:restart', async () => {
    app.relaunch();
    app.exit(0);
    return true;
});

function updateSettingsPath() {
    return path.join(app.getPath('userData'), 'update-settings.json');
}

function loadUpdateSettings() {
    try {
        const filePath = updateSettingsPath();
        if (!fs.existsSync(filePath)) return { autoCheck: false, manifestUrl: '' };
        const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return { autoCheck: Boolean(saved.autoCheck), manifestUrl: String(saved.manifestUrl || '') };
    } catch (_) {
        return { autoCheck: false, manifestUrl: '' };
    }
}

function saveUpdateSettings(settings) {
    const manifestUrl = String(settings?.manifestUrl || '').trim();
    if (manifestUrl && !isAllowedRemoteUrl(manifestUrl)) {
        throw new Error('更新清单地址必须使用 HTTPS。');
    }
    const value = { autoCheck: Boolean(settings?.autoCheck), manifestUrl };
    fs.mkdirSync(path.dirname(updateSettingsPath()), { recursive: true });
    fs.writeFileSync(updateSettingsPath(), JSON.stringify(value, null, 2), 'utf8');
    return value;
}

async function fetchUpdateManifest(manifestUrl) {
    if (!isAllowedRemoteUrl(manifestUrl)) throw new Error('请填写有效的 HTTPS 更新清单地址。');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch(manifestUrl, {
            signal: controller.signal,
            headers: { 'User-Agent': 'AI-Novel-Writer-Updater' }
        });
        if (!response.ok) throw new Error(`检查更新失败：HTTP ${response.status}`);
        const text = await response.text();
        if (text.length > 100000) throw new Error('更新清单文件过大。');
        return validateManifest(JSON.parse(text));
    } catch (error) {
        if (error.name === 'AbortError') throw new Error('检查更新超时。');
        if (error instanceof SyntaxError) throw new Error('更新清单不是有效 JSON。');
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

ipcMain.handle('updater:get-settings', async () => ({
    ...loadUpdateSettings(),
    currentVersion: app.getVersion()
}));

ipcMain.handle('updater:save-settings', async (_event, settings) => saveUpdateSettings(settings));

ipcMain.handle('updater:check', async (_event, manifestUrl) => {
    const source = String(manifestUrl || loadUpdateSettings().manifestUrl || '').trim();
    const manifest = await fetchUpdateManifest(source);
    return {
        currentVersion: app.getVersion(),
        hasUpdate: compareVersions(manifest.version, app.getVersion()) > 0,
        manifest
    };
});

ipcMain.handle('updater:select-installer', async () => {
    const result = await dialog.showOpenDialog(mainWindow || undefined, {
        title: '选择新版安装包',
        properties: ['openFile'],
        filters: [{ name: 'Windows 安装程序', extensions: ['exe'] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true, path: '' };
    const selectedPath = path.resolve(result.filePaths[0]);
    approvedInstallerPaths.add(selectedPath.toLowerCase());
    return { canceled: false, path: selectedPath };
});

ipcMain.handle('updater:download', async (_event, manifestInput) => {
    const manifest = validateManifest(manifestInput);
    const updatesDir = path.join(app.getPath('userData'), 'updates');
    const destination = path.join(updatesDir, `AI小说IP孵化平台安装包-v${manifest.version}.exe`);
    await downloadFile(manifest.url, destination, progress => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('updater:download-progress', progress);
    });
    if (manifest.sha256) {
        const actual = await sha256File(destination);
        if (actual.toLowerCase() !== manifest.sha256.toLowerCase()) {
            fs.unlinkSync(destination);
            throw new Error('安装包 SHA-256 校验失败，文件已删除。');
        }
    }
    approvedInstallerPaths.add(path.resolve(destination).toLowerCase());
    return { path: destination, version: manifest.version, verified: Boolean(manifest.sha256) };
});

ipcMain.handle('updater:install', async (_event, installerPath) => {
    const resolved = path.resolve(String(installerPath || ''));
    if (!resolved.toLowerCase().endsWith('.exe') || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        throw new Error('请选择有效的 Windows 安装包。');
    }
    if (!approvedInstallerPaths.has(resolved.toLowerCase())) {
        throw new Error('该安装包未经过本次更新流程确认，请重新选择或下载。');
    }
    approvedInstallerPaths.delete(resolved.toLowerCase());
    setTimeout(() => {
        try {
            const child = spawn(resolved, [], { detached: true, stdio: 'ignore', windowsHide: false });
            child.unref();
            app.quit();
        } catch (error) {
            safeWriteLine(process.stderr, `启动更新安装包失败：${error.message}`);
        }
    }, 500);
    return { scheduled: true };
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
    }
});

