(function () {
    const fs = require('fs');
    const path = require('path');
    const { shell } = require('electron');
    const NovelManager = require('../utils/novel-manager');
    const NovelGenerator = require('../utils/novel-generator');
    const ChapterOutlineSync = require('../utils/chapter-outline-sync');
    const { outlineContent } = require('../utils/chapter-file-manager');
    const PromptManager = require('../utils/prompt-manager');
    const LLMManager = require('../utils/llm-manager');
    const AppState = require('../utils/app-state');
    const { chapterNumber, chapterFilenameTitle, findChapterFile, findOutlineFile } = require('../utils/chapter-file-manager');
    const StoryArchive = require('../utils/story-archive');
    const TtsEngine = require('../utils/tts-engine');
    const IPIncubationManager = require('../utils/ip-incubation-manager');

    const novels = new NovelManager();
    const generator = new NovelGenerator();
    const outlineSync = new ChapterOutlineSync();
    const promptManager = new PromptManager();
    const llm = new LLMManager();
    const archive = new StoryArchive();
    const ipManager = new IPIncubationManager();
    const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');

    const projectSelect = document.getElementById('workbench-project');
    const tree = document.getElementById('workbench-chapter-tree');
    const bodyEditor = document.getElementById('workbench-body');
    if (!projectSelect || !tree || !bodyEditor) return;

    let selectedChapter = 0;
    let loadedBody = '';
    let currentOutlineRaw = '';
    let lastAssistantResult = '';
    let lastApplyRange = null;
    let dirty = false;
    let chatHistory = [];   // 多轮对话记忆（最近若干轮）

    function projectDir(projectName) {
        return path.join(projectsRoot, String(projectName || '').trim());
    }

    function readText(filePath, fallback = '') {
        try { return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : fallback; }
        catch (_) { return fallback; }
    }

    function readJson(filePath) {
        try { return JSON.parse(readText(filePath, '{}')); }
        catch (_) { return {}; }
    }

    function listFiles(directory, extension = '') {
        if (!fs.existsSync(directory)) return [];
        return fs.readdirSync(directory)
            .filter(file => !extension || file.toLowerCase().endsWith(extension))
            .map(file => ({ file, fullPath: path.join(directory, file), stat: fs.statSync(path.join(directory, file)) }))
            .filter(item => item.stat.isFile());
    }

    function latestFile(directory, predicate) {
        return listFiles(directory).filter(item => predicate(item.file)).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)[0] || null;
    }

    function chapterRecords(projectName) {
        if (!projectName) return [];
        const base = projectDir(projectName);
        const records = new Map();
        listFiles(path.join(base, 'storylines'), '.json').forEach(item => {
            const index = chapterNumber(item.file);
            if (!index || !item.file.includes('大纲')) return;
            const data = readJson(item.fullPath);
            records.set(index, {
                index,
                title: data.chapterTitle || chapterFilenameTitle(item.file.replace(/大纲(?=\.json$)/, ''), `第${index}章`),
                outline: item,
                body: null
            });
        });
        listFiles(path.join(base, 'chapters'), '.txt').forEach(item => {
            const index = chapterNumber(item.file);
            if (!index) return;
            const content = readText(item.fullPath);
            const record = records.get(index) || { index, outline: null };
            record.title = chapterFilenameTitle(item.file, record.title || `第${index}章`);
            record.body = content.trim() ? { ...item, content } : null;
            records.set(index, record);
        });
        return [...records.values()].sort((a, b) => a.index - b.index);
    }

    function fillProjects(preferred = '') {
        const projects = novels.listProjects();
        const target = preferred || projectSelect.value || AppState.getNovel() || projects[0] || '';
        projectSelect.innerHTML = '<option value="">选择小说项目…</option>';
        projects.forEach(project => {
            const option = document.createElement('option');
            option.value = project;
            option.textContent = project;
            projectSelect.appendChild(option);
        });
        if (projects.includes(target)) projectSelect.value = target;
        refreshWorkbench();
    }

    function setSaveStatus(message, state = '') {
        const element = document.getElementById('workbench-save-status');
        if (!element) return;
        element.textContent = message;
        element.dataset.state = state;
    }

    function renderTree(records) {
        const projectName = projectSelect.value;
        document.getElementById('workbench-project-label').textContent = projectName || '请选择项目';
        document.getElementById('workbench-chapter-count').textContent = `${records.length}章`;
        if (!records.length) {
            tree.innerHTML = '<p class="workbench-empty">当前项目还没有章节大纲或正文</p>';
            return;
        }
        const size = Math.max(5, Number(document.getElementById('workbench-volume-size').value || 30));
        const volumes = new Map();
        records.forEach(record => {
            const volume = Math.floor((record.index - 1) / size) + 1;
            if (!volumes.has(volume)) volumes.set(volume, []);
            volumes.get(volume).push(record);
        });
        tree.innerHTML = '';
        volumes.forEach((items, volume) => {
            const details = document.createElement('details');
            details.className = 'workbench-volume';
            details.open = items.some(item => item.index === selectedChapter) || volume === volumes.size;
            const summary = document.createElement('summary');
            const start = (volume - 1) * size + 1;
            summary.textContent = `第${volume}卷 · 第${start}-${start + size - 1}章`;
            details.appendChild(summary);
            items.forEach(record => {
                const button = document.createElement('button');
                button.className = `workbench-chapter-item${record.body ? ' has-body' : ''}${record.index === selectedChapter ? ' active' : ''}`;
                button.dataset.chapter = String(record.index);
                button.title = record.body ? '已有正文' : '只有大纲，等待生成正文';
                const dot = document.createElement('i');
                const label = document.createElement('span');
                label.textContent = `第${record.index}章 ${record.title || '未命名'}`;
                button.append(dot, label);
                details.appendChild(button);
            });
            tree.appendChild(details);
        });
    }

    function outlineDisplay(data) {
        if (!Object.keys(data).length) return '本章暂无大纲';
        const text = outlineContent(data);
        return text || JSON.stringify(data, null, 2);
    }

    function planDisplay(data) {
        if (!Object.keys(data).length) return '本章暂无剧情规划';
        const fields = [
            ['本章大概剧情', data.plotSummary],
            ['作者剧情种子', data.authorDraft],
            ['章节目标', data.chapterGoal || data.goal],
            ['下一章标题', data.nextChapterTitle],
            ['下一章承接', data.nextChapterPlan]
        ].filter(([, value]) => value);
        return fields.length ? fields.map(([label, value]) => `【${label}】\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}`).join('\n\n') : outlineDisplay(data);
    }

    function nearestState(projectName, chapterIndex) {
        const dataDir = path.join(projectDir(projectName), 'data');
        const candidates = listFiles(dataDir, '.json').map(item => {
            const match = item.file.match(/^chapter_(\d+)_state\.json$/i);
            return { ...item, index: Number(match?.[1] || 0) };
        }).filter(item => item.index && item.index <= chapterIndex).sort((a, b) => b.index - a.index);
        return candidates[0] ? readJson(candidates[0].fullPath) : {};
    }

    function latestWorld(projectName) {
        const item = latestFile(path.join(projectDir(projectName), 'data'), file => /^world_bible_.*\.json$/i.test(file));
        return item ? readJson(item.fullPath) : {};
    }

    function memoryDisplay(projectName, chapterIndex) {
        const base = projectDir(projectName);
        const timeline = readText(path.join(base, 'configs', 'timeline.txt'), '暂无时间线');
        const previous = chapterIndex > 1 ? findChapterFile(path.join(base, 'chapters'), chapterIndex - 1) : null;
        const previousText = previous ? readText(previous.fullPath).slice(-1800) : '首章没有上一章正文';
        return `【已确认时间线】\n${timeline}\n\n【上一章结尾记忆】\n${previousText}`;
    }

    // 档案渲染：章节设定 / 人物关系 / 故事线 / 故事走向
    const ARCHIVE_PANELS = {
        'archive-settings': { name: 'settings', empty: '暂无章节设定档案。' },
        'archive-relations': { name: 'relations', empty: '暂无人物关系档案。' },
        'archive-storyline': { name: 'storyline', empty: '暂无故事线档案。' },
        'archive-direction': { name: 'direction', empty: '暂无故事走向档案。' }
    };

    function renderArchivePanels(projectName) {
        if (!projectName) return;
        for (const [tab, { name, empty }] of Object.entries(ARCHIVE_PANELS)) {
            const element = document.getElementById(`workbench-${tab}`);
            if (!element) continue;
            const data = archive.load(projectName, name);
            if (!data) {
                element.textContent = empty;
                continue;
            }
            if (name === 'settings' && data.chapters) {
                const lines = Object.entries(data.chapters)
                    .sort((a, b) => Number(a[0]) - Number(b[0]))
                    .map(([index, entry]) =>
                        `【第${index}章】\n时间: ${entry.time || '未定'}\n地点: ${entry.location || '未定'}\n出场人物: ${(entry.characters || []).join('、') || '未定'}\n核心事件: ${entry.events || ''}\n人物-情节-时空关联: ${entry.relations || ''}${entry.summary ? `\n概述: ${entry.summary}` : ''}`);
                element.textContent = lines.length ? lines.join('\n\n') : empty;
            } else {
                element.textContent = data.text || JSON.stringify(data, null, 2) || empty;
            }
        }
    }

    function renderStatus(record, projectName) {
        const row = document.getElementById('workbench-status-row');
        const state = nearestState(projectName, record.index);
        const timeline = readText(path.join(projectDir(projectName), 'configs', 'timeline.txt'));
        const chips = [
            [record.outline, '大纲'],
            [record.body, '正文'],
            [Object.keys(state).length, '状态'],
            [timeline, '时间线']
        ];
        row.innerHTML = chips.map(([done, label]) => `<span class="workbench-status-chip${done ? ' done' : ''}">${done ? '✓' : '○'} ${label}</span>`).join('');
    }

    function loadChapter(index, force = false) {
        if (dirty && !force && !window.confirm('当前正文有未保存修改，确定切换章节吗？')) return;
        const projectName = projectSelect.value;
        const records = chapterRecords(projectName);
        const record = records.find(item => item.index === Number(index));
        if (!record) return;
        selectedChapter = record.index;
        sessionStorage.setItem(`workbench-chapter-${projectName}`, String(selectedChapter));
        loadedBody = record.body?.content || '';
        bodyEditor.value = loadedBody;
        dirty = false;
        const outlineData = record.outline ? readJson(record.outline.fullPath) : {};
        currentOutlineRaw = outlineDisplay(outlineData);
        document.getElementById('workbench-chapter-index').textContent = `第 ${record.index} 章 · ${record.body ? `${loadedBody.length}字` : '仅有大纲'}`;
        document.getElementById('workbench-chapter-title').textContent = record.title || '未命名';
        document.getElementById('workbench-outline').textContent = currentOutlineRaw;
        document.getElementById('workbench-plan').textContent = planDisplay(outlineData);
        const state = nearestState(projectName, record.index);
        const world = latestWorld(projectName);
        document.getElementById('workbench-state').textContent = Object.keys(state).length ? JSON.stringify(state, null, 2) : '暂无角色状态';
        document.getElementById('workbench-world').textContent = Object.keys(world).length ? JSON.stringify(world, null, 2) : '暂无世界状态';
        document.getElementById('workbench-memory').textContent = memoryDisplay(projectName, record.index);
        renderArchivePanels(projectName);
        const config = promptManager.loadPrompts(projectName) || {};
        document.getElementById('workbench-params').textContent = JSON.stringify({
            目标总章数: config.totalChapters || 1000,
            单章最少字数: config.minWords || 2500,
            单章最多字数: config.maxWords || 3500,
            文风标签: config.styleTags || [],
            当前AI: llm.getCurrentProvider()?.name || '尚未启用'
        }, null, 2);
        renderStatus(record, projectName);
        renderTree(records);
        setSaveStatus(record.body ? '正文已载入' : '等待生成或手写正文');
    }

    function refreshWorkbench(preferredChapter = 0) {
        const projectName = projectSelect.value;
        if (!projectName) {
            renderTree([]);
            bodyEditor.value = '';
            return;
        }
        const records = chapterRecords(projectName);
        const stored = Number(sessionStorage.getItem(`workbench-chapter-${projectName}`) || 0);
        const target = preferredChapter || selectedChapter || stored || records.at(-1)?.index || 0;
        renderTree(records);
        if (target && records.some(item => item.index === target)) loadChapter(target, true);
    }

    function navigate(page) {
        document.querySelector(`.menu-item[data-page="${page}"]`)?.click();
    }

    function appendChat(className, text) {
        const chat = document.getElementById('workbench-chat');
        const message = document.createElement('div');
        message.className = className;
        message.textContent = text;
        chat.appendChild(message);
        chat.scrollTop = chat.scrollHeight;
    }

    function selectedText() {
        const start = bodyEditor.selectionStart;
        const end = bodyEditor.selectionEnd;
        return { start, end, text: bodyEditor.value.slice(start, end) };
    }

    function projectSettingsContext(projectName) {
        const state = nearestState(projectName, selectedChapter);
        const world = latestWorld(projectName);
        const timeline = readText(path.join(projectDir(projectName), 'configs', 'timeline.txt'));
        const forbidden = readText(path.join(projectDir(projectName), 'configs', 'forbidden-rules.txt'));
        return `【角色状态】\n${JSON.stringify(state)}\n【世界状态】\n${JSON.stringify(world)}\n【时间线】\n${timeline}\n【禁区】\n${forbidden}\n【IP数据库｜已确认事实】\n${ipManager.buildIPContext(projectName)}`;
    }

    tree.addEventListener('click', event => {
        const button = event.target.closest('[data-chapter]');
        if (button) loadChapter(Number(button.dataset.chapter));
    });
    projectSelect.addEventListener('change', () => {
        if (dirty && !window.confirm('当前正文有未保存修改，确定切换项目吗？')) return;
        selectedChapter = 0;
        AppState.setNovel(projectSelect.value);
        refreshWorkbench();
    });
    document.getElementById('workbench-volume-size')?.addEventListener('change', () => {
        localStorage.setItem('workbench-volume-size', document.getElementById('workbench-volume-size').value);
        renderTree(chapterRecords(projectSelect.value));
    });
    bodyEditor.addEventListener('input', () => {
        dirty = bodyEditor.value !== loadedBody;
        setSaveStatus(dirty ? '正文有未保存修改' : '正文未修改', dirty ? 'dirty' : '');
    });
    document.querySelectorAll('[data-workbench-tab]').forEach(button => button.addEventListener('click', () => {
        document.querySelectorAll('[data-workbench-tab]').forEach(item => item.classList.toggle('active', item === button));
        document.querySelectorAll('[data-workbench-panel]').forEach(panel => panel.classList.toggle('active', panel.dataset.workbenchPanel === button.dataset.workbenchTab));
    }));
    document.getElementById('btn-workbench-refresh')?.addEventListener('click', () => refreshWorkbench(selectedChapter));
    document.getElementById('btn-workbench-open-folder')?.addEventListener('click', async () => {
        if (projectSelect.value) await shell.openPath(projectDir(projectSelect.value));
    });
    document.getElementById('btn-workbench-generate')?.addEventListener('click', () => { AppState.setNovel(projectSelect.value); navigate('generate'); });
    document.getElementById('btn-workbench-edit-outline')?.addEventListener('click', () => { AppState.setNovel(projectSelect.value); navigate('outline'); });
    document.getElementById('btn-workbench-consistency')?.addEventListener('click', () => { AppState.setNovel(projectSelect.value); navigate('consistency'); });
    document.getElementById('btn-workbench-save')?.addEventListener('click', async event => {
        const projectName = projectSelect.value;
        const content = bodyEditor.value.trim();
        if (!projectName || !selectedChapter) return Modal.alert('请先选择项目和章节。', '提示');
        if (!content) return Modal.alert('章节正文不能为空。', '提示');
        const button = event.currentTarget;
        button.disabled = true;
        try {
            setSaveStatus('正在保存正文…');
            if (!generator.saveChapter(projectName, selectedChapter, content)) throw new Error('正文保存失败。');
            loadedBody = content;
            dirty = false;
            if (document.getElementById('workbench-sync-outline').checked) {
                setSaveStatus('正文已保存，AI正在同步大纲…');
                await outlineSync.sync(projectName, selectedChapter, content);
            }
            AppState.notify('chapterUpdated', { projectName, chapterIndex: selectedChapter });
            refreshWorkbench(selectedChapter);
            setSaveStatus('正文与资料已保存', 'success');
        } catch (error) {
            setSaveStatus('正文可能已保存，但后续同步失败', 'error');
            await Modal.alert(error.message, '保存结果');
        } finally { button.disabled = false; }
    });
    document.getElementById('btn-workbench-clear-chat')?.addEventListener('click', () => {
        document.getElementById('workbench-chat').innerHTML = '<div class="assistant-message">对话已清空，本地正文与项目资料未受影响。</div>';
        lastAssistantResult = '';
        chatHistory = [];
        document.getElementById('btn-workbench-apply').disabled = true;
        document.getElementById('btn-workbench-save-archive').disabled = true;
    });
    document.getElementById('btn-workbench-send')?.addEventListener('click', async event => {
        const projectName = projectSelect.value;
        if (!projectName || !selectedChapter) return Modal.alert('请先选择项目和章节。', '提示');
        const mode = document.getElementById('workbench-ai-mode').value;
        const input = document.getElementById('workbench-ai-input');
        const instruction = input.value.trim();
        const selection = selectedText();
        const taskRules = {
            ask: '与作者讨论剧情，给出具体可执行建议，不擅自续写整章。',
            optimize: '结合对话上下文，对作者选中的文字进行优化：保持事件、人物、设定与走向不变，改进表达、节奏与画面感。先简述你的优化思路（一两句），再直接输出优化后的文本。',
            polish: '只润色作者提供的文本，保持事件、人物、设定和结局不变，直接输出润色后的文本。',
            continue: '从现有正文结尾自然续写，严格遵守大纲和下一章边界，直接输出可追加的正文。',
            check: '检查正文与大纲、人物、世界规则和时间线的冲突，逐条指出依据，不直接修改正文。',
            extract: '提炼本章的章节设定：时间、地点、出场人物、核心事件，以及人物-情节-时空三者的关联。严格基于正文内容，不编造不猜测。按以下格式输出：\n【时间】\n【地点】\n【出场人物】（顿号分隔）\n【核心事件】\n【人物-情节-时空关联】\n【本章概述】（一两句话）',
            relations: '提炼全书已知的人物关系：身份关系、立场、情感、恩怨、约定。基于已提供的正文、大纲和状态，只写已经发生或明确提到的关系，不猜测。按以下格式输出：\n【人物关系】\n- 人物A ↔ 人物B：关系描述',
            storyline: '提炼当前故事线：主线、支线、已埋伏笔、已发生事件链。基于正文和大纲事实，不编造未发生的内容。按以下格式输出：\n【主线】\n【支线】\n【伏笔】（列出每条的埋设章节与状态）\n【事件链】（按章节顺序列出已发生的关键事件）',
            direction: '基于当前剧情、大纲和已有伏笔，规划后续章节的合理走向。不得凭空新增敌人、危机或伏笔，优先推进已有线索。按以下格式输出：\n【短期走向】（接下来1-3章）\n【中期走向】（3-10章）\n【待回收伏笔】'
        };
        const context = [];
        if (document.getElementById('workbench-context-outline').checked) context.push(`【本章大纲】\n${currentOutlineRaw}`);
        if (document.getElementById('workbench-context-previous').checked && selectedChapter > 1) {
            const previous = findChapterFile(path.join(projectDir(projectName), 'chapters'), selectedChapter - 1);
            if (previous) context.push(`【上一章正文结尾】\n${readText(previous.fullPath).slice(-3500)}`);
        }
        if (document.getElementById('workbench-context-settings').checked) context.push(projectSettingsContext(projectName));
        // 选中文字自动作为上下文（ask/optimize/check 等沟通类模式）
        if (selection.text && ['ask', 'optimize', 'check', 'extract', 'relations', 'storyline', 'direction'].includes(mode)) {
            context.push(`【作者选中的文字】\n${selection.text}`);
        }
        // 多轮对话记忆：最近 6 轮
        if (chatHistory.length) {
            const history = chatHistory.slice(-6).map(item => `${item.role === 'user' ? '作者' : 'AI'}：${item.text}`).join('\n');
            context.push(`【此前对话（供延续话题，勿重复回答）】\n${history}`);
        }
        const source = mode === 'polish' && selection.text ? selection.text : bodyEditor.value.slice(-12000);
        const userText = instruction || ({ ask: '分析本章接下来应该如何推进。', optimize: '优化这段选中的文字。', polish: '润色这段文字，去掉机械感。', continue: '继续写下去。', check: '检查本章存在的设定和衔接问题。', extract: '提炼本章的章节设定。', relations: '提炼目前已知的人物关系。', storyline: '提炼目前的故事线。', direction: '规划后续故事走向。' }[mode]);
        appendChat('user-message', userText);
        input.value = '';
        event.currentTarget.disabled = true;
        document.getElementById('workbench-ai-status').textContent = 'AI正在读取所选上下文…';
        try {
            const result = await llm.callLLM([
                { role: 'system', content: `你是长篇小说章节助手。${taskRules[mode]} 作者明确写出的事件优先级最高；不得把全书远期节点提前。` },
                { role: 'user', content: `${context.join('\n\n')}\n\n【当前处理文本】\n${source}\n\n【作者要求】\n${userText}` }
            ], { maxTokens: mode === 'continue' ? 5000 : 3500 });
            lastAssistantResult = result;
            chatHistory.push({ role: 'user', text: userText });
            chatHistory.push({ role: 'assistant', text: result });
            if (chatHistory.length > 40) chatHistory = chatHistory.slice(-40);
            const applyModes = ['polish', 'continue', 'optimize'];
            lastApplyRange = (applyModes.includes(mode) && selection.text)
                ? { start: selection.start, end: selection.end, mode }
                : { start: bodyEditor.value.length, end: bodyEditor.value.length, mode };
            appendChat('assistant-message', result);
            const archiveModes = ['extract', 'relations', 'storyline', 'direction'];
            document.getElementById('btn-workbench-apply').disabled = !applyModes.includes(mode);
            document.getElementById('btn-workbench-save-archive').disabled = !archiveModes.includes(mode);
            document.getElementById('workbench-ai-status').textContent = archiveModes.includes(mode)
                ? 'AI提炼结果已返回，可点击「保存到章节档案」持久化。'
                : applyModes.includes(mode)
                    ? 'AI结果已返回，可点击「应用到正文」替换选中文字。'
                    : 'AI结果已返回，应用前可先检查内容';
        } catch (error) {
            appendChat('assistant-message', `请求失败：${error.message}`);
            document.getElementById('workbench-ai-status').textContent = '请求失败';
        } finally { event.currentTarget.disabled = false; }
    });
    document.getElementById('btn-workbench-apply')?.addEventListener('click', () => {
        if (!lastAssistantResult || !lastApplyRange) return;
        const { start, end, mode } = lastApplyRange;
        const insertion = mode === 'continue' ? `\n\n${lastAssistantResult}` : lastAssistantResult;
        bodyEditor.value = bodyEditor.value.slice(0, start) + insertion + bodyEditor.value.slice(end);
        dirty = bodyEditor.value !== loadedBody;
        setSaveStatus('AI结果已应用，尚未保存', 'dirty');
        document.getElementById('btn-workbench-apply').disabled = true;
    });

    // 保存AI提炼结果为项目档案（章节设定/人物关系/故事线/故事走向）
    function extractField(text, label) {
        const match = String(text || '').match(new RegExp(`【${label}】\\s*([\\s\\S]*?)(?=\\n【|$)`));
        return match?.[1]?.trim() || '';
    }

    document.getElementById('btn-workbench-save-archive')?.addEventListener('click', async () => {
        const projectName = projectSelect.value;
        if (!projectName || !selectedChapter) return Modal.alert('请先选择项目和章节。', '提示');
        if (!lastAssistantResult) return Modal.alert('没有可保存的AI结果。', '提示');
        const mode = document.getElementById('workbench-ai-mode').value;
        const result = lastAssistantResult;
        const ok = await Modal.confirm('将AI提炼结果保存到项目档案，生成后续章节时会自动读取。确定保存？', '保存档案');
        if (!ok) return;

        let saved = false;
        if (mode === 'extract') {
            const time = extractField(result, '时间');
            const location = extractField(result, '地点');
            const charactersRaw = extractField(result, '出场人物');
            const events = extractField(result, '核心事件');
            const relations = extractField(result, '人物-情节-时空关联');
            const summary = extractField(result, '本章概述');
            saved = archive.saveChapterSettings(projectName, selectedChapter, {
                time,
                location,
                characters: charactersRaw ? charactersRaw.split(/[、,，\s]+/).filter(Boolean) : [],
                events,
                relations,
                summary
            });
        } else if (mode === 'relations') {
            saved = archive.save(projectName, 'relations', { text: result, updatedAt: new Date().toISOString() });
        } else if (mode === 'storyline') {
            saved = archive.save(projectName, 'storyline', { text: result, updatedAt: new Date().toISOString() });
        } else if (mode === 'direction') {
            saved = archive.save(projectName, 'direction', { text: result, updatedAt: new Date().toISOString() });
        } else {
            return Modal.alert('当前任务模式不支持保存档案。', '提示');
        }

        if (saved) {
            renderArchivePanels(projectName);
            document.getElementById('btn-workbench-save-archive').disabled = true;
            await Modal.alert('档案已保存，可在左侧「章节设定 / 人物关系 / 故事线 / 故事走向」标签中查看。', '保存成功');
        } else {
            await Modal.alert('档案保存失败，请检查项目目录权限。', '错误');
        }
    });

    const savedVolumeSize = Number(localStorage.getItem('workbench-volume-size') || 30);
    document.getElementById('workbench-volume-size').value = String(Math.max(5, Math.min(200, savedVolumeSize)));
    AppState.subscribe((type, value) => {
        if (type === 'projectListUpdated') fillProjects(value);
        if (type === 'novel' && value && value !== projectSelect.value) fillProjects(value);
        if (type === 'chapterUpdated' && value?.projectName === projectSelect.value) refreshWorkbench(value.chapterIndex);
    });
    fillProjects();

    // ===== 章节朗读（msedge-tts 甜美音色）=====
    let ttsAudios = [];
    let ttsStopFlag = false;

    function fillTtsVoices() {
        const sel = document.getElementById('workbench-tts-voice');
        if (!sel) return;
        sel.innerHTML = TtsEngine.VOICES.map(v =>
            `<option value="${v.id}"${v.id === 'zh-CN-XiaoxiaoNeural' ? ' selected' : ''}>${v.name}</option>`).join('');
    }

    function stopSpeak() {
        ttsStopFlag = true;
        ttsAudios.forEach(a => { try { a.pause(); a.src = ''; } catch (_) { /* ignore */ } });
        ttsAudios = [];
    }

    function ttsCleanup() {
        const playBtn = document.getElementById('btn-workbench-speak');
        const stopBtn = document.getElementById('btn-workbench-speak-stop');
        if (playBtn) playBtn.disabled = false;
        if (stopBtn) stopBtn.disabled = true;
        ttsAudios.forEach(a => { try { a.src = ''; } catch (_) { /* ignore */ } });
        ttsAudios = [];
    }

    function playTtsFiles(files) {
        return new Promise(resolve => {
            let index = 0;
            const status = document.getElementById('workbench-tts-status');
            const next = () => {
                if (ttsStopFlag || index >= files.length) { resolve(); return; }
                try {
                    const audio = new Audio('data:audio/mpeg;base64,' + fs.readFileSync(files[index]).toString('base64'));
                    ttsAudios.push(audio);
                    if (status) status.textContent = `正在朗读第 ${index + 1}/${files.length} 段…`;
                    audio.onended = () => { index += 1; next(); };
                    audio.onerror = () => { index += 1; next(); };
                    audio.play().catch(() => { index += 1; next(); });
                } catch (_) { index += 1; next(); }
            };
            next();
        });
    }

    async function speakChapter() {
        const text = bodyEditor.value.trim();
        if (!text) return Modal.alert('当前章节没有可朗读的正文。', '提示');
        const status = document.getElementById('workbench-tts-status');
        const voice = document.getElementById('workbench-tts-voice').value;
        const rate = Number(document.getElementById('workbench-tts-rate').value || 0);
        stopSpeak();
        ttsStopFlag = false;
        const playBtn = document.getElementById('btn-workbench-speak');
        const stopBtn = document.getElementById('btn-workbench-speak-stop');
        if (playBtn) playBtn.disabled = true;
        if (stopBtn) stopBtn.disabled = false;
        if (status) status.textContent = '正在生成语音（长章节需稍等）…';
        try {
            const files = await TtsEngine.synthesizeLong(text, { voice, rate });
            if (ttsStopFlag) { ttsCleanup(); return; }
            if (status) status.textContent = `共 ${files.length} 段，开始朗读…`;
            await playTtsFiles(files);
            if (!ttsStopFlag && status) status.textContent = '朗读完成';
        } catch (error) {
            if (status) status.textContent = `朗读失败：${error.message}`;
            Modal.alert(error.message, '朗读失败');
        } finally {
            ttsCleanup();
        }
    }

    document.getElementById('btn-workbench-speak')?.addEventListener('click', speakChapter);
    document.getElementById('btn-workbench-speak-stop')?.addEventListener('click', () => {
        stopSpeak();
        const status = document.getElementById('workbench-tts-status');
        if (status) status.textContent = '已停止朗读';
        ttsCleanup();
    });
    fillTtsVoices();
})();
