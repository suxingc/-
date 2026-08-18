const FOUNDATION_SYNC_VERSION = 2;

function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
}

function mergeTemplateWithExisting(template, existing) {
    if (Array.isArray(existing)) return clone(existing);
    if (!template || typeof template !== 'object' || Array.isArray(template)) return existing ?? template;
    const current = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
    const merged = clone(template) || {};
    for (const [key, value] of Object.entries(current)) {
        merged[key] = key in merged ? mergeTemplateWithExisting(merged[key], value) : clone(value);
    }
    return merged;
}

function isFoundationCompatible(value, category) {
    const marker = value?._novel_template;
    return Boolean(marker && marker.category === category && Number(marker.syncVersion) >= FOUNDATION_SYNC_VERSION);
}

function tagFoundation(value, category, theme) {
    const result = clone(value) || {};
    result._novel_template = {
        category,
        theme: String(theme || '').trim(),
        syncVersion: FOUNDATION_SYNC_VERSION,
        syncedAt: new Date().toISOString()
    };
    return result;
}

function prepareCategoryFoundation({
    category,
    theme = '',
    characterTemplate = {},
    worldTemplate = {},
    currentCharacter = {},
    currentWorld = {},
    savedFoundationCategory = ''
}) {
    const preserved = savedFoundationCategory === category
        && isFoundationCompatible(currentCharacter, category)
        && isFoundationCompatible(currentWorld, category);
    const character = preserved
        ? mergeTemplateWithExisting(characterTemplate, currentCharacter)
        : clone(characterTemplate) || {};
    const world = preserved
        ? mergeTemplateWithExisting(worldTemplate, currentWorld)
        : clone(worldTemplate) || {};
    return {
        character: tagFoundation(character, category, theme),
        world: tagFoundation(world, category, theme),
        preserved
    };
}

module.exports = {
    FOUNDATION_SYNC_VERSION,
    mergeTemplateWithExisting,
    isFoundationCompatible,
    tagFoundation,
    prepareCategoryFoundation
};
