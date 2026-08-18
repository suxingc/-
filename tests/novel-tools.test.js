// 小说工具链回归测试：解析 / 卡片 / 对比 / 原创度 / 故事圣经
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');

const { splitChapters, chunkChapters, parseDocx, parseEpub, decodeText, isLikelyUtf8 } = require('../src/utils/novel-parser');
const { ElementCards } = require('../src/utils/element-cards');
const { NovelCompare } = require('../src/utils/novel-compare');
const { OriginalityCheck, similarityRatio } = require('../src/utils/originality-check');
const { StoryBible } = require('../src/utils/story-bible');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-tools-'));

function test(name, fn) {
    try { fn(); console.log(`  ✓ ${name}`); }
    catch (e) { console.error(`  ✗ ${name}: ${e.message}`); process.exitCode = 1; }
}

console.log('novel-tools tests');

test('splitChapters 识别常见章节标题', () => {
    const text = '第1章 开局\n正文一\n\n第二章 相遇\n正文二\n\n序章\n正文零\n\n第 12 章 高潮\n正文三';
    const chapters = splitChapters(text);
    assert.strictEqual(chapters.length, 4);
    assert.ok(chapters[0].title.startsWith('第1章'));
    assert.ok(chapters[2].title.startsWith('序章'));
    assert.ok(chapters[3].title.startsWith('第 12 章'));
});

test('splitChapters 识别跨行方头括号章节并忽略封面前言', () => {
    const text = 'Cover\n\n内容介绍\n\n【第一章\n梦】\n\n那诡异而扭曲的天空格外可怕。\n\n【第二章\n危险的苏醒】\n\n围观的人明显分为两拨。';
    const chapters = splitChapters(text);
    assert.strictEqual(chapters.length, 2);
    assert.strictEqual(chapters[0].title, '第一章 梦');
    assert.strictEqual(chapters[1].title, '第二章 危险的苏醒');
    assert.ok(chapters[0].content.includes('诡异而扭曲的天空'));
    assert.ok(!chapters[0].content.includes('内容介绍'), '封面和内容介绍不能被误当成第一章正文');
});

test('splitChapters 无章节标记时整体一章', () => {
    const chapters = splitChapters('没有章节标题的正文内容');
    assert.strictEqual(chapters.length, 1);
});

test('splitChapters 不把分卷标题保存成空章节', () => {
    const chapters = splitChapters('第一卷 七玄门风云\n\n第一章 山边小村\n二愣子睁大双眼望着屋顶。\n\n第二章 青牛镇\n马车在镇口缓缓停下。');
    assert.strictEqual(chapters.length, 2);
    assert.strictEqual(chapters[0].title, '第一章 山边小村');
    assert.ok(chapters[0].content.includes('第一卷 七玄门风云'));
    assert.ok(chapters[0].content.includes('二愣子睁大双眼'));
});

test('chunkChapters 按字符分批', () => {
    const chapters = Array.from({ length: 10 }, (_, i) => ({ title: `第${i + 1}章`, content: 'x'.repeat(8000) }));
    const batches = chunkChapters(chapters, 20000);
    assert.ok(batches.length >= 3, `应分批,实际${batches.length}`);
    assert.ok(batches.every(b => b.chapters.length));
});

test('parseDocx 提取文本', () => {
    const zip = new AdmZip();
    zip.addFile('word/document.xml', Buffer.from('<w:document><w:body><w:p>第1章 测试</w:p><w:p>这是正文内容&amp;测试</w:p></w:body></w:document>', 'utf8'));
    const text = parseDocx(zip.toBuffer());
    assert.ok(text.includes('第1章 测试'));
    assert.ok(text.includes('这是正文内容&测试'));
});

test('parseEpub 按 spine 顺序提取章节', () => {
    const zip = new AdmZip();
    zip.addFile('META-INF/container.xml', Buffer.from('<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>', 'utf8'));
    zip.addFile('OEBPS/content.opf', Buffer.from('<?xml version="1.0"?><package><manifest><item id="c1" href="chap1.xhtml"/><item id="c2" href="chap2.xhtml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>', 'utf8'));
    zip.addFile('OEBPS/chap1.xhtml', Buffer.from('<html><body><h1>第一章 开篇</h1><p>第一个故事的正文。</p></body></html>', 'utf8'));
    zip.addFile('OEBPS/chap2.xhtml', Buffer.from('<html><body><h1>第二章 发展</h1><p>第二个故事的正文。</p></body></html>', 'utf8'));
    const chapters = parseEpub(zip.toBuffer());
    assert.strictEqual(chapters.length, 2);
    assert.strictEqual(chapters[0].title, '第一章 开篇');
    assert.ok(chapters[1].content.includes('第二个故事'));
});

