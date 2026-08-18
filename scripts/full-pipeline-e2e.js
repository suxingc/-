const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const diagnosticsDir = path.join(root, 'diagnostics', 'full-pipeline-e2e');
const profile = path.join(diagnosticsDir, 'profile');
const screenshot = path.join(diagnosticsDir, 'final-review.png');
const reportFile = path.join(diagnosticsDir, 'report.json');
const sourceLibrary = path.join(
    process.env.APPDATA || '',
    'ai-novel-writer-api',
    'workspace',
    'userdata',
    'rewrite-library'
);
const sourceBook = '《凡人修仙传》（校对版全本+番外）作者：忘语';
const port = 9342;
const projectName = `全流程验收_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
const idea = '失忆的气象算法工程师在漂浮城市醒来，发现自己能听见旧机器的梦。她必须在暴风季前修复城市核心，同时查清导师失踪与天气被人为操控的真相。';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function assert(condition, message) {
    if (!condition) throw new Error(`断言失败：${message}`);
}

async function targetInfo() {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        try {
            const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
            const target = targets.find(item => item.type === 'page' && item.url.includes('index.html'));
            if (target) return target;
        } catch (_) { /* Electron is still starting */ }
        await delay(50);
    }
    throw new Error('未找到 Electron 主页面');
}

async function run() {
    fs.rmSync(diagnosticsDir, { recursive: true, force: true });
    fs.mkdirSync(diagnosticsDir, { recursive: true });
    const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`], {
        cwd: root,
        stdio: 'ignore',
        windowsHide: true
    });
    let socket;
    const checks = [];
    const addCheck = (name, details = '') => checks.push({ name, ok: true, details });
    try {
        const target = await targetInfo();
        socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve, { once: true });
            socket.addEventListener('error', reject, { once: true });
        });
        let nextId = 0;
        const pending = new Map();
        socket.addEventListener('message', event => {
            const message = JSON.parse(event.data);
            const request = pending.get(message.id);
            if (!request) return;
            pending.delete(message.id);
            if (message.error) request.reject(new Error(message.error.message));
            else request.resolve(message.result);
        });
        const command = (method, params = {}) => new Promise((resolve, reject) => {
            const id = ++nextId;
            pending.set(id, { resolve, reject });
            socket.send(JSON.stringify({ id, method, params }));
        });
        const evaluate = async expression => {
            const response = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
            return response.result.value;
        };
        const waitFor = async (expression, message, timeout = 20000) => {
            const started = Date.now();
            let last;
            while (Date.now() - started < timeout) {
                last = await evaluate(expression);
                if (last) return last;
                await delay(40);
            }
            throw new Error(`${message}（最后状态：${JSON.stringify(last)}）`);
        };
        const click = id => evaluate(`document.getElementById(${JSON.stringify(id)})?.click(); true`);
        const setValue = (id, value, event = 'input') => evaluate(`(() => {
            const node = document.getElementById(${JSON.stringify(id)});
            if (!node) throw new Error('缺少控件：${id}');
            node.value = ${JSON.stringify(value)};
            node.dispatchEvent(new Event(${JSON.stringify(event)}, { bubbles: true }));
            return node.value;
        })()`);

        await command('Runtime.enable');
        await command('Page.enable');
        await waitFor("typeof window.navigateToPage === 'function'", '应用初始化超时');

        const workspace = await evaluate('process.cwd()');
        assert(workspace.toLowerCase().includes('full-pipeline-e2e'), `测试工作区未隔离：${workspace}`);

        await evaluate(String.raw`(() => {
            window.Modal.alert = async () => true;
            window.Modal.confirm = async () => true;
            const LLMManager = require('../utils/llm-manager');
            const proseParagraphs = [
                '清晨的云港尚未亮透，旧式风塔就在雾里发出低沉蜂鸣。林澈把手掌贴上冰冷外壳，杂乱的机械噪声忽然汇成一句清晰的求救。',
                '她没有立刻声张，只让维修员阿岚切断外部记录。两人沿检修梯下到核心层，发现本该封闭的气象回路昨夜被人重新启动。',
                '控制室里留着导师惯用的蓝色记号，却又多出一串陌生坐标。林澈意识到失踪并非意外，而暴风季正在替某个人掩盖行动。',
                '警报突然亮起，城外云墙提前推进。阿岚要求撤离，林澈却把备用算法接入旧机器，让整座风塔第一次主动回应她。',
                '短暂的静默后，风向被扳回安全区。屏幕最下方弹出导师留下的延迟信息：不要相信中央天气表。林澈抬头，决定顺着坐标查下去。'
            ];
            const prose = Array.from({ length: 5 }, (_, round) => proseParagraphs.map((p, index) => p + (round ? ' 她把第' + (round + 1) + '组异常参数记进离线终端，证据逐渐指向城市上层。' : '')).join('\n\n')).join('\n\n');
            const structuredPrompt = (title, kind) => '【角色】你是长篇小说章节编剧。\n【背景】当前任务为“' + title + '”，类型为' + kind + '。\n【任务】依据作者事实扩写本条子剧情。\n【写作方法】用场景、行动、对话和人物反应推进。\n【规则与限制】保持人物、时间、地点、物品与因果一致；不复用参考小说专有内容。\n【输出格式】只输出可并入章节大纲的剧情材料。\n【工作流程】核对上下文—展开动作—补足衔接—复查设定。';
            globalThis.__fullPipelineCalls = [];
            LLMManager.prototype.callLLM = async function (messages) {
                const joined = (messages || []).map(item => String(item.content || '')).join('\n');
                globalThis.__fullPipelineCalls.push(joined.slice(0, 240));
                if (joined.includes('promptTitle') && joined.includes('sourceQuote') && joined.includes('chapterTitle')) {
                    const marker = joined.lastIndexOf('章节正文');
                    const source = marker >= 0 ? joined.slice(marker).replace(/^.*?\n/, '').trim() : joined;
                    const quotes = [source.slice(0, 16), source.slice(22, 38), source.slice(45, 61)].map((value, index) => value || ('原文证据片段' + index));
                    const steps = [
                        ['环境进入与异象建立', '场景环境'],
                        ['人物行动与关系推进', '人物关系'],
                        ['悬念信息与章节收束', '悬念钩子']
                    ].map((item, index) => ({
                        title: item[0], purpose: '推动第' + (index + 1) + '段剧情发生实际变化', method: '通过动作、对话与可验证细节推进',
                        example: '用一个具体动作承载变化', sourceQuote: quotes[index], tags: [item[1], '节奏'],
                        draftInstruction: '迁移抽象写法，不复制人名地名与原句', promptTitle: item[0], promptType: item[1],
                        promptText: structuredPrompt(item[0], item[1])
                    }));
                    return JSON.stringify({ chapterTitle: '参考章节', summary: '三段式推进', conclusion: '写法可迁移但专有内容不可复制', steps });
                }
                if (joined.includes('"modules"') && joined.includes('plotPromptText')) {
                    return JSON.stringify({ modules: [
                        { type: 'world', category: '场景环境', title: '风塔异常', content: '林澈在云港风塔听见旧机器求救，确认暴风提前。', targetWords: 300, plotPromptText: structuredPrompt('风塔异常', '场景环境') },
                        { type: 'character', category: '人物关系', title: '秘密协作', content: '林澈说服维修员阿岚隐瞒发现，两人形成脆弱合作。', targetWords: 300, plotPromptText: structuredPrompt('秘密协作', '人物关系') },
                        { type: 'climax', category: '冲突升级', title: '抢修核心', content: '云墙逼近，二人在撤离与抢修之间产生冲突，最终重启旧算法。', targetWords: 300, plotPromptText: structuredPrompt('抢修核心', '冲突升级') },
                        { type: 'foreshadow', category: '悬念钩子', title: '导师留言', content: '城市暂时脱险，导师的延迟信息指向中央天气表。', targetWords: 300, plotPromptText: structuredPrompt('导师留言', '悬念钩子') }
                    ] });
                }
                if (joined.includes('"modules"') && joined.includes('"index"') && joined.includes('targetWords')) {
                    return JSON.stringify({ modules: [1, 2, 3, 4].map(index => ({ index, targetWords: 300, reason: '按剧情重要性平均分配后再人工调整' })) });
                }
                if (joined.includes('scores') && joined.includes('verdict') && joined.includes('issues')) {
                    return JSON.stringify({ scores: { compliance: 96, readability: 91, originality: 94, naturalness: 88 }, verdict: 'APPROVE', issues: [{ code: 'STYLE-1', dimension: 'aigc-style', severity: 'low', message: '一处解释稍直白', excerpt: '她意识到失踪并非意外', suggestion: '改为通过动作和证据呈现' }], summary: '逻辑完整，可人工终审', metrics: {}, timeline: [{ order: 1, type: '发现', title: '风塔异响', content: '主角发现天气异常', excerpt: '旧式风塔', intensity: 2 }, { order: 2, type: '冲突', title: '核心抢修', content: '暴风逼近并完成抢修', excerpt: '警报突然亮起', intensity: 4 }] });
                }
                if (joined.includes('continuityUpdates') && joined.includes('foreshadowings')) {
                    return JSON.stringify({ summary: '林澈与阿岚修复风塔并获得导师线索', time: '暴风季前清晨', location: '云港风塔', characters: ['林澈', '阿岚'], storyline: '发现异常—秘密合作—抢修核心—获得留言', characterRelations: '林澈与阿岚建立初步信任', characterPlots: '林澈开始追查导师失踪', openThreads: '中央天气表被谁控制', nextDirection: '调查中央气象塔', nextChapterSeed: '两人潜入中央气象塔寻找原始天气记录', continuityUpdates: { characters: [{ name: '林澈', role: '主角', location: '云港风塔', currentState: '确认导师失踪另有原因', chapterChange: '获得中央天气表线索' }, { name: '阿岚', role: '配角', location: '云港风塔', currentState: '决定协助林澈', chapterChange: '建立初步信任' }], locations: [{ name: '云港风塔', type: '气象设施', currentState: '暂时恢复运行' }], scenes: [], relationships: [{ from: '林澈', to: '阿岚', type: '合作', status: '初步信任', change: '共同完成抢修', chapter: 1 }], items: [], factions: [], story: { currentTime: '暴风季前清晨', progress: '发现天气操控线索', completedEvents: ['修复风塔'], openThreads: ['中央天气表异常'], nextGoals: ['调查中央气象塔'] } }, foreshadowings: [{ title: '导师留言', status: '新增', description: '不要相信中央天气表' }] });
                }
                if (joined.includes('只修改') && joined.includes('前后文')) return '她没有急着下结论，只把那串异常坐标抄进离线终端，又回头核对导师留下的蓝色记号。';
                if (joined.includes('章节大纲') && (joined.includes('融合') || joined.includes('串联'))) return '一、云港风塔出现异常，林澈听见旧机器求救。\n二、林澈与阿岚秘密检查核心回路，发现人为启动痕迹。\n三、暴风提前逼近，两人发生撤离与抢修冲突。\n四、旧算法重启，城市脱险，导师留言指向中央天气表。';
                if (joined.includes('完整章节正文') || joined.includes('只输出小说正文') || joined.includes('生成章节') || joined.includes('小说正文长度校准编辑')) return prose;
                if (joined.includes('剧情种子')) return '暴风季前的清晨，失忆工程师林澈在云港风塔听见旧机器发出求救。她与维修员阿岚秘密检查，发现核心回路被人为启动，导师留下的蓝色标记指向一串陌生坐标。云墙突然提前逼近，阿岚主张撤离，林澈坚持接入旧算法抢修。两人在冲突中完成配合，使城市暂时脱险。风塔恢复后弹出导师的延迟留言：不要相信中央天气表。林澈决定隐瞒发现，与阿岚前往中央气象塔追查真相。';
                if (joined.includes('检查') && joined.includes('伏笔')) return '未发现明显问题。四条子剧情因果连续，人物目标、时间地点和导师留言均保持一致。';
                if (joined.includes('提示词优化专家')) return structuredPrompt('当前子剧情', '剧情推进');
                if (joined.includes('小说主题')) return '在被算法控制的天空下，人如何守住真实记忆与选择。';
                if (joined.includes('世界观')) return '【世界规则】漂浮城市依赖气象核心维持航线。\n【地点】云港风塔、中央气象塔。\n【时间】暴风季前。';
                if (joined.includes('主角')) return '【主角】林澈，失忆的气象算法工程师，克制、谨慎、对机器异常敏锐。\n【配角】阿岚，风塔维修员，务实但重情。';
                if (joined.includes('人物关系')) return '林澈与阿岚从互相戒备转为临时合作；失踪导师通过线索继续影响主角。';
                return '【测试模型生成】围绕林澈、云港风塔、暴风季和导师失踪展开；保持世界规则、人物身份、时间地点与因果一致，并为下一阶段保留可执行线索。';
            };
            return true;
        })()`);
        addCheck('隔离测试环境', workspace);

        await evaluate(`(() => {
            const fs = require('fs');
            const path = require('path');
            const sourceRoot = ${JSON.stringify(path.join(sourceLibrary, sourceBook, 'chapters'))};
            if (!fs.existsSync(sourceRoot)) throw new Error('找不到已导入参考小说：' + sourceRoot);
            const files = fs.readdirSync(sourceRoot)
                .filter(file => file.endsWith('.txt') && fs.statSync(path.join(sourceRoot, file)).size >= 3000)
                .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
                .slice(0, 3);
            if (files.length < 3) throw new Error('参考小说可用章节不足3章');
            const targetRoot = path.join(process.cwd(), 'userdata', 'rewrite-library', ${JSON.stringify(sourceBook)});
            fs.mkdirSync(path.join(targetRoot, 'chapters'), { recursive: true });
            files.forEach(file => fs.copyFileSync(path.join(sourceRoot, file), path.join(targetRoot, 'chapters', file)));
            fs.writeFileSync(path.join(targetRoot, 'meta.json'), JSON.stringify({ format: 'txt', title: ${JSON.stringify(sourceBook)}, totalChars: files.reduce((sum, file) => sum + fs.statSync(path.join(sourceRoot, file)).size, 0), testFixture: true }, null, 2));
            return files;
        })()`);
        addCheck('参考小说准备', `${sourceBook} 前3章`);

        await evaluate("window.navigateToPage('creative-draw'); true");
        await evaluate(`document.querySelector('[data-kind="theme"][data-name="科幻"]')?.click(); true`);
        await click('btn-draw-to-ip');
        await waitFor("document.getElementById('page-ip-incubator')?.classList.contains('active')", '灵感抽卡未进入创意孵化');
        await setValue('ip-project-name', projectName);
        await setValue('ip-one-line-idea', idea);
        await click('btn-ip-create-project');
        await waitFor(`document.getElementById('ip-project-select')?.value === ${JSON.stringify(projectName)}`, '测试项目创建失败');
        await click('btn-ip-save-idea');
        await click('btn-ip-go-settings');
        await waitFor("document.getElementById('page-settings')?.classList.contains('active')", '未进入小说设定');
        await waitFor("document.getElementById('ip-stage-progress')?.textContent.includes('10 / 10')", '十项小说设定未自动完成', 30000);
        const settingState = await evaluate(`({
            category: document.getElementById('settings-category-select')?.value,
            theme: document.getElementById('settings-theme')?.value,
            role: document.getElementById('settings-writer-role')?.value,
            rules: document.getElementById('settings-writing-rules')?.value,
            assets: require('fs').readdirSync(require('path').join(process.cwd(), 'userdata', 'projects', ${JSON.stringify(projectName)}, 'ip-assets')).length
        })`);
        assert(settingState.category === 'kehuan', `抽卡“科幻”主题未自动选中科幻小说：${settingState.category}`);
        assert(settingState.theme, '创意主题未同步到小说设定');
        assert(settingState.role && settingState.rules, '写作角色或规则未加载');
        assert(settingState.assets >= 10, `设定资产不足10项：${settingState.assets}`);
        addCheck('创意孵化→小说设定', JSON.stringify(settingState));

        await evaluate("window.navigateToPage('flow-workbench'); require('../utils/app-state').notify('libraryUpdated'); true");
        await waitFor(`[...document.getElementById('rewrite-book-select').options].some(option => option.value === ${JSON.stringify(sourceBook)})`, '素材库未显示参考小说');
        await setValue('rewrite-book-select', sourceBook, 'change');
        await waitFor("document.querySelectorAll('[data-flow-chapter]').length >= 3", '未显示参考小说前三章');
        for (let index = 0; index < 3; index += 1) {
            await evaluate(`document.querySelectorAll('[data-flow-chapter]')[${index}].click(); true`);
            await click('btn-flow-analyze');
            await waitFor("!document.getElementById('btn-flow-analyze').disabled && document.querySelectorAll('[data-flow-prompt-index]').length >= 3", `第${index + 1}章素材解析失败`, 20000);
        }
        const promptState = await evaluate(`(() => {
            const WritingPromptLibrary = require('../utils/writing-prompt-library');
            const library = new WritingPromptLibrary();
            return { count: library.list().length, types: library.listTypes().map(item => item.type), promptsComplete: library.list().every(item => item.promptText.includes('【角色】') && item.promptText.includes('【规则与限制】')) };
        })()`);
        assert(promptState.count >= 9, `三章解析仅生成${promptState.count}条提示词`);
        assert(promptState.types.length >= 3, '解析提示词没有正确分类');
        assert(promptState.promptsComplete, '存在结构不完整的解析提示词');
        addCheck('参考小说3章→分类提示词库', JSON.stringify(promptState));

        await evaluate("window.navigateToPage('settings'); true");
        await waitFor(`document.getElementById('settings-novel-select')?.value === ${JSON.stringify(projectName)}`, '小说设定未保持当前项目');
        await click('btn-settings-generate-seed');
        await waitFor("document.getElementById('settings-chapter-seed')?.value.length > 80", '小说设定未整理出剧情种子');
        await click('btn-settings-send-seed');
        await waitFor("document.getElementById('page-chapter-studio')?.classList.contains('active') && document.getElementById('canvas-story-overview')?.value.length > 80", '剧情种子未同步到章节创作台');
        addCheck('小说设定→章节剧情种子', await evaluate("document.getElementById('canvas-story-overview').value.length + '字'"));

        await setValue('canvas-target-words', '1200', 'change');
        await click('btn-canvas-split-overview');
        await waitFor("document.querySelectorAll('.module-pair-row').length === 4", '剧情种子未拆成4个子剧情');
        for (let index = 0; index < 4; index += 1) {
            await evaluate(`document.querySelectorAll('.module-pair-row')[${index}].querySelector('[data-module-action="choose-plot-prompt"]').click(); true`);
            await waitFor("document.querySelector('[data-use-plot-prompt]')", `第${index + 1}个子剧情未打开提示词选择器`);
            await evaluate("document.querySelector('[data-use-plot-prompt]').click(); true");
        }
        const modulePromptState = await evaluate(`(() => [...document.querySelectorAll('.module-pair-row')].map(row => ({
            category: row.querySelector('[data-module-field="categoryName"]')?.value,
            prompt: row.querySelector('[data-module-field="plotPromptText"]')?.value || ''
        })))()`);
        assert(modulePromptState.every(item => item.category && item.prompt.includes('【角色】')), '解析提示词未应用到全部子剧情');
        addCheck('剧情种子→子剧情→解析提示词应用', JSON.stringify(modulePromptState.map(item => item.category)));

        await click('btn-canvas-expand-pending');
        await waitFor("[...document.querySelectorAll('.module-pair-row')].every(row => (row.querySelector('[data-module-field=\"aiText\"]')?.value || '').length > 20)", '子剧情扩写未全部完成', 25000);
        await click('btn-canvas-inspect');
        await waitFor("!document.getElementById('btn-canvas-inspect').disabled", '剧情一致性检测未完成');
        await click('btn-canvas-fuse');
        await waitFor("document.getElementById('canvas-chapter-outline-output')?.value.length > 80", '多个子剧情未串联成章节大纲');
        await click('btn-canvas-generate-prose');
        await waitFor("document.getElementById('canvas-chapter-output')?.value.length > 600", '未根据章节大纲生成正文', 25000);
        await click('btn-canvas-save-chapter');
        await waitFor("!document.getElementById('btn-canvas-save-chapter').disabled", '章节保存未完成');
        const canvasState = await evaluate(`({
            modules: document.querySelectorAll('.module-pair-row').length,
            expanded: [...document.querySelectorAll('.module-pair-row')].filter(row => (row.querySelector('[data-module-field="aiText"]')?.value || '').length > 20).length,
            outlineChars: document.getElementById('canvas-chapter-outline-output').value.length,
            proseChars: document.getElementById('canvas-chapter-output').value.length
        })`);
        addCheck('子剧情扩写→串联大纲→章节正文', JSON.stringify(canvasState));

        await click('btn-canvas-send-review');
        await waitFor("document.getElementById('page-review')?.classList.contains('active') && document.getElementById('review-editor')?.value.length > 600", '正文未同步到审核与修改');
        await click('btn-review-local');
        await waitFor("!document.getElementById('btn-review-local').disabled", '本地审核未完成');
        await click('btn-review-ai');
        await waitFor("!document.getElementById('btn-review-ai').disabled && document.getElementById('review-verdict')?.dataset.verdict === 'APPROVE'", 'AI审核未完成', 20000);
        await evaluate(`(() => {
            const editor = document.getElementById('review-editor');
            editor.focus();
            editor.setSelectionRange(0, Math.min(70, editor.value.length));
            editor.dispatchEvent(new Event('select', { bubbles: true }));
            return true;
        })()`);
        await click('btn-review-optimize-selection');
        await waitFor("!document.getElementById('btn-review-optimize-selection').disabled && !document.getElementById('btn-review-apply-selection').disabled", '去AI味定向优化未生成');
        await click('btn-review-apply-selection');
        await click('btn-review-save');
        await waitFor("!document.getElementById('btn-review-save').disabled", '审核后的成品未保存');

        const finalState = await evaluate(`(() => {
            const fs = require('fs');
            const path = require('path');
            const projectRoot = path.join(process.cwd(), 'userdata', 'projects', ${JSON.stringify(projectName)});
            const chapters = fs.readdirSync(path.join(projectRoot, 'chapters')).filter(file => file.endsWith('.txt'));
            const outlines = fs.readdirSync(path.join(projectRoot, 'storylines')).filter(file => file.endsWith('.json'));
            const reviews = fs.existsSync(path.join(projectRoot, 'reviews')) ? fs.readdirSync(path.join(projectRoot, 'reviews')).filter(file => file.endsWith('.json')) : [];
            const chapterText = fs.readFileSync(path.join(projectRoot, 'chapters', chapters[0]), 'utf8');
            return { projectRoot, chapters, outlines, reviews, finalChars: chapterText.length, modelCalls: globalThis.__fullPipelineCalls.length, activePage: document.querySelector('.page.active')?.id || '' };
        })()`);
        assert(finalState.chapters.length >= 1, '没有章节成品文件');
        assert(finalState.outlines.length >= 1, '没有章节大纲文件');
        assert(finalState.reviews.length >= 1, '没有审核报告文件');
        assert(finalState.finalChars > 600, '最终成品字数异常');
        assert(finalState.activePage === 'page-review', '最终流程没有停留在审核界面');
        addCheck('审核去AI味→最终成品', JSON.stringify(finalState));

        const shot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        fs.writeFileSync(screenshot, Buffer.from(shot.data, 'base64'));
        const report = {
            passed: true,
            projectName,
            idea,
            workspace,
            sourceBook,
            checkedAt: new Date().toISOString(),
            checks,
            finalState,
            screenshot
        };
        fs.writeFileSync(reportFile, JSON.stringify(report, null, 2), 'utf8');
        process.stdout.write(JSON.stringify(report, null, 2));
    } catch (error) {
        const report = { passed: false, projectName, checkedAt: new Date().toISOString(), checks, error: error.stack || error.message, screenshot };
        try { fs.writeFileSync(reportFile, JSON.stringify(report, null, 2), 'utf8'); } catch (_) { /* ignore */ }
        throw error;
    } finally {
        if (socket?.readyState === WebSocket.OPEN) socket.close();
        spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        await delay(300);
    }
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
