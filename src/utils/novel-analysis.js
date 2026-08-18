// 单本小说深度解析模块：27 项解析报告 + 因果剧情链拆解
// 设计：分批调用 AI，避免上下文超限；所有输出为严格 JSON，可持久化。
const { chunkChapters } = require('./novel-parser');
const { normalizeChapterTimelines } = require('./chapter-timeline');
const { parseModelJson } = require('./model-json-parser');

/** 采样章节：首2/中2/尾2，每章截断 */
function sampleChapters(chapters, maxPerChapter = 6000) {
    const count = chapters.length;
    const wanted = [...new Set([0, 1, Math.floor(count / 2), Math.floor(count / 2) + 1, count - 2, count - 1]
        .filter(i => i >= 0 && i < count))];
    return wanted.map(i => `【${chapters[i].title}】\n${chapters[i].content.slice(0, maxPerChapter)}`).join('\n\n');
}

/**
 * 解析章节范围字符串："1-5" / "2-4" / ""(全部)。
 * 返回 { start, end } 或 null。
 */
function parseRange(range) {
    const text = String(range || '').trim();
    if (!text) return null;
    const m = text.match(/^(\d+)\s*[-~至]\s*(\d+)$/);
    if (!m) return null;
    const start = Math.max(1, Number(m[1]));
    const end = Math.max(start, Number(m[2]));
    return { start, end };
}

/**
 * 按范围筛选章节（章节序号 1 起）。
 */
function filterByRange(chapters, range) {
    const parsed = parseRange(range);
    if (!parsed) return chapters;
    return chapters.filter((c, i) => i + 1 >= parsed.start && i + 1 <= parsed.end);
}

function parseJsonLoose(text) {
    try {
        return parseModelJson(text);
    } catch (error) {
        if (/没有返回 JSON|不完整/.test(error.message)) {
            throw new Error('AI 未返回完整 JSON 数据，请重试；若持续出现，请检查模型是否支持 JSON 输出。');
        }
        throw new Error(`AI 返回的 JSON 无法解析：${error.message}`);
    }
}

const SYSTEM_DEEP = '你是资深网文编辑与结构分析师。对给定小说素材进行深度解析，只返回严格 JSON 对象。所有分析必须基于素材事实，不得编造。字段：selling_point(一句话故事卖点)、summary(完整故事简介)、core_theme(核心主题)、genre_style(题材与风格)、world(世界观与世界规则)、power_system(力量体系或职业体系)、main_plot(主线剧情)、sub_plots(支线剧情)、romance_line(感情线)、protagonist_goal_growth(主角目标与成长路线)、supporting_roles(配角作用)、villain_goal_logic(反派目标与行动逻辑)、character_relations(人物关系)、timeline(故事时间线)、volume_outline(分卷大纲)、key_events(重要事件)、main_conflicts(主要冲突)、opening_hook(开篇钩子)、highs_lows(爽点虐点悬念反转)、climax_nodes(高潮节点)、foreshadowing(伏笔埋设与回收)、emotion_curve(情绪曲线与剧情节奏)、ending_structure(结局结构)、why_attractive(吸引读者的原因)、learnable_methods(可借鉴的创作方法)、cliche_risks(俗套与不合理之处)。不要输出原文长句。';

const SYSTEM_CHAPTER_SUMMARIES = '你是小说章节摘要师。为每个章节生成剧情摘要。只返回严格 JSON 对象，键为章节名，值为对象：{summary(剧情摘要)、cause(前因)、process(过程)、result(结果)、motivation(人物动机)、emotion(读者情绪价值)}。不要输出原文长句。';

const SYSTEM_PLOT_CHAIN = '你是小说因果链分析师。把给定章节拆解为因果剧情链节点。每个节点只返回严格 JSON 数组，元素对象字段：name(剧情名称)、chapter(所属章节)、characters(出场人物数组)、location(发生地点)、preconditions(前置条件)、motivation(人物动机)、conflict(核心冲突)、process(事件经过)、result(事件结果)、mainline_impact(对主线推动作用)、relationship_impact(对人物关系影响)、foreshadowing(埋下伏笔)、next_events(后续承接剧情)、emotion(情绪类型)、importance(重要程度:高/中/低)。只输出 JSON 数组。';

