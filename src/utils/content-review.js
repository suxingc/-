const fs = require('fs');
const path = require('path');

const REVIEW_SOURCES = [
    { name: '番茄小说内容安全须知', url: 'https://fanqienovel.com/writer/zone/article/7231069121566212151/' },
    { name: '番茄平台内容发布规范', url: 'https://fanqienovel.com/writer/zone/article/7237084151751376957' },
    { name: '番茄小说低质内容专项治理公告', url: 'https://fanqienovel.com/writer/zone/article/7602950185735438398' },
    { name: '晋江文学城简易审核标准', url: 'https://www.jjwxc.net/backend/examineStandard.php' },
    { name: '晋江文学城原创写作规范说明', url: 'https://bbs.jjwxc.net/showmsg.php?board=17&boardpagemsg=3&id=1575959' },
    { name: '生成式人工智能服务管理暂行办法', url: 'https://www.cac.gov.cn/2023-07/13/c_1690898327029107.htm' },
    { name: '人工智能生成合成内容标识办法', url: 'https://www.nrta.gov.cn/art/2025/3/14/art_113_70340.html' }
];

function clampScore(value, fallback = 70) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(100, Math.max(0, Math.round(number))) : fallback;
}

function issue(code, dimension, severity, message, excerpt = '', suggestion = '') {
    return { code, dimension, severity, message, excerpt, suggestion };
}

function countMatches(text, pattern) {
    return [...String(text || '').matchAll(pattern)].length;
}

