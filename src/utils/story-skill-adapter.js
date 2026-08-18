const MATERIAL_MODES = Object.freeze({
    auto: { label: '智能判断', description: '根据章节长度和结构自动选择长篇或短篇分析重点' },
    long: { label: '长篇连载', description: '关注黄金三章、读者契约、阶段推进、情绪与伏笔债务' },
    short: { label: '短篇故事', description: '关注故事核、情绪曲线、反转证据链、共鸣与收束' }
});

const REVIEW_MODES = Object.freeze({
    comprehensive: { label: '综合审稿' },
    deslop: { label: '去AI味诊断' },
    long: { label: '长篇连载审稿' },
    short: { label: '短篇投稿审稿' }
});

const PLATFORM_PROFILES = Object.freeze({
    general: '通用网络小说：兼顾合规、可读性、人物动机、情绪推进和章节钩子，不猜测平台内部算法。',
    fanqie: '番茄投稿参考：重点留意内容安全、站外导流、低质重复、有效剧情推进和通俗可读性；不得承诺过审。',
    qidian: '起点投稿参考：重点检查类型承诺、主角能动性、升级或目标推进、信息密度和章末期待；不得虚构站内数据。',
    jjwxc: '晋江投稿参考：重点检查人物关系、情感因果、角色一致性、原创表达和内容规范；不得承诺过审。',
    zhihu: '知乎盐言短篇参考：重点检查开篇抓力、故事核、反转证据链、情绪共鸣和结尾闭环；不得虚构市场结论。'
});

function resolveMaterialMode(mode, sourceLength = 0) {
    if (mode === 'long' || mode === 'short') return mode;
    return Number(sourceLength) >= 9000 ? 'long' : 'short';
}

function buildMaterialAnalysisRules(mode = 'auto', sourceLength = 0) {
    const resolved = resolveMaterialMode(mode, sourceLength);
    if (resolved === 'long') {
        return '按长篇连载方法分析：判断本章在开篇黄金三章或当前故事阶段中的职责；标出读者契约、主角主动选择、有效阻碍、状态变化、情绪起伏、信息揭示、伏笔新增或回收、章末期待。每个步骤必须回答“发生了什么变化、由哪段原文证明、如何抽象迁移”，不得只贴套路标签。';
    }
    return '按短篇方法分析：先提炼一句话故事核，再追踪开场刺激、人物欲望、阻碍、情绪转折、反转前置证据、高潮选择、结果与余韵。每个步骤必须说明它对情绪曲线或证据链的作用；原文没有反转或高潮时必须如实注明，不得补造。';
}

function buildReviewRules(mode = 'comprehensive', platform = 'general', chapterIndex = 1) {
    const common = '所有判断都必须引用原文短片段作为证据。先回答三问：读者为什么继续读、人物或局面发生了什么变化、原文证据在哪里。额外检查描写过密：连续形容词、重复氛围词、同义感官细节、无信息增量的比喻和被反复解释的心理。只报告能解释的问题，不输出AI概率，不猜测平台内部算法。';
    const modeRules = {
        comprehensive: '综合检查核心吸引力、冲突推进、有效阻碍、情绪曲线、人物动机、对话功能、因果与连续性、语言自然度、章末期待。',
        deslop: '执行去AI味八项检查：模板化词句、机械并列与排比、直接解释心理、描写与形容堆叠、空泛比喻、对话标签重复、段落节奏过度整齐、结尾总结说教。坚持最小必要修改，不删除整段有效剧情。',
        long: `按长篇连载审稿：检查读者契约、主角能动性、阶段目标、期待债务、人物与设定连续性、伏笔台账和章末推进。当前为第${Number(chapterIndex) || 1}章；若处于前三章，额外检查核心卖点、主角处境与首个不可逆选择是否清楚。`,
        short: '按短篇投稿审稿：检查一句话故事核、开篇刺激、情绪递进、反转证据链、高潮选择、结局闭环与余韵；避免只靠信息隐瞒制造反转。'
    };
    return `${common}\n${modeRules[mode] || modeRules.comprehensive}\n平台侧重点：${PLATFORM_PROFILES[platform] || PLATFORM_PROFILES.general}`;
}

function buildNaturalRewriteRules() {
    return '采用最小必要修改：保留原意、事实、人物语气和有效细节；优先处理模板连接词、机械排比、直接解释心理、形容词与氛围描写堆叠、空泛比喻、重复对话标签、整齐划一的句段和总结式收尾。场景描写只保留影响行动、空间判断、信息揭示或人物体验的细节。不要整段删除，不要为了“去AI味”故意加入错别字、口语病或随机细节。';
}

function buildChapterExpansionRules() {
    return '扩写前先在内部确认本模块的情绪目标、人物欲望、有效阻碍与结束时的状态变化；正文按需要选择行动、对话或可观察细节呈现变化，不要把环境、神态、动作、心理和比喻当成每段都必须完成的清单。素材解析提示词只提供一种可选技法，必须服从当前子剧情，不得把提示词中的所有描写要求全部堆入正文。每个场景保留少量有功能的细节：必须影响行动、空间判断、信息揭示或人物感受；删除同义氛围词和重复感官描写。只读取会影响本模块正确性的上下文，不复述设定档案，不把分析标签写进正文。每个模块至少推动事件、关系、认知或情绪中的一项；如果作者没有要求反转、爽点或伏笔，不得强加。';
}

module.exports = {
    MATERIAL_MODES,
    REVIEW_MODES,
    PLATFORM_PROFILES,
    resolveMaterialMode,
    buildMaterialAnalysisRules,
    buildReviewRules,
    buildNaturalRewriteRules,
    buildChapterExpansionRules
};
