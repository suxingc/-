const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src', 'pages', 'index.html'), 'utf8');

function page(id) {
    const start = html.indexOf(`id="page-${id}"`);
    assert(start >= 0, `缺少 page-${id}`);
    const nextPage = html.slice(start + 1).match(/<div class="page(?:\s[^"]*)?" id="page-/);
    const next = nextPage ? start + 1 + nextPage.index : -1;
    return html.slice(start, next >= 0 ? next : html.length);
}

assert(!html.includes('data-page="creative"'), '创意扩展与创意孵化重复，不应保留两个侧栏入口');
assert(html.includes('data-page="ip-incubator"'), '侧边栏应保留完整的创意孵化入口');
assert(html.includes('data-page="settings"'), '侧边栏应保留小说设定入口');
assert(html.includes('<span>小说设定</span>'), '设置页菜单名称应为小说设定');
assert(html.includes('data-page="plotbank"'), '侧边栏应恢复元素卡片库入口');
assert(html.includes('<span>元素卡片库</span>'), '元素库菜单名称不正确');

const settings = page('settings');
const incubation = page('ip-incubator');
const rewrite = page('rewrite');
assert(/<section class="novel-setting-template settings-template-home"[^>]*hidden/.test(settings), '小说类型、主题和写作角色模板区应先隐藏');
assert(settings.includes('id="settings-category-select"'), '小说类型应位于小说设定页');
assert(settings.includes('id="settings-theme"'), '小说主题应位于小说设定页');
assert(settings.includes('id="settings-theme"') && settings.includes('readonly'), '小说主题必须由创意孵化同步，不应手工重复填写');
assert(settings.includes('class="ip-workspace-grid settings-ip-workspace"'), 'IP设定模块应并入小说设定页');
assert(settings.includes('data-ip-stage="relationships"'), '人物关系设定应位于小说设定页');
assert(!incubation.includes('class="ip-workspace-grid settings-ip-workspace"'), '创意孵化页不应重复显示小说设定编辑器');
assert(incubation.includes('id="btn-ip-go-writing"'), '剧情种子应能直接进入章节创作台');
assert(settings.includes('id="settings-writer-role"'), 'AI写作角色应位于小说设定页');
assert(settings.includes('id="settings-writing-rules"'), '写作规则应位于小说设定页');
assert(!settings.includes('<details class="novel-setting-rules"'), '写作规则不应要求点击后才能查看');
assert(settings.includes('<div class="novel-setting-rules">'), '写作规则应在小说设定页直接显示');
assert(settings.includes('data-open-page="bible" data-owner-page="settings"'), '小说设定页应提供人物、关系与伏笔档案入口');
assert(settings.includes('id="btn-settings-generate-seed"') && settings.includes('id="btn-settings-send-seed"'), '小说设定完成后必须提供剧情种子交接入口');
assert(!rewrite.includes('id="settings-category-select"'), '素材拆解页不应混入小说设定表单');

const chapterStudio = page('chapter-studio');
const review = page('review');
const tools = page('tools');
assert(chapterStudio.includes('data-open-page="reader" data-owner-page="chapter-studio"'), '章节结果区应提供朗读入口');
const reader = page('reader');
assert(reader.includes('id="btn-reader-back"') && reader.includes('data-open-page="chapter-studio"'), '朗读页必须提供返回章节创作台按钮');
assert(chapterStudio.includes('id="canvas-chapter-outline-output"') && chapterStudio.includes('id="btn-canvas-generate-prose"'), '章节创作必须先生成章节大纲再生成正文');
assert(chapterStudio.includes('id="btn-canvas-send-review"'), '章节正文必须能送入审核修改');
assert(review.includes('data-open-page="consistency" data-owner-page="review"'), '一致性检查应归入审核与修改');
assert(!tools.includes('data-open-page="reader"'), '工具页不应重复展示章节朗读');
assert(!tools.includes('data-open-page="consistency"'), '工具页不应重复展示一致性检查');
assert(!tools.includes('data-open-page="bible"'), '工具页不应重复展示故事档案');

assert(!incubation.includes('class="ip-creation-links"'), '章节创作流程入口不应继续显示在创意孵化页');
assert(settings.includes('class="settings-next-workflow"') && settings.includes('class="ip-creation-links"'), '设定后的章节创作入口应归入小说设定页');
assert(settings.includes('id="btn-ip-start-stage"') && settings.includes('id="btn-ip-stop-stage"'), '当前设定的独立开始和停止按钮应位于小说设定页');
assert(!settings.includes('id="btn-ip-start-all"') && !settings.includes('id="btn-ip-stop-all"'), '小说设定页不应提供一起孵化全部模块的按钮');
console.log('system architecture interface tests passed');
