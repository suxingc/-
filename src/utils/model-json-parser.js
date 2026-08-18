function extractJson(text) {
    const cleaned = String(text || '')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
    const objectStart = cleaned.indexOf('{');
    const arrayStart = cleaned.indexOf('[');
    const start = objectStart < 0 ? arrayStart
        : arrayStart < 0 ? objectStart
            : Math.min(objectStart, arrayStart);
    if (start < 0) throw new Error('AI 没有返回 JSON 数据。');
    const closing = cleaned[start] === '[' ? ']' : '}';
    const end = cleaned.lastIndexOf(closing);
    if (end <= start) throw new Error('AI 返回的 JSON 数据不完整。');
    return cleaned.slice(start, end + 1);
}

function repairMissingSeparators(json) {
    let output = '';
    let inString = false;
    let escaped = false;

    for (let index = 0; index < json.length; index += 1) {
        const char = json[index];
        if (inString) {
            output += char;
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === '"') inString = false;
            continue;
        }

        if (char === '"') {
            const previous = output.match(/\S(?=\s*$)/)?.[0] || '';
            if (/[}\]"0-9el]/.test(previous)) output += ',';
            output += char;
            inString = true;
            continue;
        }

        if (/[{[tfn-]/.test(char)) {
            const previous = output.match(/\S(?=\s*$)/)?.[0] || '';
            if (/[}\]"0-9el]/.test(previous)) output += ',';
        }
        output += char;
    }
    return output;
}

function parseModelJson(text) {
    const json = extractJson(text);
    try {
        return JSON.parse(json);
    } catch (firstError) {
        const repaired = repairMissingSeparators(json);
        if (repaired === json) throw firstError;
        return JSON.parse(repaired);
    }
}

module.exports = { extractJson, repairMissingSeparators, parseModelJson };
