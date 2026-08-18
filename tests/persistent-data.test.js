const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { preparePersistentWorkspace } = require('../src/utils/persistent-data');

const originalCwd = process.cwd();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-novel-persistent-data-'));

try {
    const legacyRoot = path.join(root, 'legacy');
    const userDataDir = path.join(root, 'app-data');
    const legacyData = path.join(legacyRoot, 'userdata');
    const linkedProjectSource = path.join(root, 'desktop-project');
    fs.mkdirSync(linkedProjectSource, { recursive: true });
    fs.writeFileSync(path.join(linkedProjectSource, '章节.txt'), '旧版正文', 'utf8');
    fs.mkdirSync(path.join(legacyData, 'projects'), { recursive: true });
    fs.symlinkSync(linkedProjectSource, path.join(legacyData, 'projects', '测试小说'), 'junction');

    const firstRun = preparePersistentWorkspace({ userDataDir, originalCwd: legacyRoot });
    assert.strictEqual(firstRun.migratedFrom, legacyData, '首次运行应迁移旧版 userdata');
    assert.strictEqual(
        fs.readFileSync(path.join(firstRun.dataDir, 'projects', '测试小说', '章节.txt'), 'utf8'),
        '旧版正文'
    );

    fs.writeFileSync(path.join(firstRun.dataDir, 'app-settings.json'), '{"kept":true}', 'utf8');
    fs.writeFileSync(path.join(legacyData, 'app-settings.json'), '{"kept":false}', 'utf8');

    process.chdir(originalCwd);
    const reinstall = preparePersistentWorkspace({ userDataDir, originalCwd: legacyRoot });
    assert.strictEqual(reinstall.migratedFrom, null, '重装时不应覆盖已有持久数据');
    assert.strictEqual(
        fs.readFileSync(path.join(reinstall.dataDir, 'app-settings.json'), 'utf8'),
        '{"kept":true}',
        '重装后应继续读取原缓存'
    );

    process.chdir(originalCwd);
    const customWorkspace = path.join(root, 'custom-novel-storage');
    const customRun = preparePersistentWorkspace({
        userDataDir: path.join(root, 'second-app-data'),
        originalCwd: legacyRoot,
        workspaceDir: customWorkspace
    });
    assert.strictEqual(customRun.workspaceDir, path.resolve(customWorkspace), '应允许使用手动指定的作品根目录');
    assert.strictEqual(customRun.isCustom, true, '手动目录应标记为自定义模式');
    assert.strictEqual(
        fs.readFileSync(path.join(customRun.dataDir, 'projects', '测试小说', '章节.txt'), 'utf8'),
        '旧版正文',
        '切换到自定义目录时仍应迁移完整项目数据'
    );

    console.log('persistent data tests passed');
} finally {
    process.chdir(originalCwd);
    fs.rmSync(root, { recursive: true, force: true });
}
