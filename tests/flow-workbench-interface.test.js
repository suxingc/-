const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/flow-workbench-handler.js'), 'utf8');

for (const id of [
    'page-rewrite', 'btn-rewrite-book-pick', 'rewrite-book-file', 'rewrite-book-select', 'flow-chapter-list',
    'btn-flow-analyze', 'flow-analysis-mode', 'flow-analysis-steps', 'flow-source-content', 'flow-link-layer',
    'flow-prompt-list', 'flow-prompt-count'
]) {
    assert(html.includes(`id="${id}"`), `流程解析台缺少 #${id}`);
}

assert(html.includes('../components/flow-workbench-handler.js'), '必须加载流程解析台处理器');
assert(html.includes('id="rewrite-book-file"') && html.includes(' hidden>'), '小说导入文件控件必须隐藏');
const workspaceHandler = fs.readFileSync(path.join(root, 'src/components/workspace-handler.js'), 'utf8');
assert(workspaceHandler.includes("getElementById('btn-rewrite-book-pick')?.addEventListener('click'"), '导入小说按钮必须显式打开文件选择器');
assert(workspaceHandler.includes("ipcRenderer.invoke('novel:select-files')"), '导入小说按钮必须通过主进程打开文件选择器');
const mainProcess = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
assert(mainProcess.includes("ipcMain.handle('novel:select-files'"), '主进程必须提供小说文件选择接口');
assert(mainProcess.includes("properties: ['openFile', 'multiSelections']"), '小说文件选择器必须支持多选');
assert(css.includes('.flow-workspace'), '缺少流程工作区样式');
assert(css.includes('.flow-step-card'), '缺少分析步骤时间轴样式');
assert(css.includes('.flow-source-segment'), '缺少章节正文分段标注样式');
assert(handler.includes('drawFlowLinks'), '缺少正文与流程之间的连线逻辑');
assert(handler.includes('latest-writing-workflow.json'), '分析流程必须可持久化');
assert(html.includes('data-flow-resize="source"') && html.includes('data-flow-resize="analysis"'), '原文、流程和提示词区域必须提供可拖动分隔线');
assert(handler.includes('initializeFlowResizers') && handler.includes("localStorage.setItem('flow-pane-widths'"), '可拖动列宽必须在松开后保存');
assert(handler.includes('AI优化提示词') && handler.includes('promptLibrary?.upsertWorkflow'), '素材分析必须生成、优化并同步写作提示词');
assert(css.includes('.flow-prompt-pane') && css.includes('.flow-resize-handle'), '缺少提示词面板或拖动分隔线样式');
assert(!html.includes('class="flow-create-pane"'), '素材拆解页不应包含生成小说区域');
assert(!html.includes('id="btn-flow-generate"'), '素材拆解页不应包含生成小说按钮');
assert(!html.includes('id="material-card-library"'), '素材拆解页不应包含元素卡片区');

console.log('flow workbench interface tests passed');
