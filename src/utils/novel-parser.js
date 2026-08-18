// 多格式小说解析模块：TXT / DOCX / EPUB → 章节列表
// 支持章节名/顺序/正文自动识别；长篇小说分批处理。
const fs = require('fs');
const path = require('path');
const iconv = require('iconv-lite');

/**
 * 智能文本解码：优先 UTF-8（严格），失败回退 GB18030（覆盖 GBK/GB2312）。
 * 中文网文 TXT 常为 GBK/GB18030 编码，按 UTF-8 读会乱码。
 */
function decodeText(buffer) {
    if (!buffer || !buffer.length) return '';
    // BOM 检测
    if (buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
        return buffer.slice(3).toString('utf8');
    }
    if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
        return buffer.slice(2).toString('utf16le');
    }
    if (buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
        return iconv.decode(buffer, 'utf16-be');
    }
    // 严格 UTF-8 检测：无替换符才是真正的 UTF-8
    // （GBK 字节流可能恰好构成"语法合法"的 UTF-8 序列，必须用 U+FFFD 判据）
    try {
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        if (!decoded.includes('\uFFFD')) return decoded;
    } catch (_) { /* 语法非法，走回退 */ }
    // 回退 GB18030（覆盖 GBK/GB2312）
    try {
        return iconv.decode(buffer, 'gb18030');
    } catch (_) {
        return buffer.toString('utf8');
    }
}

/** 判断文件是否为 UTF-8（供"修复乱码"提示用）：解码后无替换符才算 UTF-8 */
function isLikelyUtf8(buffer) {
    if (!buffer || !buffer.length) return true;
    try {
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        return !decoded.includes('\uFFFD');
    } catch (_) {
        return false;
    }
}

/** 识别章节标题行（支持：第1章/第一章/第 12 章/卷 一/序章/楔子/尾声 等） */
const CHAPTER_HEADING = /^\s*(第\s*[零一二三四五六七八九十百千万两〇0-9]{1,12}\s*[章节回卷部集篇]|序章|楔子|引子|尾声|番外|终章)\s*[:：]?\s*(.*)$/;
const VOLUME_HEADING = /^\s*第\s*[零一二三四五六七八九十百千万两〇0-9]{1,12}\s*[卷部集篇](?:\s*[:：]?\s*.*)?$/;
const BRACKETED_HEADING_MARKER = '(第\\s*[零一二三四五六七八九十百千万两〇0-9]{1,12}\\s*[章节回卷部集篇]|序章|楔子|引子|尾声|番外|终章)';

function normalizeBracketedHeadings(content) {
    const splitHeading = new RegExp(`^[ \\t]*【[ \\t]*${BRACKETED_HEADING_MARKER}[ \\t]*\\n[ \\t]*([^【】\\n]{1,80})】[ \\t]*$`, 'gm');
    const singleHeading = new RegExp(`^[ \\t]*【[ \\t]*${BRACKETED_HEADING_MARKER}[ \\t]*([^【】\\n]{0,80})】[ \\t]*$`, 'gm');
    return String(content || '')
        .replace(/\r\n/g, '\n')
        .replace(splitHeading, (_, marker, title) => `${marker} ${title.trim()}`.trim())
        .replace(singleHeading, (_, marker, title) => `${marker} ${title.trim()}`.trim());
}

/**
 * 拆分 TXT 文本为章节。
 * 无章节标记时整体作为一章。
 */
function splitChapters(content) {
    const text = normalizeBracketedHeadings(content).trim();
    if (!text) return [];
    const lines = text.split('\n');
    const hasRecognizedHeading = lines.some(line => CHAPTER_HEADING.test(line.trim()));
    const chapters = [];
    let current = null;
    let pendingVolumeHeading = '';
    for (const line of lines) {
        const match = line.trim().match(CHAPTER_HEADING);
        if (match) {
            if (current && current.content.trim()) {
                if (VOLUME_HEADING.test(current.title) && current.content.trim() === current.title) {
                    pendingVolumeHeading = [pendingVolumeHeading, current.title].filter(Boolean).join('\n');
                } else {
                    chapters.push(current);
                }
            }
            const title = line.trim().slice(0, 80);
            const prefix = pendingVolumeHeading && !VOLUME_HEADING.test(title) ? `${pendingVolumeHeading}\n` : '';
            current = { title, content: prefix + line + '\n' };
            if (prefix) pendingVolumeHeading = '';
        } else if (current) {
            current.content += line + '\n';
        } else {
            // 有正式章节标题时，忽略封面、作者、内容介绍等前置信息；
            // 完全没有章节标题时，才把全文作为一个未命名章节。
            if (!hasRecognizedHeading) current = { title: '正文', content: line + '\n' };
        }
    }
    if (current && current.content.trim() && !(VOLUME_HEADING.test(current.title) && current.content.trim() === current.title && chapters.length)) {
        chapters.push(current);
    }
    return chapters.length ? chapters : [{ title: '第1章', content: text }];
}

