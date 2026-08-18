const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src', 'pages', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src', 'styles', 'main.css'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src', 'components', 'workbench-handler.js'), 'utf8');
const menuHandler = fs.readFileSync(path.join(root, 'src', 'components', 'menu-handler.js'), 'utf8');

[
    'page-workbench', 'workbench-chapter-tree', 'workbench-body', 'workbench-outline',
    'workbench-plan', 'workbench-state', 'workbench-world', 'workbench-memory'
].forEach(id => assert(html.includes(`id="${id}"`), `missing workbench element: ${id}`));

assert(!html.includes('class="menu-item primary-menu-item" data-page="workbench"'), '旧透视工作台不应继续占用一级菜单');
assert(html.includes('data-page="chapter-studio"'), '统一章节创作台必须成为一级入口');
assert(html.includes('小说透视工作台'), '旧工作台页面应保留以兼容已有功能');
assert(html.includes('../components/workbench-handler.js'));
assert(!html.includes('workbench-ai-mode'), 'AI 协助已删除');
assert(css.includes('grid-template-columns: 170px minmax(0, 1fr);'));
assert(menuHandler.includes("targetPage === 'workbench'"), 'workbench must enable compact application chrome');
assert(handler.includes("path.join(base, 'storylines')"), 'chapter tree must include outline-only chapters');
assert(handler.includes("path.join(base, 'chapters')"), 'chapter tree must include actual bodies');

console.log('workbench tests passed');
