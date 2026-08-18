const fs = require('fs');
const path = require('path');

function sanitizeTitle(value, fallback = '未命名') {
    const title = String(value || '')
        .replace(/^#{1,6}\s*/, '')
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
        .replace(/[。！？；，、]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    return (title || fallback).slice(0, 60);
}

function extractChapterTitle(content, chapterIndex, fallback = '未命名') {
    const lines = String(content || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 12);
    for (const line of lines) {
        const clean = line.replace(/^#{1,6}\s*/, '');
        const match = clean.match(/[【\[]?第[零一二三四五六七八九十百千万两〇0-9]+章[】\]]?\s*[:：—-]?\s*(.+)$/);
        if (match?.[1]) return sanitizeTitle(match[1], fallback);
    }
    return sanitizeTitle(fallback, `第${chapterIndex}章`);
}

function chapterNumber(filename) {
    const match = String(filename || '').match(/第\s*(\d+)\s*章|chapter[_-]?(\d+)/i);
    return Number(match?.[1] || match?.[2] || 0);
}

function chapterFilenameTitle(filename, fallback = '') {
    const base = path.parse(String(filename || '')).name;
    const match = base.match(/^第\s*\d+\s*章\s*(.+)$/u);
    return sanitizeTitle(match?.[1] || fallback, fallback || '未命名');
}

function findNumberedFile(directory, chapterIndex, extension, requiredText = '') {
    if (!fs.existsSync(directory)) return null;
    return fs.readdirSync(directory)
        .filter(file => (!extension || file.toLowerCase().endsWith(extension)) && (!requiredText || file.includes(requiredText)))
        .map(file => ({ file, number: chapterNumber(file), fullPath: path.join(directory, file) }))
        .find(item => item.number === Number(chapterIndex)) || null;
}

function buildChapterFilename(chapterIndex, content, fallbackTitle = '') {
    let title = extractChapterTitle(content, chapterIndex, fallbackTitle || '未命名');
    if (/^第\s*[零一二三四五六七八九十百千万两〇0-9]+\s*章$/u.test(title)) title = '';
    return `第${chapterIndex}章${title ? ` ${title}` : ''}.txt`;
}

function buildOutlineFilename(chapterIndex, content, fallbackTitle = '') {
    const title = extractChapterTitle(content, chapterIndex, fallbackTitle || '未命名').replace(/大纲$/u, '').trim();
    return `第${chapterIndex}章 ${title}大纲.json`;
}

function findChapterFile(directory, chapterIndex) {
    return findNumberedFile(directory, chapterIndex, '.txt');
}

function findOutlineFile(directory, chapterIndex) {
    return findNumberedFile(directory, chapterIndex, '.json', '大纲');
}

function outlineContent(data) {
    if (!data || typeof data !== 'object') return '';
    // 1. 字符串详细大纲字段优先
    for (const key of ['content', 'detailOutline', 'outline']) {
        if (typeof data[key] === 'string' && data[key].trim()) return data[key].trim();
    }
    // 2. 结构化 dict content（如 openingConnection/coreEvents/conflict 等字段）
    const dict = data.content;
    if (dict && typeof dict === 'object') {
        try {
            const lines = [];
            if (typeof dict.openingConnection === 'string') lines.push(`【承接】${dict.openingConnection}`);
            if (Array.isArray(dict.coreEvents)) lines.push(`【核心事件】\n${dict.coreEvents.map(s => '- ' + String(s)).join('\n')}`);
            if (typeof dict.conflict === 'string') lines.push(`【冲突】${dict.conflict}`);
            if (typeof dict.protagonistRole === 'string') lines.push(`【主角作用】${dict.protagonistRole}`);
            if (typeof dict.abilityBoundary === 'string') lines.push(`【能力边界】${dict.abilityBoundary}`);
            if (typeof dict.endingHook === 'string') lines.push(`【收束】${dict.endingHook}`);
            const text = lines.join('\n\n').trim();
            if (text) return text;
        } catch (e) { /* 序列化失败则继续兜底 */ }
        // 无结构化字段时回退到单个摘要字段
        for (const key of ['summary', 'openingConnection', 'conflict']) {
            if (typeof dict[key] === 'string' && dict[key].trim()) return dict[key].trim();
        }
    }
    // 3. 大概剧情 / 状态摘要回退
    for (const key of ['plotSummary', 'current_plot_summary', 'currentPlotSummary']) {
        if (typeof data[key] === 'string' && data[key].trim()) return data[key].trim();
    }
    return '';
}

function outlineContentSource(data) {
    if (typeof data?.content === 'string' && data.content.trim()) return 'content';
    if (typeof data?.detailOutline === 'string' && data.detailOutline.trim()) return 'detailOutline';
    if (typeof data?.outline === 'string' && data.outline.trim()) return 'outline';
    if (data?.content && typeof data.content === 'object') return 'content-dict';
    if (typeof data?.plotSummary === 'string' && data.plotSummary.trim()) return 'plotSummary';
    if (typeof data?.current_plot_summary === 'string' && data.current_plot_summary.trim()) return 'current_plot_summary';
    if (typeof data?.currentPlotSummary === 'string' && data.currentPlotSummary.trim()) return 'currentPlotSummary';
    return '';
}

module.exports = {
    sanitizeTitle,
    extractChapterTitle,
    chapterNumber,
    chapterFilenameTitle,
    buildChapterFilename,
    buildOutlineFilename,
    findChapterFile,
    findOutlineFile,
    outlineContent,
    outlineContentSource
};
