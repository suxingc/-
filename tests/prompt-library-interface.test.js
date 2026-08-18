const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/chapter-studio-handler.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');

assert(html.includes('data-page="prompt-library"'), '左侧工具栏必须有独立的提示词库入口');
assert(html.includes('id="page-prompt-library"'), '必须有独立提示词库页面');
assert(html.includes('id="prompt-library-type-list"'), '提示词库必须按类型展示');
assert(handler.includes('renderPromptLibraryPage'), '素材解析提示词必须能够渲染到独立提示词库');
assert(handler.includes('plot-prompt-type-choice'), '章节选择窗口应只显示提示词类型卡片');
assert(css.includes('backdrop-filter: blur('), '提示词悬浮详情必须使用透明毛玻璃效果');
assert(css.includes('.plot-prompt-hover-detail'), '提示词类型必须支持悬浮查看详情');
assert(/\.prompt-library-type-card:hover\s*\{[^}]*z-index:/s.test(css), '悬浮提示词所在卡片必须抬高层级，不能被后续卡片遮挡');

console.log('prompt library interface tests passed');
