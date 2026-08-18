const assert = require('assert');
const fs = require('fs');
const path = require('path');
const PromptTemplateLoader = require('../src/utils/prompt-template-loader');

const loader = new PromptTemplateLoader();
const preview = loader.buildPlotPreviewRequest(
    8,
    '主角在混沌海中逐步稳固自身状态',
    'xuanhuan',
    {},
    {},
    [],
    {
        chapterTitle: '静观混沌',
        authorDraft: '罗天观察混沌本元灵气的流动，整理此前所得，并确认罗天鼎已经稳定。',
        previousChapterContent: '罗天脱离大道之域，落入混沌海。'
    }
);

assert(!preview.includes('【冲突与变化】'), '普通章节不应被固定要求输出“冲突与变化”');
assert(preview.includes('【推进与结果】'), '大概剧情应改为中性的“推进与结果”');
assert(preview.includes('【本章收束】'), '章末应允许完整收束，而不是强制钩子');
assert(preview.includes('不得为了制造悬念而新增敌人、危机、秘密、任务或未解线索'));

const outlineSystem = loader.getOutlineSystemRole('xuanhuan');
assert(!outlineSystem.includes('**关键冲突：**'), '详细大纲格式不应强制关键冲突');
assert(outlineSystem.includes('**推进与结果：**'), '详细大纲应使用中性推进字段');
assert(outlineSystem.includes('普通推进章、修炼章、观察章、对话章、过渡章可以没有明显冲突'));

const novelGenerator = fs.readFileSync(path.join(__dirname, '../src/utils/novel-generator.js'), 'utf8');
assert(novelGenerator.includes('getNaturalPacingPolicy()'), '正文生成系统提示词必须附加自然节奏规则');

console.log('natural pacing tests passed');
