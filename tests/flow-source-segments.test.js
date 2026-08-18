const assert = require('assert');
const {
    buildFlowSourceSegments,
    isSubstantiveFlowSource,
    filterSubstantiveFlowChapters,
    pickNextSubstantiveFlowChapter
} = require('../src/utils/flow-source-segments');

const source = '开头交代环境。\n主角进入店铺。\n陌生人突然出现。\n双方发生争执。\n结尾留下疑问。';
const segments = buildFlowSourceSegments(source, [
    { sourceQuote: '开头交代环境' },
    { sourceQuote: '陌生人突然出现' },
    { sourceQuote: '结尾留下疑问' }
]);

assert.strictEqual(segments.length, 3);
assert(segments[0].text.includes('主角进入店铺'));
assert(segments[1].text.startsWith('陌生人突然出现'));
assert(segments[2].text.startsWith('结尾留下疑问'));
assert.deepStrictEqual(segments.map(item => item.tone), ['blue', 'green', 'amber']);

assert.strictEqual(isSubstantiveFlowSource('第一卷 七玄门风云\n\n'), false, '卷标题占位文件不应进入流程分析');
assert.strictEqual(isSubstantiveFlowSource('第一章 山边小村\n　　二愣子睁大双眼望着屋顶。'), true, '包含正文的章节必须保留');

const files = ['0001_正文.txt', '0002_第一卷 七玄门风云.txt', '0003_第一章 山边小村.txt'];
const contents = {
    '0001_正文.txt': '内容简介\n这是小说简介。',
    '0002_第一卷 七玄门风云.txt': '第一卷 七玄门风云\n\n',
    '0003_第一章 山边小村.txt': '第一章 山边小村\n　　二愣子睁大双眼望着屋顶。'
};
assert.deepStrictEqual(filterSubstantiveFlowChapters(files, file => contents[file]), [files[0], files[2]]);
assert.strictEqual(pickNextSubstantiveFlowChapter(files, files[1], file => contents[file]), files[2], '旧流程指向卷标题时应切到下一篇真实正文');

console.log('flow source segments tests passed');