function average(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function localReview(input) {
    const text = String(input || '');
    const issues = [];
    const paragraphs = text.split(/\n\s*\n/).map(item => item.trim()).filter(Boolean);

    const headings = [...text.matchAll(/【\s*(?:冲突与变化|本章总结|剧情推进|伏笔与悬念|爽点与高潮|人物变化)\s*】/g)];
    headings.forEach(match => issues.push(issue('template-heading', 'aigc-style', 'medium', '正文中出现模板化分析标题', match[0], '改成自然叙事，不要把写作提纲直接放入正文。')));

    const counts = new Map();
    paragraphs.filter(item => item.length >= 12).forEach(item => counts.set(item, (counts.get(item) || 0) + 1));
    for (const [paragraph, count] of counts) {
        if (count > 1) issues.push(issue('duplicate-paragraph', 'quality', 'high', `发现重复段落（${count}次）`, paragraph.slice(0, 80), '删除重复内容或改写为新的剧情推进。'));
    }

    const aiPhrases = ['总而言之', '综上所述', '不难看出', '这无疑是', '值得注意的是', '与此同时', '就在这时', '仿佛', '似乎', '不由得'];
    const phraseHits = aiPhrases.map(phrase => ({ phrase, count: text.split(phrase).length - 1 })).filter(item => item.count >= 2);
    phraseHits.forEach(hit => issues.push(issue('repeated-ai-phrase', 'aigc-style', hit.count >= 4 ? 'high' : 'medium', `模板词“${hit.phrase}”重复${hit.count}次`, hit.phrase, '根据人物语气和具体动作改写，减少通用连接词。')));

    const external = text.match(/(?:QQ群|微信号|公众号|网盘|加V|联系我|手机号码)\s*[:：]?\s*[\w-]{4,}/i);
    if (external) issues.push(issue('external-contact', 'platform', 'high', '可能包含站外导流或联系方式', external[0], '投稿前删除与剧情无关的联系方式和外部链接。'));

    const platformPatterns = [
        ['gambling-risk', /(?:赌博|博彩|下注|赌场|赌资|网络赌博)/, '可能涉及赌博或博彩内容', '检查是否存在宣扬、教学或导流；必要情节应避免具体操作方法和美化倾向。'],
        ['minor-sexual-risk', /(?:未成年|幼女|幼童|学生).{0,20}(?:性行为|色情|裸照|性交易)/, '可能涉及未成年人不当性内容', '此类内容风险极高，应删除或彻底改写。'],
        ['personal-data-risk', /(?:身份证号|银行卡号|家庭住址|手机号码)\s*[:：]?\s*[0-9A-Za-z-]{6,}/, '可能暴露个人敏感信息', '删除或虚构化可识别的个人信息。'],
        ['illegal-instruction-risk', /(?:制毒教程|炸弹制作|入侵教程|洗钱教程|诈骗话术)/, '可能包含违法行为操作教程', '删除可执行步骤，避免鼓励或协助违法行为。']
    ];
    platformPatterns.forEach(([code, pattern, message, suggestion]) => {
        const match = text.match(pattern);
        if (match) issues.push(issue(code, 'platform', 'high', message, match[0], suggestion));
    });

    const filler = text.match(/(?:此处省略|内容待补|未完待续){2,}/);
    if (filler) issues.push(issue('meaningless-content', 'platform', 'medium', '可能存在无意义占位或水化内容', filler[0], '补充有效剧情或删除占位文本。'));

    if (text.trim().length < 500) issues.push(issue('short-content', 'quality', 'low', '章节内容较短', '', '结合目标平台的章节字数要求补足有效剧情。'));

    const sentenceOpeners = [...text.matchAll(/(?:^|[。！？\n])\s*([^，。！？\n]{2,8})/g)].map(match => match[1]);
    const openerCounts = sentenceOpeners.reduce((map, opener) => map.set(opener, (map.get(opener) || 0) + 1), new Map());
    const repeatedOpener = [...openerCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (repeatedOpener && repeatedOpener[1] >= 4) {
        issues.push(issue('repeated-sentence-opener', 'aigc-style', 'medium', `句子开头“${repeatedOpener[0]}”重复${repeatedOpener[1]}次`, repeatedOpener[0], '调整动作、对话和环境描写的切入方式，打破机械句式。'));
    }

    const directPsychologyPattern = /(?:他|她|其|众人|所有人)(?:感到|觉得|意识到|明白了|不由得|忍不住|心中一惊|心里一震)/g;
    const directPsychologyCount = countMatches(text, directPsychologyPattern);
    if (directPsychologyCount >= 4) {
        issues.push(issue('direct-psychology-density', 'aigc-style', directPsychologyCount >= 8 ? 'high' : 'medium', `直接解释心理的句式出现${directPsychologyCount}次`, text.match(directPsychologyPattern)?.[0] || '', '保留关键心理，其余改用动作、停顿、选择或对话反应呈现。'));
    }

    const formulaicContrastPattern = /不是[^。！？\n]{1,45}而是|既[^。！？\n]{1,35}又|不仅[^。！？\n]{1,35}还/g;
    const formulaicContrastCount = countMatches(text, formulaicContrastPattern);
    if (formulaicContrastCount >= 3) {
        issues.push(issue('formulaic-parallelism', 'aigc-style', 'medium', `“不是…而是/既…又”等工整句式出现${formulaicContrastCount}次`, text.match(formulaicContrastPattern)?.[0] || '', '拆开部分对称句，按人物当下动作和信息先后自然表达。'));
    }

    const simileCount = countMatches(text, /(?:仿佛|宛如|好似|如同|像是)[^。！？\n]{1,45}/g);
    if (simileCount >= 6) {
        issues.push(issue('simile-density', 'aigc-style', simileCount >= 10 ? 'high' : 'medium', `比喻提示词出现${simileCount}次，可能削弱具体画面`, '', '删除不能提供新信息的比喻，保留与人物感受或场景特征直接相关的少量表达。'));
    }

    const descriptionMarkers = countMatches(text, /(?:幽暗|冰冷|斑驳|朦胧|微弱|缓缓|静静|悄然|浓郁|深邃|璀璨|苍白|黯淡|阴冷|潮湿|寂静|沉闷|雾气|气息|弥漫|泛着|笼罩|映照|光芒|仿佛|宛如|好似|如同|像是)/g);
    const compactCharacters = text.replace(/\s/g, '').length;
    const descriptionDensity = Math.round(descriptionMarkers * 1000 / Math.max(1, compactCharacters));
    if (descriptionMarkers >= 12 && descriptionDensity >= 22) {
        issues.push(issue('description-overload', 'aigc-style', descriptionDensity >= 40 ? 'high' : 'medium', `氛围词、修饰词和比喻出现较密（约每千字${descriptionDensity}处）`, '', '每个场景只保留能交代空间、影响行动或强化人物感受的少量细节；删除同义氛围词、连续形容和无信息增量的比喻。'));
    }

    const dialogueTags = countMatches(text, /[“”][^。！？\n]{0,18}(?:说道|问道|答道|喊道|冷冷地说|淡淡地说|缓缓说道)/g);
    if (dialogueTags >= 8) {
        issues.push(issue('dialogue-tag-density', 'aigc-style', 'medium', `重复对话标签出现${dialogueTags}次`, '', '用人物动作、语气内容和轮次关系替代一部分“说道/问道”。'));
    }

    const paragraphLengths = paragraphs.map(item => item.replace(/\s/g, '').length).filter(Boolean);
    const paragraphAverage = average(paragraphLengths);
    const paragraphDeviation = paragraphLengths.length > 1
        ? Math.sqrt(average(paragraphLengths.map(value => (value - paragraphAverage) ** 2)))
        : 0;
    if (paragraphLengths.length >= 8 && paragraphAverage > 0 && paragraphDeviation / paragraphAverage < 0.18) {
        issues.push(issue('uniform-paragraph-rhythm', 'aigc-style', 'low', '段落长度过于整齐，阅读节奏可能机械', '', '根据动作、对话和情绪停顿自然分段，不要按固定长度切段。'));
    }

    const ending = text.trim().slice(-220);
    if (/(?:总而言之|这一刻.{0,30}(?:明白|知道)|这(?:也|便)意味着|新的旅程才刚刚开始|一切才刚刚开始)/.test(ending)) {
        issues.push(issue('summary-ending', 'aigc-style', 'medium', '结尾可能采用总结或泛化升华', ending.slice(-100), '改用正在发生的动作、未解决的问题或具体选择形成下一章入口。'));
    }

    const penalty = dimension => issues.filter(item => item.dimension === dimension)
        .reduce((sum, item) => sum + ({ high: 18, medium: 10, low: 4 }[item.severity] || 0), 0);
    const highCount = issues.filter(item => item.severity === 'high').length;
    const mediumCount = issues.filter(item => item.severity === 'medium').length;
    const verdict = highCount ? 'REJECT' : mediumCount >= 4 ? 'CONCERNS' : 'APPROVE';
    return {
        kind: 'submission-assistant',
        disclaimer: '这是基于公开规则和可解释文本特征的投稿前辅助检查，不能保证通过任何平台审核或签约。',
        reviewedAt: new Date().toISOString(),
        sources: REVIEW_SOURCES,
        scores: {
            compliance: Math.max(0, 100 - penalty('platform')),
            readability: Math.max(0, 100 - penalty('quality')),
            originality: 70,
            naturalness: Math.max(0, 100 - penalty('aigc-style'))
        },
        issues,
        aigcSignals: issues.filter(item => item.dimension === 'aigc-style'),
        verdict,
        metrics: {
            characters: compactCharacters,
            paragraphs: paragraphs.length,
            averageParagraphLength: Math.round(paragraphAverage),
            directPsychologyCount,
            formulaicParallelismCount: formulaicContrastCount,
            simileCount,
            descriptionDensity,
            dialogueTagCount: dialogueTags
        },
        timeline: []
    };
}

function normalizeAIReview(raw) {
    const data = raw && typeof raw === 'object' ? raw : {};
    const timeline = (Array.isArray(data.timeline) ? data.timeline : []).map((node, index) => ({
        order: Number(node.order || index + 1),
        type: String(node.type || '剧情节点'),
        title: String(node.title || node.name || `节点${index + 1}`),
        content: String(node.content || node.summary || ''),
        excerpt: String(node.excerpt || ''),
        intensity: Math.min(5, Math.max(1, Number(node.intensity || 1) || 1))
    })).sort((a, b) => a.order - b.order).map((node, index) => ({ ...node, order: index + 1 }));
    return {
        kind: 'submission-assistant',
        disclaimer: '这是基于公开规则和AI分析的投稿前辅助检查，不能保证通过任何平台审核或签约。',
        reviewedAt: new Date().toISOString(),
        sources: REVIEW_SOURCES,
        scores: {
            compliance: clampScore(data.scores?.compliance),
            readability: clampScore(data.scores?.readability),
            originality: clampScore(data.scores?.originality),
            naturalness: clampScore(data.scores?.naturalness)
        },
        issues: (Array.isArray(data.issues) ? data.issues : []).map((item, index) => ({
            code: String(item.code || `ai-issue-${index + 1}`),
            dimension: String(item.dimension || 'quality'),
            severity: ['high', 'medium', 'low'].includes(item.severity) ? item.severity : 'medium',
            message: String(item.message || item.problem || '待检查问题'),
            excerpt: String(item.excerpt || ''),
            suggestion: String(item.suggestion || '')
        })),
        summary: String(data.summary || ''),
        verdict: ['APPROVE', 'CONCERNS', 'REJECT'].includes(data.verdict) ? data.verdict : 'CONCERNS',
        metrics: data.metrics && typeof data.metrics === 'object' ? data.metrics : {},
        timeline,
        revisedText: String(data.revisedText || data.revised || '')
    };
}

function replaceSelection(text, start, end, replacement) {
    const source = String(text || '');
    const from = Number(start);
    const to = Number(end);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > source.length) {
        throw new Error('请先在正文编辑框中选中需要修改的内容');
    }
    return `${source.slice(0, from)}${String(replacement || '')}${source.slice(to)}`;
}

class ContentReviewManager {
    constructor(projectsRoot) {
        this.projectsRoot = projectsRoot || path.join(process.cwd(), 'userdata', 'projects');
    }
    reviewDir(project) { return path.join(this.projectsRoot, project, 'reviews'); }
    reviewPath(project, chapterIndex) { return path.join(this.reviewDir(project), `第${Number(chapterIndex)}章_审核.json`); }
    save(project, chapterIndex, report) {
        const dir = this.reviewDir(project);
        fs.mkdirSync(dir, { recursive: true });
        const file = this.reviewPath(project, chapterIndex);
        fs.writeFileSync(file, JSON.stringify({ ...report, chapterIndex: Number(chapterIndex) }, null, 2), 'utf8');
        return { file, report };
    }
    load(project, chapterIndex) {
        const file = this.reviewPath(project, chapterIndex);
        if (!fs.existsSync(file)) return null;
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
    }
}

module.exports = { REVIEW_SOURCES, ContentReviewManager, localReview, normalizeAIReview, replaceSelection };
