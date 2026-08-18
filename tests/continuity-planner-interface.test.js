const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/continuity-planner.html'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/continuity-planner-handler.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
const outline = fs.readFileSync(path.join(root, 'src/utils/outline-generator.js'), 'utf8');

for (const id of ['planner-save-state','btn-planner-save','character-list','location-list','scene-list','relationship-list','item-list','faction-list','btn-add-character','btn-add-location','btn-add-scene','btn-add-relationship','btn-add-item','btn-add-faction']) {
    assert(html.includes(`id="${id}"`), `连续性子窗口缺少 #${id}`);
}
for (const field of ['identity','gender','age','personality','appearance','clothing','items','abilities','powerLevel','health','affiliation','location','goal','emotion','relationships','knownFacts','currentState','firstAppearance','lastAppearance','chapterChange','changeHistory']) {
    assert(html.includes(`data-field="${field}"`), `人物一致性缺少 ${field}`);
}
for (const field of ['currentTime','progress','completedEvents','openThreads','nextGoals','emotionalLines','itemContinuity','clothingContinuity','worldChanges','notes']) {
    assert(html.includes(`data-story-field="${field}"`), `故事进展总账缺少 ${field}`);
}
assert(handler.includes('setTimeout(save, 450)'), '子窗口长表单必须自动保存');
assert(handler.includes("ipcRenderer.send('continuity-planner:updated'"), '保存后必须通知章节创作台');
assert(handler.includes('window.confirm'), '删除连续性记录必须确认');
assert(main.includes("ipcMain.handle('continuity-planner:open'") && main.includes('new BrowserWindow'), '必须由主进程打开真正的 Electron 子窗口');
assert(outline.includes("require('./continuity-planner')") && outline.includes('buildPromptContext(projectName)'), '下一章大纲必须读取连续性总账');
assert(handler.includes('syncContinuityToStoryBible(project)'), '手工修改连续性总账后必须同步到小说设定和AI上下文');
console.log('continuity planner interface tests passed');
