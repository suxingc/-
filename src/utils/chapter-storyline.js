function cleanText(value) {
    return String(value || '').replace(/\r/g, '').trim();
}

function splitStep(line, index) {
    const cleaned = cleanText(line)
        .replace(/^\s*(?:[-*•]|\d+[.、)]|[一二三四五六七八九十]+[、.)]|第[一二三四五六七八九十\d]+步[：:]?)\s*/, '')
        .replace(/^【([^】]+)】\s*/, '$1：');
    if (!cleaned) return null;
    const separator = cleaned.search(/[：:]/);
    if (separator > 0 && separator <= 24) {
        return {
            title: cleaned.slice(0, separator).trim(),
            detail: cleaned.slice(separator + 1).trim() || '按大纲推进这一剧情节点。'
        };
    }
    return { title: `剧情步骤 ${index + 1}`, detail: cleaned };
}

function extractStorylineSteps(outline, plotPreview = '') {
    const source = cleanText(outline) || cleanText(plotPreview);
    if (!source) return [];
    let lines = source.split('\n').map(cleanText).filter(Boolean)
        .filter(line => !/^【?(?:本章规划|章节大纲|大概剧情|剧情路线)】?$/.test(line));
    const numbered = lines.filter(line => /^\s*(?:[-*•]|\d+[.、)]|[一二三四五六七八九十]+[、.)]|第[一二三四五六七八九十\d]+步)/.test(line));
    if (numbered.length >= 2) lines = numbered;
    else if (lines.length <= 1) lines = source.split(/[。！？；]+/).map(cleanText).filter(Boolean);
    return lines.slice(0, 8).map(splitStep).filter(Boolean);
}

function calculateStorylineProgress(steps, bodyText, targetWords = 3000) {
    const list = Array.isArray(steps) ? steps : [];
    if (!list.length) return [];
    const written = cleanText(bodyText).replace(/\s/g, '').length;
    const target = Math.max(1, Number(targetWords) || 3000);
    const ratio = Math.max(0, Math.min(1, written / target));
    const activeIndex = ratio >= 1 ? list.length : Math.min(list.length - 1, Math.floor(ratio * list.length));
    return list.map((step, index) => ({
        ...step,
        status: index < activeIndex ? 'done' : (index === activeIndex ? 'active' : 'pending')
    }));
}

module.exports = { extractStorylineSteps, calculateStorylineProgress };
