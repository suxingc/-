const assert = require('assert');
const { parseWorkflowResponse } = require('../src/utils/workflow-response-parser');

(async () => {
    let repairKind = '';
    const workflow = await parseWorkflowResponse('{"summary":"只有总结，没有步骤"}', {
        context: { chapterTitle: '第一章 山边小村' },
        repair: async (_raw, kind) => {
            repairKind = kind;
            return JSON.stringify({
                chapterTitle: '第一章 山边小村',
                steps: [
                    { title: '第一步：建立处境', purpose: '交代人物生活。' },
                    { title: '第二步：推动选择', purpose: '让人物作出决定。' },
                    { title: '第三步：留下期待', purpose: '形成下章入口。' }
                ]
            });
        }
    });

    assert.strictEqual(repairKind, 'schema');
    assert.strictEqual(workflow.steps.length, 3);
    console.log('workflow response parser tests passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
