const pick = (value, keys) => {
    if (!value || typeof value !== 'object') return '';
    for (const key of keys) {
        if (value[key] !== undefined && value[key] !== null) return value[key];
    }
    return '';
};

const text = value => {
    if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
    if (Array.isArray(value)) return value.map(text).filter(Boolean).join('；');
    return '';
};

const PROMPT_TYPES = ['场景环境', '人物登场', '人物关系', '对话推进', '冲突升级', '悬念钩子', '伏笔铺设', '爽点兑现', '高潮爆发', '情感发展', '信息揭示', '过渡衔接', '章节收尾', '其他剧情'];

function inferPromptType(step = {}) {
    const explicit = text(pick(step, ['promptType', 'prompt_type', 'type', '提示词类型', '类型']));
    if (PROMPT_TYPES.includes(explicit)) return explicit;
    const rules = [
        ['场景环境', /场景|环境|氛围|地点|天气/], ['人物登场', /登场|出场|亮相|人物介绍/], ['人物关系', /关系|交代人物|相识|重逢/],
        ['对话推进', /对话|对白|交谈|谈判|争论/], ['冲突升级', /冲突|危机|阻碍|对抗|追杀/], ['悬念钩子', /悬念|钩子|谜团|疑问/],
        ['伏笔铺设', /伏笔|暗示|线索|铺垫/], ['爽点兑现', /爽点|打脸|反击|收获|能力展示/], ['高潮爆发', /高潮|爆发|决战|反转/],
        ['情感发展', /情感|感情|暧昧|亲情|友情|爱情/], ['信息揭示', /信息|揭示|真相|身份|说明/], ['过渡衔接', /过渡|衔接|转场|承接/],
        ['章节收尾', /收尾|结尾|章末|结束/]
    ];
    // 标题通常是 AI/作者对步骤性质的明确命名，应优先于正文中的辅助词。
    // 例如“人物登场”的任务可能包含“进入场景”，不能因此误归到“场景环境”。
    const titleSource = [step.promptTitle, step.title].map(text).join(' ');
    const titleMatch = rules.find(([, pattern]) => pattern.test(titleSource));
    if (titleMatch) return titleMatch[0];
    const source = [explicit, step.purpose, step.method, ...(Array.isArray(step.tags) ? step.tags : [])].map(text).join(' ');
    return rules.find(([, pattern]) => pattern.test(source))?.[0] || '其他剧情';
}

function buildStructuredPrompt(step, index) {
    const title = text(step?.title) || `第${index + 1}步：推进情节`;
    const purpose = text(step?.purpose) || '完成本步骤的叙事任务并推动章节继续发展';
    const method = text(step?.method) || '通过人物行动、场景细节和自然对话完成叙事';
    const tags = Array.isArray(step?.tags) ? step.tags.map(text).filter(Boolean).join('、') : '';
    return [
        '【角色】你是擅长长篇网文节奏与人物一致性的分镜作者。',
        `【背景】当前要完成“${title}”，它是章节中的一个连续剧情片段。`,
        `【任务】${purpose}`,
        `【写作方法】${method}${tags ? `；重点关注：${tags}` : ''}。`,
        '【规则与限制】遵守既有人物性格、身份、时间、地点、物品和前后因果；不得照搬参考作品的人名、地名、设定、标志性事件或原句；不得擅自改变作者指定的剧情结果。',
        '【输出格式】只输出可直接放入章节的小说正文，不写标题、分析、步骤说明或提示词解释。',
        '【工作流程】先核对上下文和人物状态，再按场景—行动—反应—结果推进，最后检查衔接、重复和设定冲突。'
    ].join('\n');
}

