const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const LongStorylineManager = require('../src/utils/long-storyline-manager');
const { latestExistingChapter } = require('../src/utils/chapter-workspace-resolver');
const { buildChapterFilename } = require('../src/utils/chapter-file-manager');
const handlerSource = fs.readFileSync(path.join(__dirname, '../src/components/long-storyline-handler.js'), 'utf8');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chapter-recovery-'));
const project = '旧章节恢复';
const projectDir = path.join(root, project);
fs.mkdirSync(path.join(projectDir, 'chapters'), { recursive: true });
fs.mkdirSync(path.join(projectDir, 'chapter-canvases'), { recursive: true });
fs.writeFileSync(path.join(projectDir, 'chapters', '第1章 第一章.txt'), '已经写完的第一章正文。结尾留下重要伏笔。', 'utf8');
fs.writeFileSync(path.join(projectDir, 'chapter-canvases', '第1章.json'), JSON.stringify({
    project,
    chapterIndex: 1,
    chapterTitle: '北境有雪',
    fusedOutline: '第一章完整大纲',
    modules: [
        { id: 'a', title: '入京', categoryName: '场景', authorText: '和亲队伍抵达京城。', aiText: '队伍冒雪入京，城门气氛压抑。', status: 'ready' },
        { id: 'b', title: '旧案线索', categoryName: '伏笔', authorText: '发现旧案线索。', aiText: '主角发现一枚与旧案有关的残缺玉佩。', status: 'ready' }
    ]
}, null, 2), 'utf8');

assert.strictEqual(latestExistingChapter(['第1章 第一章.txt'], ['第1章.json']), 1, '默认必须打开最近有内容的章节，而不是空白下一章');
assert.strictEqual(buildChapterFilename(1, '正文内容', '第1章'), '第1章.txt', '章节号不能再次被当成章节名重复写入文件名');
assert.strictEqual(buildChapterFilename(2, '正文内容', '雪夜入京'), '第2章 雪夜入京.txt', '正文文件名应由章节数字和章节名组成');

const snapshot = new LongStorylineManager(root).snapshot(project);
assert.strictEqual(snapshot.chapters.length, 1, '档案缺失时应从已完成正文恢复章节故事线');
assert.strictEqual(snapshot.chapters[0].title, '北境有雪');
assert.strictEqual(snapshot.chapters[0].modules.length, 2, '故事线中应保留原来的子剧情');
assert.match(snapshot.chapters[0].text, /入京/);
assert.match(snapshot.chapters[0].text, /旧案线索/);
assert(!handlerSource.includes('long-storyline-subplots'), '故事线界面应只显示AI摘要，不再堆叠原始子剧情');
assert(snapshot.chapters[0].modules.length === 2, '精简界面不能删除磁盘中的原始子剧情数据');

fs.rmSync(root, { recursive: true, force: true });
console.log('chapter recovery tests passed');
