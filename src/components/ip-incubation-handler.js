// IP 孵化中心：AI 问答工作台 + 10 个设定模块生成
(function () {
    const fs = require('fs');
    const path = require('path');
    const LLMManager = require('../utils/llm-manager');
    const IPIncubationManager = require('../utils/ip-incubation-manager');
    const AppState = require('../utils/app-state');
    const ProjectContextManager = require('../utils/project-context-manager');
    const { inferNovelCategory } = require('../utils/novel-category');
    const { resolveDrawSelection } = require('../utils/creative-foundation');
    const { mergeDecks } = require('../utils/creative-draw-engine');
    const creativeDeck = mergeDecks(
        require('../data/creative-decks.json'),
        require('../data/creative-structure-decks.json')
    );
    const llm = new LLMManager();
    const manager = new IPIncubationManager();
    const projectContextManager = new ProjectContextManager();

    const byId = id => document.getElementById(id);
    if (!byId('ip-project-select')) return;

    let currentStageId = 'core-theme';
    let qaHistory = [];
    let activeGenerationController = null;

    function log(message, type = '') {
        const el = byId('ip-run-log');
        if (el) el.textContent = message;
    }

    function fillProjects(preferred = '') {
        const sel = byId('ip-project-select');
        if (!sel) return;
        const items = manager.listProjects ? manager.listProjects() : [];
        sel.innerHTML = '<option value="">选择项目…</option>' + items.map(n => `<option value="${n}">${n}</option>`).join('');
        if (items.includes(preferred)) sel.value = preferred;
    }

    function projectName() {
        return byId('ip-project-select').value || byId('ip-project-name').value.trim();
    }

    function updateOutputCount() {
        const output = byId('ip-stage-output');
        const counter = byId('ip-output-count');
        if (output && counter) counter.textContent = `${Array.from(output.value || '').length} / 150 字`;
    }

    function syncThemeFromIncubation(name, fallback = '', notifyType = 'ip-theme-sync') {
        let theme = '';
        try { theme = projectContextManager.extractTheme(manager.loadAsset(name, 'core-theme')); } catch (_) { /* 尚未生成主题资产 */ }
        theme = theme || String(fallback || '').trim();
        if (!theme) return '';
        projectContextManager.syncTheme(name, theme);
        AppState.notify('settingsUpdated', { projectName: name, type: notifyType });
        return theme;
    }

    function ensureProjectPrompts(name, idea) {
        const dir = path.join(process.cwd(), 'userdata', 'projects', String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, ''));
        fs.mkdirSync(path.join(dir, 'configs'), { recursive: true });
        const ideaFile = path.join(dir, 'configs', 'story-idea.json');
        if (!fs.existsSync(ideaFile)) {
            fs.writeFileSync(ideaFile, JSON.stringify({ storyIdea: idea || '', updatedAt: new Date().toISOString() }, null, 2), 'utf8');
        }
        const progressFile = path.join(dir, 'configs', 'progress.json');
        if (!fs.existsSync(progressFile)) {
            fs.writeFileSync(progressFile, JSON.stringify({ maxChapter: 0, totalChapters: 0, consecutiveChapters: 0, nextChapter: 1, chapterList: [], chapters: {} }, null, 2), 'utf8');
        }
    }

    function persistIdeaDraft(name, idea) {
        const ideaFile = path.join(manager.projectDir(name), 'configs', 'story-idea.json');
        let previous = {};
        try { previous = fs.existsSync(ideaFile) ? JSON.parse(fs.readFileSync(ideaFile, 'utf8')) : {}; } catch (_) { previous = {}; }
        const input = byId('ip-one-line-idea');
        const drawTheme = String(input?.dataset.drawTheme || previous.drawTheme || '').trim();
        let incomingDrawSelection = {};
        try { incomingDrawSelection = JSON.parse(input?.dataset.drawSelection || '{}'); } catch (_) { incomingDrawSelection = {}; }
        const drawSelection = resolveDrawSelection(idea, Object.keys(incomingDrawSelection).length ? incomingDrawSelection : previous.drawSelection, creativeDeck);
        const suggestedCategory = String(input?.dataset.suggestedCategory || previous.suggestedCategory || inferNovelCategory({ drawTheme, text: idea })).trim();
        const drawSyncedAt = String(input?.dataset.drawSyncedAt || previous.drawSyncedAt || '').trim();
        const data = { ...previous, storyIdea: idea, drawTheme: drawTheme || drawSelection.theme.name, drawSelection, suggestedCategory, drawSyncedAt, updatedAt: new Date().toISOString() };
        fs.writeFileSync(ideaFile, JSON.stringify(data, null, 2), 'utf8');
        return data;
    }

    function loadProject() {
        const name = projectName();
        if (!name) return;
        AppState.setNovel(name);
        refreshStageStatus();
        selectStage(currentStageId);
    }

    function refreshStageStatus() {
        const stages = IPIncubationManager.getStages();
        const name = projectName();
        let done = 0;
        stages.forEach((stage, index) => {
            const btn = document.querySelector(`[data-ip-stage="${stage.id}"]`);
            if (!btn) return;
            const file = path.join(manager.assetDir(name || ''), stage.file);
            const exists = fs.existsSync(file);
            if (exists) done += 1;
            btn.querySelector('i').textContent = exists ? '✓ 已生成' : '未生成';
            btn.classList.toggle('done', exists);
        });
        const progress = byId('ip-stage-progress');
        if (progress) progress.textContent = `${done} / ${stages.length}`;
    }

    function selectStage(stageId) {
        currentStageId = stageId;
        document.querySelectorAll('[data-ip-stage]').forEach(b => b.classList.toggle('active', b.dataset.ipStage === stageId));
        const stages = IPIncubationManager.getStages();
        const stage = stages.find(s => s.id === stageId);
        if (!stage) return;
        byId('ip-current-agent').textContent = stage.role;
        byId('ip-output-title').textContent = stage.label;
        const name = projectName();
        if (!name) {
            byId('ip-stage-output').value = '';
            updateOutputCount();
            byId('ip-save-state').textContent = '请先建立或选择项目';
            return;
        }
        const file = path.join(manager.assetDir(name), stage.file);
        const content = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
        byId('ip-stage-output').value = Array.from(content).slice(0, 150).join('');
        updateOutputCount();
        byId('ip-save-state').textContent = content ? '已加载资产' : '尚未生成';
        // 剧情大纲模块显示章节数输入
        const chaptersRow = byId('ip-outline-chapters')?.closest('div');
        if (chaptersRow) chaptersRow.style.display = stageId === 'outline' ? 'flex' : 'none';
    }

    async function createProject() {
        const name = byId('ip-project-name').value.trim();
        if (!name) return Modal.alert('请输入项目名称。', '提示');
        try {
            const safe = manager.safeProjectName(name);
            if (fs.existsSync(path.join(process.cwd(), 'userdata', 'projects', safe))) {
                return Modal.alert(`项目《${safe}》已存在，请直接在上方下拉选择。`, '提示');
            }
            manager.initializeProject(safe, '');
            ensureProjectPrompts(safe, '');
            byId('ip-project-select').value = safe;
            byId('ip-project-name').value = '';
            AppState.setNovel(safe);
            AppState.notify('projectListUpdated', safe);
            fillProjects(safe);
            log(`《${safe}》项目已建立。可继续填写一句话创意保存，或直接开始生成设定模块。`);
            await Modal.alert(`项目《${safe}》已建立。`, '创建成功');
        } catch (error) {
            await Modal.alert(error.message, '错误');
        }
    }

    async function saveIdea() {
        const idea = byId('ip-one-line-idea').value.trim();
        if (!idea) return Modal.alert('请先填写小说剧情种子。', '提示');
        const name = projectName();
        if (!name) return Modal.alert('请先在上方输入新项目名称并确认新建，或选择一个已有项目。', '提示');
        try {
            const safe = manager.safeProjectName(name);
            manager.initializeProject(safe, idea);
            ensureProjectPrompts(safe, idea);
            persistIdeaDraft(safe, idea);
            syncThemeFromIncubation(safe, idea);
            byId('ip-project-select').value = safe;
            AppState.setNovel(safe);
            fillProjects(safe);
            log(`剧情种子已保存到《${safe}》。`);
            await Modal.alert(`剧情种子已保存到《${safe}》。`, '保存成功');
        } catch (error) {
            await Modal.alert(error.message, '错误');
        }
    }

    async function optimizeIdeaToStorySeed() {
        const input = byId('ip-one-line-idea');
        const original = input.value.trim();
        if (!original) return Modal.alert('请先写下小说创意或简短剧情种子。', '提示');
        const button = byId('btn-ip-optimize-seed');
        button.disabled = true;
        const label = button.textContent;
        button.textContent = '正在优化…';
        log('AI正在把小说创意优化成可直接拆分和扩写的第一章剧情种子…');
        try {
            const result = await llm.callLLM([
                { role: 'system', content: '你是小说第一章剧情策划师。把作者输入的小说创意优化并扩写成300—600字的剧情种子，不写正文。保留作者指定的人物、设定、事件结果和表达方向；补清开场画面、核心异常或故事承诺、长期谜团、现实落点、主角生活与关键关系、章末推动事件。没有依据时不得添加系统、修仙、赛博城市、外星文明或其他题材模板。只输出一段按发生顺序组织、可继续拆分为剧情模块的剧情种子，不输出标题、解释或Markdown。' },
                { role: 'user', content: `【作者原始小说创意或剧情种子｜最高优先级】\n${original}\n\n请在不改变核心方向的前提下优化并扩写。` }
            ], { temperature: 0.45, maxTokens: 1800 });
            const seed = String(result || '').trim().replace(/^```(?:text|markdown)?\s*/i, '').replace(/```\s*$/i, '').trim();
            if (!seed) throw new Error('AI没有返回剧情种子');
            input.value = seed;
            const name = projectName();
            if (name) {
                const safe = manager.safeProjectName(name);
                manager.initializeProject(safe, seed);
                ensureProjectPrompts(safe, seed);
                persistIdeaDraft(safe, seed);
                AppState.setNovel(safe);
            }
            log('剧情种子已优化并保存，可以直接进入章节创作台扩写。');
        } catch (error) {
            await Modal.alert(`剧情种子优化失败：${error.message}`, '操作未完成');
        } finally {
            button.disabled = false;
            button.textContent = label;
        }
    }

    function buildStageContext(name, stage) {
        const parts = [];
        const ideaFile = path.join(manager.projectDir(name), 'configs', 'story-idea.json');
        if (fs.existsSync(ideaFile)) {
            try {
                const idea = JSON.parse(fs.readFileSync(ideaFile, 'utf8'));
                if (idea.storyIdea) parts.push(`【一句话创意】\n${idea.storyIdea}`);
                if (idea.drawSelection) parts.push(`【灵感抽卡原始事实｜不得替换】\n${JSON.stringify(idea.drawSelection, null, 2)}`);
            } catch (_) { /* ignore */ }
        }
        // 已生成的其他模块作为上下文
        const stages = IPIncubationManager.getStages();
        for (const s of stages) {
            if (s.id === stage.id) continue;
            const file = path.join(manager.assetDir(name), s.file);
            if (fs.existsSync(file)) {
                parts.push(`【${s.label}·已确认】\n${fs.readFileSync(file, 'utf8').slice(0, 4000)}`);
            }
        }
        return parts.join('\n\n');
    }

    function setRunControls() {
        const running = Boolean(activeGenerationController);
        const start = byId('btn-ip-start-stage');
        const stop = byId('btn-ip-stop-stage');
        if (start) {
            start.disabled = running;
            const stage = IPIncubationManager.getStages().find(item => item.id === currentStageId);
            const name = projectName();
            const file = name && stage ? path.join(manager.assetDir(name), stage.file) : '';
            const generated = Boolean(file && fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim());
            start.textContent = running ? '当前设定孵化中…' : (generated ? '重新孵化当前设定' : '开始孵化当前设定');
        }
        if (stop) stop.disabled = !running;
    }

    function allStagesGenerated(name) {
        return Boolean(name) && IPIncubationManager.getStages().every(stage => {
            const file = path.join(manager.assetDir(name), stage.file);
            return fs.existsSync(file) && fs.readFileSync(file, 'utf8').trim();
        });
    }

    async function generateCurrentStage() {
        const name = projectName();
        if (!name) return Modal.alert('请先建立或选择项目。', '提示');
        if (activeGenerationController) {
            log('当前设定正在孵化，请先停止后再操作。');
            return;
        }
        const stages = IPIncubationManager.getStages();
        const stage = stages.find(s => s.id === currentStageId);
        if (!stage) return;
        const controller = new AbortController();
        activeGenerationController = controller;
        setRunControls();
        log(`正在单独孵化【${stage.label}】…`);
        try {
            const chapters = stage.id === 'outline'
                ? (Number(byId('ip-outline-chapters')?.value || 100) || 100)
                : undefined;
            const result = await manager.generateStage(name, stage.id, {
                chapters,
                temperature: 0.5,
                maxTokens: stage.id === 'outline' ? 14000 : 8192,
                signal: controller.signal
            });
            if (controller.signal.aborted) return { aborted: true };
            const content = String(result).trim();
            byId('ip-stage-output').value = content;
            updateOutputCount();
            if (stage.id === 'core-theme') syncThemeFromIncubation(name, content);
            byId('ip-save-state').textContent = '已生成并保存';
            refreshStageStatus();
            log(`【${stage.label}】已生成并保存到IP资产。`);
            if (allStagesGenerated(name)) {
                AppState.setNovel(name);
                window.prepareNovelSettingsFromIdea?.(name, byId('ip-one-line-idea').value.trim(), { forceRebuild: true });
                log(`【${stage.label}】已完成；全部设定均已孵化，并已同步到小说设定。`);
            }
            return { ok: true };
        } catch (error) {
            if (controller.signal.aborted || error?.code === 'ERR_CANCELED') {
                log(`已停止孵化。【${stage.label}】未完成，因此没有覆盖原内容。`);
                return { aborted: true };
            }
            log(`生成失败：${error.message}`);
            await Modal.alert(error.message, '生成失败');
            return { error };
        } finally {
            if (activeGenerationController === controller) activeGenerationController = null;
            setRunControls();
        }
    }

    function stopCurrentStage() {
        if (!activeGenerationController) return;
        byId('btn-ip-stop-stage').disabled = true;
        log('正在停止当前设定的孵化请求，其他设定不会受到影响…');
        activeGenerationController.abort();
    }

    function saveStage() {
        const name = projectName();
        if (!name) return Modal.alert('请先建立或选择项目。', '提示');
        const stages = IPIncubationManager.getStages();
        const stage = stages.find(s => s.id === currentStageId);
        const content = byId('ip-stage-output').value;
        manager.saveAsset(name, stage.id, content);
        byId('ip-stage-output').value = manager.loadAsset(name, stage.id);
        updateOutputCount();
        if (stage.id === 'core-theme') syncThemeFromIncubation(name, content);
        byId('ip-save-state').textContent = '已保存人工修改';
        refreshStageStatus();
        log(`【${stage.label}】人工修改已保存。`);
    }

    // ===== AI 问答工作台 =====
    function appendQa(role, text) {
        const chat = byId('ip-qa-chat');
        if (!chat) return;
        const div = document.createElement('div');
        div.className = role === 'user' ? 'user-message' : 'assistant-message';
        div.style.marginBottom = '8px';
        div.style.padding = '8px 10px';
        div.style.borderRadius = '10px';
        div.style.background = role === 'user' ? 'rgba(230,242,255,.8)' : 'rgba(248,248,250,.9)';
        div.style.fontSize = '13px';
        div.style.lineHeight = '1.6';
        div.textContent = text;
        chat.appendChild(div);
        chat.scrollTop = chat.scrollHeight;
    }

    function qaContext() {
        const parts = [];
        const idea = byId('ip-one-line-idea').value.trim();
        if (idea) parts.push(`【当前创意】${idea}`);
        const name = projectName();
        if (name) {
            const ideaFile = path.join(manager.projectDir(name), 'configs', 'story-idea.json');
            if (fs.existsSync(ideaFile)) {
                try {
                    const d = JSON.parse(fs.readFileSync(ideaFile, 'utf8'));
                    if (d.storyIdea && d.storyIdea !== idea) parts.push(`【已保存创意】${d.storyIdea}`);
                } catch (_) { /* ignore */ }
            }
        }
        if (qaHistory.length) {
            parts.push(`【此前对话】\n${qaHistory.slice(-6).map(h => `${h.role === 'user' ? '我' : 'AI'}：${h.text}`).join('\n')}`);
        }
        return parts.join('\n\n');
    }

    async function qaSend() {
        const input = byId('ip-qa-input');
        const text = input.value.trim();
        if (!text) return Modal.alert('请输入想和AI讨论的内容。', '提示');
        appendQa('user', text);
        input.value = '';
        qaHistory.push({ role: 'user', text });
        byId('ip-qa-status').textContent = 'AI 思考中…';
        const sendBtn = byId('btn-ip-qa-send'); sendBtn.disabled = true;
        try {
            const result = await llm.callLLM([
                { role: 'system', content: '你是小说IP创作顾问，和作者一起完善小说创意。回答要具体、可执行、简洁，结合当前创意给出建议；如果作者对现有方向不满意，可以提出新的可行方向。' },
                { role: 'user', content: `${qaContext()}\n\n【我的问题】\n${text}` }
            ], { temperature: 0.6, maxTokens: 1500 });
            const reply = String(result).trim();
            appendQa('assistant', reply);
            qaHistory.push({ role: 'assistant', text: reply });
            byId('ip-qa-status').textContent = '等待对话';
        } catch (error) {
            appendQa('assistant', `出错了：${error.message}`);
            byId('ip-qa-status').textContent = '请求失败';
        } finally {
            sendBtn.disabled = false;
        }
    }

    async function qaRegen() {
        // 重新生成方向：基于创意让AI给出3个新方向供选择
        const idea = byId('ip-one-line-idea').value.trim();
        if (!idea) return Modal.alert('请先填写一句话创意。', '提示');
        appendQa('user', '请为我的创意重新生成几个不一样的故事方向');
        byId('ip-qa-status').textContent = 'AI 重新构思中…';
        const btn = byId('btn-ip-qa-regen'); btn.disabled = true;
        try {
            const result = await llm.callLLM([
                { role: 'system', content: '你是网文创意策划师。基于作者的一句话创意，给出3个完全不同方向的故事构思。每个方向包含：方向名、一句话卖点、故事简介（80字内）、核心冲突、与原文案的区别。编号列出，不要解释过程。' },
                { role: 'user', content: `【原创意】\n${idea}` }
            ], { temperature: 0.8, maxTokens: 1500 });
            const reply = String(result).trim();
            appendQa('assistant', reply);
            qaHistory.push({ role: 'assistant', text: reply });
            byId('ip-qa-status').textContent = '可挑选满意方向，或继续对话调整';
        } catch (error) {
            appendQa('assistant', `出错了：${error.message}`);
            byId('ip-qa-status').textContent = '请求失败';
        } finally {
            btn.disabled = false;
        }
    }

    // ===== 事件绑定 =====
    byId('btn-ip-create-project').addEventListener('click', createProject);
    byId('btn-ip-save-idea').addEventListener('click', saveIdea);
    byId('btn-ip-optimize-seed').addEventListener('click', optimizeIdeaToStorySeed);
    byId('btn-ip-start-stage').addEventListener('click', () => generateCurrentStage());
    byId('btn-ip-stop-stage').addEventListener('click', stopCurrentStage);
    byId('btn-ip-open-folder').addEventListener('click', async () => {
        const name = projectName();
        if (!name) return Modal.alert('请先选择项目。', '提示');
        const { shell } = require('electron');
        await shell.openPath(manager.assetDir(name));
    });
    byId('btn-ip-go-writing')?.addEventListener('click', async () => {
        const name = projectName();
        if (!name) return Modal.alert('请先建立或选择项目。', '提示');
        const seed = byId('ip-one-line-idea').value.trim();
        if (!seed) return Modal.alert('请先填写或优化小说剧情种子。', '提示');
        manager.initializeProject(name, seed);
        ensureProjectPrompts(name, seed);
        persistIdeaDraft(name, seed);
        AppState.setNovel(name);
        window.navigateToPage?.('chapter-studio');
        document.dispatchEvent(new CustomEvent('open-chapter-studio-seed', { detail: { projectName: name, chapterIndex: 1, seed } }));
    });
    byId('ip-project-select').addEventListener('change', loadProject);
    document.querySelectorAll('[data-ip-stage]').forEach(button => button.addEventListener('click', () => selectStage(button.dataset.ipStage)));
    byId('btn-ip-save-stage').addEventListener('click', saveStage);
    byId('ip-stage-output').addEventListener('input', updateOutputCount);
    byId('btn-ip-qa-send').addEventListener('click', qaSend);
    byId('ip-qa-input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); qaSend(); } });
    byId('btn-ip-qa-regen').addEventListener('click', qaRegen);

    AppState.subscribe((type, value) => {
        if (type === 'projectListUpdated') fillProjects(value || projectName());
        if (type === 'novel' && value) {
            fillProjects(value);
            refreshStageStatus();
            selectStage(currentStageId);
        }
    });
    fillProjects(AppState.getNovel());
    selectStage('core-theme');
    setRunControls();
})();