function findSteps(data, depth = 0) {
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object' || depth > 3) return [];
    const direct = pick(data, [
        'steps', 'workflow', 'writingSteps', 'writing_steps', 'writingProcess', 'writing_process',
        'analysisSteps', 'analysis_steps', 'chapterSteps', 'chapter_steps', 'process', 'flow',
        '写作步骤', '写作流程', '写作流程分析', '流程分析', '流程', '步骤'
    ]);
    if (Array.isArray(direct)) return direct;
    if (direct && typeof direct === 'object') {
        const nested = pick(direct, ['steps', 'items', 'writing_process', 'writingProcess', '步骤', '写作步骤']);
        if (Array.isArray(nested)) return nested;
        if (pick(direct, ['title', 'step', 'name', '标题', '名称'])) return [direct];
        const keyed = Object.values(direct).filter(item => item && (typeof item === 'object' || typeof item === 'string'));
        if (keyed.length) return keyed;
    }
    for (const value of Object.values(data)) {
        if (!value || typeof value !== 'object') continue;
        const nested = findSteps(value, depth + 1);
        if (nested.length) return nested;
    }
    return [];
}

function normalizeStep(step, index) {
    if (typeof step === 'string' || typeof step === 'number') {
        const value = text(step);
        const normalized = { title: value || `第${index + 1}步：推进情节`, purpose: '', method: '', example: '', tags: [], draftInstruction: value };
        normalized.promptType = inferPromptType(normalized);
        normalized.promptTitle = normalized.title.replace(/^第[^：:]+[：:]\s*/, '') || `剧情提示词${index + 1}`;
        normalized.promptText = buildStructuredPrompt(normalized, index);
        return normalized;
    }

    const title = text(pick(step, ['title', 'step', 'name', 'heading', '标题', '步骤', '名称'])) || `第${index + 1}步：推进情节`;
    const purpose = text(pick(step, ['purpose', 'description', 'content', 'task', 'goal', '叙事任务', '目的', '描述', '内容', '任务', '目标']));
    const method = text(pick(step, ['method', 'approach', 'technique', '写法', '方法', '技巧']));
    const example = text(pick(step, ['example', 'sample', '示例', '原文示例']));
    const sourceQuote = text(pick(step, ['sourceQuote', 'source_quote', 'quote', 'excerpt', '原文定位', '原文片段']));
    const rawTags = pick(step, ['tags', 'keywords', '标签', '关键词']);
    const tags = (Array.isArray(rawTags) ? rawTags : text(rawTags).split(/[,，、；]/))
        .map(text).filter(Boolean).slice(0, 4);
    const draftInstruction = text(pick(step, [
        'draftInstruction', 'draft_instruction', 'instruction', 'prompt',
        '创作指令', '写作提示', '执行提示', '提示'
    ])) || method || purpose || title;
    const promptTitle = text(pick(step, ['promptTitle', 'prompt_title', '提示词名称', '提示词标题']))
        || title.replace(/^第[^：:]+[：:]\s*/, '') || `剧情提示词${index + 1}`;
    const promptText = text(pick(step, ['promptText', 'prompt_text', 'writingPrompt', 'writing_prompt', '完整提示词', '提示词']))
        || buildStructuredPrompt({ title, purpose, method, tags }, index);
    const promptType = inferPromptType({ ...step, title, purpose, tags, promptTitle });
    return { title, purpose, method, example, sourceQuote, tags, draftInstruction, promptTitle, promptType, promptText };
}

function normalizeWorkflowData(data, context = {}) {
    const steps = findSteps(data).slice(0, 10).map(normalizeStep)
        .filter(step => step.title || step.purpose || step.method || step.draftInstruction);
    if (!steps.length) throw new Error('没有提取到有效写作步骤，请换一个章节重试。');
    return {
        book: context.book || '',
        chapterFile: context.chapterFile || '',
        chapterTitle: context.chapterTitle || text(pick(data, ['chapterTitle', 'chapter_title', '章节标题'])) || '',
        summary: text(pick(data, ['summary', 'overview', '总结', '概述'])) || '',
        conclusion: text(pick(data, ['conclusion', 'analysis', '结论', '分析结论'])) || '',
        steps,
        analyzedAt: new Date().toISOString()
    };
}

module.exports = { normalizeWorkflowData, buildStructuredPrompt, inferPromptType, PROMPT_TYPES };
