const assert = require('assert');
const TemplateLoader = require('../src/utils/template-loader');
const {
    prepareCategoryFoundation,
    isFoundationCompatible
} = require('../src/utils/foundation-category-sync');

const cultivationState = {
    chapter_index: 1,
    protagonist: {
        name: '主角',
        level: '炼气一层',
        abilities: ['基础剑法', '灵气感知'],
        goal: '成为修仙界最强者'
    }
};
const cultivationWorld = { world_name: '玄天大陆', setting: '青云宗统治的修仙世界' };

const reset = prepareCategoryFoundation({
    category: 'yanqing',
    theme: '皇子与公主在京城相遇，卷入一场言情宿命',
    characterTemplate: TemplateLoader.getDefaultCharacterState('yanqing'),
    worldTemplate: TemplateLoader.getDefaultWorldBible('yanqing'),
    currentCharacter: cultivationState,
    currentWorld: cultivationWorld,
    savedFoundationCategory: ''
});

assert.strictEqual(reset.preserved, false, '旧版或不同类型的基础设定必须重建，不能继续合并修仙字段');
assert.strictEqual(reset.character._novel_template.category, 'yanqing');
assert.strictEqual(reset.world._novel_template.category, 'yanqing');
assert(!JSON.stringify(reset).includes('炼气'), '言情设定中不得残留炼气字段');
assert(!JSON.stringify(reset).includes('基础剑法'), '言情设定中不得残留修仙技能');
assert(!JSON.stringify(reset).includes('青云宗'), '言情世界观中不得残留旧宗门');
assert(isFoundationCompatible(reset.character, 'yanqing'), '新基础设定应标记为当前类型兼容');

reset.character.protagonist.name = '萧望舒';
const preserved = prepareCategoryFoundation({
    category: 'yanqing',
    theme: '新的言情主题',
    characterTemplate: TemplateLoader.getDefaultCharacterState('yanqing'),
    worldTemplate: TemplateLoader.getDefaultWorldBible('yanqing'),
    currentCharacter: reset.character,
    currentWorld: reset.world,
    savedFoundationCategory: 'yanqing'
});
assert.strictEqual(preserved.preserved, true, '同类型且由新版同步过的人工设定应保留');
assert.strictEqual(preserved.character.protagonist.name, '萧望舒');

console.log('foundation category sync tests passed');
