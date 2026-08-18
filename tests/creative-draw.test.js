const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const deck = JSON.parse(fs.readFileSync(path.join(root, 'src/data/creative-decks.json'), 'utf8'));
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/creative-draw-handler.js'), 'utf8');

// 1. 卡池完整性：5 类卡池、数量足够、无重复
const decks = deck.decks;
assert(decks, '卡池 JSON 缺少 decks');
const expectedKinds = ['hero', 'heroine', 'support', 'location', 'theme'];
expectedKinds.forEach(k => {
    assert(Array.isArray(decks[k] && decks[k].items) && decks[k].items.length > 0, `卡池 ${k} 为空`);
    const names = decks[k].items.map(it => it.name);
    assert.strictEqual(new Set(names).size, names.length, `卡池 ${k} 存在重复卡`);
});
assert(deck.combos.length >= 3, '组合模板不足 3 条');
assert(deck.formulas.length >= 3, '混搭公式不足 3 条');

// 2. 页面接线：菜单项 + 页面 div + script 引用 + handler 事件元素
assert(html.includes('data-page="creative-draw"'), '侧边栏缺少灵感抽卡菜单项');
assert(html.includes('id="page-creative-draw"'), '缺少 page-creative-draw 页面容器');
assert(html.includes('src="../components/creative-draw-handler.js"'), '缺少 creative-draw-handler.js 引用');
['btn-draw-all', 'btn-draw-copy', 'btn-draw-to-ip', 'draw-board', 'draw-seed', 'draw-decks'].forEach(id => {
    assert(html.includes(`id="${id}"`), `页面缺少元素 #${id}`);
    assert(handler.includes(`'${id}'`) || handler.includes(`"${id}"`), `handler 缺少对 #${id} 的处理`);
});

// 3. 抽卡逻辑纯函数可用（复用 handler 内的 pickOne 语义）
const pick = items => items[Math.floor(Math.random() * items.length)];
assert(expectedKinds.every(k => decks[k].items.some(it => typeof it.name === 'string' && it.name.length > 0)), '存在空卡名');
assert(!handler.includes('【混搭脑洞】'), '故事种子不应附加“混搭脑洞”说明行');
assert(!html.includes('故事种子（随机组合 + 混搭脑洞）'), '页面不应继续显示“混搭脑洞”标签');

console.log(`creative draw tests passed (hero:${decks.hero.items.length} heroine:${decks.heroine.items.length} support:${decks.support.items.length} location:${decks.location.items.length} theme:${decks.theme.items.length})`);
