(function () {
    const fs = require('fs');
    const path = require('path');
    const { shell } = require('electron');
    const AppState = require('../utils/app-state');
    const LLMManager = require('../utils/llm-manager');
    const StoryCanvasManager = require('../utils/story-canvas-manager');
    const StoryArchive = require('../utils/story-archive');
    const OutlineGenerator = require('../utils/outline-generator');
    const ContinuityPlanner = require('../utils/continuity-planner');
    const WritingPromptLibrary = require('../utils/writing-prompt-library');
    const ProjectContextManager = require('../utils/project-context-manager');
    const ForeshadowTracker = require('../utils/foreshadow-tracker');
    const LongStorylineManager = require('../utils/long-storyline-manager');
    const { parseChapterArchiveResponse } = require('../utils/chapter-archive-parser');
    const { chapterNumber, findOutlineFile, outlineContent } = require('../utils/chapter-file-manager');
    const { latestExistingChapter } = require('../utils/chapter-workspace-resolver');
    const { buildChapterExpansionRules } = require('../utils/story-skill-adapter');

    const byId = id => document.getElementById(id);
    if (!byId('page-chapter-studio')) return;

    const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');
    const manager = new StoryCanvasManager(projectsRoot);
    const llm = new LLMManager();
    const archive = new StoryArchive(projectsRoot);
    const outlineGenerator = new OutlineGenerator();
    const continuityPlanner = new ContinuityPlanner(projectsRoot);
    const promptLibrary = new WritingPromptLibrary();
    const projectContextManager = new ProjectContextManager(projectsRoot);
    const foreshadowTracker = new ForeshadowTracker(projectsRoot);
    const longStorylineManager = new LongStorylineManager(projectsRoot);
    const TYPE_LABELS = StoryCanvasManager.MODULE_TYPES;
    const MODE_LABELS = StoryCanvasManager.AI_MODES;
    const MODE_INSTRUCTIONS = {
        novelize: '转换为可直接进入章节的小说化叙事，补足动作、场景与自然衔接，但不改变事实。',
        detail: '增加环境、动作、神态、心理与感官细节，不擅自改变事件结果。',
        conflict: '在作者允许的范围内强化阻碍、矛盾与对抗，让因果成立，不凭空制造无关敌人。',
        satisfaction: '强化反击、能力体现、身份反差或成果兑现等爽点，避免降智和机械打脸。',
        emotion: '强化人物情绪变化、关系张力与情感递进，保持人物性格一致。',
        pacing: '优化开头吸引力、信息释放、剧情推进与段落节奏，不删掉关键事实。'
    };

    let state = null;
    let selectedModuleId = '';
    let previousChapterText = '';
    let previousChapterOutline = '';
    let draggedModuleId = '';
    let loadToken = 0;
    let revision = 0;
    let savedRevision = 0;
    let saveTimer = null;
    let saveChain = Promise.resolve();
    let promptPresets = [];
    let plotPromptModuleId = '';
    let seedOptimizerController = null;
    const modulePromptControllers = new Map();

    const isCancelled = error => error?.name === 'AbortError' || error?.name === 'CanceledError' || error?.code === 'ERR_CANCELED';
    let plotPromptTypeFilter = '全部';
    let batchExpansionActive = false;

    const escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    function parseJsonLoose(text, label = '剧情拆分') {
        const cleaned = String(text || '')
            .replace(/^\uFEFF/, '')
            .replace(/```(?:json)?/gi, '')
            .replace(/```/g, '')
            .trim();
        const candidates = [cleaned];
        const objectStart = cleaned.indexOf('{');
        const objectEnd = cleaned.lastIndexOf('}');
        if (objectStart >= 0 && objectEnd > objectStart) candidates.push(cleaned.slice(objectStart, objectEnd + 1));
        const arrayStart = cleaned.indexOf('[');
        const arrayEnd = cleaned.lastIndexOf(']');
        if (arrayStart >= 0 && arrayEnd > arrayStart) candidates.push(cleaned.slice(arrayStart, arrayEnd + 1));

        for (const candidate of candidates) {
            const variants = [
                candidate,
                candidate
                    .replace(/[“”]/g, '"')
                    .replace(/[‘’]/g, "'")
                    .replace(/,\s*([}\]])/g, '$1')
            ];
            for (const variant of variants) {
                try {
                    const parsed = JSON.parse(variant);
                    return Array.isArray(parsed) ? { modules: parsed } : parsed;
                } catch (_) { /* 继续尝试下一个候选 */ }
            }
        }
        if (!cleaned) throw new Error(`AI 未返回可识别的${label}结果`);
        throw new Error(`AI 返回的${label}格式有误`);
    }

    function normalizeSplitModules(payload) {
        const source = Array.isArray(payload)
            ? payload
            : payload?.modules || payload?.plots || payload?.subplots || payload?.storyModules || payload?.items;
        if (!Array.isArray(source) || !source.length) throw new Error('AI 返回结果中没有可用的子剧情');
        const allowedTypes = new Set(['world', 'character', 'dialogue', 'climax', 'foreshadow', 'custom']);
        return source.map((item, index) => {
            if (typeof item === 'string') item = { content: item };
            const content = String(item?.content ?? item?.authorText ?? item?.description ?? item?.plot ?? item?.story ?? '').trim();
            if (!content) return null;
            const rawType = String(item?.type ?? item?.moduleType ?? 'custom').trim().toLowerCase();
            return {
                type: allowedTypes.has(rawType) ? rawType : 'custom',
                category: String(item?.category ?? item?.categoryName ?? item?.promptType ?? item?.label ?? '自定义').trim() || '自定义',
                title: String(item?.title ?? item?.name ?? item?.plotName ?? `子剧情${index + 1}`).trim() || `子剧情${index + 1}`,
                content,
                targetWords: Math.max(1, Math.round(Number(item?.targetWords ?? item?.words ?? item?.wordCount) || 1)),
                plotPromptText: String(item?.plotPromptText ?? item?.prompt ?? item?.writingPrompt ?? '').trim()
            };
        }).filter(Boolean);
    }

    async function parseSplitResultWithRepair(result) {
        try {
            return normalizeSplitModules(parseJsonLoose(result));
        } catch (firstError) {
            setStatus('AI 已返回内容，但格式不规范，正在自动修复后继续拆分……');
            const repaired = await llm.callLLM([
                {
                    role: 'system',
                    content: '你是 JSON 格式修复器。把输入内容整理为严格 JSON：{"modules":[{"type":"custom","category":"中文分类","title":"子剧情名","content":"完整剧情要求","targetWords":300,"plotPromptText":"扩写提示词"}]}。保留原信息，不新增剧情。type 只能是 world、character、dialogue、climax、foreshadow、custom。只输出 JSON，不要代码块或解释。'
                },
                { role: 'user', content: String(result || '') }
            ], { temperature: 0.05, maxTokens: 6000 });
            try {
                return normalizeSplitModules(parseJsonLoose(repaired));
            } catch (_) {
                throw new Error(`AI 剧情拆分结果无法自动修复：${firstError.message}。原有子剧情已保留，请重试`);
            }
        }
    }

    function setStatus(message, tone = '') {
        const node = byId('canvas-status');
        node.textContent = message;
        node.dataset.tone = tone;
    }

    function setSaveState(text, tone = '') {
        const node = byId('canvas-save-state');
        node.textContent = text;
        node.dataset.tone = tone;
    }

    function setBusy(button, busy, label) {
        if (!button) return;
        if (busy) {
            button.dataset.originalText = button.textContent;
            button.textContent = label || '处理中…';
            button.disabled = true;
            button.setAttribute('aria-busy', 'true');
        } else {
            button.textContent = button.dataset.originalText || button.textContent;
            button.disabled = false;
            button.removeAttribute('aria-busy');
        }
    }

    function guard(button, label, action) {
        return async () => {
            if (button?.disabled) return;
            setBusy(button, true, label);
            try {
                await action();
            } catch (error) {
                setStatus(error.message || String(error), 'error');
                if (window.Modal?.alert) await window.Modal.alert(error.message || String(error), '操作未完成');
            } finally {
                setBusy(button, false);
                updateActionStates();
            }
        };
    }

    async function projectNames() {
        try {
            const entries = await fs.promises.readdir(projectsRoot, { withFileTypes: true });
            return entries.filter(entry => entry.isDirectory()).map(entry => entry.name).sort((a, b) => a.localeCompare(b, 'zh-CN'));
        } catch (_) {
            return [];
        }
    }

    async function latestChapter(project) {
        const [chapterFiles, canvasFiles] = await Promise.all([
            fs.promises.readdir(path.join(projectsRoot, project, 'chapters')).catch(() => []),
            fs.promises.readdir(path.join(projectsRoot, project, 'chapter-canvases')).catch(() => [])
        ]);
        return latestExistingChapter(chapterFiles, canvasFiles);
    }

    async function readChapter(project, chapterIndex) {
        if (!project || chapterIndex < 1) return '';
        try {
            const dir = path.join(projectsRoot, project, 'chapters');
            const files = await fs.promises.readdir(dir);
            const file = files.find(name => name.toLowerCase().endsWith('.txt') && chapterNumber(name) === Number(chapterIndex));
            return file ? await fs.promises.readFile(path.join(dir, file), 'utf8') : '';
        } catch (_) {
            return '';
        }
    }

    async function readOutline(project, chapterIndex) {
        if (!project || chapterIndex < 1) return '';
        try {
            const entry = findOutlineFile(path.join(projectsRoot, project, 'storylines'), chapterIndex);
            if (!entry) return '';
            return outlineContent(JSON.parse(await fs.promises.readFile(entry.fullPath, 'utf8')));
        } catch (_) { return ''; }
    }

    async function loadProjectContext(project) {
        return projectContextManager.buildPromptContext(project, { maxCharacters: 60000, currentChapter: state?.chapterIndex || 1 }) || '暂无额外项目设定。';
    }

    async function refreshProjects(preferred = '') {
        const select = byId('canvas-project');
        const items = await projectNames();
        const current = preferred || select.value || AppState.getNovel();
        select.innerHTML = '<option value="">选择项目…</option>' + items.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
        if (items.includes(current)) select.value = current;
        else if (items.length) select.value = items[0];
        return select.value;
    }

    function activeModule() {
        return state?.modules.find(module => module.id === selectedModuleId) || null;
    }

    function refreshPromptPresets() {
        promptLibrary.syncFromRewriteLibrary(path.join(process.cwd(), 'userdata', 'rewrite-library'));
        promptPresets = promptLibrary.list();
        renderPromptLibraryPage();
        return promptPresets;
    }

    function promptType(item) {
        return String(item?.promptType || item?.tags?.[0] || '其他剧情').trim() || '其他剧情';
    }

    function renderPlotPromptDialog() {
        const typesHost = byId('canvas-plot-prompt-types');
        const listHost = byId('canvas-plot-prompt-list');
        if (!typesHost || !listHost) return;
        const groups = promptLibrary.listTypes();
        typesHost.innerHTML = groups.length
            ? groups.map(group => {
                const first = group.prompts[0];
                return `<button type="button" class="plot-prompt-type-choice" data-use-plot-prompt="${escapeHtml(first.id)}">
                    <span>${escapeHtml(group.type)}</span><b>${group.count}</b>
                    <aside class="plot-prompt-hover-detail" role="tooltip"><strong>${escapeHtml(group.type)}</strong><small>${escapeHtml(first.title)} · ${escapeHtml(first.sourceBook || '素材库')}${first.sourceChapter ? ` · ${escapeHtml(first.sourceChapter)}` : ''}</small><p>${escapeHtml(first.promptText)}</p>${group.count > 1 ? `<em>此分类共 ${group.count} 条，默认使用最近同步的一条；可到左侧“提示词库”查看全部。</em>` : ''}</aside>
                </button>`;
            }).join('')
            : '<span class="page-hint">尚无可选分类</span>';
        listHost.innerHTML = '';
    }

    function renderPromptLibraryPage() {
        const host = byId('prompt-library-type-list');
        if (!host) return;
        const groups = promptLibrary.listTypes();
        host.innerHTML = groups.length ? groups.map(group => `<article class="prompt-library-type-card">
            <header><strong>${escapeHtml(group.type)}</strong><span>${group.count} 条</span></header>
            <div>${group.prompts.map(item => `<button type="button" class="prompt-library-prompt-chip">
                <span>${escapeHtml(item.title)}</span><small>${escapeHtml(item.sourceBook || '素材库')}</small>
                <aside class="plot-prompt-hover-detail" role="tooltip"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.sourceBook || '素材库')} ${item.sourceChapter ? `· ${escapeHtml(item.sourceChapter)}` : ''}</small><p>${escapeHtml(item.promptText)}</p></aside>
            </button>`).join('')}</div>
        </article>`).join('') : '<p class="page-hint">尚无提示词，请先到“素材拆解”分析章节，解析结果会自动同步到这里。</p>';
    }

    function openPlotPromptDialog(module, preferredType = '') {
        if (!module) throw new Error('请选择一个剧情模块');
        refreshPromptPresets();
        plotPromptModuleId = module.id;
        const types = [...new Set(promptPresets.map(promptType))];
        plotPromptTypeFilter = preferredType && types.includes(preferredType) ? preferredType : (types[0] || '');
        byId('canvas-plot-prompt-search').value = '';
        renderPlotPromptDialog();
        const dialog = byId('canvas-plot-prompt-dialog');
        if (!dialog.open) dialog.showModal();
    }

    function closePlotPromptDialog() {
        const dialog = byId('canvas-plot-prompt-dialog');
        if (dialog?.open) dialog.close();
    }

    function applyPlotPrompt(promptId) {
        const module = state?.modules.find(item => item.id === plotPromptModuleId);
        const selected = promptPresets.find(item => item.id === promptId);
        if (!module || !selected) return;
        module.plotPromptId = selected.id;
        module.plotPromptType = promptType(selected);
        module.plotPromptText = selected.promptText;
        module.promptEditedAt = new Date().toISOString();
        touch();
        closePlotPromptDialog();
        renderModuleList();
        selectModule(module.id);
        setStatus(`已把“${selected.title}”填入《${module.title}》的子剧情提示词。`, 'success');
    }

    function touch() {
        revision += 1;
        if (state) state.updatedAt = new Date().toISOString();
        setSaveState('未保存', 'dirty');
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = null;
            persistSnapshot();
        }, 180);
    }

    function persistSnapshot() {
        if (!state?.project) return saveChain;
        const snapshot = JSON.parse(JSON.stringify(state));
        const snapshotRevision = revision;
        setSaveState('保存中…', 'saving');
        saveChain = saveChain.then(() => manager.save(snapshot)).then(() => {
            if (snapshotRevision > savedRevision) savedRevision = snapshotRevision;
            if (revision === savedRevision) setSaveState('已自动保存', 'saved');
        }).catch(error => {
            setSaveState('保存失败', 'error');
            setStatus(error.message, 'error');
        });
        return saveChain;
    }

    async function flushSave() {
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
            persistSnapshot();
        }
        await saveChain;
    }

    function moduleExpansionStatus(module) {
        if (module.status === 'generating') return 'AI扩写中…';
        if (module.aiText?.trim()) return '已扩写';
        if (module.status === 'error') return '扩写失败，可重试';
        return '待扩写';
    }

    function modulePairMarkup(module, index, overviewIndex = 0) {
        const status = moduleExpansionStatus(module);
        const typeLabel = manager.moduleCategoryLabel(module);
        const sourceLabel = module.source === 'overview-ai' ? `AI剧情 ${overviewIndex}` : '作者内容';
        const typeModeOptions = `<option value="auto" ${module.typeMode === 'auto' ? 'selected' : ''}>自动</option><option value="custom" ${module.typeMode !== 'auto' ? 'selected' : ''}>自定义</option>`;
        const modeOptions = Object.entries(MODE_LABELS).map(([value, label]) => `<option value="${escapeHtml(value)}" ${(module.optimizeMode || 'novelize') === value ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('');
        const targetWords = Math.max(0, Number(module.targetWords) || 0);
        if (!String(module.writingPrompt || '').trim()) module.writingPrompt = manager.buildDefaultWritingPrompt(module);
        const selectedPreset = promptPresets.find(item => item.id === module.plotPromptId);
        const availablePromptTypes = [...new Set(promptPresets.map(promptType))];
        const preferredPromptType = module.plotPromptBrowseType || selectedPreset?.promptType || '';
        const promptTypeOptions = availablePromptTypes.length
            ? `<option value="">选择解析提示词类型…</option>${availablePromptTypes.map(type => `<option value="${escapeHtml(type)}" ${preferredPromptType === type ? 'selected' : ''}>${escapeHtml(type)}（${promptPresets.filter(item => promptType(item) === type).length}条）</option>`).join('')}`
            : '<option value="">暂无解析提示词，请先到素材拆解分析章节</option>';
        const plotPromptLabel = selectedPreset
            ? `${selectedPreset.promptType || selectedPreset.tags?.[0] || '剧情'} · ${selectedPreset.title}`
            : (module.plotPromptType || (module.plotPromptText?.trim() ? '自定义剧情提示词' : '尚未选择素材提示词'));
        return `<article class="module-pair-row ${module.id === selectedModuleId ? 'selected' : ''}" draggable="true" data-module-id="${escapeHtml(module.id)}">
                <section class="pair-author" aria-label="第${index + 1}条作者剧情">
                    <div class="pair-card-head">
                        <button class="module-drag" type="button" title="拖动整行排序" aria-label="拖动剧情${index + 1}">⋮⋮</button>
                        <span class="module-order">${index + 1}</span><strong>${sourceLabel}</strong><span class="pair-category-badge" data-role="category">${escapeHtml(typeLabel)}</span>
                        <div class="module-card-actions"><button type="button" data-module-action="duplicate">复制</button><button type="button" data-module-action="delete">删除</button></div>
                    </div>
                    <div class="pair-meta-fields">
                        <label class="form-label">模块类型<select class="form-select" data-module-field="typeMode">${typeModeOptions}</select></label>
                        <label class="form-label">分类名称（可修改）<input class="form-input" data-module-field="categoryName" value="${escapeHtml(typeLabel)}" placeholder="例如：对话、系统升级"></label>
                        <label class="form-label">剧情名称<input class="form-input" data-module-field="title" value="${escapeHtml(module.title || `剧情${index + 1}`)}" placeholder="例如：核心剧情"></label>
                    </div>
                    <label class="form-label pair-text-field">作者剧情输入<textarea class="form-textarea pair-author-text" data-module-field="authorText" placeholder="写下本条剧情、对白、冲突或伏笔……">${escapeHtml(module.authorText || '')}</textarea></label>
                </section>
                <section class="pair-ai" aria-label="第${index + 1}条 AI 扩写">
                    <div class="pair-card-head"><span class="pair-link-badge">对应 ${index + 1}</span><span class="pair-category-badge" data-role="category">${escapeHtml(typeLabel)}</span><strong>${escapeHtml(module.title || `剧情${index + 1}`)}</strong><em data-role="status" data-state="${escapeHtml(module.status || 'draft')}">${status}</em></div>
                    <div class="pair-ai-toolbar">
                        <label class="form-label">AI优化模式<select class="form-select" data-module-field="optimizeMode">${modeOptions}</select></label>
                        <label class="form-label pair-target-words">目标字数<input class="form-input" type="number" min="1" step="1" data-module-field="targetWords" value="${targetWords}"></label>
                        <button class="btn btn-primary" type="button" data-module-action="expand" ${module.authorText?.trim() ? '' : 'disabled'}>${module.status === 'generating' ? 'AI扩写中…' : 'AI扩写子剧情'}</button>
                    </div>
                    <section class="pair-plot-prompt" aria-label="当前子剧情的独立提示词">
                        <div class="pair-plot-prompt-head"><div><strong>子剧情提示词</strong><span data-role="plot-prompt-label">${escapeHtml(plotPromptLabel)}</span></div></div>
                        <div class="pair-plot-prompt-picker"><label class="form-label">解析提示词类型<select class="form-select" data-module-prompt-type>${promptTypeOptions}</select></label><button class="btn btn-secondary" type="button" data-module-action="choose-plot-prompt">查看并选择提示词</button></div>
                        <textarea class="form-textarea" data-module-field="plotPromptText" placeholder="从素材拆解提示词类型中选择后自动填入；也可以直接写本条剧情的场景、对话、节奏、爽点、伏笔和细节要求。">${escapeHtml(module.plotPromptText || '')}</textarea>
                        <div class="pair-plot-prompt-actions"><button class="btn btn-secondary" type="button" data-module-action="clear-plot-prompt">清空</button><button class="btn btn-danger" type="button" data-module-action="stop-optimize-plot-prompt" ${modulePromptControllers.has(module.id) ? '' : 'hidden'}>停止优化</button><button class="btn btn-secondary" type="button" data-module-action="optimize-plot-prompt" ${modulePromptControllers.has(module.id) ? 'disabled' : ''}>AI优化本条剧情提示词</button></div>
                    </section>
                    <label class="form-label pair-text-field"><span class="pair-output-heading"><span>AI子剧情扩写（章节大纲素材，可修改）</span><span class="pair-word-count" data-role="word-count">正文预算 ${targetWords} 字 · ${module.aiText?.trim() ? '大纲素材已完成' : '等待扩写'}</span></span><textarea class="form-textarea pair-ai-text" data-module-field="aiText" placeholder="AI会结合作者剧情、连续性设定和所选提示词，扩写成详细的子剧情大纲素材。">${escapeHtml(module.aiText || '')}</textarea></label>
                </section>
            </article>`;
    }

    function renderModuleList() {
        const list = byId('module-pair-list');
        const modules = state?.modules || [];
        let overviewIndex = 0;
        byId('canvas-module-count').textContent = modules.length;
        list.innerHTML = modules.map((module, index) => modulePairMarkup(module, index, module.source === 'overview-ai' ? ++overviewIndex : 0)).join('');
        renderAllocationSummary();
        renderCurrentSummary();
        renderExpansionProgress();
    }

    function renderExpansionProgress() {
        const modules = (state?.modules || []).filter(module => module.authorText?.trim());
        const completedCount = modules.filter(module => module.aiText?.trim()).length;
        const failedCount = modules.filter(module => module.status === 'error' && !module.aiText?.trim()).length;
        const generating = modules.filter(module => module.status === 'generating');
        const pendingCount = Math.max(0, modules.length - completedCount - failedCount - generating.length);
        const progress = modules.length ? Math.round((completedCount / modules.length) * 100) : 0;
        const text = byId('canvas-expansion-progress-text');
        const bar = byId('canvas-expansion-progress-bar');
        const track = bar?.parentElement;
        if (text) {
            const runningText = generating.length ? ` · 正在扩写：${generating.map(module => module.title || '未命名剧情').join('、')}` : '';
            text.textContent = modules.length
                ? `已完成 ${completedCount} / ${modules.length} · 待扩写 ${pendingCount} · 失败 ${failedCount}${runningText}`
                : '尚无可扩写的子剧情';
        }
        if (bar) bar.style.width = `${progress}%`;
        if (track) {
            track.setAttribute('aria-valuemax', String(modules.length));
            track.setAttribute('aria-valuenow', String(completedCount));
        }
        byId('canvas-expansion-progress')?.classList.toggle('is-running', batchExpansionActive || generating.length > 0);
        byId('canvas-expansion-progress')?.classList.toggle('has-errors', failedCount > 0);
    }

    function renderAllocationSummary() {
        const node = byId('canvas-word-allocation-summary');
        if (!node) return;
        const modules = state?.modules || [];
        const target = Math.max(0, Number(state?.targetWordCount) || 0);
        const allocated = modules.reduce((sum, module) => sum + Math.max(0, Number(module.targetWords) || 0), 0);
        const planned = modules.filter(module => module.aiText?.trim()).length;
        node.textContent = `正文预算 ${allocated} / ${target} 字 · 已完成 ${planned} / ${modules.length} 条子剧情大纲`;
        node.classList.toggle('ok', Boolean(target) && allocated === target);
        node.classList.toggle('warn', Boolean(target) && allocated !== target);
        const boardTarget = byId('canvas-board-target-words');
        if (boardTarget && boardTarget !== document.activeElement) boardTarget.value = target || 3000;
    }

    function renderCompletion() {
        const panel = byId('canvas-completion-panel');
        const completion = state?.completion;
        if (!panel) return;
        panel.hidden = !completion;
        if (!completion) return;
        byId('canvas-completion-status').textContent = completion.completedAt
            ? `第${state.chapterIndex}章档案已于 ${new Date(completion.completedAt).toLocaleString('zh-CN')} 整理完成，并已注入后续大纲。`
            : '本章续写档案已整理。';
        byId('canvas-completion-storyline').textContent = completion.storyline || '暂无';
        byId('canvas-completion-relations').textContent = completion.characterRelations || '暂无';
        byId('canvas-completion-character-plots').textContent = completion.characterPlots || '暂无';
        byId('canvas-next-outline-output').value = completion.nextOutline || '';
        byId('btn-canvas-enter-next').disabled = !completion.nextOutline;
    }

    function syncWordCount(row, module) {
        const node = row?.querySelector('[data-role="word-count"]');
        if (!node) return;
        const target = Math.max(0, Number(module.targetWords) || 0);
        node.textContent = `正文预算 ${target} 字 · ${module.aiText?.trim() ? '大纲素材已完成' : '等待扩写'}`;
        node.classList.toggle('good', Boolean(module.aiText?.trim()));
        node.classList.remove('over');
        node.classList.toggle('under', !module.aiText?.trim());
        renderAllocationSummary();
    }

    function renderOverview() {
        const input = byId('canvas-story-overview');
        if (input && input !== document.activeElement) input.value = state?.storyOverview || '';
        const meta = byId('canvas-overview-meta');
        const length = String(state?.storyOverview || '').replace(/\s/g, '').length;
        const splitCount = state?.modules?.filter(module => module.source === 'overview-ai').length || 0;
        if (!state?.project) meta.textContent = '选择项目后开始书写，内容会自动保存。';
        else if (state.storyOverviewSplitAt) meta.textContent = `已保存 ${length} 字，上次拆分得到 ${splitCount} 条 AI剧情；补充后可重新拆分。`;
        else meta.textContent = length ? `已输入 ${length} 字，正在自动保存。` : '内容会自动保存，刷新页面不会丢失。';
        const seedTarget = Math.max(80, Math.min(1000, Number(state?.storyOverviewTargetWords) || 200));
        const targetInput = byId('canvas-seed-target-words');
        if (targetInput && targetInput !== document.activeElement) targetInput.value = seedTarget;
        const seedStatus = byId('canvas-seed-word-status');
        if (seedStatus) seedStatus.textContent = `当前 ${length} 字 / 目标 ${seedTarget} 字`;
    }

    function syncModuleRow(module) {
        const row = module && byId('module-pair-list').querySelector(`[data-module-id="${CSS.escape(module.id)}"]`);
        if (!row) return;
        const statusNode = row.querySelector('[data-role="status"]');
        statusNode.textContent = moduleExpansionStatus(module);
        statusNode.dataset.state = module.status || 'draft';
        const aiText = row.querySelector('[data-module-field="aiText"]');
        if (aiText && aiText !== document.activeElement) aiText.value = module.aiText || '';
        const expand = row.querySelector('[data-module-action="expand"]');
        if (expand && module.status !== 'generating') expand.disabled = !module.authorText?.trim();
        syncWordCount(row, module);
        renderCurrentSummary();
        renderExpansionProgress();
    }

    function selectModule(id, focus = false) {
        if (!state?.modules.some(module => module.id === id)) return;
        selectedModuleId = id;
        byId('module-pair-list').querySelectorAll('[data-module-id]').forEach(row => row.classList.toggle('selected', row.dataset.moduleId === id));
        if (focus) byId('module-pair-list').querySelector(`[data-module-id="${CSS.escape(id)}"] [data-module-field="title"]`)?.focus();
    }

    function renderCurrentSummary() {
        const modules = state?.modules || [];
        const expanded = modules.filter(module => module.aiText?.trim()).length;
        byId('canvas-current-summary').textContent = `${modules.length} 个剧情模块，${expanded} 个已完成AI扩写。`;
    }

    function renderTimeline() {
        const items = state ? manager.buildTimeline(state) : [];
        byId('canvas-timeline').innerHTML = items.length ? items.map(item => `<article><span>${item.index}</span><div><b>${escapeHtml(item.title)}</b><em>${escapeHtml(item.type)}</em><p>${escapeHtml(item.summary || '等待填写剧情内容')}</p></div></article>`).join('') : '<p class="canvas-empty-result">暂无剧情模块。</p>';
    }

    function renderRelations() {
        const relations = state ? manager.buildRelations(state) : { nodes: [], edges: [] };
        if (!relations.nodes.length) {
            byId('canvas-relations').innerHTML = '<p class="canvas-empty-result">添加剧情模块后自动生成关系图。</p>';
            return;
        }
        byId('canvas-relations').innerHTML = relations.nodes.map((node, index) => `<div class="relation-chain-item"><article><span>${escapeHtml(node.type)}</span><b>${escapeHtml(node.label)}</b></article>${index < relations.edges.length ? `<i>→<small>${escapeHtml(relations.edges[index].kind)}</small></i>` : ''}</div>`).join('');
    }

    function renderDiagnostics() {
        const groups = state?.diagnostics?.length ? state.diagnostics : (state ? manager.quickInspect(state) : []);
        const aiReport = String(state?.aiDiagnostic || '').trim();
        byId('canvas-diagnostics').innerHTML = groups.map(group => `<article><h4>${escapeHtml(group.label)}</h4>${group.items.length ? `<ul>${group.items.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '<p class="check-pass">未发现明显问题</p>'}</article>`).join('') + (aiReport ? `<article class="ai-diagnostic-report"><h4>AI深度检测</h4><p>${escapeHtml(aiReport)}</p></article>` : '');
    }

    function renderContinuity() {
        const previous = previousChapterText.trim();
        byId('canvas-previous-summary').textContent = previous ? `已读取上一章 ${previous.replace(/\s+/g, '').length} 字。` : (state?.chapterIndex === 1 ? '第一章，无上一章内容。' : '没有找到上一章正文。');
        byId('canvas-next-summary').textContent = state?.nextChapterPlan?.trim() || '尚未规划下一章方向。';
        byId('canvas-next-plan').value = state?.nextChapterPlan || '';
        byId('canvas-continuity').innerHTML = `<div class="continuity-grid"><article><span>上一章事实</span><p>${escapeHtml(previous ? previous.slice(-700) : '无可用上一章正文')}</p></article><article><span>当前章节目标</span><p>${escapeHtml((state?.modules || []).map(module => module.title).filter(Boolean).join(' → ') || '等待添加剧情模块')}</p></article><article><span>下一章规划</span><p>${escapeHtml(state?.nextChapterPlan || '可在下方填写后续发展、新冲突和伏笔。')}</p></article></div>`;
    }

    function renderDerivedViews() {
        renderOverview();
        renderCurrentSummary();
        renderTimeline();
        renderRelations();
        renderDiagnostics();
        renderContinuity();
        renderCompletion();
    }

    function updateActionStates() {
        const usable = Boolean(state?.project && state.modules.some(module => String(module.authorText || module.aiText || '').trim()));
        byId('btn-canvas-split-overview').disabled = !state?.project || !String(state?.storyOverview || '').trim();
        byId('btn-canvas-open-seed-optimizer').disabled = !state?.project || !String(state?.storyOverview || '').trim();
        byId('btn-canvas-allocate-words').disabled = !state?.project || !state?.modules?.length;
        byId('module-pair-list').querySelectorAll('[data-module-id]').forEach(row => {
            const module = state?.modules.find(item => item.id === row.dataset.moduleId);
            const button = row.querySelector('[data-module-action="expand"]');
            if (button && module?.status !== 'generating') button.disabled = !module?.authorText?.trim();
        });
        byId('btn-canvas-expand-pending').disabled = !state?.modules.some(module => module.authorText?.trim() && !module.aiText?.trim());
        byId('btn-canvas-fuse').disabled = !usable;
        byId('btn-canvas-generate-prose').disabled = !String(byId('canvas-chapter-outline-output').value || '').trim();
        byId('btn-canvas-inspect').disabled = !usable;
        byId('btn-canvas-save-chapter').disabled = !String(byId('canvas-chapter-output').value || '').trim();
        byId('btn-canvas-send-review').disabled = !String(byId('canvas-chapter-output').value || '').trim();
        byId('btn-canvas-complete-next').disabled = !String(byId('canvas-chapter-output').value || '').trim();
    }

    async function loadCanvas(project, chapterIndex) {
        const token = ++loadToken;
        await flushSave();
        if (!project) {
            state = null;
            selectedModuleId = '';
            byId('canvas-story-overview').value = '';
            renderModuleList();
            renderOverview();
            setStatus('请选择小说项目。');
            setSaveState('尚未加载');
            return;
        }
        setStatus(`正在载入第${chapterIndex}章画布…`);
        const [canvas, previous, previousOutline, existingBody] = await Promise.all([
            manager.load(project, chapterIndex),
            readChapter(project, chapterIndex - 1),
            readOutline(project, chapterIndex - 1),
            readChapter(project, chapterIndex)
        ]);
        if (token !== loadToken) return;
        state = canvas;
        if (!state.fusedChapter && existingBody) state.fusedChapter = existingBody;
        previousChapterText = previous;
        previousChapterOutline = previousOutline;
        selectedModuleId = state.modules[0]?.id || '';
        revision = 0;
        savedRevision = 0;
        byId('canvas-chapter-title').value = state.chapterTitle;
        byId('canvas-target-words').value = state.targetWordCount;
        byId('canvas-board-target-words').value = state.targetWordCount;
        byId('canvas-story-overview').value = state.storyOverview || '';
        byId('canvas-seed-target-words').value = state.storyOverviewTargetWords || 200;
        byId('canvas-chapter-outline-output').value = state.fusedOutline || '';
        byId('canvas-chapter-output').value = state.fusedChapter || '';
        renderModuleList();
        renderOverview();
        renderContinuity();
        renderCompletion();
        renderContinuityPlannerSummary();
        setSaveState('已加载', 'saved');
        setStatus(`第${state.chapterIndex}章画布已就绪，可直接添加和编排剧情。`, 'success');
        updateActionStates();
    }

    function addModule(type = 'custom') {
        if (!state) return setStatus('请先选择小说项目。', 'error');
        const module = manager.createModule(type, state.modules.length);
        state.modules.push(module);
        selectedModuleId = module.id;
        touch();
        byId('module-pair-list').insertAdjacentHTML('beforeend', modulePairMarkup(module, state.modules.length - 1));
        byId('canvas-module-count').textContent = state.modules.length;
        renderCurrentSummary();
        selectModule(module.id, true);
        setStatus('已新增剧情模块。', 'success');
    }

    function duplicateModule(id) {
        const source = state?.modules.find(module => module.id === id);
        if (!source) return;
        const index = state.modules.indexOf(source);
        const copy = { ...source, id: manager.createModule(source.type).id, title: `${source.title || '剧情'} 副本`, status: source.aiText ? 'ready' : 'draft' };
        state.modules.splice(index + 1, 0, copy);
        state.modules.forEach((module, order) => { module.order = order; });
        selectedModuleId = copy.id;
        touch();
        renderModuleList();
        selectModule(copy.id, true);
    }

    function deleteModule(id) {
        if (!state) return;
        const index = state.modules.findIndex(module => module.id === id);
        if (index < 0) return;
        state.modules.splice(index, 1);
        if (!state.modules.length) state.modules.push(manager.createModule('custom', 0));
        state.modules.forEach((module, order) => { module.order = order; });
        selectedModuleId = state.modules[Math.min(index, state.modules.length - 1)].id;
        touch();
        renderModuleList();
        selectModule(selectedModuleId);
        setStatus('剧情模块已删除。', 'success');
    }

    function reorderModules(sourceId, targetId) {
        if (!state || sourceId === targetId) return;
        const from = state.modules.findIndex(module => module.id === sourceId);
        const to = state.modules.findIndex(module => module.id === targetId);
        if (from < 0 || to < 0) return;
        const [moved] = state.modules.splice(from, 1);
        state.modules.splice(to, 0, moved);
        state.modules.forEach((module, order) => { module.order = order; });
        touch();
        renderModuleList();
        selectModule(sourceId);
        setStatus('剧情顺序已更新。', 'success');
    }

    async function expandOne(module) {
        if (!module?.authorText?.trim()) throw new Error(`《${module?.title || '未命名剧情'}》还没有作者输入内容`);
        module.status = 'generating';
        syncModuleRow(module);
        try {
        const typeName = manager.moduleCategoryLabel(module);
        const mode = module.optimizeMode || 'novelize';
        const targetWords = Math.max(60, Number(module.targetWords) || Math.round(state.targetWordCount / Math.max(1, state.modules.length)));
        const projectContext = await loadProjectContext(state.project);
        const globalModuleInstruction = String(module.writingPrompt || manager.buildDefaultWritingPrompt(module)).trim();
        const plotPrompt = String(module.plotPromptText || '').trim();
        const result = await llm.callLLM([
            { role: 'system', content: `你是长篇小说的子剧情规划师。现在只扩写一个“${typeName}”剧情模块，把作者的简述发展成可用于串联章节大纲的详细剧情素材。${MODE_INSTRUCTIONS[mode]}作者给出的事实、人物身份、时间顺序和剧情结果不可擅自更改。本模块最终正文预算约${targetWords}字，因此要规划与该篇幅匹配的有效事件量，但此时不要写成完整小说正文。

${buildChapterExpansionRules()}

按“发生地点与时间—在场人物及状态—触发事件—行动与对话重点—冲突或情绪变化—结果—与下一条剧情的衔接”组织。只输出本条子剧情大纲素材，不解释，不写标题，不使用代码块。` },
            { role: 'user', content: `【章节】第${state.chapterIndex}章《${state.chapterTitle}》\n【模块】${module.title}\n【本模块最终正文预算】${targetWords}字\n\n【全书与模块基础写作规则｜始终遵守】\n${globalModuleInstruction}\n\n【本条子剧情提示词｜只作用于当前模块】\n${plotPrompt || '未选择素材剧情提示词，请严格按作者剧情自然规划。'}\n\n【既有逐章故事线与连续性设定｜必须遵守】\n${projectContext}\n\n【上一章大纲】\n${previousChapterOutline.slice(-6000) || '第一章或未找到上一章大纲'}\n\n【上一章正文末尾】\n${previousChapterText.slice(-5000) || '第一章或无上一章内容'}\n\n【作者原始剧情】\n${module.authorText}\n\n请从上一章结尾自然续接，并按“${MODE_LABELS[mode]}”模式扩写为详细的子剧情大纲素材。` }
        ], { temperature: 0.55, maxTokens: 3000 });
        module.aiText = String(result || '').trim();
        module.status = 'ready';
        module.updatedAt = new Date().toISOString();
        touch();
        syncModuleRow(module);
        return module;
        } catch (error) {
            module.status = 'error';
            module.updatedAt = new Date().toISOString();
            touch();
            syncModuleRow(module);
            throw error;
        }
    }

    async function optimizeModulePrompt(module) {
        if (!module) throw new Error('请选择剧情模块');
        if (!String(module.authorText || '').trim()) throw new Error('请先填写本条作者剧情，再优化子剧情提示词');
        if (modulePromptControllers.has(module.id)) throw new Error('本条提示词正在优化，请稍候或先停止');
        const controller = new AbortController();
        modulePromptControllers.set(module.id, controller);
        renderModuleList();
        try {
            const projectContext = await loadProjectContext(state.project);
            const currentPrompt = String(module.plotPromptText || '').trim();
            const result = await llm.callLLM([
            { role: 'system', content: '你是小说写作提示词优化专家。采用“拆解意图与实体—诊断缺失和歧义—补全角色/背景/任务/限制—交付可执行提示词”的方法优化。最终提示词必须包含【角色】【背景】【任务】【写作方法】【规则与限制】【输出格式】【工作流程】；明确人物一致性、场景、时间、情感、字数和不得擅改剧情结果等约束。禁止要求模型展示内部思考过程。只输出优化后的完整提示词，不解释，不使用Markdown代码块。' },
            { role: 'user', content: `【章节】第${state.chapterIndex}章《${state.chapterTitle}》\n【模块分类】${manager.moduleCategoryLabel(module)}\n【模块名称】${module.title}\n【目标字数】${module.targetWords || 0}字\n【作者剧情】\n${module.authorText || '尚未填写'}\n\n【人物与故事连续性】\n${projectContext}\n\n【当前子剧情提示词】\n${currentPrompt || '请根据本条作者剧情创建一条细致、可直接执行的子剧情提示词。'}` }
            ], { temperature: 0.35, maxTokens: 2600, signal: controller.signal });
            module.plotPromptText = String(result || '').trim().replace(/^```(?:text)?\s*/i, '').replace(/```\s*$/i, '').trim();
            if (!module.plotPromptText) throw new Error('AI没有返回有效的子剧情提示词');
            module.plotPromptType = module.plotPromptType || 'AI优化';
            module.promptEditedAt = new Date().toISOString();
            touch();
            setStatus(`《${module.title}》的子剧情提示词已优化，扩写时只作用于这一条。`, 'success');
        } finally {
            modulePromptControllers.delete(module.id);
            renderModuleList();
        }
    }

    function openSeedOptimizer() {
        const overview = String(state?.storyOverview || '').trim();
        if (!overview) throw new Error('请先填写本章剧情种子');
        renderOverview();
        const dialog = byId('canvas-seed-optimizer-dialog');
        if (!dialog.open) dialog.showModal();
        byId('canvas-seed-target-words').focus();
    }

    function closeSeedOptimizer() {
        if (seedOptimizerController) seedOptimizerController.abort();
        const dialog = byId('canvas-seed-optimizer-dialog');
        if (dialog?.open) dialog.close();
    }

    async function optimizeStorySeed() {
        const overview = String(state?.storyOverview || '').trim();
        if (!overview) throw new Error('请先填写本章剧情种子');
        const targetWords = Math.max(80, Math.min(1000, Math.round(Number(byId('canvas-seed-target-words').value) || 200)));
        const choices = [...byId('canvas-seed-optimizer-dialog').querySelectorAll('.seed-option input:checked')].map(input => input.value);
        const customInstruction = String(byId('canvas-seed-custom-instruction').value || '').trim();
        if (!choices.length && !customInstruction) throw new Error('请至少勾选一项优化方向，或填写其他要求');
        if (seedOptimizerController) throw new Error('剧情种子正在优化，请稍候或先停止');
        seedOptimizerController = new AbortController();
        byId('btn-canvas-stop-seed-optimizer').hidden = false;
        state.storyOverviewTargetWords = targetWords;
        setStatus(`AI正在按你的选择，把剧情种子优化到约 ${targetWords} 字…`);
        const requirements = [...choices, customInstruction].filter(Boolean).map((item, index) => `${index + 1}. ${item}`).join('\n');
        const projectContext = await loadProjectContext(state.project);
        try {
        let result = await llm.callLLM([
            {
                role: 'system',
                content: `你是小说章节剧情策划。把作者的本章剧情种子优化为约${targetWords}字的紧凑剧情种子，允许±15%。必须保留原有人物、时间、地点、事件结果和作者意图；只按作者勾选的方向增强，不得擅自增加无关人物、系统、战斗、反转或设定。输出一段可继续拆分的剧情种子，不写标题、不解释、不输出正文式长篇描写。`
            },
            { role: 'user', content: `【人物与故事连续性设定｜必须遵守】\n${projectContext}\n\n【原剧情种子】\n${overview}\n\n【作者选择的优化要求】\n${requirements}\n\n请输出优化后的剧情种子。` }
        ], { temperature: 0.55, maxTokens: Math.max(800, targetWords * 4), signal: seedOptimizerController.signal });
        result = String(result || '').trim().replace(/^```(?:text)?\s*/i, '').replace(/```\s*$/i, '').trim();
        if (!result) throw new Error('AI没有返回优化后的剧情种子，请重试');
        const actualWords = manager.countContentWords(result);
        if (actualWords < targetWords * 0.85 || actualWords > targetWords * 1.15) {
            setStatus(`AI已完成内容优化，正在校准到约 ${targetWords} 字…`);
            result = await llm.callLLM([
                { role: 'system', content: `把剧情种子校准到约${targetWords}字，允许±15%。保留全部关键人物、因果、结果、爽点、高潮和伏笔，只压缩重复或补足必要信息。只输出剧情种子。` },
                { role: 'user', content: result }
            ], { temperature: 0.25, maxTokens: Math.max(800, targetWords * 4), signal: seedOptimizerController.signal });
        }
        state.storyOverview = String(result || '').trim();
        state.storyOverviewTargetWords = targetWords;
        state.storyOverviewOptimizedAt = new Date().toISOString();
        byId('canvas-story-overview').value = state.storyOverview;
        touch();
        renderOverview();
        updateActionStates();
        closeSeedOptimizer();
        setStatus(`剧情种子已按所选方向优化为 ${manager.countContentWords(state.storyOverview)} 字，可以继续 AI 拆分。`, 'success');
        } finally {
            seedOptimizerController = null;
            byId('btn-canvas-stop-seed-optimizer').hidden = true;
        }
    }

    async function splitStoryOverview() {
        const overview = String(state?.storyOverview || '').trim();
        if (!overview) throw new Error('请先填写本章剧情种子');
        setStatus('AI正在分析本章剧情种子，并拆分为可逐条扩写的剧情模块…');
        const projectContext = await loadProjectContext(state.project);
        let result = await llm.callLLM([
            {
                role: 'system',
                content: '你是长篇小说章节编剧兼子剧情提示词设计师。把作者提供的本章剧情种子拆成按发生顺序排列、可独立扩写的剧情模块。每条只承载一个明确剧情任务，前后因果清楚，不得擅自改变作者设定。type 只能使用 world、character、dialogue、climax、foreshadow、custom；category 是简短准确的中文分类。依据剧情重要性分配 targetWords，所有 targetWords 总和必须等于章节目标字数。每条生成 plotPromptText，它只描述当前子剧情需要怎样展开，包括场景、行动、对话功能、情绪、节奏、爽点或伏笔等细节，不得重复全书级作者身份和通用写作规则。根据内容输出 4-12 条，最多 30 条。只返回严格 JSON 对象：{"modules":[{"type":"climax","category":"能力爽点","title":"简短剧情名","content":"本条完整剧情要求","targetWords":300,"plotPromptText":"只作用于本条子剧情的细致提示词"}]}，不要解释，不要代码块。'
            },
            {
                role: 'user',
                content: `【章节目标字数】${state.targetWordCount}字\n【人物与故事连续性设定｜必须遵守】\n${projectContext}\n\n【本章剧情种子】\n${overview}\n\n请按发生顺序拆分，保留人物、时间、因果、冲突结果和伏笔信息，并把总字数合理分配到各模块。`
            }
        ], { temperature: 0.35, maxTokens: 6000 });
        const modules = await parseSplitResultWithRepair(result);
        state = manager.applyOverviewSplit(state, modules);
        selectedModuleId = state.modules[0]?.id || '';
        touch();
        renderModuleList();
        renderDerivedViews();
        selectModule(selectedModuleId);
        updateActionStates();
        const count = state.modules.filter(module => module.source === 'overview-ai').length;
        setStatus(`整书剧情已拆分为 ${count} 条 AI剧情，并自动标记分类。`, 'success');
    }

    async function allocateStoryWords() {
        if (!state?.modules?.length) throw new Error('请先添加剧情模块');
        setStatus(`AI正在把本章 ${state.targetWordCount} 字分配到 ${state.modules.length} 条剧情…`);
        const outline = state.modules.map((module, index) => `${index + 1}. [${manager.moduleCategoryLabel(module)}] ${module.title}\n${String(module.authorText || '').slice(0, 500)}`).join('\n\n');
        const result = await llm.callLLM([
            { role: 'system', content: '你是小说章节字数规划师。根据各剧情的重要性、高潮强度、对白和过渡需要分配字数。所有 targetWords 必须是正整数，总和必须严格等于章节目标。只返回严格 JSON：{"modules":[{"index":1,"targetWords":210,"reason":"简短理由"}]}。不要输出正文。' },
            { role: 'user', content: `【章节目标】${state.targetWordCount}字\n【剧情模块】\n${outline}` }
        ], { temperature: 0.2, maxTokens: 2500 });
        const data = parseJsonLoose(result);
        state = manager.allocateModuleWords(state, data.modules);
        touch();
        renderModuleList();
        selectModule(selectedModuleId || state.modules[0]?.id);
        updateActionStates();
        setStatus(`已按剧情重要性精确分配 ${state.targetWordCount} 字，可继续手动调整。`, 'success');
    }

    async function expandPending() {
        const queue = state.modules.filter(module => module.authorText?.trim() && !module.aiText?.trim());
        if (!queue.length) throw new Error('没有待扩写的剧情模块');
        batchExpansionActive = true;
        renderExpansionProgress();
        setStatus(`正在一键扩写 ${queue.length} 个未完成子剧情，已完成内容不会被覆盖…`);
        let cursor = 0;
        const failures = [];
        const worker = async () => {
            while (cursor < queue.length) {
                const module = queue[cursor++];
                try { await expandOne(module); }
                catch (error) { failures.push({ module, error }); }
            }
        };
        await Promise.all(Array.from({ length: Math.min(2, queue.length) }, worker));
        batchExpansionActive = false;
        renderModuleList();
        selectModule(selectedModuleId);
        const completedCount = queue.length - failures.length;
        const failedCount = failures.length;
        if (failedCount) setStatus(`批量扩写完成：成功 ${completedCount} 条，失败 ${failedCount} 条。失败项已标红，可再次点击“一键扩写全部”重试。`, 'error');
        else setStatus(`${completedCount} 个子剧情已全部完成扩写。`, 'success');
    }

    function switchResultTab(tab) {
        if (tab === 'timeline') renderTimeline();
        if (tab === 'relations') renderRelations();
        if (tab === 'continuity') renderContinuity();
        if (tab === 'diagnostics') renderDiagnostics();
        document.querySelectorAll('[data-canvas-tab]').forEach(button => button.classList.toggle('active', button.dataset.canvasTab === tab));
        document.querySelectorAll('[data-canvas-panel]').forEach(panel => panel.classList.toggle('active', panel.dataset.canvasPanel === tab));
    }

    async function inspectCanvas() {
        state.diagnostics = manager.quickInspect(state);
        renderDiagnostics();
        switchResultTab('diagnostics');
        setStatus('本地结构检测已即时完成，AI正在进行深度一致性检查…');
        try {
            const projectContext = await loadProjectContext(state.project);
            state.aiDiagnostic = await llm.callLLM([
                { role: 'system', content: '你是长篇小说剧情审校员。检查剧情断裂、重复、人物行为不合理、世界观冲突、时间错误和伏笔遗漏。只列出确实存在的问题及简短修改建议；没有问题就明确写“未发现明显问题”。不要重写正文。' },
                { role: 'user', content: `【人物与故事连续性设定】\n${projectContext}\n\n【上一章末尾】\n${previousChapterText.slice(-5000) || '无'}\n\n【当前剧情模块】\n${manager.buildFusionSource(state)}` }
            ], { temperature: 0.2, maxTokens: 2500 });
            touch();
            renderDiagnostics();
            setStatus('剧情、人物、世界观和伏笔检测完成。', 'success');
        } catch (error) {
            state.aiDiagnostic = `AI深度检测暂未完成：${error.message}`;
            renderDiagnostics();
            setStatus('本地检测已完成；AI深度检测暂不可用。', 'error');
        }
    }

    async function fuseChapterOutline() {
        const source = manager.buildFusionSource(state);
        if (!source.trim()) throw new Error('请先填写至少一个剧情模块');
        state.diagnostics = manager.quickInspect(state);
        renderDiagnostics();
        const projectContext = await loadProjectContext(state.project);
        setStatus('AI正在按时间、人物、因果与情绪递进串联完整章节大纲…');
        const result = await llm.callLLM([
            { role: 'system', content: `你是长篇小说章节大纲导演。把按顺序排列的子剧情素材串联成一份完整、连续、可直接指导正文写作的章节大纲。不得直接写小说正文。必须保留作者指定的事实与结果，修正必要的衔接、人物位置和因果缺口；标明每段正文预算，使总预算约${state.targetWordCount}字。输出应包含：章节目标、承接上一章、按顺序展开的剧情段落（时间地点、人物状态、事件推进、关键行动/对话、情绪变化、结果、字数预算）、伏笔与章末钩子。项目上下文中的作者人工改稿 Skill 是表达和节奏的最高规则，必须转化为大纲中的写作约束。不要解释生成过程。` },
            { role: 'user', content: `【目标】第${state.chapterIndex}章《${state.chapterTitle}》，正文预算约${state.targetWordCount}字\n\n【既有逐章故事线与项目设定】\n${projectContext}\n\n【上一章大纲】\n${previousChapterOutline.slice(-8000) || '第一章或未找到上一章大纲'}\n\n【上一章正文】\n${previousChapterText.slice(-12000) || '第一章，无上一章正文'}\n\n【按顺序排列的子剧情素材】\n${source}\n\n【下一章方向】\n${state.nextChapterPlan || '未指定，请自然收束本章'}\n\n请串联成完整章节大纲。` }
        ], { temperature: 0.4, maxTokens: 5000 });
        state.fusedOutline = String(result || '').trim();
        byId('canvas-chapter-outline-output').value = state.fusedOutline;
        touch();
        renderDerivedViews();
        switchResultTab('chapter');
        updateActionStates();
        setStatus(`第${state.chapterIndex}章完整大纲已生成，请确认或修改后再生成正文。`, 'success');
    }

    async function generateChapterFromOutline() {
        const outline = String(byId('canvas-chapter-outline-output').value || '').trim();
        if (!outline) throw new Error('请先串联生成并确认完整章节大纲');
        state.fusedOutline = outline;
        const projectContext = await loadProjectContext(state.project);
        setStatus(`AI正在按已确认大纲生成约 ${state.targetWordCount} 字正文…`);
        let result = await llm.callLLM([
            { role: 'system', content: `你是长篇小说正文作者。严格依据已确认的完整章节大纲写作，不得跳过剧情节点，不得擅自改变人物身份、世界规则、时间、地点、因果、伏笔或结局。项目上下文中由作者人工改稿持续形成的项目写作 Skill 优先于通用文风、素材提示词和默认习惯，必须逐条执行。自然衔接场景，避免把行动、对话、神态、心理和环境写成每段都要完成的清单，避免总结腔、提纲腔和AI说明语。整章约${state.targetWordCount}字，允许±10%。只输出小说正文，不输出标题、分析、分点、字数说明或代码块。` },
            { role: 'user', content: `【章节】第${state.chapterIndex}章《${state.chapterTitle}》\n【目标字数】约${state.targetWordCount}字\n\n【全书设定与连续性】\n${projectContext}\n\n【上一章正文】\n${previousChapterText.slice(-12000) || '第一章，无上一章正文'}\n\n【已确认的完整章节大纲｜唯一剧情依据】\n${outline}\n\n请生成本章小说正文。` }
        ], { temperature: 0.68, maxTokens: Math.max(4096, Math.min(16000, state.targetWordCount * 2)) });
        result = String(result || '').trim();
        const actual = manager.countContentWords(result);
        if (actual < state.targetWordCount * 0.9 || actual > state.targetWordCount * 1.1) {
            setStatus(`正文为 ${actual} 字，正在校准到约 ${state.targetWordCount} 字…`);
            result = await llm.callLLM([
                { role: 'system', content: `你是小说正文长度校准编辑。把正文校准到约${state.targetWordCount}字，允许±10%。完整保留大纲中的事件顺序、人物状态、因果、伏笔和结局，只压缩重复或补足必要的行动、对话与衔接。只输出校准后的小说正文。` },
                { role: 'user', content: result }
            ], { temperature: 0.3, maxTokens: Math.max(4096, Math.min(16000, state.targetWordCount * 2)) });
        }
        state.fusedChapter = String(result || '').trim();
        byId('canvas-chapter-output').value = state.fusedChapter;
        touch();
        switchResultTab('chapter');
        updateActionStates();
        setStatus(`第${state.chapterIndex}章正文已按大纲生成，共${state.fusedChapter.replace(/\s/g, '').length}字。`, 'success');
    }

    async function saveChapter() {
        const content = String(byId('canvas-chapter-output').value || '').trim();
        if (!content) throw new Error('章节正文不能为空');
        state.fusedChapter = content;
        await flushSave();
        const result = await manager.saveFusedChapter(state, content);
        state = result.canvas;
        AppState.notify('chapterUpdated', { projectName: state.project, chapterIndex: state.chapterIndex });
        setSaveState('正文与画布已保存', 'saved');
        setStatus(`正文已保存到 ${result.file}。`, 'success');
        return result;
    }

    async function sendChapterToReview() {
        await saveChapter();
        const detail = { projectName: state.project, chapterIndex: state.chapterIndex };
        window.navigateToPage?.('review');
        document.dispatchEvent(new CustomEvent('open-review-chapter', { detail }));
        setStatus('章节正文已保存并送入审核与修改。', 'success');
    }

    function applyContinuityUpdates(updates, chapter) {
        if (!updates || typeof updates !== 'object') return;
        const planner = continuityPlanner.load(state.project);
        const mergeNamed = (key, items) => {
            if (!Array.isArray(items)) return;
            items.forEach(raw => {
                const item = raw && typeof raw === 'object' ? raw : {};
                const name = String(item.name || '').trim();
                if (!name) return;
                let target = planner[key].find(entry => entry.name === name);
                if (!target) {
                    target = { name };
                    planner[key].push(target);
                }
                Object.entries(item).forEach(([field, value]) => {
                    if (field !== 'id' && String(value ?? '').trim()) target[field] = String(value).trim();
                });
            });
        };
        mergeNamed('characters', updates.characters);
        mergeNamed('locations', updates.locations);
        mergeNamed('scenes', updates.scenes);
        mergeNamed('items', updates.items);
        mergeNamed('factions', updates.factions);
        if (Array.isArray(updates.relationships)) {
            updates.relationships.forEach(raw => {
                const item = raw && typeof raw === 'object' ? raw : {};
                const from = String(item.from || '').trim();
                const to = String(item.to || '').trim();
                if (!from || !to) return;
                const index = planner.relationships.findIndex(entry => entry.from === from && entry.to === to);
                const update = Object.fromEntries(Object.entries(item).filter(([, value]) => String(value ?? '').trim()));
                if (index >= 0) planner.relationships[index] = { ...planner.relationships[index], ...update };
                else planner.relationships.push(update);
            });
        }
        if (updates.story && typeof updates.story === 'object') {
            Object.entries(updates.story).forEach(([field, value]) => {
                if (String(value ?? '').trim()) planner.story[field] = String(value).trim();
            });
        }
        planner.story.currentChapter = Number(chapter) + 1;
        continuityPlanner.save(state.project, planner);
        projectContextManager.syncContinuityToStoryBible(state.project);
        AppState.notify('settingsUpdated', { projectName: state.project, type: 'continuity-evolved', chapterIndex: chapter });
        document.dispatchEvent(new CustomEvent('settings-evolution-updated', { detail: { projectName: state.project, chapterIndex: chapter } }));
    }

    function applyForeshadowUpdates(items, chapter) {
        if (!Array.isArray(items)) return;
        const data = foreshadowTracker.load(state.project);
        items.forEach(raw => {
            const desc = String(raw?.desc || raw?.content || '').trim();
            if (!desc) return;
            const index = data.foreshadowings.findIndex(item => String(item.desc || '').trim() === desc);
            const entry = {
                desc,
                plantedChapter: Number(raw.plantedChapter || chapter),
                plannedPayoffChapter: Number(raw.plannedPayoffChapter) || undefined,
                recoveredChapter: Number(raw.recoveredChapter) || undefined,
                purpose: String(raw.purpose || '').trim(),
                status: ['open', 'partial', 'recovered'].includes(raw.status) ? raw.status : 'open',
                note: String(raw.note || '').trim()
            };
            if (index >= 0) data.foreshadowings[index] = { ...data.foreshadowings[index], ...entry };
            else data.foreshadowings.push(entry);
        });
        foreshadowTracker.save(state.project, data);
        projectContextManager.syncForeshadowsToStoryBible(state.project);
    }

    async function completeChapterAndGenerateNext() {
        const content = String(byId('canvas-chapter-output').value || '').trim();
        if (!content) throw new Error('请先写完或融合生成本章正文');
        await saveChapter();
        setStatus('正文已保存，AI正在整理本章故事线、人物关系和人物剧情…');

        const existingArchive = archive.loadAllForPrompt(state.project) || '这是第一份章节档案。';
        const plannerContext = continuityPlanner.buildPromptContext(state.project) || '尚未建立结构化连续性档案。';
        const response = await llm.callLLM([
            {
                role: 'system',
                content: '你是长篇小说连续性档案师。只根据已完成正文提取已经发生的事实，不得虚构。storyline严格限制为2—4句话的简洁事件链，只写谁做了什么、遭遇什么、结果怎样、结尾去向或状态；不得写环境描写、对白、心理、修辞或点评。输出严格 JSON 对象，不要代码块。continuityUpdates 必须是可持续进化的最新总账增量：characters 中逐人给出 name、role、identity、gender、age、personality、appearance、clothing、items、abilities、powerLevel、health、affiliation、location、goal、emotion、relationships、knownFacts、currentState、firstAppearance、lastAppearance、chapterChange、changeHistory；locations 给出 name、type、environment、rules、coordinates、relatedFactions、currentState、firstAppearance、lastChange；scenes 给出 name、time、location、participants、atmosphere、eventProgress、result、chapter；relationships 给出 from、to、type、status、secret、change、chapter；items 给出 name、owner、location、status、ability、origin、importance、change、chapter；factions 给出 name、leader、members、goal、territory、resources、relationships、currentState、change、chapter；story 给出 currentTime、progress、completedEvents、openThreads、nextGoals、emotionalLines、itemContinuity、clothingContinuity、worldChanges、notes。新人物、新地点、新物品和新势力必须新增；已有对象只回写正文能够确认的变化。另输出 foreshadowings 数组，只登记正文实际新埋设、推进或回收的伏笔。完整格式：{"summary":"本章摘要","time":"时间","location":"地点","characters":["人物"],"storyline":"2—4句话事件链","characterRelations":"人物关系变化","characterPlots":"逐个人物经历与结尾状态","openThreads":"未解决问题和伏笔","nextDirection":"下一章方向","nextChapterSeed":"下一章剧情种子","continuityUpdates":{"characters":[],"locations":[],"scenes":[],"relationships":[],"items":[],"factions":[],"story":{}},"foreshadowings":[]}。所有顶层字段都必须存在。'
            },
            {
                role: 'user',
                content: `【已有长期档案｜用于判断变化，不得覆盖已发生事实】\n${existingArchive.slice(-20000)}\n\n【人物、地点、场景与故事进度总账】\n${plannerContext.slice(-20000)}\n\n【第${state.chapterIndex}章《${state.chapterTitle}》最终正文】\n${content.slice(0, 50000)}\n\n请整理本章完成后的续写档案，并输出可合并到总账的最新变化。`
            }
        ], { temperature: 0.15, maxTokens: 7000 });
        const chapter = state.chapterIndex;
        const archiveResult = parseChapterArchiveResponse(response, {
            chapter,
            title: state.chapterTitle,
            content,
            nextDirection: state.nextChapterPlan || state.storyOverview || ''
        });
        const analysis = archiveResult.analysis;
        if (archiveResult.usedFallback) {
            setStatus('AI档案格式不标准，已自动生成兼容档案，正在继续生成下章大纲…', 'warning');
        }
        archive.saveChapterSettings(state.project, chapter, {
            time: String(analysis.time || ''),
            location: String(analysis.location || ''),
            characters: Array.isArray(analysis.characters) ? analysis.characters.map(String) : [],
            summary: String(analysis.summary || ''),
            openThreads: String(analysis.openThreads || '')
        });
        archive.saveChapterArchive(state.project, 'storyline', chapter, analysis.storyline);
        archive.saveChapterArchive(state.project, 'relations', chapter, analysis.characterRelations);
        archive.saveChapterArchive(state.project, 'characterPlots', chapter, analysis.characterPlots);
        archive.saveChapterArchive(state.project, 'direction', chapter, `${analysis.nextDirection || ''}\n${analysis.openThreads || ''}`.trim());
        applyContinuityUpdates(analysis.continuityUpdates, chapter);
        continuityPlanner.syncFromChapterArchives(projectName);
        applyForeshadowUpdates(analysis.foreshadowings, chapter);
        longStorylineManager.rebuild(state.project);
        projectContextManager.invalidate(state.project);
        document.dispatchEvent(new CustomEvent('chapter-archive-updated', { detail: { projectName: state.project, chapterIndex: chapter } }));

        const nextIndex = chapter + 1;
        const outlinesDir = path.join(projectsRoot, state.project, 'storylines');
        const existing = findOutlineFile(outlinesDir, nextIndex);
        let nextOutline;
        if (existing) {
            const data = JSON.parse(await fs.promises.readFile(existing.fullPath, 'utf8'));
            nextOutline = {
                index: nextIndex,
                chapterTitle: data.chapterTitle || `第${nextIndex}章`,
                content: outlineContent(data)
            };
            setStatus(`第${nextIndex}章大纲已存在，已直接载入并连接本章档案。`);
        } else {
            setStatus(`${archiveResult.usedFallback ? '兼容档案已保存' : '本章档案已整理'}，正在生成第${nextIndex}章大纲…`);
            nextOutline = await outlineGenerator.generateNextOutline(
                state.project,
                nextIndex,
                String(analysis.nextChapterSeed || analysis.nextDirection || state.nextChapterPlan || state.storyOverview || '').trim(),
                { temperature: 0.68 }
            );
        }

        const nextCanvas = await manager.load(state.project, nextIndex);
        if (!String(nextCanvas.storyOverview || '').trim()) nextCanvas.storyOverview = nextOutline.content;
        if (!String(nextCanvas.nextChapterPlan || '').trim()) nextCanvas.nextChapterPlan = String(analysis.nextDirection || '');
        await manager.save(nextCanvas);

        state.completion = {
            summary: String(analysis.summary || ''),
            storyline: String(analysis.storyline || ''),
            characterRelations: String(analysis.characterRelations || ''),
            characterPlots: String(analysis.characterPlots || ''),
            openThreads: String(analysis.openThreads || ''),
            nextDirection: String(analysis.nextDirection || ''),
            nextChapterIndex: nextIndex,
            nextChapterTitle: String(nextOutline.chapterTitle || `第${nextIndex}章`),
            nextOutline: String(nextOutline.content || ''),
            completedAt: new Date().toISOString()
        };
        state.nextChapterPlan = String(analysis.nextDirection || state.nextChapterPlan || '');
        touch();
        await flushSave();
        renderDerivedViews();
        updateActionStates();
        setStatus(`第${chapter}章已完成：续写档案已保存，第${nextIndex}章大纲已生成。`, 'success');
    }

    function updateTargetWordCount(value) {
        if (!state) return;
        const raw = String(value ?? '').trim();
        if (!raw) return;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) return;
        state.targetWordCount = Math.max(500, Math.min(20000, Math.round(parsed)));
        if (document.activeElement !== byId('canvas-target-words')) byId('canvas-target-words').value = state.targetWordCount;
        if (document.activeElement !== byId('canvas-board-target-words')) byId('canvas-board-target-words').value = state.targetWordCount;
        touch();
        renderAllocationSummary();
    }

    function restoreTargetWordCount(event) {
        if (!String(event.target.value || '').trim()) event.target.value = state?.targetWordCount || 3000;
        else updateTargetWordCount(event.target.value);
    }

    const pairList = byId('module-pair-list');
    pairList.addEventListener('click', async event => {
        const card = event.target.closest('[data-module-id]');
        if (!card) return;
        const action = event.target.closest('[data-module-action]')?.dataset.moduleAction;
        if (action === 'duplicate') duplicateModule(card.dataset.moduleId);
        else if (action === 'delete') deleteModule(card.dataset.moduleId);
        else if (action === 'expand') {
            const button = event.target.closest('[data-module-action="expand"]');
            const module = state?.modules.find(item => item.id === card.dataset.moduleId);
            if (!module || button.disabled) return;
            selectModule(module.id);
            setBusy(button, true, 'AI扩写中…');
            try {
                setStatus(`AI正在按“${MODE_LABELS[module.optimizeMode]}”扩写《${module.title}》…`);
                await expandOne(module);
                setStatus(`《${module.title}》扩写完成。`, 'success');
            } catch (error) {
                module.status = 'error';
                syncModuleRow(module);
                setStatus(error.message || String(error), 'error');
                if (window.Modal?.alert) await window.Modal.alert(error.message || String(error), '扩写未完成');
            } finally {
                setBusy(button, false);
                syncModuleRow(module);
                updateActionStates();
            }
        }
        else if (action === 'choose-plot-prompt') {
            const module = state?.modules.find(item => item.id === card.dataset.moduleId);
            selectModule(module?.id || '');
            openPlotPromptDialog(module, module?.plotPromptBrowseType || '');
        }
        else if (action === 'clear-plot-prompt') {
            const module = state?.modules.find(item => item.id === card.dataset.moduleId);
            if (!module) return;
            module.plotPromptId = '';
            module.plotPromptType = '';
            module.plotPromptText = '';
            touch();
            renderModuleList();
            selectModule(module.id);
            setStatus(`已清空《${module.title}》的子剧情提示词。`, 'success');
        }
        else if (action === 'optimize-plot-prompt') {
            const button = event.target.closest('[data-module-action="optimize-plot-prompt"]');
            const module = state?.modules.find(item => item.id === card.dataset.moduleId);
            if (!module || button.disabled) return;
            selectModule(module.id);
            setBusy(button, true, '剧情提示词优化中…');
            try { await optimizeModulePrompt(module); }
            catch (error) {
                setStatus(error.message || String(error), 'error');
                if (window.Modal?.alert) await window.Modal.alert(error.message || String(error), '提示词优化失败');
            } finally { setBusy(button, false); }
        }
        else selectModule(card.dataset.moduleId);
    });
    pairList.addEventListener('input', event => {
        const row = event.target.closest('[data-module-id]');
        const field = event.target.dataset.moduleField;
        const module = state?.modules.find(item => item.id === row?.dataset.moduleId);
        if (!module || !field) return;
        module[field] = field === 'targetWords' ? Math.max(1, Math.round(Number(event.target.value) || 1)) : event.target.value;
        if (field === 'authorText' || field === 'aiText') module.status = module.aiText?.trim() ? 'ready' : 'draft';
        if (field === 'writingPrompt' || field === 'plotPromptText') module.promptEditedAt = new Date().toISOString();
        if (field === 'plotPromptText' && !module.plotPromptId) module.plotPromptType = module.plotPromptText.trim() ? '自定义剧情提示词' : '';
        if (field === 'title') row.querySelector('.pair-ai .pair-card-head strong').textContent = module.title || '未命名剧情';
        if (field === 'categoryName') {
            module.typeMode = 'custom';
            module.type = manager.normalizeModuleType(module.categoryName);
            module.customTypeName = module.type === 'custom' ? module.categoryName : '';
            row.querySelector('[data-module-field="typeMode"]').value = 'custom';
            const category = manager.moduleCategoryLabel(module);
            row.querySelectorAll('[data-role="category"]').forEach(node => { node.textContent = category; });
        }
        selectModule(module.id);
        touch();
        syncModuleRow(module);
        updateActionStates();
    });
    pairList.addEventListener('change', event => {
        const row = event.target.closest('[data-module-id]');
        const field = event.target.dataset.moduleField;
        const module = state?.modules.find(item => item.id === row?.dataset.moduleId);
        if (!module) return;
        if (event.target.matches('[data-module-prompt-type]')) {
            module.plotPromptBrowseType = event.target.value;
            touch();
            if (module.plotPromptBrowseType) openPlotPromptDialog(module, module.plotPromptBrowseType);
            return;
        }
        if (!field) return;
        if (field === 'targetWords') {
            state = manager.rebalanceModuleWords(state, module.id, event.target.value);
            touch();
            renderModuleList();
            selectModule(module.id);
            setStatus(`本章 ${state.targetWordCount} 字预算已重新平衡。`, 'success');
            return;
        }
        module[field] = field === 'targetWords' ? Math.max(1, Math.round(Number(event.target.value) || 1)) : event.target.value;
        if (field === 'typeMode' && module.typeMode === 'custom') {
            row.querySelector('[data-module-field="categoryName"]')?.focus();
        }
        selectModule(module.id);
        touch();
    });
    pairList.addEventListener('dragstart', event => {
        const card = event.target.closest('[data-module-id]');
        if (!card) return;
        draggedModuleId = card.dataset.moduleId;
        card.classList.add('dragging');
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', draggedModuleId);
    });
    pairList.addEventListener('dragover', event => {
        if (event.target.closest('[data-module-id]')) event.preventDefault();
    });
    pairList.addEventListener('drop', event => {
        const target = event.target.closest('[data-module-id]');
        if (!target) return;
        event.preventDefault();
        reorderModules(draggedModuleId || event.dataTransfer.getData('text/plain'), target.dataset.moduleId);
        draggedModuleId = '';
    });
    pairList.addEventListener('dragend', () => {
        pairList.querySelectorAll('.dragging').forEach(card => card.classList.remove('dragging'));
        draggedModuleId = '';
    });

    byId('btn-canvas-add-module').addEventListener('click', () => addModule());
    byId('canvas-story-overview').addEventListener('input', event => {
        if (!state) return;
        state.storyOverview = event.target.value;
        touch();
        renderOverview();
        updateActionStates();
    });
    byId('btn-canvas-open-seed-optimizer').addEventListener('click', guard(byId('btn-canvas-open-seed-optimizer'), '打开中…', openSeedOptimizer));
    byId('btn-canvas-close-seed-optimizer').addEventListener('click', closeSeedOptimizer);
    byId('btn-canvas-cancel-seed-optimizer').addEventListener('click', closeSeedOptimizer);
    byId('btn-canvas-close-plot-prompt').addEventListener('click', closePlotPromptDialog);
    byId('canvas-plot-prompt-search').addEventListener('input', renderPlotPromptDialog);
    byId('canvas-plot-prompt-types').addEventListener('click', event => {
        const choice = event.target.closest('[data-use-plot-prompt]');
        if (choice) {
            applyPlotPrompt(choice.dataset.usePlotPrompt);
            return;
        }
        const button = event.target.closest('[data-plot-prompt-type]');
        if (!button) return;
        plotPromptTypeFilter = button.dataset.plotPromptType;
        renderPlotPromptDialog();
    });
    byId('btn-canvas-sync-plot-prompts').addEventListener('click', () => {
        const result = promptLibrary.syncFromRewriteLibrary(path.join(process.cwd(), 'userdata', 'rewrite-library'));
        promptPresets = promptLibrary.list();
        const types = [...new Set(promptPresets.map(promptType))];
        if (!types.includes(plotPromptTypeFilter)) plotPromptTypeFilter = types[0] || '';
        renderPlotPromptDialog();
        setStatus(`已同步素材解析提示词：新增 ${result.imported} 条，共 ${result.total} 条。`, 'success');
    });
    byId('canvas-plot-prompt-list').addEventListener('click', event => {
        const button = event.target.closest('[data-use-plot-prompt]');
        if (button) applyPlotPrompt(button.dataset.usePlotPrompt);
    });
    byId('btn-prompt-library-sync')?.addEventListener('click', guard(byId('btn-prompt-library-sync'), '同步中…', async () => {
        const result = promptLibrary.syncFromRewriteLibrary(path.join(process.cwd(), 'userdata', 'rewrite-library'));
        promptPresets = promptLibrary.list();
        renderPromptLibraryPage();
        setStatus(`提示词库已同步：新增 ${result.imported} 条，共 ${result.total} 条。`, 'success');
    }));
    byId('canvas-seed-target-words').addEventListener('input', event => {
        if (!state) return;
        state.storyOverviewTargetWords = Math.max(80, Math.min(1000, Math.round(Number(event.target.value) || 200)));
        renderOverview();
    });
    byId('btn-canvas-optimize-seed').addEventListener('click', guard(byId('btn-canvas-optimize-seed'), 'AI优化中…', optimizeStorySeed));
    byId('btn-canvas-split-overview').addEventListener('click', guard(byId('btn-canvas-split-overview'), 'AI拆分中…', splitStoryOverview));
    byId('btn-canvas-allocate-words').addEventListener('click', guard(byId('btn-canvas-allocate-words'), '分配中…', allocateStoryWords));
    byId('canvas-chapter-title').addEventListener('input', event => { if (state) { state.chapterTitle = event.target.value; touch(); } });
    byId('canvas-target-words').addEventListener('input', event => updateTargetWordCount(event.target.value));
    byId('canvas-board-target-words').addEventListener('input', event => updateTargetWordCount(event.target.value));
    byId('canvas-chapter-outline-output').addEventListener('input', event => { if (state) { state.fusedOutline = event.target.value; touch(); updateActionStates(); } });
    byId('canvas-chapter-output').addEventListener('input', event => { if (state) { state.fusedChapter = event.target.value; touch(); updateActionStates(); } });
    byId('canvas-next-plan').addEventListener('input', event => { if (state) { state.nextChapterPlan = event.target.value; touch(); byId('canvas-next-summary').textContent = event.target.value || '尚未规划下一章方向。'; } });

    byId('btn-canvas-expand-pending').addEventListener('click', guard(byId('btn-canvas-expand-pending'), '批量扩写中…', expandPending));
    byId('btn-canvas-inspect').addEventListener('click', guard(byId('btn-canvas-inspect'), '检测中…', inspectCanvas));
    byId('btn-canvas-fuse').addEventListener('click', guard(byId('btn-canvas-fuse'), '串联大纲中…', fuseChapterOutline));
    byId('btn-canvas-generate-prose').addEventListener('click', guard(byId('btn-canvas-generate-prose'), '正文生成中…', generateChapterFromOutline));
    byId('btn-canvas-save-chapter').addEventListener('click', guard(byId('btn-canvas-save-chapter'), '保存中…', saveChapter));
    byId('btn-canvas-send-review').addEventListener('click', guard(byId('btn-canvas-send-review'), '正在送入审核…', sendChapterToReview));
    async function openProjectFolder(folderName) {
        if (!state?.project) throw new Error('请先选择小说项目');
        const target = path.join(projectsRoot, state.project, folderName);
        await fs.promises.mkdir(target, { recursive: true });
        const error = await shell.openPath(target);
        if (error) throw new Error(`无法打开文件夹：${error}`);
    }
    byId('btn-canvas-open-outline-folder').addEventListener('click', guard(byId('btn-canvas-open-outline-folder'), '打开中…', () => openProjectFolder('storylines')));
    byId('btn-canvas-open-chapter-folder').addEventListener('click', guard(byId('btn-canvas-open-chapter-folder'), '打开中…', () => openProjectFolder('chapters')));
    byId('btn-canvas-complete-next').addEventListener('click', guard(byId('btn-canvas-complete-next'), '整理档案并生成中…', completeChapterAndGenerateNext));
    byId('btn-canvas-enter-next').addEventListener('click', async () => {
        const nextIndex = Number(state?.completion?.nextChapterIndex) || (Number(state?.chapterIndex) + 1);
        byId('canvas-chapter-index').value = nextIndex;
        await loadCanvas(state?.project, nextIndex);
    });
    document.querySelectorAll('[data-canvas-tab]').forEach(button => button.addEventListener('click', () => switchResultTab(button.dataset.canvasTab)));

    byId('canvas-project').addEventListener('change', async event => {
        const project = event.target.value;
        if (project) AppState.setNovel(project);
        byId('canvas-chapter-index').value = project ? await latestChapter(project) : 1;
        await loadCanvas(project, Number(byId('canvas-chapter-index').value));
    });
    byId('canvas-chapter-index').addEventListener('change', () => loadCanvas(byId('canvas-project').value, Math.max(1, Number(byId('canvas-chapter-index').value) || 1)));
    document.addEventListener('projects-updated', async () => { const project = await refreshProjects(); if (project && project !== state?.project) await loadCanvas(project, Number(byId('canvas-chapter-index').value)); });
    document.addEventListener('open-chapter-studio-seed', async event => {
        const project = String(event.detail?.projectName || '').trim();
        const chapterIndex = Math.max(1, Number(event.detail?.chapterIndex) || 1);
        const incomingSeed = String(event.detail?.seed || '').trim();
        if (!project) return;
        if (incomingSeed) {
            const incomingCanvas = await manager.load(project, chapterIndex);
            incomingCanvas.storyOverview = incomingSeed;
            incomingCanvas.storyOverviewTargetWords = Math.max(80, Math.min(1000, incomingSeed.replace(/\s/g, '').length));
            await manager.save(incomingCanvas);
        }
        await refreshProjects(project);
        byId('canvas-project').value = project;
        byId('canvas-chapter-index').value = chapterIndex;
        await loadCanvas(project, chapterIndex);
        byId('canvas-story-overview').focus();
        setStatus('剧情种子已同步，请确认后拆分为章节结构和子剧情。', 'success');
    });
    AppState.subscribe(async (type, value) => {
        if (type === 'novel' && value && value !== byId('canvas-project').value) {
            const project = await refreshProjects(value);
            if (project) await loadCanvas(project, Number(byId('canvas-chapter-index').value));
        }
        if (type === 'projectListUpdated') await refreshProjects(state?.project || '');
        if (type === 'libraryUpdated' && state) {
            refreshPromptPresets();
            renderModuleList();
            selectModule(selectedModuleId || state.modules[0]?.id);
        }
    });
    window.addEventListener('beforeunload', () => { if (state && revision !== savedRevision) persistSnapshot(); });

    (async () => {
        refreshPromptPresets();
        const project = await refreshProjects();
        if (!project) {
            renderModuleList();
            setStatus('还没有小说项目，请先在“创意孵化”创建项目。');
            return;
        }
        const index = await latestChapter(project);
        byId('canvas-chapter-index').value = index;
        await loadCanvas(project, index);
    })();
})();
