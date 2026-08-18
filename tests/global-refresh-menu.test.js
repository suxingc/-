const fs = require('fs');
const path = require('path');
const assert = require('assert');

const source = fs.readFileSync(path.resolve(__dirname, '../src/main.js'), 'utf8');

assert(source.includes('dialog, Menu'), '主进程必须加载 Electron Menu');
assert(source.includes("webContents.on('context-menu'"), '所有页面必须注册右键菜单');
assert(source.includes("label: '刷新当前界面'"), '右键菜单必须提供普通刷新');
assert(source.includes("label: '强制刷新（忽略缓存）'"), '右键菜单必须提供强制刷新');
assert(source.includes("role: 'copy'"), '右键菜单必须保留复制功能');
assert(source.includes("role: 'paste'"), '输入框右键菜单必须保留粘贴功能');
assert(source.includes('installGlobalRefreshMenu(mainWindow)'), '全局右键刷新必须安装到主窗口');
assert(source.includes("webContents.on('before-input-event'"), '必须支持 F5 与 Ctrl+F5 快捷刷新');

console.log('global refresh menu tests passed');
