const assert = require('assert');
const { parseChapterArchiveResponse } = require('../src/utils/chapter-archive-parser');

const fallback = {
    chapter: 3,
    title: '棋局初开',
    content: '北风灌进车帘。莱卡抵达京城，发现旧案线索。\n她决定先进入驿馆查明真相。',
    nextDirection: '追查驿馆中的神秘来客'
};

const fenced = parseChapterArchiveResponse(`说明如下：\n\`\`\`json\n{
  "summary": "莱卡抵达京城",
  "time": "夜",
  "location": "京城",
  "characters": ["莱卡"],
  "storyline": "抵达京城并发现旧案线索",
  "characterRelations": "暂无变化",
  "characterPlots": "莱卡开始调查",
  "openThreads": "神秘来客身份",
  "nextDirection": "追查神秘来客",
  "nextChapterSeed": "莱卡夜探驿馆",
  "continuityUpdates": {"characters": [], "locations": [], "story": {}},
  "foreshadowings": []
}\n\`\`\`\n以上是档案。`, fallback);
assert.strictEqual(fenced.usedFallback, false, '标准 JSON 应直接解析');
assert.strictEqual(fenced.analysis.location, '京城');

const trailingComma = parseChapterArchiveResponse(`{
  "summary": "本章完成",
  "storyline": "线索推进",
  "nextDirection": "继续调查",
  "continuityUpdates": {"characters": [],},
  "foreshadowings": [],
}`, fallback);
assert.strictEqual(trailingComma.usedFallback, false, '常见尾逗号应自动修复');
assert.strictEqual(trailingComma.analysis.storyline, '线索推进');

const truncated = parseChapterArchiveResponse(`{
  "summary": "莱卡发现线索",
  "storyline": "旧案推进但返回在这里被截断`, fallback);
assert.strictEqual(truncated.usedFallback, true, '截断返回应进入兼容档案而非抛错');
assert.match(truncated.analysis.summary, /莱卡|第3章/);
assert.strictEqual(truncated.analysis.nextChapterSeed, fallback.nextDirection);
assert.ok(Array.isArray(truncated.analysis.continuityUpdates.characters));
assert.ok(Array.isArray(truncated.analysis.foreshadowings));

const labelled = parseChapterArchiveResponse(`本章摘要：莱卡抵达京城。\n故事线：旧案线索浮现。\n人物关系：莱卡开始怀疑车夫。\n下一章方向：夜探驿馆。`, fallback);
assert.strictEqual(labelled.usedFallback, true, '普通文本也应转换成兼容档案');
assert.strictEqual(labelled.analysis.summary, '莱卡抵达京城。');
assert.strictEqual(labelled.analysis.storyline, '旧案线索浮现。');
assert.strictEqual(labelled.analysis.nextDirection, '夜探驿馆。');

console.log('chapter archive parser tests passed');
