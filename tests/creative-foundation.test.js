const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
    inferDrawSelectionFromText,
    buildCreativeFoundation,
    foundationMatchesDraw
} = require('../src/utils/creative-foundation');

const root = path.join(__dirname, '..');
const deck = JSON.parse(fs.readFileSync(path.join(root, 'src/data/creative-decks.json'), 'utf8'));
const selection = inferDrawSelectionFromText('如果皇子生在京城，面对言情的考验，与公主和随从会怎样？', deck);
assert.strictEqual(selection.hero.name, '皇子');
assert.strictEqual(selection.heroine.name, '公主');
assert.strictEqual(selection.support.name, '随从');
assert.strictEqual(selection.location.name, '京城');
assert.strictEqual(selection.theme.name, '言情');

const foundation = buildCreativeFoundation({
    category: 'yanqing',
    storyIdea: '如果皇子生在京城，面对言情的考验，与公主和随从会怎样？',
    drawSelection: selection
});
assert.strictEqual(foundation.character.protagonist.name, '皇子');
assert(foundation.character.all_characters.some(item => item.name === '公主' && item.role === '女主角'));
assert(foundation.character.all_characters.some(item => item.name === '随从' && item.role === '配角'));
assert(foundation.character.relationships.some(item => item.from === '皇子' && item.to === '公主'), '抽卡人物关系必须连接主角与女主角');
assert(foundation.character.inventory.every(item => item.item_name || item.name), '关键物品必须使用可视化编辑器可识别的字段');
assert.strictEqual(foundation.world.locations[0].name, '京城');
assert.strictEqual(foundation.world.world_name, '京城');
assert(foundationMatchesDraw(foundation.character, foundation.world, selection), '基础设定必须包含抽卡人物和地点');
assert(!foundationMatchesDraw({ protagonist: { name: '女主', level: '普通职员' } }, { world_name: '现代都市' }, selection), '通用模板不能被误判为符合皇子、公主、京城抽卡');
assert(!JSON.stringify(foundation).includes('普通职员'), '抽卡言情不得回退成现代职场示例');
assert(!JSON.stringify(foundation).includes('炼气'), '创意基础设定不得混入修仙示例');

const genericExamples = ['炼气一层', '普通白领', '七品县令', '星际战士', '江湖新人', '普通职员', '刑警', '1级新手', '初级魔法师', '士兵', '职场新人', '新人球员'];
for (const category of ['xuanhuan', 'dushi', 'xianxia', 'lishi', 'kehuan', 'wuxia', 'yanqing', 'xuanyi', 'youxi', 'qihuan', 'junshi', 'xianshi', 'erciyuan', 'tiyu', 'lingyi', 'tongren', 'duanpian']) {
    const value = JSON.stringify(buildCreativeFoundation({ category, storyIdea: '猫在旧书店发现一封没有寄件人的信。' }));
    genericExamples.forEach(example => assert(!value.includes(example), `${category} 的基础设定不应硬编码“${example}”`));
}

const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const drawHandler = fs.readFileSync(path.join(root, 'src/components/creative-draw-handler.js'), 'utf8');
const TemplateLoader = require('../src/utils/template-loader');
assert(html.includes('id="draw-history"') && html.includes('id="btn-draw-save"'), '灵感抽卡页必须提供保存与历史记录入口');
assert(drawHandler.includes('drawSelection') && drawHandler.includes('creative-draw-history.json'), '抽卡明细和历史记录必须持久保存');
for (const category of TemplateLoader.getAllPromptCategories()) {
    const raw = JSON.stringify({ character: TemplateLoader.getDefaultCharacterState(category.id), world: TemplateLoader.getDefaultWorldBible(category.id) });
    ['普通职员', '炼气一层', '青云宗', '新手长剑', '追求真爱和事业成功'].forEach(example => {
        assert(!raw.includes(example), `${category.id} 默认模板不得用具体示例“${example}”污染抽卡结果`);
    });
}

console.log('creative foundation tests passed');
