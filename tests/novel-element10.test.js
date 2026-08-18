const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { CARD_TYPES, CARD_TYPE_LABELS, ELEMENT10, ELEMENT10_KEYS, CARD_TYPE_TO_ELEMENT10 } = require('../src/utils/element-cards');
const StoryIdeaManager = require('../src/utils/story-idea-manager');

// 1. 10 大类完整性
assert.strictEqual(ELEMENT10_KEYS.length, 10, '必须正好 10 大类');
for (const key of ['scene', 'time', 'character', 'conflict', 'dialogue', 'action', 'satisfaction', 'reward', 'foreshadowing', 'hook']) {
    assert(ELEMENT10_KEYS.includes(key), `缺少 ${key} 类`);
}
assert(ELEMENT10.every(item => item.label.includes('🎬') || item.label.includes('🕐') || item.label.includes('🧑') || item.label.includes('⚔️') || item.label.includes('💬') || item.label.includes('🏃') || item.label.includes('🎉') || item.label.includes('🎁') || item.label.includes('🕳️') || item.label.includes('🪝')), '10 大类必须带 emoji 图标');

// 2. 新增卡片类型
assert(CARD_TYPES.includes('dialogue'), '缺少对话卡类型');
assert(CARD_TYPES.includes('reward'), '缺少奖励卡类型');
assert.strictEqual(CARD_TYPE_LABELS.dialogue, '对话卡');
assert.strictEqual(CARD_TYPE_LABELS.reward, '奖励卡');

// 3. 所有卡片类型都能映射到 10 大类
CARD_TYPES.forEach(type => {
    assert(ELEMENT10_KEYS.includes(CARD_TYPE_TO_ELEMENT10[type]), `卡片类型 ${type} 未映射到 10 大类`);
});

// 4. 关键映射
assert.strictEqual(CARD_TYPE_TO_ELEMENT10.suspense, 'hook');
assert.strictEqual(CARD_TYPE_TO_ELEMENT10.character, 'character');
assert.strictEqual(CARD_TYPE_TO_ELEMENT10.satisfaction, 'satisfaction');
assert.strictEqual(CARD_TYPE_TO_ELEMENT10.item, 'reward');
assert.strictEqual(CARD_TYPE_TO_ELEMENT10.dialogue, 'dialogue');

// 5. story-idea 结构化 7 字段
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-novel-storyidea-'));
const oldCwd = process.cwd();
process.chdir(tempRoot);
try {
    fs.mkdirSync(path.join(tempRoot, 'userdata', 'projects', '测试书', 'configs'), { recursive: true });
    const manager = new StoryIdeaManager();
    manager.baseDir = path.join(tempRoot, 'userdata', 'projects');

    const ok = manager.saveStoryIdea('测试书', '凡人逆天改命的故事', {
        novel_type: '玄幻', core_theme: '逆天改命', worldview: '灵气复苏',
        protagonist: '林凡', villain: '墨老怪', main_goal: '飞升', final_ending: '证道'
    });
    assert(ok, 'saveStoryIdea 应成功');

    const data = manager.loadStoryIdeaData('测试书');
    assert.strictEqual(data.storyIdea, '凡人逆天改命的故事');
    assert.strictEqual(data.novel_type, '玄幻');
    assert.strictEqual(data.core_theme, '逆天改命');
    assert.strictEqual(data.worldview, '灵气复苏');
    assert.strictEqual(data.protagonist, '林凡');
    assert.strictEqual(data.villain, '墨老怪');
    assert.strictEqual(data.main_goal, '飞升');
    assert.strictEqual(data.final_ending, '证道');

    // 旧调用兼容（不带 fields 不覆盖已有字段）
    const ok2 = manager.saveStoryIdea('测试书', '新的故事线');
    assert(ok2);
    const data2 = manager.loadStoryIdeaData('测试书');
    assert.strictEqual(data2.storyIdea, '新的故事线');
    assert.strictEqual(data2.novel_type, '玄幻', '不传 fields 时保留旧字段');
    assert.strictEqual(manager.loadStoryIdea('测试书'), '新的故事线', 'loadStoryIdea 返回字符串兼容');

    console.log('novel element10 tests passed');
} finally {
    process.chdir(oldCwd);
}
