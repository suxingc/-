const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { normalizeWorkflowData } = require('../src/utils/workflow-normalizer');

const flowHandler = fs.readFileSync(path.join(__dirname, '..', 'src/components/flow-workbench-handler.js'), 'utf8');
for (const structureName of ['异常世界开场', '建立长期谜团', '从宏大切回日常', '交代主角生活', '章末启动现实冲突']) {
    assert(flowHandler.includes(structureName), `章节解析提示缺少结构功能示例：${structureName}`);
}
assert(flowHandler.includes('结构功能名称') && flowHandler.includes('按原文实际叙事顺序'), '章节解析必须输出“结构名称→作用→方法→提示词”的流程');

const modelData = {
    workflow: [
        { step: '第一步：建立场景', content: '交代时间、地点和人物处境。', 原文定位: '天刚蒙蒙亮' },
        { 标题: '第二步：触发事件', 描述: '用突发事件打破当前平衡。' },
        '第三步：留下悬念'
    ],
    总结: '先建立场景，再触发事件并留下悬念。'
};

const workflow = normalizeWorkflowData(modelData, {
    book: '参考书',
    chapterFile: '2.txt',
    chapterTitle: '第二章'
});

assert.strictEqual(workflow.steps.length, 3);
assert.strictEqual(workflow.steps[0].purpose, '交代时间、地点和人物处境。');
assert.strictEqual(workflow.steps[0].sourceQuote, '天刚蒙蒙亮');
assert.strictEqual(workflow.steps[1].title, '第二步：触发事件');
assert.strictEqual(workflow.steps[2].draftInstruction, '第三步：留下悬念');
assert.strictEqual(workflow.summary, '先建立场景，再触发事件并留下悬念。');

const keyedWorkflow = normalizeWorkflowData({
    steps: {
        step1: { title: '第一步：人物登场', content: '让主角进入场景。' },
        step2: { title: '第二步：目标出现', content: '明确本章行动目标。' }
    }
});
assert.deepStrictEqual(keyedWorkflow.steps.map(step => step.title), ['第一步：人物登场', '第二步：目标出现']);

const nestedWorkflow = normalizeWorkflowData({
    analysis_result: {
        writing_process: [
            { heading: '第一步：建立处境', task: '交代人物当前生活。' },
            { heading: '第二步：推动选择', task: '让人物作出决定。' }
        ]
    }
});
assert.deepStrictEqual(nestedWorkflow.steps.map(step => step.title), ['第一步：建立处境', '第二步：推动选择']);

console.log('workflow normalizer tests passed');
