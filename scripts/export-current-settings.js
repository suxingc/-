const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const appRoot = path.resolve(__dirname, '..');
const projectName = '洪荒：大反派';
const projectRoot = path.join(appRoot, 'userdata', 'projects', projectName);
const desktopRoot = 'C:\\Users\\Administrator.DESKTOP-GSHAD3B\\Desktop\\洪荒：大反派';

function readText(relativePath, fallback = '') {
    const file = path.join(projectRoot, relativePath);
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : fallback;
}

function readJson(relativePath, fallback = {}) {
    const text = readText(relativePath);
    if (!text) return fallback;
    try { return JSON.parse(text); } catch (_) { return fallback; }
}

function readAppJson(relativePath, fallback = {}) {
    const file = path.join(appRoot, relativePath);
    if (!fs.existsSync(file)) return fallback;
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}

function maskLLMConfig(config) {
    const providers = {};
    for (const [id, provider] of Object.entries(config.providers || {})) {
        providers[id] = {
            name: provider.name || id,
            type: provider.type || 'openai',
            enabled: !!provider.enabled,
            baseUrl: provider.baseUrl || '',
            model: provider.model || '',
            temperature: provider.temperature,
            maxTokens: provider.maxTokens,
            apiKeyConfigured: !!provider.apiKey,
            apiKey: '[未导出]'
        };
    }
    return { currentProvider: config.currentProvider || '', providers };
}

function chapterOverview() {
    const directory = path.join(projectRoot, 'chapters');
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory).filter(file => file.endsWith('.txt')).map(file => {
        const fullPath = path.join(directory, file);
        const content = fs.readFileSync(fullPath, 'utf8');
        return {
            file,
            characters: content.length,
            sha256: crypto.createHash('sha256').update(content).digest('hex'),
            modifiedAt: fs.statSync(fullPath).mtime.toISOString()
        };
    });
}

function allOutlines() {
    const directory = path.join(projectRoot, 'storylines');
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory).filter(file => file.endsWith('.json') && file.includes('大纲')).map(file => {
        try { return JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')); } catch (_) { return null; }
    }).filter(Boolean).sort((a, b) => Number(a.chapter || 0) - Number(b.chapter || 0));
}

const packageInfo = readAppJson('package.json');
const prompts = readJson('configs/prompts.json');
const characterState = readJson('data/chapter_001_state.json');
const worldBible = readJson('data/world_bible_00.json');
const progress = readJson('configs/progress.json');
const storyIdea = readJson('configs/story-idea.json');
const plotDevelopment = readJson('configs/剧情发展记录.json');
const defaultLLMConfig = readAppJson('src/config/llm-config.json');
const savedLLMConfig = readAppJson('userdata/config/llm-config.json');
const llmConfig = {
    currentProvider: savedLLMConfig.currentProvider || defaultLLMConfig.currentProvider,
    providers: Object.fromEntries(Object.entries(defaultLLMConfig.providers || {}).map(([key, value]) => [key, { ...value, ...(savedLLMConfig.providers?.[key] || {}) }]))
};
const voiceConfig = readAppJson('src/config/voice-config.json');
const appSettings = readAppJson('userdata/app-settings.json', { stateUpdateMode: 'semi-auto' });

const snapshot = {
    snapshotVersion: 1,
    generatedAt: new Date().toISOString(),
    security: {
        apiKeysExported: false,
        note: 'API Key 不写入快照；仅记录是否已经配置。'
    },
    software: {
        name: 'AI小说IP孵化平台',
        version: packageInfo.version || '2.4.1-api',
        mode: '本地项目 + 自备API，无登录、扫码、会员、付费和客服模块',
        currentProject: projectName,
        pages: ['首页', '创建题材', '小说设定', '章节大纲', '小说生成', '仿写小说', '续写章节', '一致性检查', '小说分镜', '本地配音', '项目进度', 'AI服务', '关于']
    },
    runtimeSettings: {
        selectedCategory: prompts.category || 'xianxia',
        selectedProject: projectName,
        stateUpdateMode: appSettings.stateUpdateMode || 'semi-auto',
        generation: {
            chapterCountPerRun: 1,
            useCharacterState: true,
            useWorldBible: true,
            usePreviousChapters: true,
            previousChapterCount: 1,
            targetWords: prompts.maxWords || 4500,
            smartPreviousCompression: true,
            consistencyCheckAfterGeneration: true,
            autoTimelineExtraction: true
        },
        storyboard: { defaultSceneCount: 6, style: '东方洪荒电影感，宏大尺度，写实国风' },
        localVoice: { rate: 1, pitch: 1, mode: 'Windows/Chromium 本地试听' }
    },
    llm: maskLLMConfig(llmConfig),
    voiceCatalog: voiceConfig,
    project: {
        name: projectName,
        prompts,
        storyIdea,
        progress,
        characterState,
        worldBible,
        forbiddenRules: readText('configs/forbidden-rules.txt'),
        timeline: readText('configs/timeline.txt'),
        writingStyleReference: readText('configs/writing-style-reference.txt'),
        plotDevelopment,
        outlines: allOutlines(),
        chapters: chapterOverview()
    }
};

