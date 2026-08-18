function emptySelection() {
    return Object.fromEntries([
        'hero', 'heroine', 'support', 'relationship', 'theme', 'era', 'location', 'goal',
        'obstacle', 'advantage', 'keyItem', 'conflict', 'twist', 'tone', 'ending'
    ].map(key => [key, {}]));
}

function normalizeSelection(selection = {}) {
    const result = emptySelection();
    for (const key of Object.keys(result)) {
        const item = selection[key] || {};
        result[key] = { name: String(item.name || '').trim(), desc: String(item.desc || '').trim() };
    }
    return result;
}

function inferDrawSelectionFromText(text = '', deck = {}) {
    const source = String(text || '');
    const result = emptySelection();
    const usedNames = new Set();
    for (const key of Object.keys(result).reverse()) {
        const items = deck?.decks?.[key]?.items || [];
        const matches = items.filter(item => item?.name && source.includes(item.name) && (key !== 'hero' || !usedNames.has(item.name)));
        const item = matches.sort((a, b) => b.name.length - a.name.length)[0];
        if (item) {
            result[key] = { name: item.name, desc: item.desc || '' };
            usedNames.add(item.name);
        }
    }
    return result;
}

function foundationMatchesDraw(character = {}, world = {}, drawSelection = {}) {
    const draw = normalizeSelection(drawSelection);
    const characterText = JSON.stringify(character || {});
    const worldText = JSON.stringify(world || {});
    const characterNames = [draw.hero.name, draw.heroine.name, draw.support.name].filter(Boolean);
    return characterNames.every(name => characterText.includes(name))
        && (!draw.location.name || worldText.includes(draw.location.name));
}

function resolveDrawSelection(storyIdea = '', drawSelection = {}, deck = {}) {
    const explicit = normalizeSelection(drawSelection);
    const inferred = inferDrawSelectionFromText(storyIdea, deck);
    for (const key of Object.keys(explicit)) {
        if (!explicit[key].name) explicit[key] = inferred[key];
    }
    return explicit;
}

function buildCreativeFoundation({ category = '', storyIdea = '', drawSelection = {} } = {}) {
    const draw = normalizeSelection(drawSelection);
    const characters = [
        ['hero', '主角'],
        ['heroine', '女主角'],
        ['support', '配角']
    ].map(([key, role]) => draw[key].name ? {
        name: draw[key].name,
        role,
        identity: draw[key].name,
        description: draw[key].desc || '由创意孵化进一步补全',
        personality: '待结合主题与人物关系生成',
        goal: '待结合故事主线生成',
        currentState: '故事尚未开始'
    } : null).filter(Boolean);
    const protagonist = characters[0] || {
        name: '待设定主角',
        role: '主角',
        identity: '依据抽卡创意或作者输入生成',
        personality: '待生成',
        goal: '待生成',
        currentState: '故事尚未开始'
    };
    const locationName = draw.location.name || '待设定地点';
    const themeName = draw.theme.name || '待设定主题';
    const marker = { category, source: 'creative-draw', syncVersion: 1, syncedAt: new Date().toISOString() };
    const coreRelationships = [];
    if (characters[0] && characters[1]) {
        coreRelationships.push({
            from: characters[0].name,
            to: characters[1].name,
            type: draw.relationship.name || '核心人物关系待孵化',
            status: '由灵感抽卡建立，等待创意孵化补全变化条件'
        });
    }
    if (characters[0] && characters[2]) {
        coreRelationships.push({
            from: characters[0].name,
            to: characters[2].name,
            type: '主角与功能配角',
            status: '等待创意孵化明确立场、利益和冲突'
        });
    }
    return {
        character: {
            schemaVersion: 3,
            chapter_index: 1,
            protagonist,
            supporting_characters: characters.slice(1),
            all_characters: characters.length ? characters : [protagonist],
            relationships: coreRelationships,
            inventory: draw.keyItem.name ? [{ item_name: draw.keyItem.name, name: draw.keyItem.name, owner: protagonist.name, description: draw.keyItem.desc || '灵感抽卡指定的关键物品' }] : [],
            current_plot_summary: storyIdea || '等待创意孵化',
            _novel_template: marker
        },
        world: {
            schemaVersion: 3,
            world_name: locationName,
            setting: `${draw.era.name || '待设定时代'}，${locationName}中的“${themeName}”故事。`,
            locations: [{ name: locationName, type: '抽卡指定地点', description: draw.location.desc || '待创意孵化补全' }],
            factions: [],
            special_rules: [],
            story_theme: themeName,
            story_idea: storyIdea,
            narrative_plan: { goal: draw.goal.name, obstacle: draw.obstacle.name, advantage: draw.advantage.name, conflict: draw.conflict.name, twist: draw.twist.name, tone: draw.tone.name, ending: draw.ending.name },
            _novel_template: marker
        },
        drawSelection: draw
    };
}

module.exports = {
    normalizeSelection,
    inferDrawSelectionFromText,
    resolveDrawSelection,
    buildCreativeFoundation,
    foundationMatchesDraw
};
