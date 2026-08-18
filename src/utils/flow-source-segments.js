function findAnchor(source, quote, fromIndex) {
    const value = String(quote || '').trim();
    if (!value) return -1;
    const direct = source.indexOf(value, fromIndex);
    if (direct >= 0) return direct;
    const compact = value.replace(/\s+/g, ' ').slice(0, 18).trim();
    if (!compact) return -1;
    return source.indexOf(compact, fromIndex);
}

function nearbyBreak(source, position) {
    if (position <= 0 || position >= source.length) return position;
    const before = source.lastIndexOf('\n', position);
    const after = source.indexOf('\n', position);
    if (before >= 0 && position - before <= 100) return before + 1;
    if (after >= 0 && after - position <= 100) return after + 1;
    return position;
}

function isSubstantiveFlowSource(sourceText) {
    const lines = String(sourceText || '').replace(/\r\n/g, '\n')
        .split('\n').map(line => line.trim()).filter(Boolean);
    if (!lines.length) return false;
    if (lines.length > 1) return true;
    return !/^(?:第\s*[零一二三四五六七八九十百千万两〇0-9]{1,12}\s*[章节回卷部集篇]|序章|楔子|引子|尾声|番外|终章)(?:\s*[:：]?\s*.*)?$/.test(lines[0]);
}

function filterSubstantiveFlowChapters(files = [], readSource = () => '') {
    return files.filter(file => {
        try { return isSubstantiveFlowSource(readSource(file)); }
        catch (_) { return false; }
    });
}

function pickNextSubstantiveFlowChapter(files = [], preferredFile = '', readSource = () => '') {
    const valid = filterSubstantiveFlowChapters(files, readSource);
    if (!valid.length) return '';
    if (valid.includes(preferredFile)) return preferredFile;
    const preferredIndex = files.indexOf(preferredFile);
    if (preferredIndex >= 0) {
        return valid.find(file => files.indexOf(file) > preferredIndex) || valid[valid.length - 1];
    }
    return valid[0];
}

function buildFlowSourceSegments(sourceText, steps = []) {
    const source = String(sourceText || '').trim();
    if (!source || !steps.length) return source ? [{ index: 0, text: source, tone: '', linked: false }] : [];

    const starts = [0];
    let cursor = 0;
    for (let index = 1; index < steps.length; index += 1) {
        const anchor = findAnchor(source, steps[index]?.sourceQuote, cursor);
        const proportional = Math.round(source.length * index / steps.length);
        const position = anchor >= cursor ? anchor : nearbyBreak(source, proportional);
        starts.push(Math.max(cursor, Math.min(position, source.length)));
        cursor = starts[index];
    }

    return steps.map((_, index) => ({
        index,
        text: source.slice(starts[index], starts[index + 1] ?? source.length).trim(),
        tone: ['blue', 'green', 'amber', 'violet'][index % 4],
        linked: true
    })).filter(segment => segment.text);
}

module.exports = {
    buildFlowSourceSegments,
    isSubstantiveFlowSource,
    filterSubstantiveFlowChapters,
    pickNextSubstantiveFlowChapter
};
