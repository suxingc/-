// 大纲内容兼容读取回归测试
// 覆盖：字符串 content、plotSummary 回退、状态文件 current_plot_summary、
// 结构化大纲 dict content、缺省返回空串
const assert = require('assert');
const {
    outlineContent,
    outlineContentSource
} = require('../src/utils/chapter-file-manager');

function test(name, fn) {
    try {
        fn();
        console.log(`  ✓ ${name}`);
    } catch (e) {
        console.error(`  ✗ ${name}: ${e.message}`);
        process.exitCode = 1;
    }
}

console.log('outline-content-compat tests');

test('标准字符串 content 直接返回', () => {
    const data = { chapter: 4, content: '详细章节大纲文本', plotSummary: '大概剧情' };
    assert.strictEqual(outlineContent(data), '详细章节大纲文本');
    assert.strictEqual(outlineContentSource(data), 'content');
});

test('content 缺失时回退 plotSummary', () => {
    const data = { chapter: 5, plotSummary: '作者确认的大概剧情' };
    assert.strictEqual(outlineContent(data), '作者确认的大概剧情');
    assert.strictEqual(outlineContentSource(data), 'plotSummary');
});

test('状态文件 current_plot_summary 兼容读取', () => {
    const data = {
        chapter_index: 9,
        chapter_title: '鸿蒙寻宝',
        protagonist: { name: '罗天' },
        world_state: { stage: '开天前' },
        current_plot_summary: '罗天在鸿蒙空间发现宝藏'
    };
    assert.strictEqual(outlineContent(data), '罗天在鸿蒙空间发现宝藏');
    assert.strictEqual(outlineContentSource(data), 'current_plot_summary');
});

test('结构化大纲 dict content 序列化为可读文本', () => {
    const data = {
        chapter: 4,
        plotSummary: '大概剧情',
        content: {
            openingConnection: '承接第三章结尾',
            coreEvents: ['事件一', '事件二'],
            conflict: '内外冲突',
            protagonistRole: '幕后操盘者',
            abilityBoundary: '不能炼化世界胚胎',
            endingHook: '引出第五章'
        }
    };
    const text = outlineContent(data);
    assert.ok(text.includes('承接第三章结尾'), '应包含 openingConnection');
    assert.ok(text.includes('事件一'), '应包含 coreEvents 内容');
    assert.ok(text.includes('内外冲突'), '应包含 conflict');
    assert.ok(text.includes('幕后操盘者'), '应包含 protagonistRole');
    assert.ok(text.includes('不能炼化世界胚胎'), '应包含 abilityBoundary');
    assert.ok(text.includes('引出第五章'), '应包含 endingHook');
    assert.strictEqual(outlineContentSource(data), 'content-dict');
});

test('非对象入参返回空串', () => {
    assert.strictEqual(outlineContent(null), '');
    assert.strictEqual(outlineContent(undefined), '');
    assert.strictEqual(outlineContent('字符串'), '');
    assert.strictEqual(outlineContentSource(null), '');
});

test('content 为 dict 且无任何可用字段时返回空串', () => {
    assert.strictEqual(outlineContent({ content: {} }), '');
    assert.strictEqual(outlineContent({ content: { weird: 1 } }), '');
});

if (!process.exitCode) console.log('all outline-content-compat tests passed');