test('元素卡片：生成/锁定/更新/删除', () => {
    const cards = new ElementCards(path.join(root, 'library'));
    const book = '测试书';
    fs.mkdirSync(path.join(root, 'library', book), { recursive: true });
    const added = cards.generateFromReport(book, {
        world: '洪荒世界', power_system: '金丹元婴体系', main_conflicts: '正邪之争',
        chapter_summaries: { '第1章': { summary: '主角觉醒' }, '第2章': '拜师' }
    });
    assert.ok(added >= 3);
    const list = cards.loadCards(book);
    assert.ok(list.some(c => c.type === 'world'));
    // 锁定后不允许修改内容
    const worldCard = list.find(c => c.type === 'world');
    cards.updateCard(book, worldCard.id, { locked: true });
    assert.strictEqual(cards.updateCard(book, worldCard.id, { summary: '被改' }), false);
    // 锁定状态本身可改
    assert.strictEqual(cards.updateCard(book, worldCard.id, { locked: false }), true);
    // 删除
    assert.ok(cards.deleteCard(book, worldCard.id));
});

test('decodeText 正确识别 UTF-8 与 GB18030', () => {
    const iconv = require('iconv-lite');
    // 真 UTF-8
    const utf8Buf = Buffer.from('第1章 正常UTF8内容', 'utf8');
    assert.strictEqual(isLikelyUtf8(utf8Buf), true);
    assert.strictEqual(decodeText(utf8Buf), '第1章 正常UTF8内容');
    // GB18030(GBK) 编码
    const gbkBuf = iconv.encode('第一章 测试\n这是GBK编码的中文正文。', 'gbk');
    assert.strictEqual(isLikelyUtf8(gbkBuf), false, 'GBK 不应被误判为 UTF-8');
    const decoded = decodeText(gbkBuf);
    assert.ok(decoded.includes('第一章 测试'), 'GBK 应正确解码');
    assert.ok(decoded.includes('这是GBK编码的中文正文'));
    // UTF-8 BOM
    const bomBuf = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('序章 内容', 'utf8')]);
    assert.strictEqual(decodeText(bomBuf), '序章 内容');
});

test('GBK 文件解析为章节', () => {
    const iconv = require('iconv-lite');
    const gbkText = '第1章 开局\n正文第一段。\n\n第二章 相遇\n正文第二段。';
    const chapters = splitChapters(decodeText(iconv.encode(gbkText, 'gbk')));
    assert.strictEqual(chapters.length, 2);
    assert.ok(chapters[0].title.startsWith('第1章'));
});

test('多书对比：本地维度表', () => {
    const compare = new NovelCompare(path.join(root, 'library'));
    fs.mkdirSync(path.join(root, 'library', '书A'), { recursive: true });
    fs.mkdirSync(path.join(root, 'library', '书B'), { recursive: true });
    fs.writeFileSync(path.join(root, 'library', '书A', 'analysis.json'), JSON.stringify({ genre_style: '玄幻', world: '九州' }), 'utf8');
    fs.writeFileSync(path.join(root, 'library', '书B', 'analysis.json'), JSON.stringify({ genre_style: '科幻', world: '银河' }), 'utf8');
    const result = compare.localCompare(['书A', '书B']);
    assert.ok(result.dimensions.length >= 10);
    const genre = result.dimensions.find(d => d.dimension === '题材');
    assert.strictEqual(genre.books['书A'], '玄幻');
    assert.strictEqual(genre.books['书B'], '科幻');
});

test('原创度：本地重合度检测', () => {
    const checker = new OriginalityCheck(path.join(root, 'library'));
    const result = checker.localCheck('一个少年获得系统开始逆袭的故事', [{ name: '书A', report: { main_plot: '少年获得系统开始逆袭' } }]);
    assert.ok(result.overall_similarity >= 0 && result.overall_similarity <= 100);
});

test('similarityRatio 计算', () => {
    assert.ok(similarityRatio('完全相同的文本内容啊', '完全相同的文本内容啊') > 90);
    assert.ok(similarityRatio('abcdefgh', 'wxyz1234') < 20);
});

test('故事圣经：人物/伏笔/时间线 CRUD', () => {
    const bible = new StoryBible(path.join(root, 'projects'));
    const project = '测试项目';
    bible.upsertCharacter(project, { name: '林小凡', identity: '主角', status: '凡人', location: '青云村' });
    bible.upsertCharacter(project, { name: '林小凡', status: '觉醒', location: '青云学院' });
    const chars = bible.loadCharacters(project);
    assert.strictEqual(chars.length, 1);
    assert.strictEqual(chars[0].status, '觉醒');
    bible.addForeshadowing(project, { name: '小灵的来历', chapter: 1, content: '九尾灵狐' });
    bible.updateForeshadowing(project, bible.loadForeshadowing(project)[0].id, { status: '已回收', recoveredChapter: 12 });
    assert.strictEqual(bible.loadForeshadowing(project)[0].status, '已回收');
    bible.addTimelineEvent(project, { time: '春三月十五', event: '捡到小狐狸', location: '后山' });
    assert.ok(bible.contextForPrompt(project).includes('林小凡'));
    assert.ok(bible.contextForPrompt(project).includes('时间线'));
});

fs.rmSync(root, { recursive: true, force: true });
if (!process.exitCode) console.log('all novel-tools tests passed');