const SYSTEM_ELEMENTS = '你是小说创作元素提取师。基于给定章节，提取以下创作元素，只返回严格 JSON 对象：story(故事剧情概括)、world(世界观与规则)、core_theme(核心主题)、romance(感情线)、key_events(重要事件数组)、time(发生时间)、place(发生地点)、characters(人物及关系)、hook(开篇钩子/悬念)、climax(高潮节点数组)、satisfaction(爽点数组)、conflict(冲突数组)、foreshadowing(伏笔数组)。另需提取深度创作元素：chapter_basic(章节基础信息对象：chapter_type章节类型/chapter_theme章节主题/scene场景)、character_detail(人物细节数组，每项含name姓名/identity身份/image形象/personality性格特点/relationship人物关系/goal人物目标/state人物状态)、plot_elements(情节对象：mainline主线剧情/subline支线剧情/tasks任务目标/revelations信息揭露/progression剧情推进)、writing_techniques(写作技巧对象：opening开篇吸引点/dialogue对话设计/environment环境描写/character_desc人物描写/psychology心理描写/battle战斗描写/pacing节奏变化)、emotions(情绪对象：hot燃点/funny笑点/tear泪点/angst虐点/shock震撼点)、foreshadowing_detail(伏笔详情对象：current当前未回收伏笔/new新增伏笔/purpose伏笔作用/recovery回收情况；以及hook_details章节钩子/suspense悬念设置/next_guide下一章引导)。另需按小说元素十大类提取：scene(本章场景：地点/环境/氛围一句话)、dialogue(对话亮点：精彩对白或信息量大的对话)、action(人物行动：本章关键动作/推进事件/成长行动)、reward(本章奖励：获得的能力/宝物/身份/财富/人脉，无则空数组)。要求：严格基于章节事实，不编造；简洁提炼，字符串字段控制在120字内，数组项每项60字内；不要输出原文长句。没有冲突、高潮、伏笔或钩子时返回空数组或空字符串，不得强行总结。';

const CHAPTER_TIMELINE_REQUIREMENT = `另外必须返回 chapter_timelines 数组，每个输入章节单独生成一项。每项字段：chapter_index（输入中的真实章节号）、chapter_title、scenes。scenes 必须按照原文场景出现顺序排列，每个场景字段：scene_index、time、location、atmosphere、nodes。nodes 必须按照原文叙事出现顺序排列，不得套用固定模板；每个节点字段：order、type、title、content、characters、cause、result、story_function、emotion、intensity（1-5）、source_type（explicit 或 inferred）。
type 根据原文实际内容从以下类型选择：场景建立、环境描写、人物登场、人物行动、关键对话、心理活动、信息揭示、回忆插叙、线索发现、冲突出现、危机升级、转折、伏笔埋设、伏笔回收、爽点铺垫、爽点爆发、高潮、情绪缓冲、剧情结果、人物状态变化、关系变化、场景转换、时间跳跃、章节收尾、下一章入口。
一章可以重复出现同类节点，也可以完全没有冲突、伏笔、爽点、高潮或钩子；禁止为了凑类型而编造。content 只做短摘要，不复制原文长句。`;

/**
 * 提取章节创作元素（剧情窗口数据源）。
 * 轻量省 token：一次调用，每章截断，最多 10 章。
 * @param {object} options { title, chapters, llm, chapterNums, maxPerChapter, maxTotal }
 * chapterNums: 要解析的章节号数组（如 [1,3,5]，最多10章）
 */
