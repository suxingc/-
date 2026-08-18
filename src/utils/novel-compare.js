// 多书对比模块：解析报告 → 对比表 + AI 差异标记
const fs = require('fs');
const path = require('path');

const COMPARE_DIMENSIONS = [
    '题材', '核心主题', '故事卖点', '主角类型', '主角目标', '人物关系', '世界观',
    '力量体系', '主要矛盾', '反派设计', '主线结构', '感情线', '剧情节奏', '情绪曲线',
    '爽点', '虐点', '悬念', '反转', '伏笔', '结局'
];

const SYSTEM_COMPARE = '你是网文题材对比分析师。比较多本小说的异同，只返回严格 JSON 对象。字段：dimensions(数组，每项 {dimension(维度), books(对象，键为书名，值为该维度内容摘要), similarity(相似度0-100), mark(标记，取值：similar相似/repeat重复桥段/complement互补/conflict冲突/learn值得借鉴/avoid不适合融合/risk侵权风险)}，mark 可多个用逗号分隔)、summary(总体结论)。不得输出原文长句。';

class NovelCompare {
    constructor(libraryRoot) {
        this.root = libraryRoot || path.join(process.cwd(), 'userdata', 'rewrite-library');
    }

    comparePath(bookNames) {
        return path.join(this.root, `compare_${bookNames.join('_').replace(/[^\w\u4e00-\u9fa5]/g, '_').slice(0, 80)}.json`);
    }

    loadReports(bookNames) {
        return bookNames.map(name => {
            const file = path.join(this.root, name, 'analysis.json');
            if (!fs.existsSync(file)) return null;
            try { return { name, report: JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (_) { return null; }
        }).filter(Boolean);
    }

    /** 本地初步对比（不调 AI）：基于报告字段生成维度表 */
    localCompare(bookNames) {
        const items = this.loadReports(bookNames);
        const dims = COMPARE_DIMENSIONS.map(dimension => {
            const books = {};
            items.forEach(({ name, report }) => {
                books[name] = String(report[dimensionKey(dimension)] || '未解析').slice(0, 200);
            });
            return { dimension, books, similarity: null, mark: '' };
        });
        return { dimensions: dims, summary: '' };
    }

    /** AI 深度对比 */
    async aiCompare(bookNames, llm) {
        const items = this.loadReports(bookNames);
        const payload = items.map(({ name, report }) => `【《${name}》】\n${JSON.stringify(report, null, 2).slice(0, 12000)}`).join('\n\n');
        const cleaned = String(await llm.callLLM([
            { role: 'system', content: SYSTEM_COMPARE },
            { role: 'user', content: `对比以下小说解析报告：\n${payload}` }
        ], { temperature: 0.2, maxTokens: 6000 })).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
        const start = cleaned.indexOf('{'); const end = cleaned.lastIndexOf('}');
        let data = {};
        try { data = JSON.parse(cleaned.slice(start, end + 1)); } catch (_) { data = { summary: cleaned }; }
        const result = { ...this.localCompare(bookNames), ...data, comparedAt: new Date().toISOString() };
        const file = this.comparePath(bookNames);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(result, null, 2), 'utf8');
        return result;
    }
}

function dimensionKey(dimension) {
    const map = {
        '题材': 'genre_style', '核心主题': 'core_theme', '故事卖点': 'selling_point',
        '主角类型': 'protagonist_goal_growth', '主角目标': 'protagonist_goal_growth',
        '人物关系': 'character_relations', '世界观': 'world', '力量体系': 'power_system',
        '主要矛盾': 'main_conflicts', '反派设计': 'villain_goal_logic', '主线结构': 'main_plot',
        '感情线': 'romance_line', '剧情节奏': 'emotion_curve', '情绪曲线': 'emotion_curve',
        '爽点': 'highs_lows', '虐点': 'highs_lows', '悬念': 'highs_lows', '反转': 'highs_lows',
        '伏笔': 'foreshadowing', '结局': 'ending_structure'
    };
    return map[dimension] || dimension;
}

module.exports = { NovelCompare, COMPARE_DIMENSIONS };
