// 小说流程解析台：参考章节 → 可编辑写作流程 → 原创草稿
(function () {
    const isElectronRuntime = typeof require === 'function';
    const fs = isElectronRuntime ? require('fs') : null;
    const path = isElectronRuntime ? require('path') : null;
    const LLMManager = isElectronRuntime ? require('../utils/llm-manager') : null;
    const parseWorkflowResponse = isElectronRuntime ? require('../utils/workflow-response-parser').parseWorkflowResponse : null;
    const workflowNormalizer = isElectronRuntime ? require('../utils/workflow-normalizer') : {};
    const buildStructuredPrompt = workflowNormalizer.buildStructuredPrompt || ((step, index) => `【角色】你是专业小说作者。\n【背景】当前创作${step?.title || `剧情${index + 1}`}。\n【任务】${step?.purpose || '推进剧情'}\n【写作方法】${step?.method || '通过场景、行动和对话完成叙事'}\n【规则与限制】保持人物和设定一致，不照搬参考作品。\n【输出格式】只输出小说正文。\n【工作流程】核对上下文后完成本段并检查衔接。`);
    const PROMPT_TYPES = workflowNormalizer.PROMPT_TYPES || ['场景环境', '人物登场', '人物关系', '对话推进', '冲突升级', '悬念钩子', '伏笔铺设', '爽点兑现', '高潮爆发', '情感发展', '信息揭示', '过渡衔接', '章节收尾', '其他剧情'];
    const WritingPromptLibrary = isElectronRuntime ? require('../utils/writing-prompt-library') : null;
    const flowSourceUtils = isElectronRuntime ? require('../utils/flow-source-segments') : {};
    const buildFlowSourceSegments = flowSourceUtils.buildFlowSourceSegments || null;
    const filterSubstantiveFlowChapters = flowSourceUtils.filterSubstantiveFlowChapters || ((files) => files);
    const pickNextSubstantiveFlowChapter = flowSourceUtils.pickNextSubstantiveFlowChapter || ((files) => files[0] || '');
    const AppState = isElectronRuntime ? require('../utils/app-state') : { subscribe() {}, notify() {} };
    const storySkillAdapter = isElectronRuntime ? require('../utils/story-skill-adapter') : {};
    const buildMaterialAnalysisRules = storySkillAdapter.buildMaterialAnalysisRules || (() => '按原文事实分析叙事结构。');
    const resolveMaterialMode = storySkillAdapter.resolveMaterialMode || (mode => mode === 'short' ? 'short' : 'long');

    const llm = LLMManager ? new LLMManager() : null;
    const libraryRoot = path ? path.join(process.cwd(), 'userdata', 'rewrite-library') : '';
    const promptLibrary = WritingPromptLibrary ? new WritingPromptLibrary() : null;
    const byId = id => document.getElementById(id);
    const escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const toneAt = index => ['blue', 'green', 'amber', 'violet'][index % 4];
    const segmentSource = buildFlowSourceSegments || ((source, steps) => steps.map((_, index) => ({
        index,
        tone: toneAt(index),
        linked: true,
        text: String(source || '').slice(
            Math.round(String(source || '').length * index / steps.length),
            Math.round(String(source || '').length * (index + 1) / steps.length)
        ).trim()
    })).filter(segment => segment.text));

    let selectedBook = '';
    let selectedChapter = '';
    let workflow = null;
    let promptSaveTimer = null;

    function books() {
        if (!fs || !fs.existsSync(libraryRoot)) return [];
        return fs.readdirSync(libraryRoot).filter(name => {
            if (name.startsWith('_') || name === 'fusion-drafts') return false;
            const dir = path.join(libraryRoot, name, 'chapters');
            return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
        });
    }

    function allChapterFiles(book) {
        if (!fs || !path) return [];
        const dir = path.join(libraryRoot, book, 'chapters');
        if (!book || !fs.existsSync(dir)) return [];
        return fs.readdirSync(dir)
            .filter(file => file.endsWith('.txt'))
            .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
    }

    function readChapterSource(book, file) {
        if (!fs || !path || !book || !file) return '';
        try { return fs.readFileSync(path.join(libraryRoot, book, 'chapters', file), 'utf8').trim(); }
        catch (_) { return ''; }
    }

    function chapterFiles(book) {
        return filterSubstantiveFlowChapters(allChapterFiles(book), file => readChapterSource(book, file));
    }

    function chapterTitle(file) {
        const name = path ? path.parse(file).name : String(file || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
        return name.replace(/^\d+_/, '').replace(/_/g, ' ');
    }

    function bookMeta(book) {
        try { return JSON.parse(fs.readFileSync(path.join(libraryRoot, book, 'meta.json'), 'utf8')); }
        catch (_) { return {}; }
    }

    function workflowPath(book) {
        return path.join(libraryRoot, book, 'latest-writing-workflow.json');
    }

    function renderBookOptions(preferred = '') {
        const select = byId('rewrite-book-select');
        if (!select) return;
        const current = preferred || select.value || selectedBook;
        const list = books();
        select.innerHTML = '<option value="">选择已导入小说…</option>' + list
            .map(book => `<option value="${escapeHtml(book)}">${escapeHtml(book)}</option>`).join('');
        if (current && list.includes(current)) select.value = current;
        else if (list.length === 1) select.value = list[0];
        selectedBook = select.value;
        renderChapters();
    }

    function renderChapters() {
        selectedBook = byId('rewrite-book-select')?.value || '';
        selectedChapter = '';
        const list = chapterFiles(selectedBook);
        const meta = bookMeta(selectedBook);
        const metaEl = byId('flow-book-meta');
        const state = byId('flow-import-state');
        if (selectedBook) {
            if (metaEl) metaEl.textContent = `${String(meta.format || 'TXT').toUpperCase()} · ${list.length}章 · ${Number(meta.totalChars || 0) ? `约${Math.round(meta.totalChars / 10000)}万字` : '已载入'}`;
            if (state) { state.textContent = '导入成功'; state.classList.add('ready'); }
        } else {
            if (metaEl) metaEl.textContent = '请选择或导入 TXT / DOCX / EPUB 小说';
            if (state) { state.textContent = '等待选择'; state.classList.remove('ready'); }
        }
        const compat = byId('rewrite-book-chapter');
        if (compat) compat.innerHTML = '<option value="">选择章节…</option>' + list.map(file => `<option value="${escapeHtml(file)}">${escapeHtml(chapterTitle(file))}</option>`).join('');
        renderChapterList(list);
        loadSavedWorkflow();
    }

    function renderChapterList(files = chapterFiles(selectedBook)) {
        const host = byId('flow-chapter-list');
        if (!host) return;
        const query = String(byId('flow-chapter-search')?.value || '').trim().toLowerCase();
        const filtered = files.filter(file => chapterTitle(file).toLowerCase().includes(query));
        if (!filtered.length) {
            host.innerHTML = `<p class="flow-empty">${selectedBook ? '没有匹配的章节' : '选择小说后显示章节'}</p>`;
            return;
        }
        host.innerHTML = filtered.map((file, index) => `<button class="flow-chapter-item${file === selectedChapter ? ' active' : ''}" data-flow-chapter="${escapeHtml(file)}" title="${escapeHtml(chapterTitle(file))}">第${files.indexOf(file) + 1}章&nbsp; ${escapeHtml(chapterTitle(file).replace(/^第?\s*\d+\s*章\s*/, ''))}</button>`).join('');
    }

    function selectChapter(file) {
        selectedChapter = file;
        if (workflow?.chapterFile !== file) workflow = null;
        renderChapterList();
        const compat = byId('rewrite-book-chapter');
        if (compat) {
            compat.value = file;
            compat.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const status = byId('flow-analysis-status');
        if (status) status.textContent = `已选择《${selectedBook}》· ${chapterTitle(file)}，可以开始流程分析。`;
        renderWorkflow();
    }

    function selectedSourceText() {
        const previewSource = byId('flow-source-content')?.dataset.previewSource || '';
        if (!fs || !path) return previewSource;
        if (!selectedBook || !selectedChapter) return '';
        return readChapterSource(selectedBook, selectedChapter);
    }

    function drawFlowLinks() {
        const grid = byId('flow-analysis-grid');
        const layer = byId('flow-link-layer');
        if (!grid || !layer) return;
        const gridRect = grid.getBoundingClientRect();
        layer.setAttribute('viewBox', `0 0 ${gridRect.width} ${gridRect.height}`);
        layer.setAttribute('width', String(gridRect.width));
        layer.setAttribute('height', String(gridRect.height));
        const colors = ['#3b82f6', '#24a46d', '#d38a14', '#8b5cf6'];
        const paths = [];
        grid.querySelectorAll('[data-flow-source-index]').forEach(sourceNode => {
            const index = Number(sourceNode.dataset.flowSourceIndex);
            const targetNode = grid.querySelector(`[data-flow-step-index="${index}"]`);
            if (!targetNode) return;
            const sourceRect = sourceNode.getBoundingClientRect();
            const targetRect = targetNode.getBoundingClientRect();
            const y1 = sourceRect.top + sourceRect.height / 2 - gridRect.top;
            const y2 = targetRect.top + Math.min(20, targetRect.height / 2) - gridRect.top;
            if (y1 < 0 || y1 > gridRect.height || y2 < 0 || y2 > gridRect.height) return;
            const x1 = sourceRect.right - gridRect.left;
            const x2 = targetRect.left - gridRect.left;
            const bend = Math.max(16, (x2 - x1) * .48);
            const color = colors[index % colors.length];
            paths.push(`<path d="M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}" stroke="${color}"/>`);
            paths.push(`<circle cx="${x1}" cy="${y1}" r="3.5" fill="${color}"/><circle cx="${x2}" cy="${y2}" r="3.5" fill="${color}"/>`);
        });
        layer.innerHTML = paths.join('');
    }

    function scheduleFlowLinks() {
        window.requestAnimationFrame(() => window.requestAnimationFrame(drawFlowLinks));
    }

    function renderSourceContent() {
        const host = byId('flow-source-content');
        const title = byId('flow-source-title');
        const meta = byId('flow-source-meta');
        if (!host) return;
        const source = selectedSourceText();
        if (title) title.textContent = selectedChapter ? chapterTitle(selectedChapter) : '章节正文';
        if (meta) meta.textContent = source ? `${source.length.toLocaleString()} 字 · ${workflow?.steps?.length ? '已按流程着色' : '等待流程分析'}` : '选择章节后显示原文';
        if (!source) {
            host.innerHTML = '<div class="flow-reader-empty">请选择左侧章节查看正文</div>';
            scheduleFlowLinks();
            return;
        }
        if (!workflow?.steps?.length) {
            host.innerHTML = `<div class="flow-source-plain">${escapeHtml(source)}</div>`;
            scheduleFlowLinks();
            return;
        }
        const segments = segmentSource(source, workflow.steps);
        host.innerHTML = segments.map(segment => `<section class="flow-source-segment" data-tone="${segment.tone}" data-flow-source-index="${segment.index}" tabindex="0" aria-label="流程第${segment.index + 1}步对应正文">
            <span class="flow-source-number">${segment.index + 1}</span><p>${escapeHtml(segment.text)}</p>
        </section>`).join('');
        scheduleFlowLinks();
    }

    function activateFlowLink(index, scrollTarget = '') {
        document.querySelectorAll('.flow-source-segment.is-linked-active, .flow-step-card.is-linked-active').forEach(node => node.classList.remove('is-linked-active'));
        const source = byId('flow-source-content')?.querySelector(`[data-flow-source-index="${index}"]`);
        const step = byId('flow-analysis-steps')?.querySelector(`[data-flow-step-index="${index}"]`);
        source?.classList.add('is-linked-active');
        step?.classList.add('is-linked-active');
        if (scrollTarget === 'source') source?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (scrollTarget === 'step') step?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        scheduleFlowLinks();
    }

    function renderWorkflow() {
        const analysisHost = byId('flow-analysis-steps');
        const createHost = byId('flow-create-steps');
        const conclusion = byId('flow-conclusion')?.querySelector('span:last-child');
        if (!workflow?.steps?.length) {
            if (analysisHost) analysisHost.innerHTML = '<div class="flow-empty-state"><svg><use href="../assets/icons/menu-icons.svg#icon-plotbank"></use></svg><strong>尚未生成流程</strong><span>选择一个章节并点击“分析所选章节”</span></div>';
            if (createHost) createHost.innerHTML = '<div class="flow-create-empty">左侧分析完成后，写作步骤会自动同步到这里。</div>';
            renderPromptCards();
            renderSourceContent();
            return;
        }
        analysisHost.innerHTML = workflow.steps.map((step, index) => {
            const detail = [step.purpose, step.method].filter(Boolean).join('\n');
            return `<article class="flow-step-card" data-tone="${toneAt(index)}" data-flow-step-index="${index}" tabindex="0" aria-label="流程第${index + 1}步">
                <span class="flow-step-number">${index + 1}</span>
                <div class="flow-step-body"><h4>${escapeHtml(step.title)}</h4><p>${escapeHtml(detail)}</p>
                ${step.example ? `<div class="flow-step-example"><strong>原章示例：</strong>${escapeHtml(step.example)}</div>` : ''}
                ${step.tags.length ? `<div class="flow-tags">${step.tags.map(tag => `<span>${escapeHtml(tag)}</span>`).join('')}</div>` : ''}</div>
            </article>`;
        }).join('');
        if (createHost) createHost.innerHTML = workflow.steps.map((step, index) => `<article class="flow-create-card" data-tone="${toneAt(index)}" data-flow-create-index="${index}">
            <span class="flow-step-number">${index + 1}</span>
            <div class="flow-create-body"><div class="flow-create-body-head"><h4>${escapeHtml(step.title)}</h4><button class="flow-remove-step" data-flow-remove="${index}">移除</button></div>
            <textarea data-flow-instruction="${index}" maxlength="1000" placeholder="写下这一步在新故事中的具体内容……">${escapeHtml(step.draftInstruction)}</textarea></div>
        </article>`).join('');
        if (conclusion) conclusion.textContent = workflow.conclusion || workflow.summary || '已提炼出可直接迁移到原创故事中的章节节拍。';
        const ready = byId('flow-ready-state');
        if (ready) { ready.textContent = `${workflow.steps.length}步可用`; ready.classList.add('ready'); }
        renderPromptCards();
        renderSourceContent();
    }

    function renderPromptCards() {
        const host = byId('flow-prompt-list');
        const count = byId('flow-prompt-count');
        if (!host) return;
        const steps = workflow?.steps || [];
        if (count) count.textContent = `${steps.length}条`;
        if (!steps.length) {
            host.innerHTML = '<div class="flow-empty-state"><strong>尚未生成提示词</strong><span>完成章节分析后自动生成</span></div>';
            return;
        }
        steps.forEach((step, index) => {
            if (!step.promptTitle) step.promptTitle = String(step.title || `剧情提示词${index + 1}`).replace(/^第[^：:]+[：:]\s*/, '');
            if (!step.promptText) step.promptText = buildStructuredPrompt(step, index);
            if (!PROMPT_TYPES.includes(step.promptType)) step.promptType = workflowNormalizer.inferPromptType?.(step) || '其他剧情';
        });
        host.innerHTML = steps.map((step, index) => `<article class="flow-prompt-card" data-tone="${toneAt(index)}" data-flow-prompt-index="${index}">
            <div class="flow-prompt-card-head"><span>${index + 1}</span><input value="${escapeHtml(step.promptTitle || step.title || `剧情提示词${index + 1}`)}" data-flow-prompt-title="${index}" aria-label="第${index + 1}条提示词名称"></div>
            <label class="flow-prompt-type-label">提示词类型<select data-flow-prompt-type="${index}" aria-label="第${index + 1}条提示词类型">${PROMPT_TYPES.map(type => `<option value="${escapeHtml(type)}" ${step.promptType === type ? 'selected' : ''}>${escapeHtml(type)}</option>`).join('')}</select></label>
            <textarea data-flow-prompt-text="${index}" aria-label="第${index + 1}条完整写作提示词" placeholder="角色、背景、任务、规则、输出格式和工作流程……">${escapeHtml(step.promptText || '')}</textarea>
            <div class="flow-prompt-card-actions"><button type="button" data-flow-copy-prompt="${index}">复制提示词</button><button type="button" data-flow-optimize-prompt="${index}">AI优化提示词</button></div>
        </article>`).join('');
    }

    function syncEditedPrompts() {
        if (!workflow?.steps) return;
        workflow.steps.forEach((step, index) => {
            const title = byId('flow-prompt-list')?.querySelector(`[data-flow-prompt-title="${index}"]`);
            const type = byId('flow-prompt-list')?.querySelector(`[data-flow-prompt-type="${index}"]`);
            const prompt = byId('flow-prompt-list')?.querySelector(`[data-flow-prompt-text="${index}"]`);
            if (title) step.promptTitle = title.value.trim() || step.title;
            if (type) step.promptType = type.value;
            if (prompt) step.promptText = prompt.value.trim();
        });
    }

    function schedulePromptSave() {
        clearTimeout(promptSaveTimer);
        promptSaveTimer = setTimeout(() => {
            promptSaveTimer = null;
            if (!workflow || !selectedBook) return;
            try { saveWorkflow(true); } catch (_) { /* 等待用户完成分析 */ }
        }, 450);
    }

    function syncEditedSteps() {
        if (!workflow?.steps) return [];
        if (!byId('flow-create-steps')) return workflow.steps;
        return workflow.steps.map((step, index) => ({
            ...step,
            draftInstruction: byId('flow-create-steps')?.querySelector(`[data-flow-instruction="${index}"]`)?.value.trim() || ''
        })).filter(step => step.draftInstruction);
    }

    function saveWorkflow(silent = false) {
        if (!workflow || !selectedBook) throw new Error('请先完成章节流程分析。');
        workflow.steps = syncEditedSteps();
        syncEditedPrompts();
        workflow.updatedAt = new Date().toISOString();
        fs.writeFileSync(workflowPath(selectedBook), JSON.stringify(workflow, null, 2), 'utf8');
        promptLibrary?.upsertWorkflow(workflow);
        if (!silent) Modal.alert(`流程已保存到《${selectedBook}》素材目录。`, '保存成功');
    }

    function loadSavedWorkflow() {
        workflow = null;
        const file = selectedBook ? workflowPath(selectedBook) : '';
        if (file && fs.existsSync(file)) {
            try {
                const savedWorkflow = JSON.parse(fs.readFileSync(file, 'utf8'));
                const availableFiles = chapterFiles(selectedBook);
                if (savedWorkflow.chapterFile && availableFiles.includes(savedWorkflow.chapterFile)) {
                    workflow = savedWorkflow;
                    selectedChapter = savedWorkflow.chapterFile;
                } else if (savedWorkflow.chapterFile) {
                    const allFiles = allChapterFiles(selectedBook);
                    selectedChapter = pickNextSubstantiveFlowChapter(
                        allFiles,
                        savedWorkflow.chapterFile,
                        chapterFile => readChapterSource(selectedBook, chapterFile)
                    );
                }
            } catch (_) { workflow = null; }
        }
        renderChapterList();
        renderWorkflow();
    }

    async function analyzeChapter() {
        if (!selectedBook || !selectedChapter) return Modal.alert('请先选择一本小说和一个章节。', '提示');
        const sourcePath = path.join(libraryRoot, selectedBook, 'chapters', selectedChapter);
        const source = fs.readFileSync(sourcePath, 'utf8').trim();
        if (!source) return Modal.alert('所选章节没有正文内容。', '提示');
        const button = byId('btn-flow-analyze');
        const status = byId('flow-analysis-status');
        const requestedMode = byId('flow-analysis-mode')?.value || 'auto';
        const resolvedMode = resolveMaterialMode(requestedMode, source.length);
        const methodology = buildMaterialAnalysisRules(requestedMode, source.length);
        const old = button.textContent;
        button.disabled = true;
        button.textContent = '分析中…';
        status.classList.add('loading');
        status.textContent = `AI 正在按${resolvedMode === 'long' ? '长篇连载' : '短篇故事'}方法识别结构、情绪与剧情证据…`;
        try {
            const response = await llm.callLLM([
                { role: 'system', content: `你是资深网文结构编辑兼提示词设计师。把单个章节拆解为3-8个按原文实际叙事顺序排列的结构功能，并为每个结构功能生成可直接用于原创剧情种子扩写的完整提示词。

结构标题必须是读者能直接理解的“结构功能名称”，不要输出空泛的“第一步、第二步”或固定模板。比如某章的真实结构可以是：异常世界开场、建立长期谜团、从宏大切回日常、交代主角生活、章末启动现实冲突。这里只是命名方式示例，必须依据所选章节实际发生的内容重新判断，不能强套这五项。

【本次分析方法】
${methodology}

只返回严格JSON对象：chapterTitle、summary、conclusion、steps。steps每项字段：title（简洁的结构功能名称）、purpose（这一段在全章中的叙事作用与实际变化）、method（原章如何完成这一作用）、example（不超过45字概括原章做法，不抄长句）、sourceQuote（从对应原文开头复制8-30个连续字符，仅用于定位与证据）、tags（2-4个短标签）、draftInstruction（把这一结构迁移到原创剧情种子时要填写的内容）、promptTitle（简短提示词名）、promptType（只能从场景环境、人物登场、人物关系、对话推进、冲突升级、悬念钩子、伏笔铺设、爽点兑现、高潮爆发、情感发展、信息揭示、过渡衔接、章节收尾、其他剧情中选择）、promptText（必须包含【角色】【背景】【任务】【写作方法】【规则与限制】【输出格式】【工作流程】七段）。输出链必须清楚体现“结构名称→叙事作用→原章方法→原创提示词”。提示词只能借鉴抽象写法，必须禁止复用参考小说的人名、地名、设定、标志性事件和原句。基于原文事实分析，不强行添加原文不存在的冲突、反转、伏笔或高潮。` },
                { role: 'user', content: `分析类型：${resolvedMode === 'long' ? '长篇连载' : '短篇故事'}\n书名：${selectedBook}\n章节：${chapterTitle(selectedChapter)}\n\n章节正文：\n${source.slice(0, 50000)}` }
            ], { temperature: 0.2, maxTokens: 7000 });
            workflow = await parseWorkflowResponse(response, {
                context: {
                    book: selectedBook,
                    chapterFile: selectedChapter,
                    chapterTitle: chapterTitle(selectedChapter)
                },
                repair: async (rawResponse, kind) => {
                    if (kind === 'syntax') {
                        status.textContent = 'AI 返回格式不完整，正在自动校正…';
                        return llm.callLLM([
                            { role: 'system', content: '你是 JSON 格式校正器。只修复输入内容的 JSON 语法，不增删、不改写任何字段值；只输出一个严格有效的 JSON 对象，不要解释，不要使用 Markdown 代码块。' },
                            { role: 'user', content: rawResponse }
                        ], { temperature: 0, maxTokens: 4200 });
                    }

                    status.textContent = 'AI 未按流程结构返回，正在自动重新整理…';
                    return llm.callLLM([
                            { role: 'system', content: '你是资深网文结构编辑兼提示词设计师。请根据章节正文按原文实际叙事顺序重新输出严格 JSON 对象，且必须包含 steps 数组，数组必须有3-8项。顶层字段只能是 chapterTitle、summary、conclusion、steps；每个 step 必须包含 title、purpose、method、example、sourceQuote、tags、draftInstruction、promptTitle、promptText。title必须是“异常世界开场、建立长期谜团、从宏大切回日常、交代主角生活、章末启动现实冲突”这类结构功能名称，但必须按本章事实命名，不能固定套用示例。promptText 必须包含【角色】【背景】【任务】【写作方法】【规则与限制】【输出格式】【工作流程】。sourceQuote 必须复制原文中8-30个连续字符。只基于原文事实，不得补写原文没有的剧情；提示词必须禁止照搬参考作品的专有内容；不要解释，不要使用 Markdown 代码块。' },
                        { role: 'user', content: `上一次返回未包含可识别的步骤：\n${rawResponse.slice(0, 12000)}\n\n章节正文：\n${source.slice(0, 50000)}` }
                    ], { temperature: 0.1, maxTokens: 7500 });
                }
            });
            workflow.analysisMode = resolvedMode;
            workflow.analysisMethod = methodology;
            saveWorkflow(true);
            renderWorkflow();
            status.textContent = `${resolvedMode === 'long' ? '长篇连载' : '短篇故事'}分析完成：已提炼 ${workflow.steps.length} 个有原文证据的写作步骤。`;
            AppState.notify('libraryUpdated');
        } catch (error) {
            status.textContent = `分析失败：${error.message}`;
            await Modal.alert(error.message, '流程分析失败');
        } finally {
            status.classList.remove('loading');
            button.disabled = false;
            button.textContent = old;
        }
    }

    async function optimizeWritingPrompt(index) {
        const step = workflow?.steps?.[index];
        if (!step) return;
        syncEditedPrompts();
        const button = byId('flow-prompt-list')?.querySelector(`[data-flow-optimize-prompt="${index}"]`);
        const originalLabel = button?.textContent || 'AI优化提示词';
        if (button) { button.disabled = true; button.textContent = '优化中…'; }
        try {
            const optimized = await llm.callLLM([
                { role: 'system', content: '你是小说写作提示词优化专家。采用“拆解意图与实体—诊断缺失和歧义—补全角色/背景/任务/限制—交付可执行提示词”的方法优化输入。最终提示词必须包含【角色】【背景】【任务】【写作方法】【规则与限制】【输出格式】【工作流程】；约束要具体、可验证，禁止要求模型展示内部思考过程。只输出优化后的完整提示词，不解释修改过程，不使用Markdown代码块。' },
                { role: 'user', content: `【步骤名称】${step.title}\n【叙事任务】${step.purpose}\n【写作方法】${step.method}\n【标签】${(step.tags || []).join('、')}\n\n【当前提示词】\n${step.promptText || ''}` }
            ], { temperature: 0.35, maxTokens: 2400 });
            step.promptText = String(optimized || '').trim().replace(/^```(?:text)?\s*/i, '').replace(/```\s*$/i, '').trim();
            const textarea = byId('flow-prompt-list')?.querySelector(`[data-flow-prompt-text="${index}"]`);
            if (textarea) textarea.value = step.promptText;
            saveWorkflow(true);
            byId('flow-analysis-status').textContent = `第${index + 1}条提示词已优化，并同步到章节创作台提示词库。`;
        } catch (error) {
            await Modal.alert(error.message, '提示词优化失败');
        } finally {
            if (button) { button.disabled = false; button.textContent = originalLabel; }
        }
    }

    function resizeFlowColumn(kind, delta) {
        const grid = byId('flow-analysis-grid');
        if (!grid || window.innerWidth <= 800) return;
        const source = grid.querySelector('.flow-source-reader');
        const analysis = grid.querySelector('.flow-analysis-pane');
        if (!source || !analysis) return;
        const property = kind === 'source' ? '--flow-source-width' : '--flow-analysis-width';
        const current = kind === 'source' ? source.getBoundingClientRect().width : analysis.getBoundingClientRect().width;
        const max = Math.max(360, grid.clientWidth - 185 - 10 - 10 - 340 - (kind === 'source' ? analysis.getBoundingClientRect().width : source.getBoundingClientRect().width));
        const next = Math.max(kind === 'source' ? 320 : 300, Math.min(max, current + delta));
        grid.style.setProperty(property, `${Math.round(next)}px`);
        scheduleFlowLinks();
    }

    function initializeFlowResizers() {
        const grid = byId('flow-analysis-grid');
        if (!grid) return;
        try {
            const saved = JSON.parse(localStorage.getItem('flow-pane-widths') || '{}');
            if (Number(saved.source) >= 320) grid.style.setProperty('--flow-source-width', `${saved.source}px`);
            if (Number(saved.analysis) >= 300) grid.style.setProperty('--flow-analysis-width', `${saved.analysis}px`);
        } catch (_) { /* 使用默认列宽 */ }
        grid.querySelectorAll('[data-flow-resize]').forEach(handle => {
            handle.addEventListener('pointerdown', event => {
                if (window.innerWidth <= 800) return;
                const kind = handle.dataset.flowResize;
                const startX = event.clientX;
                const sourceStart = grid.querySelector('.flow-source-reader').getBoundingClientRect().width;
                const analysisStart = grid.querySelector('.flow-analysis-pane').getBoundingClientRect().width;
                let frame = 0;
                handle.setPointerCapture(event.pointerId);
                handle.classList.add('dragging');
                document.body.classList.add('flow-resizing');
                const move = moveEvent => {
                    const delta = moveEvent.clientX - startX;
                    cancelAnimationFrame(frame);
                    frame = requestAnimationFrame(() => {
                        const source = kind === 'source' ? sourceStart + delta : sourceStart;
                        const analysis = kind === 'analysis' ? analysisStart + delta : analysisStart;
                        if (kind === 'source') grid.style.setProperty('--flow-source-width', `${Math.max(320, Math.round(source))}px`);
                        else grid.style.setProperty('--flow-analysis-width', `${Math.max(300, Math.round(analysis))}px`);
                        scheduleFlowLinks();
                    });
                };
                const finish = () => {
                    cancelAnimationFrame(frame);
                    handle.classList.remove('dragging');
                    document.body.classList.remove('flow-resizing');
                    handle.removeEventListener('pointermove', move);
                    handle.removeEventListener('pointerup', finish);
                    handle.removeEventListener('pointercancel', finish);
                    const source = Math.round(grid.querySelector('.flow-source-reader').getBoundingClientRect().width);
                    const analysis = Math.round(grid.querySelector('.flow-analysis-pane').getBoundingClientRect().width);
                    localStorage.setItem('flow-pane-widths', JSON.stringify({ source, analysis }));
                };
                handle.addEventListener('pointermove', move);
                handle.addEventListener('pointerup', finish);
                handle.addEventListener('pointercancel', finish);
            });
            handle.addEventListener('keydown', event => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                resizeFlowColumn(handle.dataset.flowResize, event.key === 'ArrowLeft' ? -24 : 24);
            });
        });
    }

    function addStep() {
        if (!workflow) workflow = { book: selectedBook, chapterFile: selectedChapter, chapterTitle: '', summary: '', conclusion: '', steps: [], analyzedAt: new Date().toISOString() };
        workflow.steps = syncEditedSteps();
        workflow.steps.push({ title: `第${workflow.steps.length + 1}步：自定义步骤`, purpose: '', method: '', example: '', tags: [], draftInstruction: '' });
        renderWorkflow();
        byId('flow-create-steps')?.querySelector('[data-flow-create-index]:last-child textarea')?.focus();
    }

    function removeStep(index) {
        workflow.steps = syncEditedSteps();
        workflow.steps.splice(index, 1);
        renderWorkflow();
    }

    function previewOutline() {
        const title = byId('flow-novel-title')?.value.trim() || '未命名小说';
        const setting = byId('flow-novel-setting')?.value.trim() || '未填写，将由 AI 合理补全';
        const steps = syncEditedSteps();
        if (!steps.length) return Modal.alert('请先分析章节并保留至少一个写作步骤。', '提示');
        const text = [`《${title}》创作大纲预览`, '', `【小说设定】${setting}`, '', ...steps.map((step, index) => `${index + 1}. ${step.title}\n${step.draftInstruction}`)].join('\n');
        Modal.alert(text, '流程大纲预览');
    }

    async function generateDraft() {
        const title = byId('flow-novel-title')?.value.trim();
        const setting = byId('flow-novel-setting')?.value.trim();
        const targetLength = Math.max(300, Number(byId('rewrite-length')?.value || 2000));
        const steps = syncEditedSteps();
        if (!title) return Modal.alert('请先填写小说标题。', '提示');
        if (!steps.length) return Modal.alert('请先分析章节并填写创作步骤。', '提示');
        const button = byId('btn-flow-generate');
        const old = button.textContent;
        button.disabled = true;
        button.textContent = '正在生成草稿…';
        const outputPanel = byId('flow-output-panel');
        outputPanel?.classList.add('visible');
        if (byId('flow-output-state')) byId('flow-output-state').textContent = 'AI 正在创作';
        try {
            const workflowText = steps.map((step, index) => `${index + 1}. ${step.title}\n${step.draftInstruction}`).join('\n\n');
            const output = await llm.callLLM([
                { role: 'system', content: '你是专业长篇网文作者。根据用户给出的写作流程创作全新章节。只借鉴抽象叙事节拍，不得复用参考小说的人名、地名、设定、标志性事件和原句，不得解释创作过程，直接输出标题与正文。正文要自然连贯，步骤痕迹不能像提纲一样生硬外露。' },
                { role: 'user', content: `【小说标题】${title}\n【原创设定】${setting || '请围绕标题建立合理的原创世界观、主角与当前处境。'}\n【目标字数】约${targetLength}字\n\n【按顺序执行的写作流程】\n${workflowText}` }
            ], { temperature: 0.75, maxTokens: Math.max(1200, Math.ceil(targetLength * 1.8)) });
            byId('rewrite-output').value = output;
            byId('rewrite-requirements').value = workflowText;
            if (byId('flow-output-state')) byId('flow-output-state').textContent = '生成完成，可继续编辑';
            outputPanel?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (error) {
            if (byId('flow-output-state')) byId('flow-output-state').textContent = '生成失败';
            await Modal.alert(error.message, '草稿生成失败');
        } finally {
            button.disabled = false;
            button.textContent = old;
        }
    }

    function exportWorkflow() {
        if (!workflow || !selectedBook) return Modal.alert('请先完成章节流程分析。', '提示');
        workflow.steps = syncEditedSteps();
        const dir = path.join(libraryRoot, selectedBook, 'workflow-exports');
        fs.mkdirSync(dir, { recursive: true });
        const base = chapterTitle(selectedChapter || workflow.chapterFile || '写作流程').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
        const file = path.join(dir, `${base}_写作流程_${Date.now()}.json`);
        fs.writeFileSync(file, JSON.stringify(workflow, null, 2), 'utf8');
        Modal.alert(`已导出到：\n${path.relative(process.cwd(), file)}`, '导出成功');
    }

    byId('rewrite-book-select')?.addEventListener('change', renderChapters);
    byId('flow-chapter-search')?.addEventListener('input', () => renderChapterList());
    byId('flow-chapter-list')?.addEventListener('click', event => {
        const item = event.target.closest('[data-flow-chapter]');
        if (item) selectChapter(item.dataset.flowChapter);
    });
    byId('flow-source-content')?.addEventListener('click', event => {
        const item = event.target.closest('[data-flow-source-index]');
        if (item) activateFlowLink(Number(item.dataset.flowSourceIndex), 'step');
    });
    byId('flow-analysis-steps')?.addEventListener('click', event => {
        const item = event.target.closest('[data-flow-step-index]');
        if (item) activateFlowLink(Number(item.dataset.flowStepIndex), 'source');
    });
    byId('flow-source-content')?.addEventListener('keydown', event => {
        const item = event.target.closest('[data-flow-source-index]');
        if (item && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); activateFlowLink(Number(item.dataset.flowSourceIndex), 'step'); }
    });
    byId('flow-analysis-steps')?.addEventListener('keydown', event => {
        const item = event.target.closest('[data-flow-step-index]');
        if (item && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); activateFlowLink(Number(item.dataset.flowStepIndex), 'source'); }
    });
    byId('flow-source-content')?.addEventListener('scroll', scheduleFlowLinks, { passive: true });
    byId('flow-analysis-steps')?.addEventListener('scroll', scheduleFlowLinks, { passive: true });
    window.addEventListener('resize', scheduleFlowLinks);
    byId('flow-prompt-list')?.addEventListener('input', event => {
        const card = event.target.closest('[data-flow-prompt-index]');
        const index = Number(card?.dataset.flowPromptIndex);
        const step = workflow?.steps?.[index];
        if (!step) return;
        if (event.target.matches('[data-flow-prompt-title]')) step.promptTitle = event.target.value;
        if (event.target.matches('[data-flow-prompt-type]')) step.promptType = event.target.value;
        if (event.target.matches('[data-flow-prompt-text]')) step.promptText = event.target.value;
        schedulePromptSave();
    });
    byId('flow-prompt-list')?.addEventListener('click', async event => {
        const optimize = event.target.closest('[data-flow-optimize-prompt]');
        if (optimize) return optimizeWritingPrompt(Number(optimize.dataset.flowOptimizePrompt));
        const copy = event.target.closest('[data-flow-copy-prompt]');
        if (!copy) return;
        const index = Number(copy.dataset.flowCopyPrompt);
        const prompt = workflow?.steps?.[index]?.promptText || '';
        try {
            await navigator.clipboard.writeText(prompt);
            const old = copy.textContent;
            copy.textContent = '已复制';
            setTimeout(() => { copy.textContent = old; }, 900);
        } catch (_) {
            await Modal.alert(prompt, '复制提示词');
        }
    });
    byId('btn-flow-analyze')?.addEventListener('click', analyzeChapter);
    byId('btn-flow-add-step')?.addEventListener('click', addStep);
    byId('flow-create-steps')?.addEventListener('click', event => {
        const remove = event.target.closest('[data-flow-remove]');
        if (remove) removeStep(Number(remove.dataset.flowRemove));
    });
    byId('btn-flow-preview')?.addEventListener('click', previewOutline);
    byId('btn-flow-generate')?.addEventListener('click', generateDraft);
    byId('btn-flow-save')?.addEventListener('click', () => { try { saveWorkflow(); } catch (error) { Modal.alert(error.message, '保存失败'); } });
    byId('btn-flow-export')?.addEventListener('click', exportWorkflow);

    [['flow-novel-title', 'flow-title-count', 30], ['flow-novel-setting', 'flow-setting-count', 500]].forEach(([inputId, countId, max]) => {
        byId(inputId)?.addEventListener('input', event => { byId(countId).textContent = `${event.target.value.length}/${max}`; });
    });

    AppState.subscribe(type => { if (type === 'libraryUpdated') renderBookOptions(selectedBook); });
    initializeFlowResizers();
    const previewMode = new URLSearchParams(window.location.search).get('flowPreview') === '1';
    if (previewMode) {
        selectedBook = '诡秘之主';
        selectedChapter = '0001_倒吊人.txt';
        byId('rewrite-book-select').innerHTML = '<option selected>诡秘之主</option>';
        byId('flow-book-meta').textContent = 'TXT · 143章 · 约143万字';
        byId('flow-import-state').textContent = '导入成功';
        byId('flow-import-state').classList.add('ready');
        byId('flow-chapter-list').innerHTML = ['倒吊人', '末日', '苏醒', '非凡者', '办事', '神秘学', '窥视'].map((title, index) => `<button class="flow-chapter-item${index === 0 ? ' active' : ''}">第${index + 1}章&nbsp; ${title}</button>`).join('');
        workflow = {
            book: selectedBook, chapterFile: selectedChapter, chapterTitle: '第1章 倒吊人',
            conclusion: '该章采用“氛围营造 → 事件触发 → 信息揭示”的三段式结构，节奏紧凑，悬念感强，适合作为开篇参考。',
            steps: [
                { title: '第一步：场景与氛围描写（开篇）', purpose: '调动环境、时间与天气细节，建立故事基调，引入主角出场。', method: '用少量感官信息迅速聚焦关键场景。', example: '在蒸汽与机械交织的薄雾中，一次意外打破平静。', tags: ['环境描写', '世界观暗示', '悬念引入'], draftInstruction: '描写原创故事的开篇场景，建立氛围并让主角自然出场。' },
                { title: '第二步：事件触发（冲突起点）', purpose: '让主角遭遇意外事件或契机，打破平衡并启动本章核心任务。', method: '事件必须和主角当前目标直接相关。', example: '主角在现实危机中接触到无法解释的异常。', tags: ['冲突引入', '悬念推进', '主角动机'], draftInstruction: '设计一个打破日常平衡的事件，让主角不得不采取行动。' },
                { title: '第三步：信息揭示（世界观/规则）', purpose: '通过对话、观察或回忆逐步提示世界规则与隐藏信息。', method: '控制解释量，让新信息同时制造下一层疑问。', example: '对话中出现关键名词，却暂不解释其完整含义。', tags: ['信息揭示', '世界观铺垫', '伏笔埋设'], draftInstruction: '在行动中揭示一条关键规则，并留下尚未解答的问题。' }
            ]
        };
        const previewSource = '灰白色的雾笼罩着清晨的街道，年轻人从陌生房间醒来。\n他检查桌上的物品，试图确认自己的身份与处境。\n门外传来急促脚步声，一封来历不明的信被塞进门缝。\n信中提到从未听过的组织和一条危险规则。\n他决定暂时隐藏发现，同时追查写信人的身份。';
        const previewHost = byId('flow-source-content');
        if (previewHost) previewHost.dataset.previewSource = previewSource;
        renderWorkflow();
        byId('flow-analysis-status').textContent = '分析完成：已从本章提炼 3 个写作步骤，可在右侧编辑后创作。';
    } else {
        window.requestAnimationFrame(() => renderBookOptions());
    }
})();
