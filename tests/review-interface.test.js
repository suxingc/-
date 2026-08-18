const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'pages', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles', 'main.css'), 'utf8');

for (const marker of [
    'data-page="review"', 'id="page-review"', 'id="review-editor"',
    'id="btn-review-local"', 'id="btn-review-ai"', 'id="review-strategy"', 'id="review-platform"',
    'id="btn-review-optimize-selection"', 'id="btn-review-apply-selection"',
    'id="review-outline-editor"', 'id="btn-review-save-outline"', 'id="btn-review-optimize-by-outline"',
    'id="btn-review-open-outline-folder"', 'id="btn-review-open-chapter-folder"',
    'id="review-original-editor"', 'id="btn-review-compare-revision"',
    'id="review-learned-rules"', 'id="btn-review-apply-learned-rules"',
    'id="btn-review-overwrite"', '原文（只读）', '人工抄写修改稿', 'id="btn-review-copy-original"',
    'class="review-filter-grid"', 'class="review-command-bar"',
    'id="review-chat-log"', 'id="review-chat-input"', 'id="review-skill-select"',
    'id="btn-review-import-skill"', 'id="btn-review-chat-send"',
    'review-results-panel',
    'review-handler.js', 'id="material-timeline"'
]) assert(html.includes(marker), `审核修改界面缺少 ${marker}`);

assert(!html.includes('id="review-timeline"'), '审核页不应继续显示剧情节点时间轴');
assert(html.includes('review-workspace-simple'), '删除时间轴后审核工作区必须使用双栏布局');
assert(html.includes('review-dual-editors'), '审核页必须同时显示章节大纲和正文');
const handler = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'review-handler.js'), 'utf8');
assert(handler.includes('ReviewPromptLearning') && handler.includes('compareRevisionForPrompt'));
assert(handler.includes('originalText') && handler.includes('applyRules'), '审核稿必须与原文对比后才能反哺创作提示词');
assert(handler.includes('runAIReviewAndOptimize'), '审核主按钮必须生成问题报告');
assert(handler.includes('overwriteChapterAndLearn'), '确认后必须覆盖正文并反哺章节创作提示词');
assert(handler.includes('description-overload') || handler.includes('描写过密'), '整章优化必须明确处理描写过密');
assert(handler.includes('sendReviewChat') && handler.includes('importReviewSkill'), '审核页必须支持AI对话修改与导入Skill');
assert(handler.includes('fixReviewIssue'), 'AI审查问题必须可以回到正文生成修复预览');
assert(handler.includes('data-review-fix') && handler.includes('修复此问题'), '每个审核问题必须提供AI修复入口');
assert(html.includes('对比并更新项目写作 Skill'), '人工稿必须能持续反哺项目专属写作 Skill');
assert(handler.includes('saveHumanDraft') && handler.includes('loadHumanDraft'), '人工抄写稿必须自动保存并支持断点恢复');
assert(handler.includes('【当前项目写作 Skill】'), '新规则必须与当前项目 Skill 合并而不是覆盖历史经验');
assert(!handler.includes('AI审核优化完成：'), 'AI审核不能再自动生成一份完整替代稿干扰人工抄写');
assert(html.indexOf('review-results-panel') > html.indexOf('review-workspace-simple'), '审核结果必须显示在编辑工作区下方');

assert(css.includes('.review-workspace'), '缺少审核工作台样式');
assert(css.includes('.material-timeline-panel'), '缺少素材剧情节点时间线样式');
assert(css.includes('touch-action: manipulation'), '按钮应减少点击延迟');
assert(css.includes('.review-primary-flow'), '审核页必须突出原文到优化稿的主流程');
assert(css.includes('.review-command-bar') && css.includes('.review-chat-panel'), '审核操作和AI助手必须有独立布局，避免按钮重叠');
assert(!/\.btn\s*\{[^}]*transition:\s*all/si.test(css), '按钮不应使用 transition: all');
console.log('review interface tests passed');
