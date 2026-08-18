const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const StoryCanvasManager = require('../src/utils/story-canvas-manager');

(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'story-canvas-'));
    try {
        const manager = new StoryCanvasManager(path.join(root, 'projects'));
        const canvas = manager.createDefault('测试小说', 3, {
            chapterTitle: '雨后的彩虹', targetWordCount: 2600
        });
        assert.strictEqual(canvas.modules.length, 1);
        assert.strictEqual(canvas.modules[0].typeMode, 'custom');
        assert.strictEqual(canvas.modules[0].categoryName, '自定义');
        assert.strictEqual(canvas.modules[0].targetWords, 2600, '默认模块必须承接整章目标字数');
        assert.strictEqual(canvas.storyOverview, '');
        assert.strictEqual(canvas.storyOverviewTargetWords, 200);
        assert.strictEqual(canvas.fusedOutline, '');
        canvas.storyOverview = '莱卡获得本地 AI 后，从改造生活开始，逐渐改变工作与命运。';
        canvas.modules.push(manager.createModule('character', 1));
        canvas.modules[0].title = '天气预言';
        canvas.modules[0].authorText = '本地模型准确预测彩虹出现时间。';
        canvas.modules[0].aiText = '屏幕上给出了精确到分钟的预测。';
        canvas.modules[0].plotPromptId = 'material-weather-dialogue';
        canvas.modules[0].plotPromptType = '对话';
        canvas.modules[0].plotPromptText = '让天气预测通过人物追问和模型回答自然展开。';
        canvas.modules[1].title = '莱卡';
        canvas.modules[1].authorText = '物流公司IT运维。';
        await manager.save(canvas);

        const loaded = await manager.load('测试小说', 3);
        assert.strictEqual(loaded.modules.length, 2);
        assert.strictEqual(loaded.storyOverview, canvas.storyOverview, '整书剧情概述刷新后必须保留');
        assert.strictEqual(loaded.chapterTitle, '雨后的彩虹');
        assert.strictEqual(loaded.modules[0].plotPromptType, '对话');
        assert(loaded.modules[0].plotPromptText.includes('人物追问'), '子剧情提示词刷新后必须保留');
        assert(manager.buildFusionSource(loaded).includes('天气预言'));
        assert.strictEqual(manager.buildTimeline(loaded).length, 2);
        assert.strictEqual(manager.buildRelations(loaded).edges.length, 1);
        assert(manager.quickInspect(loaded).every(group => Array.isArray(group.items)));

        const split = manager.applyOverviewSplit(loaded, [
            { type: 'world', title: 'AI觉醒', content: '本地模型表现出超越参数规模的预测能力。', plotPromptText: '突出异常预测带来的悬念。' },
            { type: 'climax', title: '职场反击', content: '莱卡用批量配置工具完成公司大规模迁移。' }
        ]);
        assert.deepStrictEqual(split.modules.map(item => item.source), ['overview-ai', 'overview-ai']);
        assert.deepStrictEqual(split.modules.map(item => item.typeMode), ['auto', 'auto']);
        assert.deepStrictEqual(split.modules.map(item => item.categoryName), ['世界观', '高潮']);
        assert.deepStrictEqual(split.modules.map(item => item.type), ['world', 'climax']);
        assert.strictEqual(split.modules[0].authorText, '本地模型表现出超越参数规模的预测能力。');
        assert.strictEqual(split.modules[0].plotPromptText, '突出异常预测带来的悬念。');
        assert.strictEqual(split.modules.reduce((sum, item) => sum + item.targetWords, 0), 2600, '分剧情目标字数总和必须等于章节目标');
        assert(split.modules.every(item => item.targetWords > 0));
        split.modules[0].aiText = '已经扩写的内容';
        const resplit = manager.applyOverviewSplit(split, [
            { type: 'world', title: 'AI觉醒', content: '本地模型表现出超越参数规模的预测能力。' },
            { type: 'foreshadow', category: '命运伏笔', title: '新的伏笔', content: '模型对未来的判断开始影响现实。' }
        ]);
        assert.strictEqual(resplit.modules[0].aiText, '已经扩写的内容', '重新拆分时相同剧情应保留右侧扩写结果');
        assert.strictEqual(resplit.modules[1].type, 'foreshadow');
        assert.strictEqual(resplit.modules[1].categoryName, '命运伏笔');

        const allocated = manager.allocateModuleWords(resplit, [
            { index: 1, targetWords: 210 },
            { index: 2, targetWords: 186 }
        ]);
        assert.strictEqual(allocated.modules.reduce((sum, item) => sum + item.targetWords, 0), 2600);
assert(allocated.modules[0].targetWords > allocated.modules[1].targetWords, 'AI给出的相对字数权重必须得到保留');
const rebalanced = manager.rebalanceModuleWords(allocated, allocated.modules[0].id, 800);
assert.strictEqual(rebalanced.modules[0].targetWords, 800, '手动设置的模块预算必须优先保留');
assert.strictEqual(rebalanced.modules.reduce((sum, item) => sum + item.targetWords, 0), 2600, '手动调整后总预算仍必须守恒');
assert.strictEqual(manager.countContentWords('你好，世界。\n  AI 测试'), 10);

        loaded.fusedOutline = '1. 莱卡确认模型预测。\n2. 彩虹如期出现。';
        const savedChapter = await manager.saveFusedChapter(loaded, '【第3章】雨后的彩虹\n\n莱卡看见了彩虹。');
        assert.strictEqual(savedChapter.file, '第3章 雨后的彩虹.txt');
        assert(fs.existsSync(path.join(root, 'projects', '测试小说', 'chapters', savedChapter.file)));
        assert(fs.readdirSync(path.join(root, 'projects', '测试小说', 'storylines')).some(file => file.includes('第3章')));
        const outlineFile = fs.readdirSync(path.join(root, 'projects', '测试小说', 'storylines')).find(file => file.includes('第3章'));
        const outlineData = JSON.parse(fs.readFileSync(path.join(root, 'projects', '测试小说', 'storylines', outlineFile), 'utf8'));
        assert.strictEqual(outlineData.content, loaded.fusedOutline, '保存正文时应把确认后的完整章节大纲写入大纲文件');

        await assert.rejects(() => manager.load('../越界', 1), /项目名称不合法/);
        console.log('story canvas tests passed');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