async function extractElements({ title, chapters, llm, chapterNums, maxPerChapter, maxTotal }) {
    const perChapter = maxPerChapter || 3000;
    const total = Number(maxTotal) || 0;
    let nums = (Array.isArray(chapterNums) ? chapterNums : []).map(Number).filter(n => n >= 1);
    if (!nums.length) nums = chapters.slice(0, 10).map((_, i) => i + 1);
    nums = [...new Set(nums)].slice(0, 10); // 最多10章
    let selected = nums.map(n => chapters[n - 1]).filter(Boolean);
    if (!selected.length) throw new Error('所选章节号超出范围或无效。');
    if (total > 0) {
        let acc = 0;
        const trimmed = [];
        for (const c of selected) {
            const len = Math.min(c.content.length, perChapter);
            if (acc + len > total && trimmed.length) break;
            acc += len;
            trimmed.push(c);
        }
        if (trimmed.length) selected = trimmed;
    }
    const text = selected.map(c => {
        const realIndex = chapters.indexOf(c) + 1;
        return `【第${realIndex}章 ${c.title}】\n${c.content.slice(0, perChapter)}`;
    }).join('\n\n');
    const result = await llm.callLLM([
        { role: 'system', content: `${SYSTEM_ELEMENTS}\n\n${CHAPTER_TIMELINE_REQUIREMENT}` },
        { role: 'user', content: `《${title}》第 ${nums.join('、')} 章：\n${text}` }
    ], { temperature: 0.2, maxTokens: 4000, jsonMode: true });
    const data = parseJsonLoose(result);
    return {
        book: title,
        chapters: nums,
        elements: {
            story: data.story || '',
            world: data.world || '',
            core_theme: data.core_theme || '',
            romance: data.romance || '',
            key_events: data.key_events || [],
            time: data.time || '',
            place: data.place || '',
            time_place: data.time_place || '',
            characters: data.characters || '',
            hook: data.hook || '',
            climax: data.climax || [],
            satisfaction: data.satisfaction || [],
            conflict: data.conflict || [],
            foreshadowing: data.foreshadowing || [],
            // 深度创作元素（章节智能解析 v2.19.1+）
            chapter_basic: data.chapter_basic || {},
            character_detail: data.character_detail || [],
            plot_elements: data.plot_elements || {},
            writing_techniques: data.writing_techniques || {},
            emotions: data.emotions || {},
            foreshadowing_detail: data.foreshadowing_detail || {},
            // 小说元素十大类（v2.21.0+）
            scene: data.scene || '',
            dialogue: data.dialogue || [],
            action: data.action || [],
            reward: data.reward || [],
            chapter_timelines: normalizeChapterTimelines(data)
        },
        maxPerChapter: perChapter,
        parsedAt: new Date().toISOString()
    };
}

/**
 * 深度解析一本书。
 * @param {object} options { title, chapters, llm, onProgress, range, maxPerChapter, maxTotal }
 * range: "1-5" 只解析指定章节；空则采样全书。
 * maxPerChapter: 每章送入 AI 的最大字符数（防 token 超限，默认范围4000/采样6000）
 * maxTotal: 单次解析总处理字符上限（防 token 过度消耗，0=不限）
 * @returns 27 项报告对象
 */
