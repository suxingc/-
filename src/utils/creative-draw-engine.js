const { inferNovelCategory } = require('./novel-category');

const DRAW_GROUPS = [
    { label: '人物与关系', kinds: [
        { key: 'hero', label: '主角', emoji: '🧑' },
        { key: 'heroine', label: '关键人物', emoji: '👤' },
        { key: 'support', label: '配角', emoji: '👥' },
        { key: 'relationship', label: '人物关系', emoji: '🔗' }
    ] },
    { label: '世界与任务', kinds: [
        { key: 'theme', label: '题材主题', emoji: '🎯' },
        { key: 'era', label: '时代背景', emoji: '⏳' },
        { key: 'location', label: '核心地点', emoji: '📍' },
        { key: 'goal', label: '核心目标', emoji: '🚩' }
    ] },
    { label: '冲突与推进', kinds: [
        { key: 'obstacle', label: '主要阻碍', emoji: '🧱' },
        { key: 'advantage', label: '优势能力', emoji: '⚡' },
        { key: 'keyItem', label: '关键物品', emoji: '🗝️' },
        { key: 'conflict', label: '核心冲突', emoji: '💥' },
        { key: 'twist', label: '剧情转折', emoji: '↩️' },
        { key: 'tone', label: '情绪基调', emoji: '🎭' },
        { key: 'ending', label: '结局方向', emoji: '🪝' }
    ] }
];

function getDrawKinds() { return DRAW_GROUPS.flatMap(group => group.kinds); }

function mergeDecks(...sources) {
    const merged = { decks: {}, formulas: [], combos: [] };
    for (const source of sources) {
        Object.assign(merged.decks, source?.decks || {});
        merged.formulas.push(...(source?.formulas || []));
        merged.combos.push(...(source?.combos || []));
    }
    return merged;
}

function categoryTags(selection = {}) {
    const text = [selection.theme?.name, selection.theme?.desc, selection.era?.name, selection.location?.name].filter(Boolean).join(' ');
    const category = inferNovelCategory({ drawTheme: selection.theme?.name || '', text });
    const aliases = {
        yanqing: ['言情', '都市', '通用'], xuanhuan: ['玄幻', '奇幻', '通用'], xianxia: ['仙侠', '玄幻', '通用'],
        wuxia: ['武侠', '历史', '通用'], kehuan: ['科幻', '通用'], xuanyi: ['悬疑', '通用'],
        dushi: ['都市', '职场', '通用'], lishi: ['历史', '宫廷', '通用'], moshi: ['末世', '科幻', '通用']
    };
    const result = new Set(aliases[category] || ['通用']);
    const cast = [selection.hero?.name, selection.heroine?.name, selection.support?.name, selection.location?.name].filter(Boolean).join(' ');
    if (/皇子|公主|帝王|女帝|宫女|太监|将军|王爷|侍卫|书生|剑客|宗门|仙|魔|道士|和尚/.test(cast)) ['历史', '宫廷', '玄幻'].forEach(tag => result.add(tag));
    if (/机器人|机械|科学家|星际|外星|未来|程序|AI/.test(cast)) ['科幻'].forEach(tag => result.add(tag));
    if (/职员|企业家|记者|医生|律师|教师|学生|明星|特工|黑客/.test(cast)) ['都市', '职场'].forEach(tag => result.add(tag));
    return [...result];
}

function inferredTags(item = {}) {
    if (item.tags?.length) return item.tags;
    const text = `${item.name || ''} ${item.desc || ''}`;
    const tags = [];
    if (/宫|皇|京城|府邸|庭院|古镇|宗门|仙|魔|剑|书生|将军|王府|古战场|寺|庙|客栈|酒楼/.test(text)) tags.push('历史', '宫廷', '玄幻');
    if (/未来|星际|星球|太空|外星|机械|机器人|虚空|实验室|公司|医院|学校|都市/.test(text)) tags.push('科幻', '都市');
    return tags.length ? tags : ['通用'];
}

function compatibleItems(items = [], tags = [], kind = '', selection = {}) {
    const cast = [selection.hero?.name, selection.heroine?.name].filter(Boolean).join(' ');
    const ancientCast = /皇子|公主|帝王|女帝|宫女|将军|王爷|侍卫|书生|剑客|宗门|仙|魔|道士|和尚/.test(cast);
    const futureCast = /机器人|机械|科学家|星际|外星|程序|AI/.test(cast);
    const strictWorldKind = ['heroine', 'support', 'era', 'location'].includes(kind);
    let compatible = items;
    if (strictWorldKind && ancientCast) compatible = items.filter(item => inferredTags(item).some(tag => ['历史', '宫廷', '玄幻', '通用'].includes(tag)) && !/当代|近未来|星际|公司|医院|学校|未来都市/.test(item.name));
    else if (strictWorldKind && futureCast) compatible = items.filter(item => inferredTags(item).some(tag => ['科幻', '都市', '通用'].includes(tag)) && !/宫殿|皇城|宗门|仙山|古镇/.test(item.name));
    else compatible = items.filter(item => inferredTags(item).some(tag => tags.includes(tag) || tag === '通用'));
    return compatible.length ? compatible : items;
}

function pick(items, random, excludeName = '') {
    const candidates = items.filter(item => item.name !== excludeName);
    const pool = candidates.length ? candidates : items;
    return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] || { name: '待设定', desc: '' };
}

function drawCoherentSelection(deck, current = {}, random = Math.random) {
    const result = {};
    const theme = current.theme?.locked && current.theme.name
        ? current.theme
        : pick(deck.decks?.theme?.items || [], random, current.theme?.name);
    result.theme = { ...theme };
    const tags = categoryTags(result);
    for (const kind of getDrawKinds()) {
        if (kind.key === 'theme') continue;
        if (current[kind.key]?.locked && current[kind.key].name) {
            result[kind.key] = { ...current[kind.key] };
            continue;
        }
        const items = compatibleItems(deck.decks?.[kind.key]?.items || [], tags, kind.key, { ...current, ...result });
        result[kind.key] = { ...pick(items, random, current[kind.key]?.name) };
    }
    return result;
}

function buildStructuredSeed(selection = {}) {
    const name = key => selection[key]?.name || '待设定';
    return [
        `【故事核心】${name('hero')}与${name('heroine')}在${name('location')}相遇，围绕“${name('theme')}”展开故事。`,
        `【主角】${name('hero')}；【关键人物】${name('heroine')}；【配角】${name('support')}；【人物关系】${name('relationship')}。`,
        `【时代与地点】${name('era')} · ${name('location')}；【情绪基调】${name('tone')}。`,
        `【核心目标】${name('goal')}；【主要阻碍】${name('obstacle')}。`,
        `【优势与关键物】${name('advantage')}，并持有或发现“${name('keyItem')}”。`,
        `【核心冲突】${name('conflict')}；【剧情转折】${name('twist')}。`,
        `【结局方向】${name('ending')}。`
    ].join('\n');
}

module.exports = { DRAW_GROUPS, getDrawKinds, mergeDecks, drawCoherentSelection, buildStructuredSeed, categoryTags };