/** 从 DOCX 提取纯文本 */
function parseDocx(buffer) {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(buffer);
    const entry = zip.getEntry('word/document.xml');
    if (!entry) throw new Error('DOCX 文件缺少 word/document.xml，可能不是有效的 Word 文档。');
    let xml = entry.getData().toString('utf8');
    // 段落换行
    xml = xml.replace(/<w:p[^>]*>/g, '\n').replace(/<w:tab[^>]*>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n');
    // 去掉所有标签
    xml = xml.replace(/<[^>]+>/g, '');
    // 解码常用实体
    xml = xml.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ');
    return xml.replace(/\n{3,}/g, '\n\n').trim();
}

/** 从 EPUB 提取章节（按 spine 顺序） */
function parseEpub(buffer) {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(buffer);

    const findEntry = (name) => zip.getEntries().find(e => e.entryName.replace(/\\/g, '/').endsWith(name));

    // 1. container.xml → OPF 路径
    const containerEntry = zip.getEntry('META-INF/container.xml');
    if (!containerEntry) throw new Error('EPUB 缺少 META-INF/container.xml。');
    const containerXml = containerEntry.getData().toString('utf8');
    const opfMatch = containerXml.match(/full-path\s*=\s*"([^"]+)"/i);
    if (!opfMatch) throw new Error('EPUB container.xml 中找不到 OPF 路径。');
    const opfPath = opfMatch[1].replace(/\\/g, '/');

    const opfEntry = zip.getEntry(opfPath);
    if (!opfEntry) throw new Error('EPUB 缺少 OPF 文件。');
    const opfXml = opfEntry.getData().toString('utf8');
    const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

    // 2. manifest：id → href
    const manifest = {};
    const manifestRe = /<item\s+([^>]*)\/?>/g;
    let m;
    while ((m = manifestRe.exec(opfXml)) !== null) {
        const attrs = m[1];
        const id = attrs.match(/id\s*=\s*"([^"]+)"/i)?.[1];
        const href = attrs.match(/href\s*=\s*"([^"]+)"/i)?.[1];
        if (id && href) manifest[id] = href;
    }

    // 3. spine：itemref 顺序
    const spine = [];
    const spineRe = /<itemref\s+([^>]*)\/?>/g;
    while ((m = spineRe.exec(opfXml)) !== null) {
        const idref = m[1].match(/idref\s*=\s*"([^"]+)"/i)?.[1];
        if (idref && manifest[idref]) spine.push(manifest[idref]);
    }

    // 4. 读取章节文本
    const stripHtml = (html) => html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<br[^>]*>/gi, '\n')
        .replace(/<\/p[^>]*>/gi, '\n')
        .replace(/<\/div[^>]*>/gi, '\n')
        .replace(/<\/h[1-6][^>]*>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#\d+;/g, ' ')
        .replace(/\n{3,}/g, '\n\n').trim();

    const chapters = [];
    spine.forEach((href, index) => {
        const entryName = (baseDir + href).split('#')[0];
        const entry = zip.getEntry(entryName) || zip.getEntries().find(e => e.entryName.replace(/\\/g, '/').endsWith(href.split('#')[0]));
        if (!entry) return;
        const raw = entry.getData().toString('utf8');
        const text = stripHtml(raw);
        if (!text) return;
        // 章节名：取第一个标题标签或文件名
        const titleMatch = raw.match(/<h[1-6][^>]*>([^<]+)<\/h[1-6]>/i) || raw.match(/<title[^>]*>([^<]+)<\/title>/i);
        const title = titleMatch?.[1]?.trim().slice(0, 80) || `第${index + 1}节`;
        chapters.push({ title, content: text });
    });
    if (!chapters.length) throw new Error('EPUB 中未解析到任何章节。');
    return chapters;
}

/** 按扩展名解析文件，返回 { title, chapters, format } */
function parseNovelFile(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const buffer = fs.readFileSync(filePath);
    let chapters = [];
    let format = ext.replace('.', '').toUpperCase();
    if (ext === '.txt') {
        chapters = splitChapters(decodeText(buffer));
    } else if (ext === '.docx') {
        const text = parseDocx(buffer);
        chapters = splitChapters(text);
    } else if (ext === '.epub') {
        chapters = parseEpub(buffer);
        format = 'EPUB';
    } else if (ext === '.doc') {
        throw new Error('不支持旧版 .doc 格式，请另存为 .docx 或 .txt 后导入。');
    } else {
        throw new Error(`不支持的格式：${ext || '(无扩展名)'}。支持 TXT / DOCX / EPUB。`);
    }
    if (!chapters.length) throw new Error('未能识别任何章节内容。');
    const title = path.basename(filePath, ext).trim();
    return { title, chapters, format };
}

/**
 * 长篇小说分批：按累计字符数把章节切成批，避免单次提交超限。
 * @returns [{ batchIndex, chapters: [{title, content}] }]
 */
function chunkChapters(chapters, maxCharsPerBatch = 30000) {
    const batches = [];
    let current = [];
    let currentChars = 0;
    for (const chapter of chapters) {
        const size = chapter.content.length;
        if (current.length && currentChars + size > maxCharsPerBatch) {
            batches.push(current);
            current = [];
            currentChars = 0;
        }
        current.push(chapter);
        currentChars += size;
    }
    if (current.length) batches.push(current);
    return batches.map((chaptersInBatch, index) => ({ batchIndex: index + 1, chapters: chaptersInBatch }));
}

module.exports = { splitChapters, parseDocx, parseEpub, parseNovelFile, chunkChapters, decodeText, isLikelyUtf8, CHAPTER_HEADING };
