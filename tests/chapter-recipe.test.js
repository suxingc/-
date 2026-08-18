const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ChapterRecipeManager = require('../src/utils/chapter-recipe-manager');
const { CARD_TYPES, CARD_TYPE_LABELS } = require('../src/utils/element-cards');

assert(CARD_TYPES.includes('time'), '元素卡片必须支持独立时间卡');
assert.strictEqual(CARD_TYPE_LABELS.time, '时间卡');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-novel-recipe-'));
const projectsRoot = path.join(tempRoot, 'projects');
const manager = new ChapterRecipeManager(projectsRoot);

try {
    const saved = manager.saveRecipe('洪荒测试', {
        chapterIndex: 11,
        chapterTitle: '见盘古',
        selectedCards: [
            { cardId: 'time-1', required: true, order: 1 },
            { cardId: 'character-1', required: false, order: 2 }
        ],
        customRequirements: '本章以初次见面为主，不强行战斗。'
    });

    assert.strictEqual(saved.chapterIndex, 11);
    assert.strictEqual(saved.outlineStatus, 'draft');
    assert(fs.existsSync(path.join(projectsRoot, '洪荒测试', 'chapter-recipes', '第11章_见盘古.json')));
    assert.deepStrictEqual(manager.loadRecipe('洪荒测试', 11).selectedCards.map(x => x.cardId), ['time-1', 'character-1']);

    const cards = [
        { id: 'time-1', type: 'time', name: '鸿蒙初期', summary: '三千魔神尚未全部苏醒。' },
        { id: 'character-1', type: 'character', name: '盘古', summary: '刚刚苏醒，对罗天感到亲近。' },
        { id: 'unused-1', type: 'conflict', name: '大战', summary: '双方爆发大战。' }
    ];
    const constraints = manager.buildCardConstraintText(saved, cards);
    assert(constraints.includes('鸿蒙初期'));
    assert(constraints.includes('盘古'));
    assert(!constraints.includes('双方爆发大战'));
    assert(constraints.includes('未选中的冲突、反转、伏笔、高潮不得强行加入'));

    manager.saveOutlineDraft('洪荒测试', 11, '【第11章】见盘古\n\n罗天与盘古初次见面。');
    assert.strictEqual(manager.canGenerateBody('洪荒测试', 11), false);

    const confirmed = manager.confirmOutline('洪荒测试', 11, '【第11章】见盘古\n\n罗天与盘古初次见面。');
    assert.strictEqual(confirmed.outlineStatus, 'confirmed');
    assert.strictEqual(manager.canGenerateBody('洪荒测试', 11), true);

    const changedRecipe = manager.saveRecipe('洪荒测试', {
        ...confirmed,
        selectedCards: [{ cardId: 'time-1', required: true, order: 1 }]
    });
    assert.strictEqual(changedRecipe.outlineStatus, 'draft', '修改已选元素后必须重新确认大纲');

    manager.confirmOutline('洪荒测试', 11, '【第11章】见盘古\n\n罗天与盘古初次见面。');

    manager.saveOutlineDraft('洪荒测试', 11, '修改后的草稿');
    assert.strictEqual(manager.canGenerateBody('洪荒测试', 11), false, '修改大纲后必须重新确认');

    assert.throws(
        () => manager.saveRecipe('洪荒测试', { chapterIndex: 12, chapterTitle: '', selectedCards: [] }),
        /章节名不能为空/
    );
} finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log('chapter recipe tests passed');
