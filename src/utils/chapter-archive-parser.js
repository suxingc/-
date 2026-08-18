function extractBalancedObject(text) {
    const source = String(text || '').replace(/^\uFEFF/, '');
    const start = source.indexOf('{');
    if (start < 0) return '';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < source.length; index += 1) {
        const char = source[index];
        if (inString) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === '"') inString = false;
            continue;
        }
        if (char === '"') inString = true;
        else if (char === '{') depth += 1;
        else if (char === '}') {
            depth -= 1;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }
    return '';
}

function parseJsonCandidate(text) {
    const candidate = extractBalancedObject(text);
    if (!candidate) return null;
    const attempts = [
        candidate,
        candidate.replace(/,\s*([}\]])/g, '$1')
    ];
    for (const attempt of attempts) {
        try { return JSON.parse(attempt); } catch (_) { /* try compatible form */ }
    }
    return null;
}

function cleanText(value) {
    if (Array.isArray(value)) return value.map(String).join('、');
    if (value && typeof value === 'object') return JSON.stringify(value, null, 2);
    return String(value || '').trim();
}

function textList(value) {
    if (Array.isArray(value)) return value.map(item => String(item || '').trim()).filter(Boolean);
    return String(value || '').split(/[、,，；;\n]/).map(item => item.trim()).filter(Boolean);
}

function defaultContinuity(value) {
    const input = value && typeof value === 'object' ? value : {};
    return {
        characters: Array.isArray(input.characters) ? input.characters : [],
        locations: Array.isArray(input.locations) ? input.locations : [],
        scenes: Array.isArray(input.scenes) ? input.scenes : [],
        relationships: Array.isArray(input.relationships) ? input.relationships : [],
        items: Array.isArray(input.items) ? input.items : [],
        factions: Array.isArray(input.factions) ? input.factions : [],
        story: input.story && typeof input.story === 'object' ? input.story : {}
    };
}

function contentDigest(fallback) {
    const content = String(fallback.content || '').replace(/\s+/g, ' ').trim();
    if (!content) return `第${Number(fallback.chapter) || 1}章《${fallback.title || ''}》已完成。`;
    const opening = content.slice(0, 140);
    const ending = content.length > 220 ? content.slice(-100) : '';
    return ending ? `开篇：${opening}\n结尾：${ending}` : opening;
}

function extractLabel(text, labels) {
    const source = String(text || '');
    const escaped = labels.map(label => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const match = source.match(new RegExp(`(?:^|\\n)\\s*(?:\\*{0,2})?(?:${escaped})(?:\\*{0,2})?\\s*[：:]\\s*([^\\n]+)`, 'i'));
    if (match) return String(match[1] || '').trim();
    return '';
}

function extractJsonString(text, field) {
    const match = String(text || '').match(new RegExp(`"${field}"\\s*:\\s*"([^"\\r\\n]*)`, 'i'));
    return match ? String(match[1] || '').trim() : '';
}

function normalizeArchive(input, fallback = {}) {
    const raw = input && typeof input === 'object' ? input : {};
    const digest = contentDigest(fallback);
    const nextDirection = cleanText(raw.nextDirection) || String(fallback.nextDirection || '').trim();
    return {
        summary: cleanText(raw.summary) || digest,
        time: cleanText(raw.time),
        location: cleanText(raw.location),
        characters: textList(raw.characters),
        storyline: cleanText(raw.storyline) || digest,
        characterRelations: cleanText(raw.characterRelations),
        characterPlots: cleanText(raw.characterPlots),
        openThreads: cleanText(raw.openThreads),
        nextDirection,
        nextChapterSeed: cleanText(raw.nextChapterSeed) || nextDirection,
        continuityUpdates: defaultContinuity(raw.continuityUpdates),
        foreshadowings: Array.isArray(raw.foreshadowings) ? raw.foreshadowings : []
    };
}

function parseChapterArchiveResponse(response, fallback = {}) {
    const parsed = parseJsonCandidate(response);
    if (parsed) return { analysis: normalizeArchive(parsed, fallback), usedFallback: false, warning: '' };

    const compatible = {
        summary: extractLabel(response, ['本章摘要', '章节摘要', '摘要']) || extractJsonString(response, 'summary'),
        time: extractLabel(response, ['时间', '本章时间']),
        location: extractLabel(response, ['地点', '本章地点']),
        characters: extractLabel(response, ['人物', '出场人物']),
        storyline: extractLabel(response, ['故事线', '剧情线', '事件链']) || extractJsonString(response, 'storyline'),
        characterRelations: extractLabel(response, ['人物关系', '关系变化']),
        characterPlots: extractLabel(response, ['人物剧情', '人物经历']),
        openThreads: extractLabel(response, ['未解决问题', '未收束线索', '伏笔']),
        nextDirection: extractLabel(response, ['下一章方向', '后续方向']) || extractJsonString(response, 'nextDirection'),
        nextChapterSeed: extractLabel(response, ['下一章剧情种子', '下一章种子']) || extractJsonString(response, 'nextChapterSeed')
    };
    return {
        analysis: normalizeArchive(compatible, fallback),
        usedFallback: true,
        warning: 'AI返回的章节档案格式不标准，系统已自动生成兼容档案并继续。'
    };
}

module.exports = { extractBalancedObject, parseChapterArchiveResponse };
