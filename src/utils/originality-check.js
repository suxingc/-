// 原创度与相似度检测模块：新故事 vs 素材书
const fs = require('fs');
const path = require('path');

const CHECK_DIMENSIONS = [
    '人物组合', '身份设定', '世界规则', '特殊能力', '事件顺序', '关键桥段',
    '冲突过程', '剧情结果', '特殊道具', '经典台词', '结局结构'
];

const SYSTEM_CHECK = '你是原创度审查官。将新故事与素材小说对比，检测相似与抄袭风险。只返回严格 JSON 对象。字段：dimensions(数组，每项 {dimension(维度), similarity(0-100), evidence(具体相似位置/依据), sourceBook(来源小说), risk(风险等级:低/中/高), suggestion(修改建议)})、overall_similarity(整体相似度0-100)、conclusion(总体结论与修改方向)。判定必须严格：仅同题材不算抄袭，连续复刻关键事件顺序/独特设定/识别度桥段才算高风险。';

class OriginalityCheck {
    constructor(libraryRoot) {
        this.root = libraryRoot || path.join(process.cwd(), 'userdata', 'rewrite-library');
    }

    /** 本地初检：基于报告字段做关键词重合统计 */
    localCheck(newStory, books) {
        const storyText = String(newStory || '').toLowerCase();
        const dims = CHECK_DIMENSIONS.map(dimension => {
            let best = { similarity: 0, sourceBook: '', evidence: '' };
            books.forEach(({ name, report }) => {
                const reportText = String(JSON.stringify(report || {})).toLowerCase();
                // 简单重合度：字符级 n-gram 近似
                const sim = similarityRatio(storyText, reportText);
                if (sim > best.similarity) best = { similarity: Math.round(sim), sourceBook: name, evidence: '文本重合度统计' };
            });
            return { dimension, ...best, risk: best.similarity > 70 ? '高' : best.similarity > 40 ? '中' : '低', suggestion: '' };
        });
        const avg = Math.round(dims.reduce((s, d) => s + d.similarity, 0) / dims.length);
        return { dimensions: dims, overall_similarity: avg, conclusion: '初步统计结果，可点击「AI 深度检测」获得更精确判断。' };
    }

    /** AI 深度检测 */
    async aiCheck(newStory, bookNames, llm, intensity = '中') {
        const books = bookNames.map(name => {
            const file = path.join(this.root, name, 'analysis.json');
            if (!fs.existsSync(file)) return null;
            try { return { name, report: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (_) { return null; }
        }).filter(Boolean);

        const local = this.localCheck(newStory, books);
        const payload = books.map(({ name, report }) => `【《${name}》解析】\n${JSON.stringify(report, null, 2).slice(0, 10000)}`).join('\n\n');
        const cleaned = String(await llm.callLLM([
            { role: 'system', content: `${SYSTEM_CHECK} 当前原创改造强度要求：${intensity}。` },
            { role: 'user', content: `【新故事】\n${String(newStory).slice(0, 20000)}\n\n【素材小说】\n${payload}` }
        ], { temperature: 0.2, maxTokens: 6000 })).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
        const start = cleaned.indexOf('{'); const end = cleaned.lastIndexOf('}');
        let data = {};
        try { data = JSON.parse(cleaned.slice(start, end + 1)); } catch (_) { data = { conclusion: cleaned }; }
        return { ...local, ...data, intensity, checkedAt: new Date().toISOString() };
    }
}

/** 简单文本相似度：字符 4-gram 重合率 */
function similarityRatio(a, b) {
    if (!a || !b) return 0;
    const grams = (s) => {
        const set = new Set();
        for (let i = 0; i <= s.length - 4; i++) set.add(s.slice(i, i + 4));
        return set;
    };
    const ga = grams(a); const gb = grams(b);
    if (!ga.size || !gb.size) return 0;
    let hit = 0;
    for (const g of ga) if (gb.has(g)) hit += 1;
    return hit / Math.min(ga.size, gb.size) * 100;
}

module.exports = { OriginalityCheck, CHECK_DIMENSIONS, similarityRatio };
