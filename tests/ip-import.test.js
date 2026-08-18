const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const handler = fs.readFileSync(path.join(root, 'src/components/ip-import-handler.js'), 'utf8');
const ipHandler = fs.readFileSync(path.join(root, 'src/components/ip-incubation-handler.js'), 'utf8');
const NovelParser = require('../src/utils/novel-parser');

// 1. HTML 项目卡片：确认新建项目 与 保存创意 分开
assert(html.includes('id="btn-ip-create-project"'), '缺少确认新建项目按钮');
assert(html.includes('btn-ip-save-idea'), '缺少保存创意按钮');
assert(!html.includes('保存创意 / 建立IP项目'), '旧合并按钮未移除');

// 2. HTML 导入区块：项目选择下拉（新建或已有）
assert(html.includes('id="ip-import-project-select"'), '缺少导入目标项目下拉');
assert(html.includes('ip-import-new-name-wrap'), '缺少新建项目名容器');
assert(!html.includes('id="ip-import-idea"'), '导入区块不应再有创意输入框');
assert(html.includes('id="btn-ip-import-run"'), '缺少导入按钮');
assert(html.includes('id="btn-ip-import-outline"'), '缺少生成下一章大纲按钮');
assert(html.includes('id="btn-ip-import-rebuild"'), '缺少逆向重建设定档案按钮');
assert(html.includes('id="ip-import-file"'), '缺少文件选择输入');
assert(html.includes('id="ip-import-preview"'), '缺少解析预览容器');
assert(html.includes('id="ip-paste-content"'), '缺少粘贴内容输入');
assert(html.includes('id="ip-paste-chapter-index"'), '缺少粘贴章节号输入');
assert(html.includes('id="ip-paste-title"'), '缺少粘贴章节名输入');
assert(html.includes('id="btn-ip-paste-save"'), '缺少保存为章节按钮');
assert(html.includes('id="btn-ip-paste-sync"'), '缺少同步大纲按钮');
assert(html.includes('ip-import-handler.js'), '缺少 handler 脚本引用');

// 3. handler 核心逻辑存在
assert(handler.includes('importChapters'), '缺少 importChapters');
assert(handler.includes('generateImportOutline'), '缺少 generateImportOutline');
assert(handler.includes('NovelParser.parseNovelFile'), '缺少文件解析调用');
assert(handler.includes('buildChapterFilename'), '缺少章节文件名规范调用');
assert(handler.includes('generateNextOutline'), '缺少大纲生成调用');
assert(handler.includes('existingMax'), '缺少已有项目章节续接逻辑');
assert(handler.includes('ip-import-project-select'), '缺少目标项目下拉读取');
assert(handler.includes('savePastedChapter'), '缺少粘贴保存章节函数');
assert(handler.includes('syncPastedOutline'), '缺少同步大纲函数');
assert(handler.includes('ChapterOutlineSync'), '缺少大纲同步模块调用');
assert(ipHandler.includes('createProject()'), 'IP handler 缺少 createProject');
assert(ipHandler.includes('btn-ip-create-project'), 'IP handler 缺少新建按钮绑定');

// 4. 功能测试：解析含章节标记的 TXT
(async () => {
    const tempFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ip-import-')), '我的草稿.txt');
    const sample = '第一章 初入仙门\n少年张三踏上青云山。\n\n第二章 灵兽认主\n一只小狐狸跟上了他。\n';
    fs.writeFileSync(tempFile, sample, 'utf8');
    const result = NovelParser.parseNovelFile(tempFile);
    assert.strictEqual(result.title, '我的草稿');
    assert.strictEqual(result.format, 'TXT');
    assert(result.chapters.length >= 2, `应识别至少2章，实际 ${result.chapters.length}`);
    assert(result.chapters[0].title.includes('第一章'), `第一章标题错误: ${result.chapters[0].title}`);
    assert(result.chapters[0].content.includes('初入仙门'), '第一章内容缺失');
    fs.rmSync(path.dirname(tempFile), { recursive: true, force: true });

    // 5. 无章节标记时整体作为一章
    const tempFile2 = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ip-import-')), '片段.txt');
    fs.writeFileSync(tempFile2, '一段没有章节标记的正文内容。', 'utf8');
    const result2 = NovelParser.parseNovelFile(tempFile2);
    assert(result2.chapters.length === 1, '无标记文本应作为一章');
    assert(result2.chapters[0].content.includes('一段没有章节标记'), '无标记文本内容缺失');
    fs.rmSync(path.dirname(tempFile2), { recursive: true, force: true });

    // 6. 续接编号逻辑：已有项目 maxChapter=3 时导入2章 → 新章号为4、5
    const cfm = require('../src/utils/chapter-file-manager');
    const filename4 = cfm.buildChapterFilename(4, '第四章 新篇\n内容', '');
    assert(filename4.startsWith('第4章'), `续接文件名错误: ${filename4}`);

assert(handler.includes("closest('.ip-import-card')") && handler.includes("byId('page-review')"), '导入和粘贴已写章节必须显示在审核与修改页');
console.log('ip import tests passed');
})().catch(error => { console.error(error); process.exit(1); });