async function deepAnalyzeBook({ title, chapters, llm, onProgress, range, maxPerChapter, maxTotal }) {
    const targetChapters = filterByRange(chapters, range);
    if (!targetChapters.length) throw new Error('章节范围无效或超出章节总数。');
    const perChapter = maxPerChapter || (range ? 4000 : 6000);
    const total = Number(maxTotal) || 0;
    // 总上限裁剪：超出部分丢弃（按章节顺序，保留前面的）
    let usedChapters = targetChapters;
    if (total > 0) {
        let acc = 0;
        usedChapters = [];
        for (const c of targetChapters) {
            const len = Math.min(c.content.length, perChapter);
            if (acc + len > total && usedChapters.length) break;
            acc += len;
            usedChapters.push(c);
        }
        if (!usedChapters.length) usedChapters = [targetChapters[0]];
    }
    const sample = range
        ? usedChapters.map(c => `【${c.title}】\n${c.content.slice(0, perChapter)}`).join('\n\n').slice(0, 50000)
        : sampleChapters(chapters, perChapter);
    onProgress?.('正在分析全书结构…', 0.1);
    const rangeNote = range
        ? `注意：本次只基于第${range}章的章节内容分析，输出中所有涉及该范围之外的信息（如后续分卷、结局、后期伏笔）必须明确标注为【推测】或【未在本范围内出现】，不得编造为事实。`
        : '';
    const overview = parseJsonLoose(await llm.callLLM([
        { role: 'system', content: `${SYSTEM_DEEP}${rangeNote ? `\n\n${rangeNote}` : ''}` },
        { role: 'user', content: `《${title}》${range ? `第${range}章` : ''}章节采样：\n${sample}` }
    ], { temperature: 0.2, maxTokens: 6000, jsonMode: true }));

    // 每章摘要（分批）
    const batches = chunkChapters(usedChapters, 30000);
    const chapterSummaries = {};
    let done = 0;
    for (const batch of batches) {
        onProgress?.('正在解析章节摘要…', 0.1 + (0.4 * done / batches.length));
        const text = batch.chapters.map(c => `【${c.title}】\n${c.content.slice(0, perChapter)}`).join('\n\n');
        try {
            const result = parseJsonLoose(await llm.callLLM([
                { role: 'system', content: SYSTEM_CHAPTER_SUMMARIES },
                { role: 'user', content: text }
            ], { temperature: 0.2, maxTokens: 4000, jsonMode: true }));
            Object.assign(chapterSummaries, result);
        } catch (error) {
            console.warn(`[深度解析] 章节摘要批次 ${batch.batchIndex} 失败:`, error.message);
        }
        done += 1;
    }

    return { ...overview, chapter_summaries: chapterSummaries, range: parseRange(range), maxPerChapter: perChapter, maxTotal: total || null, parsedAt: new Date().toISOString() };
}

/**
 * 拆解因果剧情链。
 * @param {object} options { title, chapters, llm, onProgress, range, maxPerChapter, maxTotal }
 * @returns 剧情链节点数组
 */
async function buildPlotChain({ title, chapters, llm, onProgress, range, maxPerChapter, maxTotal }) {
    const targetChapters = filterByRange(chapters, range);
    if (!targetChapters.length) throw new Error('章节范围无效或超出章节总数。');
    const perChapter = maxPerChapter || (range ? 4000 : 5000);
    const total = Number(maxTotal) || 0;
    let usedChapters = targetChapters;
    if (total > 0) {
        let acc = 0;
        usedChapters = [];
        for (const c of targetChapters) {
            const len = Math.min(c.content.length, perChapter);
            if (acc + len > total && usedChapters.length) break;
            acc += len;
            usedChapters.push(c);
        }
        if (!usedChapters.length) usedChapters = [targetChapters[0]];
    }
    const batches = chunkChapters(usedChapters, 30000);
    const nodes = [];
    let done = 0;
    for (const batch of batches) {
        onProgress?.('正在拆解剧情链…', done / batches.length);
        const text = batch.chapters.map(c => `【${c.title}】\n${c.content.slice(0, perChapter)}`).join('\n\n');
        try {
            const result = parseJsonLoose(await llm.callLLM([
                { role: 'system', content: SYSTEM_PLOT_CHAIN },
                { role: 'user', content: `《${title}》第 ${batch.batchIndex} 批章节：\n${text}` }
            ], { temperature: 0.2, maxTokens: 5000, jsonMode: true }));
            const batchNodes = Array.isArray(result) ? result : (result.nodes || []);
            nodes.push(...batchNodes);
        } catch (error) {
            console.warn(`[剧情链] 批次 ${batch.batchIndex} 失败:`, error.message);
        }
        done += 1;
    }
    return nodes;
}

module.exports = { deepAnalyzeBook, buildPlotChain, extractElements, sampleChapters, parseJsonLoose, parseRange, filterByRange, CHAPTER_TIMELINE_REQUIREMENT };
