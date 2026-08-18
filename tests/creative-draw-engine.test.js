const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const deck = JSON.parse(fs.readFileSync(path.join(root, 'src/data/creative-decks.json'), 'utf8'));
const expansion = JSON.parse(fs.readFileSync(path.join(root, 'src/data/creative-structure-decks.json'), 'utf8'));
const engine = require('../src/utils/creative-draw-engine');
const handler = fs.readFileSync(path.join(root, 'src/components/creative-draw-handler.js'), 'utf8');

const kinds = engine.getDrawKinds();
assert(kinds.length >= 12, '抽卡维度至少应覆盖人物、世界、任务、冲突和结局等 12 类');
['relationship', 'era', 'goal', 'obstacle', 'advantage', 'conflict', 'twist', 'ending'].forEach(key => {
    assert(kinds.some(kind => kind.key === key), `缺少结构卡：${key}`);
    assert(expansion.decks[key]?.items?.length >= 8, `${key} 卡池内容不足`);
});

const source = engine.mergeDecks(deck, expansion);
const selection = engine.drawCoherentSelection(source, { theme: { name: '言情', locked: true } }, () => 0.23);
const seed = engine.buildStructuredSeed(selection);
['主角', '关键人物', '人物关系', '时代与地点', '核心目标', '主要阻碍', '优势与关键物', '核心冲突', '剧情转折', '结局方向'].forEach(label => {
    assert(seed.includes(label), `故事种子缺少结构段：${label}`);
});
kinds.forEach(kind => assert(selection[kind.key]?.name, `抽取结果缺少 ${kind.key}`));
assert(!handler.includes("text.split('\\n')[0]"), '进入创意孵化时不得只传故事种子的第一行');
assert(handler.includes('saveDraw({ silent: true })'), '进入创意孵化前应自动保存本次抽卡');

const palaceSelection = engine.drawCoherentSelection(source, {
    theme: { name: '言情', locked: true },
    hero: { name: '皇子', desc: '宫廷身份', locked: true },
    heroine: { name: '公主', desc: '宫廷身份', locked: true }
}, () => 0.4);
assert(!/当代都市|近未来|星际/.test(palaceSelection.era.name), '皇子、公主组合不应随机进入现代或星际时代');
assert(!/公司|医院|学校|未来都市|星际/.test(palaceSelection.location.name), '宫廷人物不应随机进入明显不匹配的现代地点');

console.log(`creative draw engine tests passed (${kinds.length} kinds)`);
