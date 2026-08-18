const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const StoryArchive = require('../src/utils/story-archive');
const ForeshadowTracker = require('../src/utils/foreshadow-tracker');
const LongStorylineManager = require('../src/utils/long-storyline-manager');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'long-storyline-'));
const project = '长篇测试';
const archive = new StoryArchive(root);
const tracker = new ForeshadowTracker(root);

archive.saveChapterArchive(project, 'storyline', 1, '林天穿越木森大陆，驯服麒麟后误食蛇丹，功力大增。沉睡三天醒来，他走出森林，却被一伙人绑走。');
archive.saveChapterArchive(project, 'storyline', 2, '林天被送上拍卖会，意外激活一件拍卖品。会场突生变故，他趁乱逃走并遇见神秘少女。');
archive.saveChapterArchive(project, 'storyline', 30, '林天查明第二章拍卖品的真正来历，早先伏笔得到回收。');
tracker.save(project, { foreshadowings: [{ desc: '神秘拍卖品来历', plantedChapter: 2, plannedPayoffChapter: 30, purpose: '揭示身世', status: 'open', note: '' }] });

const manager = new LongStorylineManager(root);
let data = manager.rebuild(project);
assert.strictEqual(data.arcSize, 1, '故事线必须按一章一条归档');
assert.deepStrictEqual(data.arcs.map(item => item.key), ['1', '2', '30'], '不得再按十章合并');
assert.strictEqual(data.arcs[0].chapterCount, 1);
assert.strictEqual(data.arcs[0].localSummary, archive.load(project, 'storyline').chapters['1']);
assert.strictEqual(data.foreshadowings[0].plannedPayoffChapter, 30, '远期伏笔仍必须独立保留');

manager.saveArc(project, '1', { summary: '林天穿越木森大陆，驯服麒麟并误食蛇丹。走出森林后，他被陌生人绑走。', goal: '完成初入异界。' });
data = manager.rebuild(project);
assert.strictEqual(data.arcs[0].summary, '林天穿越木森大陆，驯服麒麟并误食蛇丹。走出森林后，他被陌生人绑走。');

const prompt = manager.buildPromptContext(project, 31);
assert(prompt.includes('逐章故事线'));
assert(prompt.includes('第1章') && prompt.includes('第2章') && prompt.includes('第30章'));
assert(prompt.includes('第30章计划回收'), '下一章上下文必须保留跨章伏笔计划');

console.log('long storyline tests passed');
