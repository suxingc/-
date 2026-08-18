const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ForeshadowTracker = require('../src/utils/foreshadow-tracker');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-novel-foreshadow-'));
const projectsRoot = path.join(tempRoot, 'projects');
const tracker = new ForeshadowTracker(projectsRoot);

// 1. 空项目返回空结构
let data = tracker.load('测试书');
assert.deepStrictEqual(data.foreshadowings, []);

// 2. 保存 + 读取往返
const list = [
    { desc: '主角胸口的玉佩会在危急时护主', plantedChapter: 3, plannedPayoffChapter: 30, purpose: '关键时救命', status: 'open', note: '' },
    { desc: '老乞丐的真实身份', plantedChapter: 1, purpose: '后期大反转', status: 'open', note: '暗示是前朝太子' },
    { desc: '荒庙中的青铜碎片', plantedChapter: 2, purpose: '拼成地图', status: 'recovered', note: '第5章已揭示' }
];
assert(tracker.save('测试书', { foreshadowings: list }));
data = tracker.load('测试书');
assert.strictEqual(data.foreshadowings.length, 3);
assert.strictEqual(data.meta.updatedAt, data.meta.updatedAt);

// 3. openListText 只列未回收（recovered 排除）
const openText = tracker.openListText('测试书');
assert(openText.includes('玉佩'), '未回收伏笔应包含玉佩');
assert(openText.includes('老乞丐'), '未回收伏笔应包含老乞丐');
assert(!openText.includes('青铜碎片'), '已回收伏笔不应出现在清单');
assert(openText.includes('埋设于第3章'), '清单应包含埋设章节');
assert(openText.includes('第30章计划回收'), '清单应包含计划回收章节');

// 4. 全部回收后清单为空
assert(tracker.save('测试书', { foreshadowings: list.map(x => ({ ...x, status: 'recovered' })) }));
assert.strictEqual(tracker.openListText('测试书'), '');

// 5. updateFromChapter：AI 返回新清单时更新文件
tracker.save('测试书', { foreshadowings: [] });
const mockLlm = {
    async callLLM() {
        return '```json\n{"foreshadowings":[{"desc":"灰袍人暗中跟踪主角","plantedChapter":6,"purpose":"引出幕后组织","status":"open","note":""},{"desc":"主角捡到的铜铃","plantedChapter":6,"purpose":"解锁下一卷","status":"partial","note":"本章响起一次"}]}\n```';
    }
};
(async () => {
    const ok = await tracker.updateFromChapter('测试书', 6, '正文内容……', mockLlm);
    assert(ok, 'updateFromChapter 应保存成功');
    data = tracker.load('测试书');
    assert.strictEqual(data.foreshadowings.length, 2);
    assert.strictEqual(data.foreshadowings[0].status, 'open');
    assert.strictEqual(data.foreshadowings[1].status, 'partial');

    // 6. AI 返回无效内容时不报错、不写入
    const badLlm = { async callLLM() { return '不是 JSON'; } };
    const ok2 = await tracker.updateFromChapter('测试书', 7, '正文……', badLlm);
    assert.strictEqual(ok2, false);
    assert.strictEqual(tracker.load('测试书').foreshadowings.length, 2, '无效更新不得覆盖既有数据');

    console.log('foreshadow tracker tests passed');
})().catch(err => { console.error(err); process.exit(1); });
