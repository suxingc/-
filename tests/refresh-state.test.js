const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const menu = fs.readFileSync(path.join(root, 'src/components/menu-handler.js'), 'utf8');
const appState = fs.readFileSync(path.join(root, 'src/utils/app-state.js'), 'utf8');
const workspace = fs.readFileSync(path.join(root, 'src/components/workspace-handler.js'), 'utf8');

assert(menu.includes('ai-novel-writer-active-page'), '刷新前必须保存当前功能页');
assert(menu.includes('sessionStorage.getItem(activePageKey)'), '刷新后必须恢复当前功能页');
assert(menu.includes('ai-novel-writer-scroll-'), '必须按页面保存滚动位置');
assert(menu.includes("window.addEventListener('beforeunload', saveCurrentView)"), '页面刷新前必须保存视图状态');
assert(appState.includes('ai-novel-writer-selected-novel'), '必须恢复刷新前选择的小说项目');
assert(workspace.includes('progress-chapter-${projectName}'), '项目进度页必须恢复刷新前选择的章节');

console.log('refresh state tests passed');
