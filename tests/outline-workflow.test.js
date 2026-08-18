const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/outline-handler.js'), 'utf8');
const generator = fs.readFileSync(path.join(root, 'src/utils/outline-generator.js'), 'utf8');
const { outlineContent, outlineContentSource } = require('../src/utils/chapter-file-manager');

assert(html.includes('id="btn-generate-plot-preview"'));
assert(html.includes('id="btn-auto-next-outline"'));
assert(html.includes('id="outline-guided-workflow" hidden'));
assert(html.includes('id="outline-author-draft"'));
assert(html.includes('id="outline-plot-summary"'));
assert(html.includes('id="outline-followup-title"'));
assert(html.includes('id="outline-followup-plan"'));
assert(html.includes('id="btn-confirm-plot"'));
assert(html.includes('id="btn-generate-outline" disabled'));
assert(handler.includes('generator.generatePlotPreview('));
assert(handler.includes('generator.generateNextOutline('));
assert(handler.includes('plotPreviewContext !== expectedPlotContext'));
assert(handler.includes('confirmedPlotContext !== expectedPlotContext'));
assert(handler.includes('{ temperature: 0.8, chapterTitle, plotSummary, authorDraft, nextChapterTitle, nextChapterPlan }'));
assert(handler.includes('nextChapterTitle'));
assert(handler.includes('nextChapterPlan'));
assert(generator.includes("throw new Error('请先生成、修改并确认本章大概剧情')"));
assert(generator.includes('_loadCompleteStoryline(projectName, chapterIndex)'));
assert(generator.includes('async generateNextOutline('));
assert(generator.includes('buildAutomaticOutlineRequest('));
assert(generator.includes("generationMode: 'automatic-continuation'"));
assert(generator.includes('authorDraft: outline.authorDraft || null'));
assert(generator.includes('plotSummary: outline.plotSummary || null'));
assert(generator.includes('nextChapterTitle: outline.nextChapterTitle || null'));
assert(generator.includes('nextChapterPlan: outline.nextChapterPlan || null'));

const promptLoader = fs.readFileSync(path.join(root, 'src/utils/prompt-template-loader.js'), 'utf8');
assert(promptLoader.includes('最高优先级的近程边界'));
assert(promptLoader.includes('最近一章规划永远压过远期故事节点'));
assert(promptLoader.includes('禁止让这些远期人物或事件出场、传音、对视、被主角感知、被主角叫出名字'));

assert.strictEqual(outlineContent({ content: '标准详细大纲' }), '标准详细大纲');
assert.strictEqual(outlineContent({ content: '', current_plot_summary: '从章节状态恢复的剧情' }), '从章节状态恢复的剧情');
assert.strictEqual(outlineContentSource({ current_plot_summary: '从章节状态恢复的剧情' }), 'current_plot_summary');
assert.strictEqual(outlineContent({ protagonist: { name: '罗天' } }), '');
assert(handler.includes('【从章节状态恢复的剧情】'));
assert(!handler.includes('`${data.content}${nextBridge}`'));

console.log('outline workflow tests passed');
