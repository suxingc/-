const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ProjectContextManager = require('../src/utils/project-context-manager');
const IPIncubationManager = require('../src/utils/ip-incubation-manager');
const ContinuityPlanner = require('../src/utils/continuity-planner');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-context-'));
try {
    const project = '统一上下文测试';
    const ip = new IPIncubationManager({ baseDir: root, llmManager: { callLLM: async () => '' } });
    ip.initializeProject(project, '一个物流运维员获得AI助手。');
    ip.saveAsset(project, 'core-theme', '# 小说主题\n\n核心主题：普通人通过技术获得选择生活的自由。');

    const dataDir = path.join(root, project, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'chapter_001_state.json'), JSON.stringify({ protagonist: { name: '莱卡', personality: '理性' } }), 'utf8');
    fs.writeFileSync(path.join(dataDir, 'chapter_002_state.json'), JSON.stringify({ protagonist: { name: '莱卡', personality: '果断' } }), 'utf8');
    fs.writeFileSync(path.join(dataDir, 'world_bible_01.json'), JSON.stringify({ city: '如皋' }), 'utf8');

    const continuity = new ContinuityPlanner(root);
    const planner = continuity.createDefault(project);
    planner.characters.push({ name: '莱卡', role: '主角', clothing: '黑色卫衣', relationships: '与AI互相信任' });
    planner.story.progress = '本地模型部署完成';
    continuity.save(project, planner);

    const manager = new ProjectContextManager(root);
    assert.strictEqual(manager.resolveTheme(project), '普通人通过技术获得选择生活的自由。');
    assert.strictEqual(manager.loadLatestCharacterState(project).protagonist.personality, '果断');
    assert.strictEqual(manager.loadLatestWorldBible(project).city, '如皋');

    manager.syncTheme(project, '技术让普通人拥有主动权');
    assert.strictEqual(manager.loadNovelSettings(project).theme, '技术让普通人拥有主动权');
    assert.strictEqual(manager.loadStoryIdea(project).core_theme, '技术让普通人拥有主动权');
    assert.strictEqual(manager.promptManager.loadPrompts(project).theme, '技术让普通人拥有主动权');

    const context = manager.buildPromptContext(project);
    ['技术让普通人拥有主动权', '果断', '如皋', '黑色卫衣', '本地模型部署完成'].forEach(value => assert(context.includes(value), `上下文缺少：${value}`));
    manager.syncContinuityToStoryBible(project);
    assert.strictEqual(manager.storyBible.loadCharacters(project)[0].name, '莱卡');
    assert(manager.storyBible.load(project, 'plot').progress.includes('部署完成'));
    console.log('project context tests passed');
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}