const currentProvider = snapshot.llm.providers[snapshot.llm.currentProvider] || {};
const md = `# AI小说IP孵化平台当前设定快照

- 记录时间：${snapshot.generatedAt}
- 软件版本：${snapshot.software.version}
- 当前项目：${projectName}
- 数据方式：本地项目 + 自备 API
- API 密钥：未导出，仅记录配置状态

## 软件功能

${snapshot.software.pages.map(page => `- ${page}`).join('\n')}

## 当前 AI 服务

- 提供商：${currentProvider.name || snapshot.llm.currentProvider}
- 接口：${currentProvider.baseUrl || '未配置'}
- 模型：${currentProvider.model || '未配置'}
- Temperature：${currentProvider.temperature ?? '未配置'}
- Max Tokens：${currentProvider.maxTokens ?? '未配置'}
- API Key：${currentProvider.apiKeyConfigured ? '已配置（快照中已隐藏）' : '未配置'}

## 生成设置

- 状态更新：${snapshot.runtimeSettings.stateUpdateMode}
- 单次生成：1章
- 使用角色状态：是
- 使用世界设定：是
- 读取前文：是，1章
- 智能压缩前文：是
- 生成后一致性检查：是
- 项目目标：${prompts.totalChapters || 1000}章，每章${prompts.minWords || 3500}–${prompts.maxWords || 4500}字
- 文风标签：${(prompts.styleTags || []).join('、')}

## 《洪荒：大反派》核心设定

- 主角：${characterState.protagonist?.name || '罗天'}
- 当前章节：${characterState.chapter_index || 1}
- 当前境界：${characterState.cultivation_info?.current_level || characterState.protagonist?.level || '未知'}
- 当前状态：${characterState.protagonist?.status || ''}
- 规划角色：${characterState.supporting_characters?.length || 0}名
- 持有物品：${characterState.inventory?.length || 0}件
- 人物关系：${characterState.relationships?.length || 0}条
- 出场记录：${characterState.appearance_tracking?.records?.length || 0}条
- 世界层级：${worldBible.world_structure?.levels?.length || 0}层
- 修炼境界：${worldBible.power_system?.levels?.length || 0}级
- 禁区规则：${snapshot.project.forbiddenRules.trim().split(/\r?\n/).filter(Boolean).length}条
- 已有大纲：${snapshot.project.outlines.filter(item => Object.keys(item || {}).length).length}章
- 已有正文：${snapshot.project.chapters.length}章

## 文件说明

完整人物、修炼、物品、关系、角色列表、出场追踪、世界设定、禁区、时间线、文风样本、大纲和剧情发展记录均保存在同名 JSON 快照中。正文不重复嵌入，只记录文件名、字数和 SHA-256 校验值。
`;

for (const directory of [path.join(projectRoot, 'snapshots'), desktopRoot]) {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, '软件当前设定快照_最新.json'), JSON.stringify(snapshot, null, 2), 'utf8');
    fs.writeFileSync(path.join(directory, '软件当前设定快照_最新.md'), md, 'utf8');
}

console.log(JSON.stringify({
    project: projectName,
    version: snapshot.software.version,
    provider: currentProvider.name || snapshot.llm.currentProvider,
    apiKeyExported: false,
    projectSnapshot: path.join(projectRoot, 'snapshots', '软件当前设定快照_最新.json'),
    desktopSnapshot: path.join(desktopRoot, '软件当前设定快照_最新.json')
}, null, 2));
