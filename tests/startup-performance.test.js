const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');

assert(!main.includes('await initializeApp()'), '主窗口创建不能等待启动页假进度完成');
assert(!/\bdelay:\s*\d+/.test(main), '启动流程不应包含人为固定延时');
assert(main.includes("mainWindow.webContents.once('did-finish-load'"), '启动进度应由真实页面加载事件驱动');
assert(main.includes('backgroundThrottling: false'), '主窗口闲置或失焦后不能节流渲染器，避免首次点击唤醒延迟');

console.log('startup performance tests passed');
