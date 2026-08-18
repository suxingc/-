const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const chapterStudio = fs.readFileSync(path.join(root, 'src/components/chapter-studio-handler.js'), 'utf8');
const review = fs.readFileSync(path.join(root, 'src/components/review-handler.js'), 'utf8');
const workspace = fs.readFileSync(path.join(root, 'src/components/workspace-handler.js'), 'utf8');
const novelStudio = fs.readFileSync(path.join(root, 'src/components/novel-studio-handler.js'), 'utf8');
const menuHandler = fs.readFileSync(path.join(root, 'src/components/menu-handler.js'), 'utf8');
const settingsVisual = fs.readFileSync(path.join(root, 'src/components/settings-visual-handler.js'), 'utf8');
const license = fs.readFileSync(path.join(root, 'src/components/license-handler.js'), 'utf8');
const performanceGuardrails = fs.readFileSync(path.join(root, 'docs/性能防回退规范.md'), 'utf8');

// UI-PERF-001 回归保护：侧栏冷点击必须保持即时，完整背景见 docs/性能防回退规范.md。

assert(!/\.page\s*\{[^}]*animation:\s*fadeIn\s+0\.3s/is.test(css), '页面切换不应保留 300ms 位移动画');
assert(!css.includes('animation: page-enter'), '页面切换不能等待入场动画或触发额外合成预热');
assert(css.includes('.btn:active:not(:disabled),') && css.includes('.menu-item:active'), '按钮与菜单必须提供即时按压反馈');
assert(!html.includes('id="system-pet"') && !html.includes('../components/pet-handler.js'), '系统精灵已移除，不能继续加载遮挡按钮或监听全局点击');
assert(!chapterStudio.includes('requestAnimationFrame(() => requestAnimationFrame(resolve))'), '章节按钮不能人为等待两帧后才执行');
assert(!review.includes('requestAnimationFrame(() => requestAnimationFrame(resolve))'), '审核按钮不能人为等待两帧后才执行');
assert(!/\.menu-item\s*\{[^}]*transition:\s*all\s+0\.3s/is.test(css), '菜单状态反馈不能使用300ms全属性过渡');
assert(!css.includes('.system-pet') && !css.includes('.pet-avatar'), '系统精灵样式与持续动画必须移除');
assert(workspace.includes('async function loadRewriteBookChapters'), '数千章节的下拉列表必须异步加载');
assert(workspace.includes('fs.promises.readdir(dir)'), '章节列表不能同步扫描磁盘');
assert(novelStudio.includes('async function readChapterRecords'), '大体量素材读取必须使用异步章节读取器');
assert(!/chapterFiles\.map\(f\s*=>\s*\([^\n]*fs\.readFileSync/s.test(novelStudio), '素材分析不能在点击处理器中同步读取全部章节');
assert(menuHandler.includes('scheduleScrollSave'), '滚动位置持久化必须离开高频滚动处理路径');
assert(!/addEventListener\('scroll',[\s\S]{0,180}sessionStorage\.setItem/.test(menuHandler), 'scroll 事件中不能同步写 sessionStorage');
assert(menuHandler.includes('scheduleViewSave'), '菜单切页状态必须在视觉反馈后异步持久化');
assert(!menuHandler.includes('pages.forEach(page => page.classList.remove'), '切页不能遍历并修改所有页面');
assert(!menuHandler.includes('menuItems.forEach(mi => mi.classList.remove'), '切页不能遍历并修改所有菜单');
assert(!/\.sidebar\s*\{[^}]*backdrop-filter/is.test(css), '侧栏点击区域不能依赖高成本背景模糊');
assert(!/\.card\s*\{[^}]*backdrop-filter:\s*blur/is.test(css), '页面切换不能重新栅格化整页背景模糊');
assert(!/btn-load-settings[\s\S]{0,120}setTimeout/.test(settingsVisual), '刷新设定按钮不能保留120ms人为等待');
assert(license.includes("if (byId('page-license')?.classList.contains('active')) refreshStatus()"), '窗口重新聚焦时不能刷新隐藏的授权页面');
assert(performanceGuardrails.includes('UI-PERF-001') && performanceGuardrails.includes('menuLatency.cold'), '必须保留侧栏冷点击问题记录与验收方法');
assert(css.includes('.module-pair-list {') && css.includes('overflow: visible'), '配对模块不能再创建嵌套纵向滚动容器');
assert(css.includes('body.story-canvas-mode .content-area::before'), '章节画布滚动时应暂停固定背景动画');

console.log('interaction latency tests passed');
