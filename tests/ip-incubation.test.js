const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const IPIncubationManager = require('../src/utils/ip-incubation-manager');

(async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ip-incubation-'));
    const calls = [];
    const fakeLLM = { async callLLM(messages) { calls.push(messages); return `测试产物-${calls.length}`; } };
    const manager = new IPIncubationManager({ baseDir: tempRoot, llmManager: fakeLLM });
    const stages = IPIncubationManager.getStages();
    assert(/6[—-]12|6至12|至少6/.test(stages.find(item => item.id === 'protagonists').task), '人物孵化不能只生成2-5个角色');
    assert(/所有已命名|每个已命名/.test(stages.find(item => item.id === 'relationships').task), '人物关系必须覆盖所有已命名角色');
    const project = manager.initializeProject('机器人之心', '一个机器人来到人类世界寻找情感。');
    assert.strictEqual(project.idea, '一个机器人来到人类世界寻找情感。');
    assert(fs.existsSync(path.join(tempRoot, '机器人之心', 'ip-assets', 'manifest.json')));
    manager.saveAsset('机器人之心', 'world', '# 世界观\n测试世界');
    manager.saveAsset('机器人之心', 'characters', '# 人物档案\n主角A');
    manager.saveAsset('机器人之心', 'timeline', '# 时间线\n第一年');
    manager.saveAsset('机器人之心', 'map', '# 地图\n中心城');
    manager.saveAsset('机器人之心', 'factions', '# 势力关系\n人类联盟');
    const context = manager.buildIPContext('机器人之心');
    ['测试世界', '主角A', '第一年', '中心城', '人类联盟'].forEach(value => assert(context.includes(value)));
    const typeResult = await manager.generateStage('机器人之心', 'core-theme');
    assert.strictEqual(typeResult, '测试产物-1');
    fs.writeFileSync(path.join(tempRoot, '机器人之心', 'configs', 'story-idea.json'), JSON.stringify({
        storyIdea: '少年进入由梦境塑形的异世界，必须找回被梦魇夺走的名字。',
        drawTheme: '梦游幻想',
        suggestedCategory: 'qihuan'
    }), 'utf8');
    await manager.generateStage('机器人之心', 'world');
    const worldPrompt = calls[1].map(message => message.content).join('\n');
    assert(worldPrompt.includes('题材契约') && worldPrompt.includes('梦游幻想'), '世界观生成必须锁定作者题材，而不是滑向泛科幻模板');
    assert(worldPrompt.includes('规则→代价→冲突') || worldPrompt.includes('规则—代价—冲突'), '世界规则必须服务于剧情因果');
    assert(worldPrompt.includes('不要使用 Markdown 表格'), '设定输出必须适合当前纯文本编辑器显示');
    const longManager = new IPIncubationManager({
        baseDir: tempRoot,
        llmManager: { async callLLM() { return `# 世界观\n${'梦境规则与人物选择。'.repeat(40)}`; } }
    });
    const compactWorld = await longManager.generateStage('机器人之心', 'world');
    assert(Array.from(compactWorld).length <= 150, '每个设定模块生成结果不得超过150字');
    assert(Array.from(longManager.loadAsset('机器人之心', 'world')).length <= 150, '超过150字的设定不得写入项目资产');
    const compactOutline = await longManager.generateStage('机器人之心', 'outline', { chapters: 100 });
    assert(Array.from(compactOutline).length <= 150, '剧情大纲模块也必须返回150字内的总纲摘要');
    const outline = await manager.generateStage('机器人之心', 'outline', { chapters: 100 });
    assert(Array.from(outline).length <= 150, '剧情大纲模块也必须是150字内的总纲摘要');
    assert(Array.from(manager.loadAsset('机器人之心', 'outline')).length <= 150);
    assert.strictEqual(calls.length, 3);
    assert.throws(() => manager.initializeProject('../越界', '测试'), /名称/);
    fs.rmSync(tempRoot, { recursive: true, force: true });
    console.log('ip incubation tests passed');
})().catch(error => { console.error(error); process.exit(1); });
