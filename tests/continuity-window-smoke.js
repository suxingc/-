const { app, BrowserWindow } = require('electron');
const path = require('path');

app.whenReady().then(async () => {
    const window = new BrowserWindow({
        width: 1000,
        height: 720,
        show: false,
        webPreferences: { nodeIntegration: true, contextIsolation: false }
    });
    await window.loadFile(path.join(__dirname, '..', 'src', 'pages', 'continuity-planner.html'), {
        query: { project: '界面测试', chapter: '3' }
    });
    const result = await window.webContents.executeJavaScript(`({
        title: document.title,
        tabs: document.querySelectorAll('[data-tab]').length,
        characterFields: document.getElementById('character-template').content.querySelectorAll('[data-field]').length,
        storyFields: document.querySelectorAll('[data-story-field]').length,
        projectText: document.getElementById('planner-project').textContent
    })`);
    if (result.tabs !== 3 || result.characterFields < 13 || result.storyFields < 10 || !result.projectText.includes('第 3 章')) {
        throw new Error(`连续性子窗口渲染不完整: ${JSON.stringify(result)}`);
    }
    process.stdout.write(`continuity window smoke passed: ${JSON.stringify(result)}\n`);
    window.destroy();
    app.quit();
}).catch(error => {
    process.stderr.write(`${error.stack || error}\n`);
    app.exit(1);
});
