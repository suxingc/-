const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/chapter-studio-handler.js'), 'utf8');
const menuHandler = fs.readFileSync(path.join(root, 'src/components/menu-handler.js'), 'utf8');
const workspaceHandler = fs.readFileSync(path.join(root, 'src/components/workspace-handler.js'), 'utf8');

const primaryItems = [...html.matchAll(/<div class="menu-item primary-menu-item"[^>]*>[\s\S]*?<span>([^<]+)<\/span>[\s\S]*?<\/div>/g)]
    .map(match => match[1].trim());
assert.deepStrictEqual(primaryItems, [
    '首页', '灵感抽卡', '创意孵化', '小说设定', '素材拆解', '提示词库',
    '章节创作台', '长篇故事线', '审核与修改', '元素卡片库', '漫画分镜', '工具与设置'
]);

for (const id of [
    'page-chapter-studio', 'canvas-project', 'canvas-chapter-index', 'canvas-chapter-title',
    'canvas-target-words', 'canvas-save-state', 'module-pair-list', 'btn-canvas-add-module',
    'btn-canvas-allocate-words', 'canvas-word-allocation-summary', 'canvas-board-target-words',
    'canvas-story-overview', 'btn-canvas-split-overview', 'canvas-overview-meta',
    'btn-canvas-open-seed-optimizer', 'canvas-seed-optimizer-dialog', 'canvas-seed-target-words',
    'canvas-seed-word-status', 'canvas-seed-custom-instruction', 'btn-canvas-optimize-seed',
    'canvas-plot-prompt-dialog', 'canvas-plot-prompt-search', 'canvas-plot-prompt-types', 'canvas-plot-prompt-list',
    'btn-canvas-expand-pending', 'canvas-expansion-progress', 'canvas-expansion-progress-bar',
    'canvas-expansion-progress-text',
    'btn-canvas-fuse', 'canvas-chapter-outline-output', 'btn-canvas-generate-prose',
    'canvas-chapter-output', 'btn-canvas-save-chapter', 'btn-canvas-send-review',
    'btn-canvas-open-outline-folder', 'btn-canvas-open-chapter-folder',
    'btn-canvas-complete-next', 'canvas-completion-panel', 'canvas-next-outline-output', 'btn-canvas-enter-next',
    'canvas-timeline', 'canvas-relations', 'canvas-continuity', 'canvas-diagnostics'
]) {
    assert(html.includes(`id="${id}"`), `剧情创作画布缺少 #${id}`);
}

for (const tab of ['chapter', 'timeline', 'relations', 'continuity', 'diagnostics']) {
    assert(html.includes(`data-canvas-tab="${tab}"`), `剧情创作画布缺少 ${tab} 标签`);
}

