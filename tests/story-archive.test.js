// 故事档案（章节设定/人物关系/人物剧情/故事线/故事走向）读写回归测试
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const StoryArchive = require('../src/utils/story-archive');
const { ARCHIVE_FILES, ARCHIVE_NAMES } = require('../src/utils/story-archive');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'story-archive-'));
const project = '测试小说';
const archive = new StoryArchive(root);

function test(name, fn) {
    try {
        fn();
        console.log(`  ✓ ${name}`);
    } catch (e) {
        console.error(`  ✗ ${name}: ${e.message}`);
        process.exitCode = 1;
    }
}

console.log('story-archive tests');

test('档案类型定义完整', () => {
    assert.deepStrictEqual(ARCHIVE_NAMES, ['settings', 'relations', 'characterPlots', 'storyline', 'direction']);
    assert.ok(ARCHIVE_FILES.settings.endsWith('.json'));
});

test('不存在的档案返回 null', () => {
    assert.strictEqual(archive.load(project, 'relations'), null);
});

test('保存章节设定并合并多章', () => {
    assert.ok(archive.saveChapterSettings(project, 1, {
        time: '春三月十五',
        location: '青云村后山',
        characters: ['林小凡', '小灵'],
        events: '救下受伤的小狐狸',
        relations: '林小凡与小灵初步信任',
        summary: '第一章捡狐'
    }));
    assert.ok(archive.saveChapterSettings(project, 2, {
        time: '春三月二十九',
        location: '村口老槐树',
        characters: ['林小凡', '小灵', '白胡子仙师'],
        events: '测灵根无果',
        summary: '第二章无灵根'
    }));
    const ch1 = archive.loadChapterSettings(project, 1);
    assert.strictEqual(ch1.characters[0], '林小凡');
    const ch2 = archive.loadChapterSettings(project, 2);
    assert.strictEqual(ch2.time, '春三月二十九');
    const all = archive.load(project, 'settings');
    assert.deepStrictEqual(Object.keys(all.chapters).sort(), ['1', '2']);
});

test('保存人物关系/故事线/故事走向', () => {
    assert.ok(archive.save(project, 'relations', { text: '林小凡 ↔ 小灵：伙伴', updatedAt: 't' }));
    assert.ok(archive.save(project, 'storyline', { text: '主线：寻找记忆碎片', updatedAt: 't' }));
    assert.ok(archive.save(project, 'direction', { text: '短期：前往落星镇', updatedAt: 't' }));
    assert.strictEqual(archive.load(project, 'relations').text, '林小凡 ↔ 小灵：伙伴');
});

test('按章节保存人物剧情且重分析不覆盖其他章', () => {
    assert.ok(archive.saveChapterArchive(project, 'characterPlots', 1, '林小凡：得到线索，人在青云村。'));
    assert.ok(archive.saveChapterArchive(project, 'characterPlots', 2, '林小凡：前往落星镇。'));
    assert.ok(archive.saveChapterArchive(project, 'characterPlots', 1, '林小凡：得到狐妖线索，人在青云村。'));
    const data = archive.load(project, 'characterPlots');
    assert.ok(data.text.includes('【第1章】'));
    assert.ok(data.text.includes('狐妖线索'));
    assert.ok(data.text.includes('【第2章】'));
    assert.ok(data.text.includes('前往落星镇'));
});

test('loadAllForPrompt 汇总四类档案且按章排序', () => {
    const text = archive.loadAllForPrompt(project);
    assert.ok(text.includes('【人物关系档案】'));
    assert.ok(text.includes('【人物剧情与状态档案】'));
    assert.ok(text.includes('【故事线档案】'));
    assert.ok(text.includes('【故事走向档案】'));
    assert.ok(text.includes('【章节设定档案】'));
    assert.ok(text.includes('第1章: 春三月十五 | 青云村后山 | 人物:林小凡、小灵'));
    assert.ok(text.indexOf('第1章') < text.indexOf('第2章'), '章节应按顺序排列');
});

test('空项目 loadAllForPrompt 返回空串', () => {
    const empty = new StoryArchive(root);
    assert.strictEqual(empty.loadAllForPrompt('不存在项目'), '');
});

test('未知档案类型抛错', () => {
    assert.throws(() => archive.archiveFile(project, 'unknown'), /未知档案类型/);
});

fs.rmSync(root, { recursive: true, force: true });
if (!process.exitCode) console.log('all story-archive tests passed');
