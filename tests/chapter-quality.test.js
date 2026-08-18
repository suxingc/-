const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const NovelGenerator = require('../src/utils/novel-generator');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-novel-quality-'));
const oldCwd = process.cwd();
process.chdir(tempRoot);
fs.mkdirSync(path.join(tempRoot, 'userdata', 'projects', '测试书', 'configs'), { recursive: true });

const generator = new NovelGenerator();
generator.baseDir = path.join(tempRoot, 'userdata', 'projects');

const mockLlm = {
    async callLLM() {
        return '```json\n{"scores":{"plot":82,"satisfaction":75,"character":68,"expectation":70},"checks":[{"item":"冲突","present":true,"note":"主角与守卫对峙"},{"item":"爽点","present":true,"note":""},{"item":"人物成长","present":false,"note":"本章为推进章，无需强制"},{"item":"主线推进","present":true,"note":""},{"item":"章节钩子","present":false,"note":"可选，本章无需强制"}],"density":{"small_points_500":2,"big_points_3000":1,"note":"密度适中"},"issues":["对话略显生硬"],"suggestion":"加强配角反应描写"}\n```';
    }
};

(async () => {
    // 1. 正常检测：解析评分并保存
    generator.llmManager = mockLlm;
    const report = await generator.analyzeChapterQuality('测试书', 3, '正文内容……', '大纲内容');
    assert(report, '检测应返回报告');
    assert.strictEqual(report.scores.plot, 82);
    assert.strictEqual(report.scores.satisfaction, 75);
    assert.strictEqual(report.chapterIndex, 3);
    assert(report.checks.some(c => c.item === '冲突' && c.present));
    assert(report.checks.some(c => c.item === '章节钩子' && !c.present && c.note.includes('可选')), '钩子缺失必须标注可选');
    assert.strictEqual(report.density.small_points_500, 2);
    assert(Array.isArray(report.issues) && report.issues.length === 1);

    const file = path.join(tempRoot, 'userdata', 'projects', '测试书', 'configs', 'chapter-quality.json');
    assert(fs.existsSync(file), '检测结果应落盘');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert(saved.chapters['3'].scores.plot === 82);

    // 2. 评分越界钳制
    generator.llmManager = { async callLLM() { return '{"scores":{"plot":150,"satisfaction":-5}}'; } };
    const clamped = await generator.analyzeChapterQuality('测试书', 4, '正文', '大纲');
    assert.strictEqual(clamped.scores.plot, 100);
    assert.strictEqual(clamped.scores.satisfaction, 0);

    // 3. 无效返回不抛错
    generator.llmManager = { async callLLM() { return '不是JSON'; } };
    const bad = await generator.analyzeChapterQuality('测试书', 5, '正文', '大纲');
    assert.strictEqual(bad, null);

    console.log('chapter quality tests passed');
})().catch(err => { console.error(err); process.exit(1); });
