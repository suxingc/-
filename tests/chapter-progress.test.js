const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const NovelGenerator = require('../src/utils/novel-generator');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chapter-progress-'));
const project = '测试小说';
const base = path.join(root, 'userdata', 'projects', project);
fs.mkdirSync(path.join(base, 'chapters'), { recursive: true });
fs.mkdirSync(path.join(base, 'storylines'), { recursive: true });
fs.mkdirSync(path.join(base, 'configs'), { recursive: true });

fs.writeFileSync(path.join(base, 'chapters', '第1章 开始.txt'), '第一章正文', 'utf8');
fs.writeFileSync(path.join(base, 'chapters', '第2章 继续.txt'), '第二章正文', 'utf8');
fs.writeFileSync(path.join(base, 'storylines', '第3章 只有大纲大纲.json'), '{}', 'utf8');
fs.writeFileSync(path.join(base, 'configs', 'progress.json'), JSON.stringify({
    maxChapter: 3,
    totalChapters: 3,
    chapters: { 1: {}, 2: {}, 3: { wordCount: 3000 } }
}), 'utf8');

const generator = new NovelGenerator();
generator.baseDir = path.join(root, 'userdata', 'projects');
const progress = generator.getProjectProgress(project);

assert.strictEqual(progress.totalChapters, 2, '只统计真实正文文件');
assert.strictEqual(progress.maxChapter, 2);
assert.strictEqual(progress.nextChapter, 3);
assert.deepStrictEqual(progress.chapterList, [1, 2]);
assert(!progress.chapters[3], '必须清除进度缓存中的幽灵章节');

const repaired = JSON.parse(fs.readFileSync(path.join(base, 'configs', 'progress.json'), 'utf8'));
assert.strictEqual(repaired.totalChapters, 2);
assert.strictEqual(repaired.nextChapter, 3);

fs.rmSync(root, { recursive: true, force: true });
console.log('chapter progress tests passed');
