const crypto = require('crypto');

const NODE_TYPES = new Set([
    'scene', 'environment', 'character_entry', 'action', 'dialogue', 'psychology',
    'information', 'flashback', 'clue', 'conflict', 'escalation', 'twist',
    'foreshadowing', 'foreshadowing_payoff', 'satisfaction_setup', 'satisfaction',
    'climax', 'breather', 'result', 'state_change', 'relationship_change',
    'scene_change', 'time_jump', 'ending', 'hook'
]);

const NODE_TYPE_LABELS = {
    scene: '场景建立', environment: '环境描写', character_entry: '人物登场', action: '人物行动', dialogue: '关键对话',
    psychology: '心理活动', information: '信息揭示', flashback: '回忆插叙', clue: '线索发现', conflict: '冲突出现',
    escalation: '危机升级', twist: '转折', foreshadowing: '伏笔埋设', foreshadowing_payoff: '伏笔回收',
    satisfaction_setup: '爽点铺垫', satisfaction: '爽点爆发', climax: '高潮', breather: '情绪缓冲', result: '剧情结果',
    state_change: '人物状态变化', relationship_change: '关系变化', scene_change: '场景转换', time_jump: '时间跳跃',
    ending: '章节收尾', hook: '下一章入口'
};

const TYPE_ALIASES = {
    '场景': 'scene', '场景建立': 'scene', '环境': 'environment', '环境描写': 'environment',
    '人物登场': 'character_entry', '行动': 'action', '人物行动': 'action',
    '对话': 'dialogue', '关键对话': 'dialogue', '心理': 'psychology', '心理活动': 'psychology',
    '信息说明': 'information', '信息揭示': 'information', '回忆': 'flashback', '插叙': 'flashback',
    '线索': 'clue', '线索发现': 'clue', '冲突': 'conflict', '冲突出现': 'conflict',
    '危机升级': 'escalation', '转折': 'twist', '反转': 'twist', '伏笔': 'foreshadowing',
    '伏笔埋设': 'foreshadowing', '伏笔回收': 'foreshadowing_payoff',
    '爽点铺垫': 'satisfaction_setup', '爽点': 'satisfaction', '爽点爆发': 'satisfaction',
    '高潮': 'climax', '情绪缓冲': 'breather', '结果': 'result', '剧情结果': 'result',
    '状态变化': 'state_change', '人物状态变化': 'state_change', '关系变化': 'relationship_change',
    '场景转换': 'scene_change', '转场': 'scene_change', '时间跳跃': 'time_jump',
    '收尾': 'ending', '章节收尾': 'ending', '下一章入口': 'hook', '钩子': 'hook'
};

const CARD_TYPE_BY_NODE = {
    scene: 'location', environment: 'location', scene_change: 'location', time_jump: 'time',
    character_entry: 'character', relationship_change: 'relationship', state_change: 'character',
    dialogue: 'dialogue', action: 'plot_beat', psychology: 'plot_beat', information: 'plot_beat',
    flashback: 'plot_beat', clue: 'plot_beat', escalation: 'conflict', conflict: 'conflict',
    twist: 'twist', foreshadowing: 'foreshadowing', foreshadowing_payoff: 'foreshadowing',
    satisfaction_setup: 'satisfaction', satisfaction: 'satisfaction', climax: 'climax',
    breather: 'plot_beat', result: 'ending', ending: 'ending', hook: 'suspense'
};

const FIELD_LABELS = {
    action: '行动', result: '结果', cause: '原因', process: '经过', location: '地点',
    time: '时间', atmosphere: '氛围', goal: '目标', conflict: '冲突',
    story_function: '剧情作用', storyFunction: '剧情作用', emotion: '情绪',
    dialogue: '对话', description: '描述', content: '内容', summary: '摘要', bar: '内容'
};

function valueToText(value, depth = 0) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
    if (Array.isArray(value)) return value.map(item => valueToText(item, depth + 1)).filter(Boolean).join('；');
    if (typeof value !== 'object') return String(value);
    return Object.entries(value).map(([key, item]) => {
        const text = valueToText(item, depth + 1);
        if (!text) return '';
        const label = FIELD_LABELS[key] || (depth ? '' : key);
        return label ? `${label}：${text}` : text;
    }).filter(Boolean).join('；');
}

