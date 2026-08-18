const assert = require('assert');
const PromptTemplateLoader = require('../src/utils/prompt-template-loader');

const loader = new PromptTemplateLoader();
const characterState = { protagonist: '由项目设定决定' };
const worldBible = { world: '测试世界' };

assert.doesNotThrow(() => loader.buildAutomaticOutlineRequest(
    1,
    '一段都市言情故事',
    'yanqing',
    characterState,
    worldBible
), '言情分类必须能够解析到可用的大纲模板');

const automaticPrompt = loader.buildAutomaticOutlineRequest(
    11,
    '罗天追寻失去的记忆',
    'xuanhuan',
    characterState,
    worldBible,
    [{ index: 10, content: '罗天看见盘古苏醒，并与其目光相接。' }],
    {
        previousChapterContent: '盘古睁开双眼，看向罗天。罗天轻声说出了他的名字。',
        completeStoryline: '罗天从大道之域逃入混沌，逐步炼成鸿蒙道体。'
    }
);

assert(automaticPrompt.includes('由你自动拟定本章标题'));
assert(automaticPrompt.includes('【第11章】<你拟定的章节名>'));
assert(automaticPrompt.includes('盘古睁开双眼'));
assert(automaticPrompt.includes('不要求每章都制造新冲突、反转、悬念或伏笔'));
assert(automaticPrompt.includes('上一章正文优先于历史大纲'));

const customOutlinePrompt = loader.buildOutlineGenerationRequest(
    3,
    '主角继续探索未知区域',
    'xuanhuan',
    characterState,
    worldBible,
    [],
    {
        chapterTitle: '禁地来客',
        authorDraft: '主角推门后先与守门人对峙，再用符印证明身份。',
        plotSummary: '主角推开石门后遭遇守门人，被迫以新获得的符印证明身份，章末发现禁地主人仍然活着。',
        previousChapterContent: '上一章结尾，主角推开石门，门后传来脚步声。',
        completeStoryline: '第1章获得符印；第2章抵达石门。'
    }
);

assert(customOutlinePrompt.includes('【用户指定章节名｜最高优先级】'));
assert(customOutlinePrompt.includes('【第3章】禁地来客'));
assert(customOutlinePrompt.includes('具体情节细节、新登场人物及其姓名由你'));
assert(customOutlinePrompt.includes('【上一章正文｜连续性最高依据】'));
assert(customOutlinePrompt.includes('主角推开石门'));
assert(customOutlinePrompt.includes('【用户已确认的大概剧情｜详细大纲的唯一剧情蓝本】'));
assert(customOutlinePrompt.includes('【作者亲自填写的剧情种子｜不得违背】'));
assert(customOutlinePrompt.includes('【本章之前的完整故事线｜连续性依据】'));
assert(customOutlinePrompt.includes('禁地主人仍然活着'));
assert(customOutlinePrompt.includes('不得另起一套剧情'));
assert(customOutlinePrompt.includes('从上一章结尾的时间、地点、人物状态和未完成动作继续'));
assert(customOutlinePrompt.includes('若前面大纲与上一章正文冲突，以正文为准'));

assert.throws(() => loader.buildOutlineGenerationRequest(
    4,
    '主角继续探索未知区域',
    'xuanhuan',
    characterState,
    worldBible
), /自定义章节名不能为空/);

assert.throws(() => loader.buildOutlineGenerationRequest(
    4,
    '主角继续探索未知区域',
    'xuanhuan',
    characterState,
    worldBible,
    [],
    { chapterTitle: '石门之后' }
), /先生成并确认本章大概剧情/);

const plotPreviewPrompt = loader.buildPlotPreviewRequest(
    3,
    '主角继续探索未知区域',
    'xuanhuan',
    characterState,
    worldBible,
    [{ index: 2, content: '主角抵达石门。' }],
    {
        chapterTitle: '禁地来客',
        authorDraft: '主角推门后先与守门人对峙，再用符印证明身份。',
        previousChapterContent: '上一章结尾，主角推开石门，门后传来脚步声。',
        completeStoryline: '第1章获得符印；第2章抵达石门。'
    }
);

assert(plotPreviewPrompt.includes('暂时不要生成详细章节大纲，也不要写正文'));
assert(plotPreviewPrompt.includes('第3章“禁地来客”'));
assert(plotPreviewPrompt.includes('【作者亲自填写的本章剧情种子｜最高优先级】'));
assert(plotPreviewPrompt.includes('【本章之前的完整故事线】'));
assert(plotPreviewPrompt.includes('不得另起一套剧情'));
assert(plotPreviewPrompt.includes('【上一章正文｜连续性最高依据】'));
assert(plotPreviewPrompt.includes('上一章结尾的时间、地点、人物状态'));
assert(plotPreviewPrompt.includes('【开场承接】'));
assert(plotPreviewPrompt.includes('【推进与结果】'));
assert(plotPreviewPrompt.includes('【本章收束】'));
assert(!plotPreviewPrompt.includes('【冲突与变化】'));

const novelPrompt = loader.buildNovelGenerationRequest(
    '【第3章】禁地来客\n\n**主要情节：**\n主角进入禁地。',
    { chapterIndex: 3 }
);

assert(novelPrompt.includes('【章节标题硬约束】'));
assert(novelPrompt.includes('第3章 禁地来客'));
assert(!novelPrompt.includes('根据本章大纲内容，提炼出一个'));

console.log('chapter title prompt tests passed');
