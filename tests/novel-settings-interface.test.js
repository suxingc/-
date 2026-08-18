const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/settings-handler.js'), 'utf8');
const categoryHelper = fs.readFileSync(path.join(root, 'src/utils/novel-category.js'), 'utf8');

assert(/<section class="novel-setting-template settings-template-home"[^>]*hidden/.test(html), '小说类型、主题和写作角色模板区应默认隐藏');

for (const id of ['settings-category-select', 'settings-theme', 'settings-writer-role', 'settings-writing-rules', 'btn-settings-apply-template', 'settings-template-status', 'settings-chapter-seed', 'btn-settings-generate-seed', 'btn-settings-send-seed', 'btn-settings-open-evolution', 'settings-evolution-characters', 'settings-evolution-locations', 'settings-evolution-relations', 'settings-evolution-items', 'settings-evolution-factions', 'settings-evolution-scenes']) {
    assert(html.includes(`id="${id}"`), `小说设定缺少 #${id}`);
}
assert(handler.includes('templateLoader.getPromptTemplate(category)'), '小说类型必须读取原始写作模板');
assert(handler.includes('promptManager.savePrompts'), '小说设定必须同步正文生成提示词');
assert(handler.includes('buildCreativeFoundation') && handler.includes('drawSelection'), '小说类型必须根据抽卡事实同步人物角色和世界观');
assert(handler.includes('template-sync-backups'), '自动同步前必须备份原设定');
assert(html.includes('id="settings-theme" rows="3" readonly'), '小说主题应为创意孵化同步的只读内容');
assert(handler.includes('StoryCanvasManager') && handler.includes('open-chapter-studio-seed'), '小说设定必须能整理剧情种子并同步到章节创作台');
assert(handler.includes('rebuildFoundationFromTheme') && handler.includes("type === 'ip-theme-sync'") && handler.includes('foundationTheme'), '创意主题改变后必须自动重构人物、世界和关系设定');
assert(handler.includes("ipcRenderer.invoke('continuity-planner:open'"), '小说设定页必须能打开动态总账');
assert(handler.includes('inferCategoryFromIdea') && handler.includes('prepareNovelSettingsFromIdea'), '进入小说设定时必须根据创意自动载入类型、写作角色和规则');
assert(categoryHelper.includes('算法|智能体|漂浮城市|气象核心|本地模型'), '科幻创意识别应覆盖算法、智能体、漂浮城市等常见题材词');
assert(handler.includes("if (![...novelSelect.options].some(option => option.value === projectName)) loadProjectList()"), '创意孵化新建项目后，小说设定必须刷新项目列表再恢复当前项目');
console.log('novel settings interface tests passed');
