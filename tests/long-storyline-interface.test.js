const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/long-storyline-handler.js'), 'utf8');
const chapter = fs.readFileSync(path.join(root, 'src/components/chapter-studio-handler.js'), 'utf8');
const context = fs.readFileSync(path.join(root, 'src/utils/project-context-manager.js'), 'utf8');

assert(html.includes('data-page="long-storyline"') && html.includes('>长篇故事线<'));
for (const id of [
    'page-long-storyline', 'long-storyline-project', 'btn-long-storyline-refresh',
    'long-storyline-stats', 'long-storyline-arcs', 'long-storyline-arc-summary'
]) assert(html.includes(`id="${id}"`), `长篇故事线界面缺少 #${id}`);

for (const removedId of [
    'long-storyline-arc-goal', 'btn-long-storyline-save-arc', 'btn-long-storyline-ai-arc',
    'long-storyline-ending-goal', 'btn-long-storyline-save-ending',
    'long-storyline-foreshadows', 'btn-long-storyline-save-foreshadows', 'long-storyline-chapters'
]) assert(!html.includes(`id="${removedId}"`), `纯故事线界面不应继续显示 #${removedId}`);

assert(html.includes('一章一条故事线') && !html.includes('十章故事阶段'), '界面必须改为逐章故事线');
assert(html.includes('自动提取') && html.includes('后续章节自动参考'), '界面必须说明自动提取和自动续接');
assert(chapter.includes('storyline严格限制为2—4句话'), '完成章节归档时必须从源头生成简洁故事线');
assert(handler.includes('<strong>第${item.key}章</strong>') && !handler.includes('<strong>第${item.chapter}章</strong>'), '左侧必须使用稳定章节键，不能显示 undefined');
assert(context.includes('LongStorylineManager') && context.includes('buildPromptContext'));
assert(chapter.includes('longStorylineManager.rebuild') && chapter.includes('projectContextManager.invalidate'));
assert(chapter.includes('previousChapterOutline') && chapter.includes('【上一章大纲】'), '子剧情扩写必须显式读取上一章大纲');

console.log('long storyline interface tests passed');
