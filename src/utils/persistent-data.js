const fs = require('fs');
const path = require('path');

const DATA_FOLDER_NAME = 'userdata';
const WORKSPACE_FOLDER_NAME = 'workspace';
const MIGRATION_MARKER = '.persistent-data-v1.json';

function hasEntries(directory) {
    try {
        return fs.existsSync(directory) && fs.readdirSync(directory).length > 0;
    } catch (_) {
        return false;
    }
}

function copyDirectory(source, destination) {
    fs.mkdirSync(destination, { recursive: true });
    fs.cpSync(source, destination, {
        recursive: true,
        dereference: true,
        force: false,
        errorOnExist: false
    });
}

/**
 * 将写作数据放到 Electron 的 userData 目录下。
 * NSIS 卸载只删除程序文件，默认不会删除这里，因此重装后可以直接恢复。
 */
function preparePersistentWorkspace(options) {
    const userDataDir = path.resolve(options.userDataDir);
    const originalCwd = path.resolve(options.originalCwd || process.cwd());
    const appPath = options.appPath ? path.resolve(options.appPath) : '';
    const logger = typeof options.logger === 'function' ? options.logger : () => {};
    const defaultWorkspaceDir = path.join(userDataDir, WORKSPACE_FOLDER_NAME);
    const requestedWorkspaceDir = String(options.workspaceDir || '').trim();
    const workspaceDir = requestedWorkspaceDir ? path.resolve(requestedWorkspaceDir) : defaultWorkspaceDir;
    const dataDir = path.join(workspaceDir, DATA_FOLDER_NAME);
    const markerFile = path.join(workspaceDir, MIGRATION_MARKER);

    try {
        fs.mkdirSync(dataDir, { recursive: true });
    } catch (error) {
        if (workspaceDir === defaultWorkspaceDir) throw error;
        logger(`自定义作品目录不可用，已回退默认目录：${error.message}`);
        return preparePersistentWorkspace({ ...options, workspaceDir: '' });
    }

    let migratedFrom = null;
    // 没有完成标记时继续合并迁移，可自动修复断电、目录链接等导致的半完成状态。
    if (!fs.existsSync(markerFile)) {
        const candidates = [
            path.join(originalCwd, DATA_FOLDER_NAME),
            appPath ? path.join(appPath, DATA_FOLDER_NAME) : null
        ].filter(Boolean);

        for (const candidate of [...new Set(candidates)]) {
            const resolvedCandidate = path.resolve(candidate);
            if (resolvedCandidate === dataDir || !hasEntries(resolvedCandidate)) continue;

            copyDirectory(resolvedCandidate, dataDir);
            migratedFrom = resolvedCandidate;
            logger(`已迁移旧版写作数据：${resolvedCandidate}`);
            break;
        }
    }

    fs.writeFileSync(markerFile, JSON.stringify({
        version: 1,
        dataDir,
        migratedFrom,
        updatedAt: new Date().toISOString()
    }, null, 2), 'utf8');

    process.chdir(workspaceDir);
    return { workspaceDir, defaultWorkspaceDir, dataDir, migratedFrom, markerFile, isCustom: workspaceDir !== defaultWorkspaceDir };
}

module.exports = {
    DATA_FOLDER_NAME,
    WORKSPACE_FOLDER_NAME,
    preparePersistentWorkspace
};
