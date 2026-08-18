const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');

function pageIds(source) {
    return [...source.matchAll(/<div\b[^>]*>/gi)].flatMap(match => {
        const className = match[0].match(/\bclass=["']([^"']*)["']/i)?.[1] || '';
        if (!className.split(/\s+/).includes('page')) return [];
        const id = match[0].match(/\bid=["']([^"']+)["']/i)?.[1];
        return id ? [id] : [];
    });
}

function contentAreaMarkup(source) {
    const start = source.search(/<div\b[^>]*\bclass=["'][^"']*\bcontent-area\b[^"']*["'][^>]*>/i);
    assert(start >= 0, '缺少 .content-area');

    const tags = source.slice(start).matchAll(/<\/?div\b[^>]*>/gi);
    let depth = 0;
    let end = -1;
    for (const match of tags) {
        depth += /^<div\b/i.test(match[0]) ? 1 : -1;
        if (depth === 0) {
            end = start + match.index + match[0].length;
            break;
        }
    }
    assert(end > start, '.content-area 没有正确闭合');
    return source.slice(start, end);
}

const allPages = pageIds(html);
const contentPages = pageIds(contentAreaMarkup(html));

assert(allPages.length > 0, '页面文件中没有找到 .page');
assert.deepStrictEqual(
    contentPages,
    allPages,
    `所有功能页面必须位于 .content-area 内；当前仅 ${contentPages.length}/${allPages.length} 个页面层级正确`
);

assert(css.includes('flex: 1 1 0;'), '内容区必须使用可收缩的零基准 flex，避免 Windows 缩放时横向溢出');
assert(css.includes('width: auto;'), '内容区不能使用 width:0 与 padding 叠加');

console.log(`page layout tests passed (${allPages.length} pages)`);