assert(!html.includes('id="studio-card-list"'), '章节创作台不应保留无关元素卡片界面');
assert(!html.includes('id="studio-plot"'), '章节创作台不应保留旧的大概剧情确认流程');
assert(!html.includes('id="studio-outline"'), '章节创作台不应保留旧的大纲确认流程');
assert(!html.includes('data-studio-step'), '章节创作台不应保留旧步骤切换器');
assert(html.includes('module-pair-board') && html.includes('pair-board-head'), '作者剧情与 AI 扩写必须使用共享配对行');
assert(!html.includes('id="canvas-current-editor"'), '不应继续使用只能编辑一个选中模块的右侧编辑器');
assert(!/\b(?:readFileSync|readdirSync|statSync)\b/.test(handler), '章节创作台渲染线程不应使用同步磁盘读取');
assert(!handler.includes('requestAnimationFrame(resolve)'), '普通画布按钮不应人为等待渲染帧后执行');
assert(handler.includes("require('../utils/story-canvas-manager')"), '章节创作台必须使用独立画布状态管理器');
assert(handler.includes('dragstart') && handler.includes('drop'), '剧情模块必须支持拖动排序');
assert(handler.includes('data-module-field="authorText"') && handler.includes('data-module-field="aiText"'), '每个配对行必须同时渲染作者内容和 AI 内容');
assert(handler.includes('data-module-field="typeMode"'), '模块类型必须提供自动与自定义两种模式');
assert(handler.includes('<option value="auto"') && handler.includes('<option value="custom"'), '模块类型下拉框只能表达自动与自定义');
assert(handler.includes('data-module-field="categoryName"'), 'AI分类名称必须显示并允许作者手动修改');
assert(handler.includes('data-module-field="targetWords"'), '每条分剧情必须显示并允许修改目标字数');
assert(handler.includes('data-module-field="plotPromptText"') && handler.includes('data-module-action="choose-plot-prompt"'), '每条子剧情必须能选择素材剧情提示词并继续手动修改');
assert(handler.includes('data-module-prompt-type') && handler.includes('解析提示词类型'), '每条子剧情必须直接显示可选择的解析提示词类型');
assert(handler.includes('syncFromRewriteLibrary') && handler.includes('rewrite-library'), '章节创作必须自动补同步旧的素材解析提示词');
assert(html.includes('id="btn-canvas-sync-plot-prompts"'), '提示词选择窗口必须提供重新同步素材提示词按钮');
assert(handler.includes("byId('btn-canvas-sync-plot-prompts')") && handler.includes('data-plot-prompt-type'), '重新同步按钮必须可点击，提示词必须可按类型直接筛选');
assert(handler.includes('plot-prompt-hover-detail') && handler.includes('sourceChapter'), '选择窗口必须悬浮显示完整提示词及来源章节');
assert(handler.includes('optimizeModulePrompt') && handler.includes('AI优化本条剧情提示词'), '章节模块必须支持 AI 优化子剧情提示词');
assert(handler.includes('【本条子剧情提示词｜只作用于当前模块】'), '扩写模块时必须真正注入独立子剧情提示词');
assert(handler.includes('plotPromptModuleId') && handler.includes('applyPlotPrompt'), '提示词选择窗口必须把所选提示词应用到正确的子剧情');
assert(html.includes('id="plotbank-prompt-type-list"'), '元素卡片库必须展示素材拆解生成的剧情提示词类型');
assert(handler.includes('data-role="word-count"'), '每条子剧情必须显示对应正文预算与完成状态');
assert(html.includes('一键扩写全部') && html.includes('role="progressbar"'), '模块区必须提供一键扩写全部和可访问的进度条');
assert(handler.includes('renderExpansionProgress') && handler.includes("module.status = 'error'"), '批量扩写必须实时更新进度并单独记录失败项');
assert(handler.includes('completedCount') && handler.includes('failedCount'), '批量扩写必须分别统计完成和失败数量');
assert(handler.includes('allocateModuleWords') && handler.includes('allocateStoryWords'), '必须支持 AI 按章节目标分配分剧情字数');
assert(handler.includes('updateTargetWordCount') && handler.includes("byId('canvas-board-target-words')"), '模块区必须允许定义本章总字数并与顶部同步');
assert(handler.includes('本模块最终正文预算') && handler.includes('generateChapterFromOutline'), '子剧情预算必须用于章节规划，正文应在完整大纲确认后单独生成');
assert(handler.includes('fuseChapterOutline') && handler.includes('state.fusedOutline'), '子剧情扩写完成后必须先串联成完整章节大纲');
assert(handler.includes('sendChapterToReview') && handler.includes('open-review-chapter'), '生成正文后必须能送入审核与修改');
assert(!handler.includes('Object.entries(TYPE_LABELS).map'), '界面不得继续把内部剧情分类全部放进模块类型下拉框');
assert(handler.includes('state.storyOverview') && handler.includes('applyOverviewSplit'), '剧情种子必须自动保存并支持 AI 重新拆分');
assert(handler.includes('parseSplitResultWithRepair') && handler.includes('normalizeSplitModules'), '剧情拆分必须兼容非标准 JSON 并在失败时自动修复');
assert(handler.includes("payload?.plots") && handler.includes("payload?.subplots") && handler.includes("payload?.items"), '剧情拆分必须兼容模型常见的数组字段别名');
assert(handler.includes('原有子剧情已保留'), '拆分格式仍无法修复时必须保留原有子剧情');
assert(handler.includes("source === 'overview-ai'") && handler.includes('AI剧情'), 'AI拆分结果必须标记为 AI剧情并保留分类');
assert(handler.includes('optimizeStorySeed') && handler.includes('storyOverviewTargetWords'), '剧情种子必须支持自定义字数的 AI 优化');
assert(handler.includes('event.detail?.seed') && handler.includes('incomingSeed'), '章节创作台必须接收创意页直接交接的剧情种子');
assert(!html.includes('btn-canvas-open-continuity-planner') && !html.includes('canvas-continuity-planner-summary'), '章节种子区不应继续显示人物与故事一致性规划入口');
assert(handler.includes('continuityPlanner.buildPromptContext'), '所有章节生成步骤必须能读取人物与故事连续性档案');
assert(handler.includes('applyContinuityUpdates'), '完成章节后必须自动回写人物与故事变化');
for (const option of ['增加对话', '增加爽点', '增加伏笔', '增强高潮', '增强冲突', '强化情感', '丰富细节', '优化节奏']) {
    assert(html.includes(option), `剧情种子优化窗口缺少“${option}”选项`);
}
assert(!html.includes('id="system-pet"') && !html.includes('../components/pet-handler.js'), '遮挡按钮的系统精灵必须从界面和加载链移除');
assert(handler.includes('completeChapterAndGenerateNext'), '必须提供完成本章并生成下章大纲的闭环');
assert(handler.includes('parseChapterArchiveResponse'), '章节完成闭环必须兼容非标准AI档案格式');
assert(!handler.includes("parseJsonLoose(response, '章节档案')"), '章节档案格式异常不能再直接中断流程');
assert(handler.includes('usedFallback') && handler.includes('兼容档案'), '采用兼容档案时必须给出明确状态提示');
assert(handler.includes("saveChapterArchive(state.project, 'storyline'") && handler.includes("saveChapterArchive(state.project, 'relations'") && handler.includes("saveChapterArchive(state.project, 'characterPlots'"), '完成本章时必须整理故事线、人物关系和人物剧情档案');
assert(handler.includes('generateNextOutline'), '本章档案保存后必须生成下一章大纲');
assert(html.includes('../components/chapter-studio-handler.js'), '必须加载章节创作台处理器');
assert(menuHandler.includes('window.navigateToPage'), '辅助工具必须能在精简菜单下打开旧功能页');
assert(workspaceHandler.includes('window.navigateToPage'), '首页快捷入口必须兼容精简菜单');

console.log('chapter studio interface tests passed');
