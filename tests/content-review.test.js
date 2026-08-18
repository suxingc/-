const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
    ContentReviewManager,
    localReview,
    normalizeAIReview,
    replaceSelection
} = require('../src/utils/content-review');

const text = `【冲突与变化】\n\n就在这时，罗天缓缓睁开眼睛。\n\n就在这时，罗天缓缓睁开眼睛。\n\n总而言之，这无疑是一个令人震惊的结果。`;
const report = localReview(text);
assert.strictEqual(report.kind, 'submission-assistant');
assert(report.disclaimer.includes('不能保证'));
assert(report.issues.some(item => item.code === 'template-heading'));
assert(report.issues.some(item => item.code === 'duplicate-paragraph'));
assert(report.issues.some(item => item.dimension === 'aigc-style'));
assert(!('aiProbability' in report), '不得伪造AI生成概率');
assert(['APPROVE', 'CONCERNS', 'REJECT'].includes(report.verdict));
assert(Number.isFinite(report.metrics.characters));

const platformReport = localReview('请加我微信号 abc12345 获取全文。\n\n这里连续出现赌博、下注和博彩广告。');
assert(platformReport.issues.some(item => item.code === 'external-contact'));
assert(platformReport.issues.some(item => item.code === 'gambling-risk'));

const overdescribed = localReview(`${'幽暗的长廊里，冰冷的雾气缓缓涌动，斑驳的墙面泛着微弱而朦胧的光，仿佛古老的呼吸。'.repeat(20)}\n\n主角推门离开。`);
assert(overdescribed.issues.some(item => item.code === 'description-overload'), '应识别形容、氛围和比喻堆叠造成的描写过密');
assert(Number.isFinite(overdescribed.metrics.descriptionDensity), '报告应提供每千字描写密度');

assert.strictEqual(replaceSelection('前半段后半段', 3, 5, '新内容'), '前半段新内容段');
assert.throws(() => replaceSelection('正文', 0, 0, '替换'), /选中/);

const normalized = normalizeAIReview({
    scores: { compliance: 120, readability: -2, originality: 88, naturalness: 76 },
    issues: [{ severity: 'high', dimension: 'content', message: '示例问题', excerpt: '示例' }],
    timeline: [
        { order: 2, type: '结果', title: '离开房间' },
        { order: 1, type: '对话', title: '提出要求' }
    ]
});
assert.strictEqual(normalized.scores.compliance, 100);
assert.strictEqual(normalized.scores.readability, 0);
assert.deepStrictEqual(normalized.timeline.map(node => node.title), ['提出要求', '离开房间']);
assert.strictEqual(normalized.verdict, 'CONCERNS');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-review-'));
const manager = new ContentReviewManager(root);
const saved = manager.save('测试书', 3, normalized);
assert(fs.existsSync(saved.file));
assert.strictEqual(manager.load('测试书', 3).timeline[0].title, '提出要求');

console.log('content review tests passed');
