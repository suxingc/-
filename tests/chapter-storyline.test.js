const assert = require('assert');
const { extractStorylineSteps, calculateStorylineProgress } = require('../src/utils/chapter-storyline');

const outline = `【本章规划】
1. 开场承接：主角进入旧城。
2. 核心事件：发现失踪者留下的暗号。
3. 冲突升级：守卫封锁街区。
4. 本章收束：主角带着线索离开。`;

const steps = extractStorylineSteps(outline, '备用剧情摘要');
assert.deepStrictEqual(steps.map(step => step.title), ['开场承接', '核心事件', '冲突升级', '本章收束']);
assert(steps[1].detail.includes('暗号'));

const progress = calculateStorylineProgress(steps, '正文'.repeat(600), 3000);
assert.strictEqual(progress.length, 4);
assert.strictEqual(progress[0].status, 'done');
assert.strictEqual(progress[1].status, 'active');
assert.strictEqual(progress[2].status, 'pending');
assert(progress.some(step => step.status === 'active'), '必须标记当前剧情步骤');

const fallback = extractStorylineSteps('', '开场建立地点。\n冲突逐步升级。\n角色做出选择。');
assert.strictEqual(fallback.length, 3, '没有大纲时应从大概剧情提取步骤');

console.log('chapter storyline tests passed');
