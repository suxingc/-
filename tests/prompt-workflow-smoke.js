const { app, BrowserWindow } = require('electron');
const path = require('path');

app.whenReady().then(async () => {
    const window = new BrowserWindow({
        width: 1900,
        height: 1000,
        show: false,
        webPreferences: { nodeIntegration: true, contextIsolation: false }
    });
    window.webContents.on('console-message', (_event, level, message) => process.stderr.write(`[renderer:${level}] ${message}\n`));
    window.webContents.on('render-process-gone', (_event, details) => process.stderr.write(`renderer gone: ${JSON.stringify(details)}\n`));
    await window.loadFile(path.join(__dirname, '..', 'src', 'pages', 'index.html'), {
        query: { flowPreview: '1' }
    });
    await new Promise(resolve => setTimeout(resolve, 600));
    const result = await window.webContents.executeJavaScript(`(() => {
        document.querySelectorAll('.page').forEach(page => page.classList.remove('active'));
        document.getElementById('page-rewrite').classList.add('active');
        const grid = document.getElementById('flow-analysis-grid');
        const handle = grid.querySelector('[data-flow-resize="source"]');
        const before = grid.querySelector('.flow-source-reader').getBoundingClientRect().width;
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        const after = grid.querySelector('.flow-source-reader').getBoundingClientRect().width;
        return {
            prompts: document.querySelectorAll('.flow-prompt-card').length,
            promptSections: document.querySelector('[data-flow-prompt-text="0"]')?.value || '',
            resizers: document.querySelectorAll('[data-flow-resize]').length,
            resized: after > before,
            promptPaneWidth: grid.querySelector('.flow-prompt-pane').getBoundingClientRect().width
            ,location: location.href
            ,status: document.getElementById('flow-analysis-status')?.textContent
        };
    })()`);
    if (result.prompts !== 3 || result.resizers !== 2 || !result.resized || result.promptPaneWidth < 300
        || !result.promptSections.includes('【角色】') || !result.promptSections.includes('【输出格式】')) {
        throw new Error(`提示词工作区渲染不完整: ${JSON.stringify(result)}`);
    }
    process.stdout.write(`prompt workflow smoke passed: ${JSON.stringify(result)}\n`);
    window.destroy();
    app.quit();
}).catch(error => {
    process.stderr.write(`${error.stack || error}\n`);
    app.exit(1);
});