function normalizeType(type) {
    const raw = String(type || '行动').trim();
    const normalized = TYPE_ALIASES[raw] || raw.toLowerCase().replace(/[\s-]+/g, '_');
    return NODE_TYPES.has(normalized) ? normalized : 'action';
}

function normalizeNode(node, scene, fallbackOrder) {
    const source = node && typeof node === 'object' ? node : { content: node };
    const type = normalizeType(source.type || source.node_type);
    const content = valueToText(source.content || source.summary || source.process || source.description || source);
    return {
        order: Number(source.order || source.node_order || fallbackOrder) || fallbackOrder,
        type,
        title: String(source.title || source.name || TYPE_ALIASES[source.type] || source.type || '剧情节点').trim(),
        content,
        characters: Array.isArray(source.characters) ? source.characters.map(valueToText).filter(Boolean) : [],
        time: valueToText(source.time || scene.time),
        location: valueToText(source.location || scene.location),
        cause: valueToText(source.cause),
        result: valueToText(source.result),
        storyFunction: valueToText(source.story_function || source.storyFunction || source.purpose),
        emotion: valueToText(source.emotion),
        intensity: Math.min(5, Math.max(1, Number(source.intensity || 1) || 1)),
        sourceType: /推断|inferred/i.test(String(source.source_type || source.sourceType || '')) ? 'inferred' : 'explicit'
    };
}

function normalizeChapterTimelines(raw) {
    const source = Array.isArray(raw) ? raw : (raw?.chapter_timelines || raw?.timelines || []);
    return source.map((chapter, chapterOffset) => {
        const scenes = Array.isArray(chapter.scenes) ? [...chapter.scenes] : [{
            scene_index: 1,
            time: chapter.time,
            location: chapter.location,
            nodes: chapter.nodes || chapter.timeline || []
        }];
        scenes.sort((a, b) => Number(a.scene_index || a.order || 0) - Number(b.scene_index || b.order || 0));
        const nodes = [];
        scenes.forEach((scene, sceneOffset) => {
            const items = Array.isArray(scene.nodes) ? [...scene.nodes] : [];
            items.sort((a, b) => Number(a?.order || 0) - Number(b?.order || 0));
            items.forEach((node, nodeOffset) => {
                nodes.push({
                    ...normalizeNode(node, scene, nodeOffset + 1),
                    sceneIndex: Number(scene.scene_index || scene.order || sceneOffset + 1)
                });
            });
        });
        nodes.forEach((node, index) => { node.sequence = index + 1; });
        return {
            chapterIndex: Number(chapter.chapter_index || chapter.index || chapterOffset + 1),
            chapterTitle: String(chapter.chapter_title || chapter.title || `第${chapterOffset + 1}章`),
            nodes
        };
    });
}

function timelineToCards(bookName, timeline) {
    return (timeline?.nodes || []).map(node => {
        const digest = crypto.createHash('sha1')
            .update(`${bookName}|${timeline.chapterIndex}|${node.sequence}|${node.title}|${node.content}`)
            .digest('hex').slice(0, 12);
        const details = [node.content, node.cause && `原因：${node.cause}`, node.result && `结果：${node.result}`,
            node.storyFunction && `作用：${node.storyFunction}`].filter(Boolean).join('；');
        return {
            id: `timeline_${digest}`,
            type: CARD_TYPE_BY_NODE[node.type] || 'plot_beat',
            nodeType: node.type,
            name: node.title || `剧情节点${node.sequence}`,
            summary: details,
            sourceBook: bookName,
            sourceChapter: `第${timeline.chapterIndex}章 ${timeline.chapterTitle}`,
            chapterIndex: timeline.chapterIndex,
            sceneIndex: node.sceneIndex,
            sequence: node.sequence,
            time: node.time,
            location: node.location,
            characters: node.characters,
            cause: node.cause,
            result: node.result,
            storyFunction: node.storyFunction,
            intensity: node.intensity,
            sourceType: node.sourceType,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            locked: false,
            favorite: false,
            tags: []
        };
    });
}

module.exports = { NODE_TYPES, NODE_TYPE_LABELS, TYPE_ALIASES, normalizeType, valueToText, normalizeNode, normalizeChapterTimelines, timelineToCards };
