// TTS 引擎回归测试（分段纯函数与声音配置，不调用网络）
const assert = require('assert');
const { splitForTts, VOICES } = require('../src/utils/tts-engine');

function test(name, fn) {
    try { fn(); console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}: ${e.message}`); process.exitCode = 1; }
}

console.log('tts-engine tests');

test('声音列表包含甜美晓晓且为默认', () => {
    assert.ok(VOICES.length >= 3);
    assert.strictEqual(VOICES[0].id, 'zh-CN-XiaoxiaoNeural');
    assert.ok(VOICES[0].name.includes('晓晓'));
});

test('splitForTts 默认按 2500 字符分段', () => {
    const long = '第一章 测试。' + '这是很长的小说正文内容，需要正确分段。'.repeat(200);
    const chunks = splitForTts(long);
    assert.ok(chunks.length >= 2);
    chunks.forEach(c => assert.ok(c.length <= 2500, `段超长: ${c.length}`));
});

test('splitForTts 空文本返回空数组', () => {
    assert.deepStrictEqual(splitForTts(''), []);
    assert.deepStrictEqual(splitForTts('   \n  '), []);
});

test('splitForTts 短文本单段', () => {
    const chunks = splitForTts('只有一句话。');
    assert.strictEqual(chunks.length, 1);
});

test('splitForTts 超长段落按句子切分', () => {
    const huge = '句子一。句子二！句子三？句子四；' .repeat(300); // 无换行超长
    const chunks = splitForTts(huge, 500);
    assert.ok(chunks.length >= 3);
    chunks.forEach(c => assert.ok(c.length <= 500));
});

test('splitForTts 保留段落结构', () => {
    const text = '第一段内容。\n\n第二段内容。\n\n第三段。';
    const chunks = splitForTts(text);
    assert.ok(chunks.some(c => c.includes('第一段')));
    assert.ok(chunks.some(c => c.includes('第三段')));
});

if (!process.exitCode) console.log('all tts-engine tests passed');
