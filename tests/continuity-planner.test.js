const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ContinuityPlanner = require('../src/utils/continuity-planner');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'continuity-planner-'));
try {
    const manager = new ContinuityPlanner(root);
    const data = manager.createDefault('测试小说');
    data.characters.push({ name: '莱卡', role: '主角', identity: 'IT运维', personality: '理性、行动力强', clothing: '黑色卫衣', items: '工作手机', location: '出租屋', goal: '完成本地AI部署', emotion: '兴奋', currentState: '健康' });
    data.locations.push({ name: '出租屋', type: '住所', environment: '电脑设备很多', currentState: '深夜安静' });
    data.scenes.push({ name: '模型预言天气', time: '2026年3月19日', location: '出租屋', participants: '莱卡', eventProgress: '模型准确预报彩虹' });
    data.relationships.push({ from: '莱卡', to: '螃蟹', type: '协作伙伴', status: '信任增加', chapter: 2 });
    data.items.push({ name: '智能工作台', owner: '莱卡', location: '出租屋', status: '组装中', chapter: 2 });
    data.factions.push({ name: '物流公司', leader: '经理', members: '莱卡', goal: '批量运维', currentState: '设备迁移中' });
    data.story.progress = '本地模型部署成功';
    data.story.emotionalLines = '莱卡对AI从期待变为惊喜';
    manager.save('测试小说', data);

    const loaded = manager.load('测试小说');
    assert.strictEqual(loaded.characters[0].clothing, '黑色卫衣');
    assert.strictEqual(loaded.locations.length, 1);
    assert.strictEqual(loaded.relationships.length, 1);
    assert.strictEqual(loaded.items[0].owner, '莱卡');
    assert.strictEqual(loaded.factions[0].name, '物流公司');

    const prompt = manager.buildPromptContext('测试小说');
    for (const expected of ['人物一致性档案', '服饰：黑色卫衣', '地点档案', '场景进度', '故事连续性总账', '协作伙伴', '智能工作台', '物流公司']) {
        assert(prompt.includes(expected), `连续性提示词缺少：${expected}`);
    }
    const summary = manager.summary('测试小说');
    assert.strictEqual(summary.characters, 1);
    assert.strictEqual(summary.relationships, 1);
    assert.strictEqual(summary.items, 1);
    assert.strictEqual(summary.factions, 1);

    const legacyProject = '旧章节项目';
    const configDir = path.join(root, legacyProject, 'configs');
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, 'chapter-settings.json'), JSON.stringify({ chapters: {
        1: { chapter: 1, time: '深夜', location: '京城', characters: ['皇子', '公主'], summary: '皇子与公主在京城相遇。' }
    } }), 'utf8');
    fs.writeFileSync(path.join(configDir, 'character-relations.json'), JSON.stringify({ chapters: { 1: '皇子与公主由陌生转为暂时合作。' } }), 'utf8');
    fs.writeFileSync(path.join(configDir, 'storyline.json'), JSON.stringify({ chapters: { 1: '两人在追捕中被迫联手。' } }), 'utf8');
    const rebuilt = manager.syncFromChapterArchives(legacyProject);
    assert.strictEqual(rebuilt.characters.length, 2, '旧章节档案应自动补录出场人物');
    assert.strictEqual(rebuilt.locations.length, 1, '旧章节档案应自动补录地点');
    assert.strictEqual(rebuilt.scenes.length, 1, '旧章节档案应自动补录章节场景');
    assert.strictEqual(rebuilt.relationships.length, 1, '旧章节人物关系应进入动态总账');
    assert.strictEqual(rebuilt.story.currentChapter, 2, '旧章节应推进当前章节');
    assert(rebuilt.story.progress.includes('两人在追捕中被迫联手'), '故事进度应从故事线档案回填');
    console.log('continuity planner tests passed');
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}
