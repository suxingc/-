const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const StoryCanvasManager = require('../src/utils/story-canvas-manager');

const handler = fs.readFileSync(path.join(__dirname, '..', 'src/components/chapter-studio-handler.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'src/pages/index.html'), 'utf8');

(async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-novel-canvas-plan-'));
    try {
        const manager = new StoryCanvasManager(path.join(tempRoot, 'projects'));
        const canvas = manager.createDefault('测试小说', 2, { chapterTitle: '初见' });
        canvas.modules = [
            manager.createModule('world', 0),
            manager.createModule('character', 1),
            manager.createModule('climax', 2),
            manager.createModule('foreshadow', 3)
        ];
        canvas.modules[0].authorText = '雨后的城市与本地AI系统。';
        canvas.modules[1].authorText = '莱卡，物流公司的IT运维。';
        canvas.modules[2].authorText = 'AI批量完成上千台电脑的位置变更。';
        canvas.modules[3].authorText = '材料到货，为后续组装埋下伏笔。';

        await manager.save(canvas);
        const loaded = await manager.load('测试小说', 2);
        assert.strictEqual(loaded.modules.length, 4, '剧情模块必须持久化');
        assert.strictEqual(manager.buildTimeline(loaded).length, 4, '剧情时间线必须覆盖所有模块');
        assert.strictEqual(manager.buildRelations(loaded).edges.length, 3, '相邻剧情应形成递进关系');
        assert(manager.buildFusionSource(loaded).includes('莱卡'), '融合材料必须包含作者剧情');

        for (const id of [
            'module-pair-list', 'btn-canvas-add-module',
            'btn-canvas-expand-pending', 'btn-canvas-fuse',
            'canvas-timeline', 'canvas-relations', 'canvas-diagnostics'
        ]) {
            assert(html.includes(`id="${id}"`), `HTML 缺少新画布控件 ${id}`);
        }
        assert(handler.includes('fuseChapter'), 'handler 缺少剧情融合生成');
        assert(handler.includes('data-module-action="expand"'), 'handler 缺少逐模块扩写');
        assert(handler.includes('inspectCanvas'), 'handler 缺少智能检测');
        assert(!handler.includes('collectCreationPlan'), '旧创作方案收集逻辑不应继续保留');
        assert(!html.includes('id="studio-plan-custom"'), '旧创作方案面板不应继续保留');

        console.log('creation plan canvas tests passed');
    } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true });
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
