const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ChapterOutlineSync = require('../src/utils/chapter-outline-sync');

(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chapter-outline-sync-'));
    const project = '测试小说';
    const storylines = path.join(root, project, 'storylines');
    fs.mkdirSync(storylines, { recursive: true });
    const oldPath = path.join(storylines, '第3章 旧标题大纲.json');
    fs.writeFileSync(oldPath, JSON.stringify({ chapter: 3, chapterTitle: '旧标题', content: '旧剧情：陌生人开口。', createdAt: '旧时间' }, null, 2));

    let sentMessages = [];
    const sync = new ChapterOutlineSync({
        baseDir: root,
        llmManager: {
            callLLM: async messages => {
                sentMessages = messages;
                return '**主要情节：**\n主角进入世界胚胎。\n\n**关键冲突：**\n自我可能被世界同化。\n\n**人物与物品变化：**\n罗天鼎苏醒。\n\n**设定推进：**\n诞生内外规则。\n\n**伏笔变化：**\n大道本源主动发光。\n\n**结尾钩子：**\n大道本源即将变化。';
            }
        }
    });

    const result = await sync.sync(project, 3, '## 第三章 世界胚胎\n\n罗天进入世界胚胎。');
    assert.strictEqual(result.filename, '第3章 世界胚胎大纲.json');
    assert(fs.existsSync(result.fullPath));
    assert(!fs.existsSync(oldPath));
    assert(result.backupPath && fs.existsSync(result.backupPath));
    const data = JSON.parse(fs.readFileSync(result.fullPath, 'utf8'));
    assert.strictEqual(data.chapterTitle, '世界胚胎');
    assert.strictEqual(data.syncSource, 'manual-chapter-edit');
    assert.strictEqual(data.plotSummary, null);
    assert(data.content.includes('世界胚胎'));
    assert(!sentMessages.some(message => message.content.includes('旧剧情：陌生人开口')), '旧大纲内容不能发送给AI');

    const failedOutline = path.join(storylines, '第4章 原大纲大纲.json');
    const original = JSON.stringify({ chapter: 4, chapterTitle: '原大纲', content: '不能被覆盖的旧内容。' }, null, 2);
    fs.writeFileSync(failedOutline, original);
    const failedSync = new ChapterOutlineSync({
        baseDir: root,
        llmManager: { callLLM: async () => { throw new Error('API unavailable'); } }
    });
    await assert.rejects(() => failedSync.sync(project, 4, '第四章 新正文\n内容'), /API unavailable/);
    assert.strictEqual(fs.readFileSync(failedOutline, 'utf8'), original);

    fs.rmSync(root, { recursive: true, force: true });
    console.log('chapter outline sync tests passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
