const fs = require('fs');
const path = require('path');
const LLMManager = require('./llm-manager');

const MAX_STAGE_CONTENT_LENGTH = 150;

function limitStageContent(value, maxLength = MAX_STAGE_CONTENT_LENGTH) {
    const text = String(value || '')
        .replace(/^```(?:markdown|text)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
    const characters = Array.from(text);
    if (characters.length <= maxLength) return text;
    const window = characters.slice(0, maxLength).join('');
    const floor = Math.floor(maxLength * 0.6);
    const endings = [...window.matchAll(/[。！？；\n]/g)].map(match => match.index + 1).filter(index => index >= floor);
    return endings.length ? window.slice(0, endings[endings.length - 1]).trim() : window.trim();
}

const STAGES = [
    { id: 'core-theme', label: '小说主题', file: '01-小说主题.md', role: '网文主题策划师', task: '确定核心主题与立意、情绪基调、一句话卖点与目标读者共鸣点。不套用空泛模板。' },
    { id: 'world', label: '世界观', file: '02-世界观设定.md', role: '世界观架构师', task: '建立时代背景、空间层级、社会规则、资源、文化、技术或超凡规律、关键地点和不可违反的世界规则，并明确哪些是已确认事实。' },
    { id: 'protagonists', label: '主角团', file: '03-主角团设定.md', role: '角色设计师', task: '以抽卡人物为不可替换的核心，扩展出6—12名有明确剧情功能的人物：主角、核心伙伴、导师或长辈、亲属、盟友、势力代表及阶段性关键配角。不要只复述抽卡的三个人。每人必须有姓名、剧情定位、身份、外貌锚点、性格、欲望、恐惧、缺陷、秘密、能力边界、登场阶段和成长路线；主角写明人物弧光。' },
    { id: 'villains', label: '反派', file: '04-反派设定.md', role: '反派设计专家', task: '在主角团之外设计2—5名主要反派、次要反派或对立势力代表：姓名、目标、动机、行动逻辑、能力、与具体人物的矛盾点、压迫感来源、登场阶段和失败条件，避免降智，并确保不是无名工具人。' },
    { id: 'storyline', label: '故事线', file: '05-故事线.md', role: '剧情总编剧', task: '规划主线剧情（分阶段）、支线剧情、主要冲突推进与各阶段目标，保证因果连贯、升级合理。' },
    { id: 'hooks', label: '钩子', file: '06-钩子设计.md', role: '悬念设计专家', task: '设计开篇钩子与各阶段章节钩子：悬念、疑问、威胁、期待，保证读者持续追读。' },
    { id: 'foreshadowing', label: '伏笔', file: '07-伏笔规划.md', role: '伏笔管理师', task: '规划伏笔：每条伏笔的内容、埋设阶段、预计回收阶段与回收方式，登记清楚避免遗漏。' },
    { id: 'satisfaction', label: '爽点', file: '08-爽点规划.md', role: '爽点编排师', task: '规划爽点分布：打脸、升级、收获、装逼、守护等爽点类型与节奏，避免滥用和审美疲劳。' },
    { id: 'relationships', label: '人物关系', file: '09-人物关系图.md', role: '人物关系与冲突架构师', task: '读取主角团与反派模块，覆盖所有已命名人物，输出人物关系清单与 Mermaid graph TD 关系图。每个已命名人物至少连接一条有效关系，标清亲属、盟友、师徒、利益、情感、敌对、隐瞒等关系、初始状态、变化条件和影响的故事阶段；禁止出现孤立人物。' },
    { id: 'outline', label: '剧情大纲', file: '10-剧情大纲.md', role: '长篇剧情总编剧', task: '按指定章节数规划连续剧情大纲。每章包含章节名、核心事件、人物推进、承接关系和章末状态；不要求每章冲突或挖坑，伏笔必须登记回收位置。' }
];

const MANAGEMENT_ASSETS = [
    { id: 'characters', label: '人物档案', file: '人物档案.md' },
    { id: 'world-archive', label: '世界观档案', file: '世界观档案.md' },
    { id: 'timeline', label: '时间线', file: '时间线.md' },
    { id: 'map', label: '地图', file: '地图.md' },
    { id: 'factions', label: '势力关系', file: '势力关系.md' }
];

const CATEGORY_LABELS = {
    xuanhuan: '东方玄幻', xianxia: '仙侠修真', qihuan: '奇幻幻想', kehuan: '科幻',
    dushi: '都市', yanqing: '言情', lishi: '历史', wuxia: '武侠', xuanyi: '悬疑',
    lingyi: '灵异', youxi: '游戏', junshi: '军事', tiyu: '体育', erciyuan: '二次元',
    tongren: '同人', xianshi: '现实题材'
};

const GENERATION_CONTRACT = `【生成总则】
1. 事实优先级：作者一句话创意与灵感抽卡 > 作者人工修改的已确认资产 > 已生成资产 > 类型常识。低优先级内容不得覆盖高优先级事实。
2. 严守题材契约。不得因为模型熟悉某种模板，就擅自加入创意中没有依据的赛博城市、星际文明、系统面板、修仙境界、豪门、学院或末日等元素。
3. 新增每个设定前都要能回答“它如何直接服务主角目标、核心冲突或人物选择”；答不出来就不要添加。
4. 用具体名词、明确因果、可验证的限制和代价替代宏大空话。禁止堆砌互不相干的酷炫概念，禁止同义反复。
5. 整个模块（包含标题、标点和 Markdown 符号）不得超过150个字符，只保留作者真正需要控制剧情的核心约束。
6. 只输出可供后续写作使用的中文 Markdown；使用标题和项目列表，不要使用 Markdown 表格，不要写生成过程、免责声明或客套话。`;

const STAGE_GUIDES = {
    'core-theme': `先提炼题材、主角困境、核心欲望、核心代价和主题问题，再给出一句话卖点。主题必须能通过人物选择和后果在剧情中被证明，不写“爱与成长”等无法落地的口号。输出：题材定位、故事承诺、主题命题、反命题、情绪基调、目标读者、一句话卖点、三条不可偏离的创作边界。`,
    world: `世界观必须围绕故事而建，不做百科全书。按“规则→代价→冲突→可发生的具体场景”设计 3—6 条核心规则；每条规则都写适用范围、限制、违反后果以及它如何迫使人物作出选择。输出：时代与空间、日常生活基线、核心规则、社会与权力结构、资源流动、关键地点、历史伤口、公开常识与隐藏真相、绝对禁区、与主线的接口。若创意属于梦境/幻想，优先定义梦境如何进入、改变、伤害与退出，禁止无依据改写成泛科幻双世界。`,
    protagonists: `人物不是属性清单。每名角色都要有可行动的外在目标、不能承认的内在需求、真实缺陷、错误信念、秘密、能力边界、会付出的代价、独特说话或行为习惯，以及“初始状态→关键选择→最终变化”的人物弧。所有新增人物必须承担不可替代的剧情功能，并与至少一名核心人物形成有变化条件的关系。`,
    villains: `反派必须认为自己有道理。为每名对手写明目标、正当化逻辑、资源、行动策略、红线、盲点、对主角的镜像关系、升级路径与可被击败的结构性条件。不得用纯恶、降智或临时犯错推动剧情。`,
    storyline: `以因果链而不是事件清单规划剧情。每阶段写：人物当前目标→阻力与选择→不可逆后果→人物/世界状态变化→下一阶段为何必然发生。每条支线必须与主线或人物弧在明确节点交汇；删除只增加热闹、不改变状态的支线。`,
    hooks: `钩子来自信息差、未完成行动、迫近后果或两难选择，不靠凭空出现的新敌人。分别设计开篇承诺、阶段钩子和必要的章节级悬念；写明读者已知、角色已知、暂缓揭示的信息及兑现节点。允许平稳收束，不强制每章挖坑。`,
    foreshadowing: `建立伏笔账本。每条写埋设内容、表层解释、真实含义、知情者、埋设节点、至少一次自然推进、回收节点、回收方式和对人物选择的影响。没有回收价值的装饰细节不登记，禁止为神秘而神秘。`,
    satisfaction: `爽点必须由前置压抑、能力或选择积累和清晰代价共同挣得。每条写期待建立、兑现动作、见证者反应、状态变化、代价与冷却期；类型要服务本书人物目标，禁止机械循环打脸升级。`,
    relationships: `关系是会变化的双向力量。每条写双方诉求、权力不对称、公开关系、真实关系、隐瞒信息、触发变化的事件及变化后的剧情影响。Mermaid 图之外必须先给可读关系清单。`,
    outline: `大纲必须同时推进主线、人物弧和世界状态。每章至少造成一项可记录的状态变化；相邻章节有明确承接，远期事件不得提前发生。阶段结束时检查人物覆盖、伏笔闭环、情绪曲线和题材一致性。`
};

class IPIncubationManager {
    constructor(options = {}) {
        this.baseDir = options.baseDir || path.join(process.cwd(), 'userdata', 'projects');
        this.llmManager = options.llmManager || new LLMManager();
        fs.mkdirSync(this.baseDir, { recursive: true });
    }

    static getStages() { return STAGES.map(stage => ({ ...stage })); }
    static getManagementAssets() { return MANAGEMENT_ASSETS.map(asset => ({ ...asset })); }

    safeProjectName(projectName) {
        const name = String(projectName || '').trim();
        if (!name || name === '.' || name === '..' || /[<>:"/\\|?*\x00-\x1f]/.test(name)) {
            throw new Error('项目名称无效，请勿使用路径符号或特殊字符');
        }
        return name.slice(0, 80);
    }

    projectDir(projectName) { return path.join(this.baseDir, this.safeProjectName(projectName)); }
    assetDir(projectName) { return path.join(this.projectDir(projectName), 'ip-assets'); }
    manifestPath(projectName) { return path.join(this.assetDir(projectName), 'manifest.json'); }

    initializeProject(projectName, idea) {
        const name = this.safeProjectName(projectName);
        const projectDir = this.projectDir(name);
        ['configs', 'data', 'chapters', 'storylines', 'ip-assets', 'storyboards', 'scripts', 'asset-library'].forEach(dir => {
            fs.mkdirSync(path.join(projectDir, dir), { recursive: true });
        });
        const current = this.loadManifest(name);
        const manifest = {
            version: 1,
            projectName: name,
            idea: String(idea ?? current.idea ?? '').trim(),
            createdAt: current.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            assets: current.assets || {}
        };
        fs.writeFileSync(this.manifestPath(name), JSON.stringify(manifest, null, 2), 'utf8');
        return manifest;
    }

    loadManifest(projectName) {
        const file = this.manifestPath(projectName);
        if (!fs.existsSync(file)) return { projectName: this.safeProjectName(projectName), idea: '', assets: {} };
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
        catch (_) { return { projectName: this.safeProjectName(projectName), idea: '', assets: {} }; }
    }

    loadIdeaMetadata(projectName) {
        try {
            const file = path.join(this.projectDir(projectName), 'configs', 'story-idea.json');
            return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
        } catch (_) { return {}; }
    }

    buildCreativeContract(projectName) {
        const manifest = this.loadManifest(projectName);
        const idea = this.loadIdeaMetadata(projectName);
        const draw = idea.drawSelection || {};
        const drawTheme = String(idea.drawTheme || draw.theme?.name || '').trim();
        const category = String(idea.suggestedCategory || '').trim();
        const premise = String(idea.storyIdea || manifest.idea || '').trim();
        const anchors = [draw.hero?.name, draw.heroine?.name, draw.support?.name, draw.location?.name, draw.goal?.name, draw.obstacle?.name]
            .map(value => String(value || '').trim()).filter(Boolean);
        return `【题材契约｜最高优先级】\n题材：${drawTheme || CATEGORY_LABELS[category] || '以作者创意为准'}${category ? `（${CATEGORY_LABELS[category] || category}）` : ''}\n核心创意：${premise || '未填写'}\n不可替换锚点：${anchors.length ? anchors.join('、') : '作者创意中已明确的人物、地点与目标'}\n任何新增内容必须能从以上创意直接推导；无法推导时宁可留白，不得套用其他题材模板。`;
    }

    assetDefinition(assetId) {
        return STAGES.find(item => item.id === assetId) || MANAGEMENT_ASSETS.find(item => item.id === assetId);
    }

    assetPath(projectName, assetId) {
        const definition = this.assetDefinition(assetId);
        if (!definition) throw new Error(`未知IP资产：${assetId}`);
        return path.join(this.assetDir(projectName), definition.file);
    }

    loadAsset(projectName, assetId) {
        const file = this.assetPath(projectName, assetId);
        return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
    }

    saveAsset(projectName, assetId, content) {
        const name = this.safeProjectName(projectName);
        if (!fs.existsSync(this.manifestPath(name))) this.initializeProject(name, '');
        const file = this.assetPath(name, assetId);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const savedContent = STAGES.some(stage => stage.id === assetId)
            ? limitStageContent(content)
            : String(content || '').trim();
        fs.writeFileSync(file, savedContent, 'utf8');
        const manifest = this.loadManifest(name);
        manifest.assets = manifest.assets || {};
        manifest.assets[assetId] = { file: path.basename(file), updatedAt: new Date().toISOString() };
        manifest.updatedAt = new Date().toISOString();
        fs.writeFileSync(this.manifestPath(name), JSON.stringify(manifest, null, 2), 'utf8');
        return file;
    }

    listAssets(projectName) {
        const ids = [...new Set([...STAGES.map(x => x.id), ...MANAGEMENT_ASSETS.map(x => x.id)])];
        return ids.map(id => {
            const definition = this.assetDefinition(id);
            const content = this.loadAsset(projectName, id);
            return { id, label: definition.label, exists: Boolean(content), characters: content.length };
        });
    }

    buildIPContext(projectName) {
        const manifest = this.loadManifest(projectName);
        const sections = [this.buildCreativeContract(projectName), `【一句话创意】\n${manifest.idea || '未填写'}`];
        try {
            const ideaFile = path.join(this.projectDir(projectName), 'configs', 'story-idea.json');
            const idea = fs.existsSync(ideaFile) ? JSON.parse(fs.readFileSync(ideaFile, 'utf8')) : {};
            if (idea.drawSelection) sections.push(`【灵感抽卡原始事实｜人物、地点、主题不得替换】\n${JSON.stringify(idea.drawSelection, null, 2)}`);
        } catch (_) { /* 旧项目没有抽卡明细时继续使用一句话创意 */ }
        const ids = [...new Set([...STAGES.map(x => x.id), ...MANAGEMENT_ASSETS.map(x => x.id)])];
        ids.forEach(id => {
            const content = this.loadAsset(projectName, id);
            if (content) sections.push(`【${this.assetDefinition(id).label}｜已确认IP资产】\n${content}`);
        });
        const full = sections.join('\n\n');
        return full.length <= 90000 ? full : `${full.slice(0, 30000)}\n\n【中段资产已压缩】\n\n${full.slice(-55000)}`;
    }

    async generateStage(projectName, stageId, options = {}) {
        const stage = STAGES.find(item => item.id === stageId);
        if (!stage) throw new Error(`未知孵化阶段：${stageId}`);
        const manifest = this.loadManifest(projectName);
        if (!manifest.idea) throw new Error('请先输入并保存一句话创意');
        if (stageId === 'outline') return this.generateOutlineN(projectName, stage, options);

        const context = this.buildIPContext(projectName);
        let taskHint = stage.task;
        if (stageId === 'outline') {
            const chapters = Number(options.chapters) || 100;
            taskHint = `${stage.task}\n共规划 ${chapters} 章。`;
        }
        let specialistPrompt = '';
        if (stageId === 'core-theme') {
            try {
                specialistPrompt = fs.readFileSync(path.join(__dirname, '..', 'prompts', 'brainstorm-planner-v2.md'), 'utf8').trim();
            } catch (_) { /* 内置提示词缺失时仍可使用原流程 */ }
        }
        const response = await this.llmManager.callLLM([
            { role: 'system', content: `${specialistPrompt ? `${specialistPrompt}\n\n` : ''}你是${stage.role}，属于AI小说IP孵化平台的专业智能体。你的结论将进入长期IP数据库。\n\n${GENERATION_CONTRACT}\n\n【本模块方法】\n${STAGE_GUIDES[stageId] || stage.task}` },
            { role: 'user', content: `${context}\n\n【本次任务】\n${taskHint}\n\n如已有同类资产，请在保持已确认事实的基础上补全，不要另起一套互相冲突的设定。` }
        ], { temperature: options.temperature ?? 0.55, maxTokens: options.maxTokens || 8192, signal: options.signal });
        const content = limitStageContent(response);
        this.saveAsset(projectName, stageId, content);
        return content;
    }

    async generateOutlineN(projectName, stage, options = {}) {
        const total = Math.max(10, Math.min(1000, Number(options.chapters) || 100));
        options.onProgress?.({ current: 1, total: 1, start: 1, end: total });
        const response = await this.llmManager.callLLM([
            { role: 'system', content: `你是${stage.role}。把一个IP压缩为可供作者把控方向的${total}章总纲。必须覆盖开局目标、中段转折、终局选择和主角最终状态，只写因果主干；整个回答不得超过150个字符。` },
            { role: 'user', content: `${this.buildIPContext(projectName)}\n\n请输出【${total}章剧情总纲摘要】。不要逐章罗列，不要表格，不得超过150字。` }
        ], { temperature: options.temperature ?? 0.5, maxTokens: Math.min(options.maxTokens || 600, 600), signal: options.signal });
        const content = limitStageContent(response);
        this.saveAsset(projectName, 'outline', content);
        return content;
    }

    listProjects() {
        if (!fs.existsSync(this.baseDir)) return [];
        return fs.readdirSync(this.baseDir).filter(n => {
            const p = path.join(this.baseDir, n);
            return fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'ip-assets'));
        });
    }
}

module.exports = IPIncubationManager;
