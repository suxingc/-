const assert = require('assert');
const { parseModelJson } = require('../src/utils/model-json-parser');
const { parseJsonLoose } = require('../src/utils/novel-analysis');

const malformed = `\n\`\`\`json\n{
  "chapterTitle": "第一章",
  "steps": [
    { "title": "第一步", "tags": ["开篇", "场景"] }
    { "title": "第二步", "tags": ["冲突", "推进"] }
  ]
}\n\`\`\``;

const parsed = parseModelJson(malformed);
assert.strictEqual(parsed.chapterTitle, '第一章');
assert.deepStrictEqual(parsed.steps.map(step => step.title), ['第一步', '第二步']);

const plotNodes = parseJsonLoose('以下是结果：\n```json\n[{"name":"进入梦境","chapter":"第一章"}]\n```');
assert(Array.isArray(plotNodes), '剧情链 JSON 数组不能被错误截成单个对象');
assert.strictEqual(plotNodes[0].name, '进入梦境');

console.log('model json parser tests passed');
