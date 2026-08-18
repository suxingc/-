const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WritingPromptLibrary = require('../src/utils/writing-prompt-library');
const { normalizeWorkflowData } = require('../src/utils/workflow-normalizer');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-prompt-library-'));
try {
    const workflow = normalizeWorkflowData({
        chapterTitle: '测试章',
        steps: [{
            title: '第一步：人物登场',
            purpose: '让主角进入场景并建立目标',
            method: '用动作和对话交代身份',
            tags: ['人物', '登场'],
            draftInstruction: '写主角进入办公室'
        }]
    }, { book: '测试素材', chapterFile: '0001.txt', chapterTitle: '测试章' });
    assert(workflow.steps[0].promptText.includes('【角色】'));
    assert(workflow.steps[0].promptText.includes('【规则与限制】'));
    assert(workflow.steps[0].promptText.includes('【输出格式】'));
    assert(workflow.steps[0].promptText.includes('【工作流程】'));

    const library = new WritingPromptLibrary(root);
    library.upsertWorkflow(workflow);
    let prompts = library.list();
    assert.strictEqual(prompts.length, 1);
    assert.strictEqual(prompts[0].sourceBook, '测试素材');
    assert(prompts[0].promptText.includes('人物一致性'));
    assert(prompts[0].promptType, '素材提示词必须自动整理出剧情提示词类型');
    assert.strictEqual(prompts[0].promptType, '人物登场', '标题明确为人物登场时，不应被正文里的场景词误分类');
    const types = library.listTypes();
    assert.strictEqual(types.length, 1);
    assert.strictEqual(types[0].count, 1);

    const rewriteRoot = path.join(root, 'rewrite-library');
    const legacyBook = path.join(rewriteRoot, '旧素材书');
    fs.mkdirSync(legacyBook, { recursive: true });
    fs.writeFileSync(path.join(legacyBook, 'latest-writing-workflow.json'), JSON.stringify(normalizeWorkflowData({
        chapterTitle: '旧章节',
        steps: [{
            title: '第一步：冲突升级',
            purpose: '对手阻断主角行动',
            method: '通过行动和对话逐级加压',
            promptType: '冲突升级',
            promptTitle: '阻断行动并升级矛盾',
            promptText: '【角色】冲突双方\n【背景】计划受阻\n【任务】升级冲突\n【写作方法】行动与对话交替\n【规则与限制】保持人物一致\n【输出格式】只输出正文\n【工作流程】检查因果后写作'
        }]
    }, { book: '旧素材书', chapterFile: '0002.txt', chapterTitle: '旧章节' }), null, 2), 'utf8');
    const firstSync = library.syncFromRewriteLibrary(rewriteRoot);
    assert.strictEqual(firstSync.imported, 1, '旧版已解析提示词必须可以补同步到公共库');
    assert(library.listTypes().some(group => group.type === '冲突升级' && group.count === 1), '补同步后必须能按提示词类型选择');
    const secondSync = library.syncFromRewriteLibrary(rewriteRoot);
    assert.strictEqual(secondSync.imported, 0, '重复同步不能重复导入同一条提示词');

    workflow.steps[0].promptText = '【角色】测试优化后的提示词\n【任务】继续创作';
    library.upsertWorkflow(workflow);
    prompts = library.list();
    assert.strictEqual(prompts.length, 2, '更新原有提示词时不能丢失已补同步的提示词');
    const updatedPrompt = prompts.find(item => item.sourceBook === workflow.book && item.sourceChapter === workflow.chapterTitle);
    assert(updatedPrompt?.promptText.includes('优化后的提示词'));
    console.log('writing prompt library tests passed');
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}
