const assert = require('assert');
const {
    normalizeChapterTimelines,
    timelineToCards,
    valueToText
} = require('../src/utils/chapter-timeline');

assert.strictEqual(
    valueToText({ action: '罗天推门而入', result: '众人安静下来' }),
    '行动：罗天推门而入；结果：众人安静下来'
);
assert(!valueToText({ foo: { bar: '内容' } }).includes('[object Object]'));

const timelines = normalizeChapterTimelines({
    chapter_timelines: [{
        chapter_index: 2,
        chapter_title: '宴会风波',
        scenes: [{
            scene_index: 2,
            location: '擂台',
            nodes: [{ order: 2, type: '结果', title: '对手落败', content: '对手认输' }]
        }, {
            scene_index: 1,
            location: '宴会厅',
            nodes: [
                { order: 2, type: '对话', title: '反派挑衅', content: '反派当众质疑罗天' },
                { order: 1, type: '场景建立', title: '宴会开始', content: '宾客陆续入席' }
            ]
        }]
    }]
});

assert.strictEqual(timelines.length, 1);
assert.deepStrictEqual(
    timelines[0].nodes.map(node => node.title),
    ['宴会开始', '反派挑衅', '对手落败'],
    '剧情节点必须按场景和原文出现顺序排列'
);
assert.deepStrictEqual(
    timelines[0].nodes.map(node => node.sequence),
    [1, 2, 3],
    '节点必须生成连续序号'
);

const cards = timelineToCards('测试小说', timelines[0]);
assert.strictEqual(cards.length, 3, '不得凭空补充冲突、伏笔、爽点或高潮卡');
assert.deepStrictEqual(cards.map(card => card.name), ['宴会开始', '反派挑衅', '对手落败']);
assert(cards.every(card => Number.isInteger(card.sequence)));
assert(cards.every(card => !card.summary.includes('[object Object]')));
assert.strictEqual(cards[1].nodeType, 'dialogue');

console.log('chapter timeline tests passed');
