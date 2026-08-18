(function () {
    const fs = require('fs');
    const path = require('path');
    const { shell } = require('electron');
    const AppState = require('../utils/app-state');
    const LLMManager = require('../utils/llm-manager');
    const NovelGenerator = require('../utils/novel-generator');
    const { findChapterFile, findOutlineFile, buildOutlineFilename, outlineContent } = require('../utils/chapter-file-manager');
    const { parseJsonLoose } = require('../utils/novel-analysis');
    const { ContentReviewManager, localReview, normalizeAIReview, replaceSelection } = require('../utils/content-review');
    const { buildReviewRules, buildNaturalRewriteRules } = require('../utils/story-skill-adapter');
    const ProjectContextManager = require('../utils/project-context-manager');
    const ReviewPromptLearning = require('../utils/review-prompt-learning');

    const byId = id => document.getElementById(id);
    if (!byId('page-review')) return;

    const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');
    const llm = new LLMManager();
    const generator = new NovelGenerator();
    const reviews = new ContentReviewManager(projectsRoot);
    const projectContextManager = new ProjectContextManager(projectsRoot);
    const reviewPromptLearning = new ReviewPromptLearning(projectsRoot);
    let report = null;
    let activeFilter = 'all';
    let selection = null;
    let undoSnapshot = null;
    let originalText = '';
    let humanDraftTimer = null;
    const reviewSkills = new Map([
        ['natural', buildNaturalRewriteRules()],
        ['dialogue', '优化人物对白：符合身份、性格和关系，用动作或停顿承载潜台词，删除解释对白含义的重复句。'],
        ['pacing', '优化叙事节奏：删除同义反复和无信息增量描写，保留推动事件、关系与选择的内容。'],
        ['continuity', '修复连续性：严格保持人物身份、时空、物品归属、前因后果及已经发生的事件。'],
        ['scene', '优化场景：只保留对行动、气氛或线索有作用的空间和感官细节，禁止堆砌形容词。']
    ]);

    const escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const projectName = () => String(byId('review-project').value || '').trim();
    const chapterIndex = () => Math.max(1, Number(byId('review-chapter').value || 1));

    function setStatus(message, tone = '') {
        const node = byId('review-status');
        node.textContent = message;
        node.dataset.tone = tone;
    }

    function setBusy(button, busy, label) {
        if (!button) return;
        if (busy) {
            button.dataset.originalText = button.textContent;
            button.textContent = label || '正在处理…';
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
            if (button.disabled) return;
            try {
                setBusy(button, true, label);
                await action();
            } catch (error) {
                setStatus(error.message || String(error), 'error');
                await Modal.alert(error.message || String(error), '操作未完成');
            } finally {
                setBusy(button, false);
            }
        };
    }

    function projectNames() {
        if (!fs.existsSync(projectsRoot)) return [];
        return fs.readdirSync(projectsRoot).filter(name => {
            try { return fs.statSync(path.join(projectsRoot, name)).isDirectory(); } catch (_) { return false; }
        });
    }

    function refreshProjects() {
        const select = byId('review-project');
        const current = select.value || AppState.getNovel();
        const names = projectNames();
        select.innerHTML = '<option value="">选择项目…</option>' + names.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
        if (names.includes(current)) select.value = current;
    }

    function updateWordCount() {
        const text = byId('review-editor').value;
        byId('review-word-count').textContent = `${text.replace(/\s/g, '').length}字`;
    }

    function scheduleHumanDraftSave() {
        const project = projectName();
        const chapter = chapterIndex();
        const text = byId('review-editor').value;
        if (!project) return;
        clearTimeout(humanDraftTimer);
        humanDraftTimer = setTimeout(() => {
            reviewPromptLearning.saveHumanDraft(project, chapter, text);
            byId('review-learning-status').textContent = `第${chapter}章人工抄写稿已自动保存。`;
        }, 500);
    }

    function loadChapter() {
        if (!projectName()) throw new Error('请先选择小说项目');
        const entry = findChapterFile(path.join(projectsRoot, projectName(), 'chapters'), chapterIndex());
        if (!entry) throw new Error(`找不到第${chapterIndex()}章正文`);
        originalText = fs.readFileSync(entry.fullPath, 'utf8');
        byId('review-editor').value = reviewPromptLearning.loadHumanDraft(projectName(), chapterIndex());
        byId('review-original-editor').value = originalText;
        const learned = reviewPromptLearning.load(projectName());
        const priorComparison = learned.comparisons.find(item => item.chapter === chapterIndex());
        byId('review-learned-rules').value = priorComparison?.rules || learned.activeRules || '';
        byId('review-learning-status').textContent = priorComparison ? `已载入第${chapterIndex()}章的历史对比结果。` : '尚未对比。';
        const outlineEntry = findOutlineFile(path.join(projectsRoot, projectName(), 'storylines'), chapterIndex());
        if (outlineEntry) {
            const data = JSON.parse(fs.readFileSync(outlineEntry.fullPath, 'utf8'));
            byId('review-outline-editor').value = outlineContent(data);
            byId('review-outline-status').textContent = outlineEntry.file;
        } else {
            byId('review-outline-editor').value = '';
            byId('review-outline-status').textContent = '本章暂无大纲';
        }
        selection = null;
        undoSnapshot = null;
        byId('btn-review-undo').disabled = true;
        byId('review-rewrite-preview').value = '';
        updateWordCount();
        report = reviews.load(projectName(), chapterIndex());
        renderReport(report);
        setStatus(`已载入第${chapterIndex()}章：${entry.fileName}。人工抄写稿已恢复，可继续编辑。`, 'success');
    }

    function renderScores(scores) {
        const values = [scores?.compliance, scores?.readability, scores?.originality, scores?.naturalness];
        [...byId('review-scores').children].forEach((item, index) => {
            const value = Number.isFinite(Number(values[index])) ? Number(values[index]) : '--';
            item.querySelector('strong').textContent = value === '--' ? value : `${value}`;
            item.dataset.level = value === '--' ? '' : (value >= 80 ? 'good' : value >= 60 ? 'warn' : 'risk');
        });
    }

    function renderTimeline(timeline = []) {
        const box = byId('review-timeline');
        if (!box) return;
        if (!timeline.length) {
            box.innerHTML = '<p class="page-hint">AI深度审核后显示本章剧情节点。</p>';
            return;
        }
        box.innerHTML = timeline.map(node => `<button type="button" class="review-timeline-node" data-review-excerpt="${escapeHtml(node.excerpt || '')}">
            <span>${node.order}</span><div><small>${escapeHtml(node.type)} · 强度${node.intensity || 1}</small><strong>${escapeHtml(node.title)}</strong>${node.content ? `<p>${escapeHtml(node.content)}</p>` : ''}</div>
        </button>`).join('');
    }

    function renderIssues() {
        const box = byId('review-issues');
        const all = Array.isArray(report?.issues) ? report.issues : [];
        const items = activeFilter === 'all' ? all : all.filter(item => item.dimension === activeFilter);
        byId('review-issue-count').textContent = `${all.length}项`;
        if (!items.length) {
            box.innerHTML = '<p class="page-hint">当前分类没有发现问题。</p>';
            return;
        }
        const labels = { platform: '平台风险', 'aigc-style': 'AI腔', quality: '质量', continuity: '连续性', originality: '原创风险' };
        box.innerHTML = items.map((item, index) => `<article class="review-issue severity-${escapeHtml(item.severity)}">
            <button type="button" class="review-issue-locate" data-review-excerpt="${escapeHtml(item.excerpt || '')}"><span>${escapeHtml(labels[item.dimension] || item.dimension)}</span><strong>${escapeHtml(item.message)}</strong>
            ${item.excerpt ? `<q>${escapeHtml(item.excerpt)}</q>` : ''}${item.suggestion ? `<p>${escapeHtml(item.suggestion)}</p>` : ''}</button>
            <div class="review-issue-actions"><button type="button" class="review-issue-fix" data-review-fix="${index}">修复此问题</button></div>
        </article>`).join('');
    }

    function renderReport(nextReport) {
        report = nextReport;
        renderScores(report?.scores || null);
        renderTimeline(report?.timeline || []);
        renderIssues();
        const verdictNode = byId('review-verdict');
        if (verdictNode) {
            const labels = { APPROVE: '可继续精修', CONCERNS: '存在需要复核的问题', REJECT: '存在高风险问题，建议先修改' };
            verdictNode.textContent = report
                ? `审稿结论：${labels[report.verdict] || labels.CONCERNS}。所有判断均为投稿前辅助检查，不代表平台审核结果。`
                : '审核结果仅供投稿前自查，不能保证通过任何平台审核或签约；平台规则可能随时调整。';
            verdictNode.dataset.verdict = report?.verdict || '';
        }
    }

    function locateExcerpt(excerpt) {
        if (!excerpt) return;
        const editor = byId('review-editor');
        const start = editor.value.indexOf(excerpt);
        if (start < 0) return setStatus('当前正文中没有找到该片段，正文可能已经修改。');
        editor.focus();
        editor.setSelectionRange(start, start + excerpt.length);
        editor.scrollTop = Math.max(0, editor.scrollHeight * start / Math.max(1, editor.value.length) - editor.clientHeight / 3);
        captureSelection();
    }

    function appendChat(role, text) {
        const log = byId('review-chat-log');
        const empty = log.querySelector('.page-hint');
        if (empty) empty.remove();
        const message = document.createElement('div');
        message.className = `review-chat-message ${role}`;
        message.textContent = text;
        log.appendChild(message);
        log.scrollTop = log.scrollHeight;
    }

    function loadReviewSkills() {
        const select = byId('review-skill-select');
        if (!select || !projectName()) return;
        const projectSkill = reviewPromptLearning.load(projectName()).activeRules;
        if (projectSkill) {
            reviewSkills.set('project-learning', projectSkill);
            if (![...select.options].some(option => option.value === 'project-learning')) select.add(new Option('项目专属写作 Skill', 'project-learning'));
        }
        const directory = path.join(projectsRoot, projectName(), 'configs', 'review-skills');
        if (!fs.existsSync(directory)) return;
        fs.readdirSync(directory).filter(file => /\.(md|txt)$/i.test(file)).forEach(file => {
            const key = `file:${file}`;
            try { reviewSkills.set(key, fs.readFileSync(path.join(directory, file), 'utf8').slice(0, 16000)); } catch (_) { return; }
            if (![...select.options].some(option => option.value === key)) select.add(new Option(`自定义：${path.parse(file).name}`, key));
        });
    }

    function importReviewSkill() {
        if (!projectName()) throw new Error('请先选择小说项目');
        byId('review-skill-file').click();
    }

    async function sendReviewChat(instructionOverride = '') {
        if (!projectName()) throw new Error('请先选择小说项目');
        captureSelection();
        const editor = byId('review-editor');
        const instruction = String(instructionOverride || byId('review-chat-input').value || '').trim();
        if (!instruction) throw new Error('请先告诉 AI 要怎样修改');
        const selected = selection || { start: 0, end: editor.value.length, text: editor.value };
        if (!selected.text.trim()) throw new Error('请先载入章节正文');
        selection = selected;
        const skillKey = byId('review-skill-select').value;
        const skill = reviewSkills.get(skillKey) || reviewSkills.get('natural');
        const context = editor.value.slice(Math.max(0, selected.start - 700), Math.min(editor.value.length, selected.end + 700));
        appendChat('user', `${selection.start === 0 && selection.end === editor.value.length ? '整章' : '当前选区'}：${instruction}`);
        const output = await llm.callLLM([
            { role: 'system', content: `你是小说修改助手。只输出修改后的目标文本，不输出分析、标题、说明或代码块。必须保留事实、人物、时间顺序、事件结果和前后衔接。\n\n【当前 Skill】\n${skill}` },
            { role: 'user', content: `【作者要求】${instruction}\n【前后文】\n${context}\n【只修改以下目标】\n${selected.text}` }
        ], { temperature: 0.38, maxTokens: Math.max(1600, Math.min(10000, selected.text.length * 3)) });
        const preview = String(output || '').replace(/^```(?:text|markdown)?\s*/i, '').replace(/```\s*$/i, '').trim();
        if (!preview) throw new Error('AI没有返回有效修改结果');
        byId('review-rewrite-preview').value = preview;
        byId('btn-review-apply-selection').disabled = false;
        appendChat('assistant', `已生成修改预览（${preview.replace(/\s/g, '').length}字）。请在左侧预览确认后点击“替换选中内容”。`);
        setStatus('AI修改已进入预览，确认后才会替换优化稿。', 'success');
    }

    async function fixReviewIssue(index) {
        const all = Array.isArray(report?.issues) ? report.issues : [];
        const items = activeFilter === 'all' ? all : all.filter(item => item.dimension === activeFilter);
        const issue = items[Number(index)];
        if (!issue) throw new Error('该审核问题已失效，请重新审核');
        locateExcerpt(issue.excerpt);
        const instruction = `修复审核问题：${issue.message}。建议：${issue.suggestion || '在不改变剧情事实的前提下自然改写。'}`;
        byId('review-chat-input').value = instruction;
        await sendReviewChat(instruction);
    }

    function runLocalReview() {
        const text = String(originalText || byId('review-original-editor').value).trim();
        if (!text) throw new Error('请先载入或输入章节正文');
        const local = localReview(text);
        const timeline = report?.timeline || [];
        report = { ...local, timeline };
        reviews.save(projectName(), chapterIndex(), report);
        renderReport(report);
        setStatus(`本地检查完成，发现 ${report.issues.length} 项可解释问题。`, 'success');
    }

    async function runAIReviewAndOptimize() {
        const text = String(originalText || byId('review-original-editor').value || byId('review-editor').value).trim();
        if (!projectName()) throw new Error('请先选择小说项目');
        if (!text) throw new Error('请先载入或输入章节正文');
        const local = localReview(text);
        const strategy = byId('review-strategy')?.value || 'comprehensive';
        const platform = byId('review-platform')?.value || 'general';
        const methodology = buildReviewRules(strategy, platform, chapterIndex());
        const raw = await llm.callLLM([
            { role: 'system', content: `你是网络小说投稿前审核与编辑助手。依据公开内容规范检查，不得声称掌握平台内部算法，也不得承诺过审或签约。

【本次审稿方法】
${methodology}

只返回严格JSON对象：scores{compliance内容合规,readability阅读质量,originality原创风险控制,naturalness自然表达，均0-100}；verdict只能是APPROVE、CONCERNS或REJECT；issues数组，每项{code,dimension(platform/aigc-style/quality/continuity/originality),severity(high/medium/low),message,excerpt原文短片段,suggestion}；summary；metrics对象；timeline数组。timeline按原文真实叙事顺序解析，每项{order,type,title,content,excerpt,intensity(1-5)}，仅作为连续性分析数据，不为凑类型强加冲突、伏笔、爽点或高潮。AI痕迹只能描述可解释文本特征，禁止输出虚构的AI概率。` },
            { role: 'user', content: `【项目】${projectName()}\n【章节】第${chapterIndex()}章\n【正文】\n${text}` }
        ], { temperature: 0.2, maxTokens: 6000 });
        const ai = normalizeAIReview(parseJsonLoose(raw));
        const mergedKeys = new Set(ai.issues.map(item => `${item.dimension}|${item.message}|${item.excerpt}`));
        const localOnly = local.issues.filter(item => !mergedKeys.has(`${item.dimension}|${item.message}|${item.excerpt}`));
        report = { ...ai, metrics: { ...local.metrics, ...ai.metrics }, issues: [...ai.issues, ...localOnly], localChecksIncluded: true, reviewStrategy: strategy, platformProfile: platform };
        reviews.save(projectName(), chapterIndex(), report);
        renderReport(report);
        setStatus(`AI审查完成：发现 ${report.issues.length} 项问题。请参考问题边抄边改，AI不会自动替代你的人工稿。`, 'success');
    }

    function captureSelection() {
        const editor = byId('review-editor');
        const start = editor.selectionStart;
        const end = editor.selectionEnd;
        const text = editor.value.slice(start, end);
        selection = end > start ? { start, end, text } : null;
        byId('review-selection-status').textContent = selection ? `已选中 ${text.length} 字：${text.slice(0, 34)}${text.length > 34 ? '…' : ''}` : '请在正文中选中一段文字，再进行定向优化。';
    }

    async function optimizeSelection() {
        captureSelection();
        if (!selection) throw new Error('请先在正文编辑框中选中需要修改的内容');
        const modes = {
            natural: buildNaturalRewriteRules(),
            polish: '润色文笔，增强准确性和阅读节奏，但不新增剧情事实',
            dialogue: '优化人物对话，使身份、性格和潜台词清晰，不改变对话结论',
            scene: '增强具体动作、空间关系和感官细节，避免堆砌形容词',
            logic: '修复因果、动作衔接和指代问题，不改变既定结果',
            compress: '删除重复解释、水文和同义反复，保留有效剧情信息'
        };
        const mode = byId('review-mode').value;
        const instruction = byId('review-instruction').value.trim();
        const contextStart = Math.max(0, selection.start - 500);
        const contextEnd = Math.min(byId('review-editor').value.length, selection.end + 500);
        const context = byId('review-editor').value.slice(contextStart, contextEnd);
        const timeline = (report?.timeline || []).map(node => `${node.order}. ${node.type}：${node.title}`).join('\n');
        const output = await llm.callLLM([
            { role: 'system', content: '你是小说精修编辑。只能修改作者选中的片段，必须保留人物、事实、时间顺序和前后衔接。不得把分析标题、解释或修改说明写入正文。只输出修改后的片段。' },
            { role: 'user', content: `【修改目标】${modes[mode] || modes.natural}\n【作者补充】${instruction || '无'}\n【本章剧情节点】\n${timeline || '尚未解析'}\n【前后文参考】\n${context}\n【只修改这段】\n${selection.text}` }
        ], { temperature: 0.45, maxTokens: Math.max(1200, Math.min(4000, selection.text.length * 3)) });
        const preview = String(output || '').replace(/^```(?:text)?\s*/i, '').replace(/```\s*$/i, '').trim();
        if (!preview) throw new Error('AI没有返回有效修改结果');
        byId('review-rewrite-preview').value = preview;
        byId('btn-review-apply-selection').disabled = false;
        setStatus('修改结果已生成，请预览后决定是否替换原文。', 'success');
    }

    function applySelection() {
        if (!selection) throw new Error('原选区已失效，请重新选中文字并生成修改结果');
        const preview = byId('review-rewrite-preview').value.trim();
        if (!preview) throw new Error('没有可替换的修改结果');
        const editor = byId('review-editor');
        undoSnapshot = { text: editor.value, start: selection.start, end: selection.end };
        editor.value = replaceSelection(editor.value, selection.start, selection.end, preview);
        editor.focus();
        editor.setSelectionRange(selection.start, selection.start + preview.length);
        selection = { start: selection.start, end: selection.start + preview.length, text: preview };
        byId('btn-review-undo').disabled = false;
        byId('btn-review-apply-selection').disabled = true;
        updateWordCount();
        setStatus('已替换选中内容。确认无误后点击“保存修改”。', 'success');
    }

    function undoReplace() {
        if (!undoSnapshot) return;
        const editor = byId('review-editor');
        editor.value = undoSnapshot.text;
        editor.focus();
        editor.setSelectionRange(undoSnapshot.start, undoSnapshot.end);
        undoSnapshot = null;
        byId('btn-review-undo').disabled = true;
        updateWordCount();
        captureSelection();
        setStatus('已撤销上次替换。', 'success');
    }

    function saveChapter() {
        if (!projectName()) throw new Error('请先选择小说项目');
        const text = byId('review-editor').value.trim();
        if (!text) throw new Error('正文不能为空');
        if (!generator.saveChapter(projectName(), chapterIndex(), text)) throw new Error('章节保存失败');
        if (report) reviews.save(projectName(), chapterIndex(), report);
        setStatus(`第${chapterIndex()}章修改已保存。`, 'success');
    }

    function saveOutline() {
        if (!projectName()) throw new Error('请先选择小说项目');
        const text = byId('review-outline-editor').value.trim();
        if (!text) throw new Error('大纲不能为空');
        const directory = path.join(projectsRoot, projectName(), 'storylines');
        fs.mkdirSync(directory, { recursive: true });
        const existing = findOutlineFile(directory, chapterIndex());
        let data = {};
        if (existing) {
            try { data = JSON.parse(fs.readFileSync(existing.fullPath, 'utf8')); } catch (_) { data = {}; }
            const backupDir = path.join(directory, 'backups');
            fs.mkdirSync(backupDir, { recursive: true });
            fs.copyFileSync(existing.fullPath, path.join(backupDir, `${path.parse(existing.file).name}_${Date.now()}.json`));
        }
        data = { ...data, chapter: chapterIndex(), content: text, updatedAt: new Date().toISOString(), editSource: 'review-page' };
        const fileName = existing?.file || buildOutlineFilename(chapterIndex(), text);
        fs.writeFileSync(path.join(directory, fileName), JSON.stringify(data, null, 2), 'utf8');
        byId('review-outline-status').textContent = fileName;
        setStatus(`第${chapterIndex()}章大纲已保存，旧版本已自动备份。`, 'success');
    }

    async function optimizeByOutline() {
        if (!projectName()) throw new Error('请先选择小说项目');
        const outline = byId('review-outline-editor').value.trim();
        const body = byId('review-editor').value.trim();
        if (!outline) throw new Error('请先载入或填写章节大纲');
        if (!body) throw new Error('请先载入或填写章节正文');
        const prompts = generator.promptManager.loadPrompts(projectName()) || {};
        const projectContext = projectContextManager.buildPromptContext(projectName(), { maxCharacters: 42000 });
        const output = await llm.callLLM([
            { role: 'system', content: `${prompts.authorRole || '你是资深网络小说精修编辑。'}\n\n${prompts.creationRules || ''}\n\n你的任务是依据作者修改后的章节大纲优化完整正文。必须保留已确认人物、世界观、时间顺序和事实；补齐正文与大纲的偏差，改善节奏、对话和衔接。不得输出分析、标题说明或代码块，只输出优化后的完整章节正文。` },
            { role: 'user', content: `【项目统一设定与最新连续性｜不得违背】\n${projectContext}\n\n【项目】${projectName()}\n【章节】第${chapterIndex()}章\n\n【作者已修改的大纲｜本章最高剧情依据】\n${outline.slice(0, 16000)}\n\n【当前正文】\n${body.slice(0, 60000)}\n\n请在不凭空改变人物设定和世界规则的前提下，按大纲优化完整正文，保留正文已有的有效细节。` }
        ], { temperature: 0.42, maxTokens: Math.max(5000, Math.min(16000, body.length * 2)) });
        const revised = String(output || '').replace(/^```(?:text|markdown)?\s*/i, '').replace(/```\s*$/i, '').trim();
        if (!revised) throw new Error('AI没有返回有效正文');
        undoSnapshot = { text: body, start: 0, end: body.length };
        byId('review-editor').value = revised;
        byId('btn-review-undo').disabled = false;
        updateWordCount();
        setStatus('已按修改后的大纲生成完整优化正文，请检查后点击“保存修改”。', 'success');
    }

    async function compareRevisionForPrompt() {
        if (!projectName()) throw new Error('请先选择小说项目');
        const original = String(originalText || byId('review-original-editor').value || '').trim();
        const revised = byId('review-editor').value.trim();
        if (!original || !revised) throw new Error('请先载入原文，并完成去AI味或人工修改');
        if (original === revised) throw new Error('当前修改稿与原文相同，请先完成修改再对比');
        const currentSkill = reviewPromptLearning.load(projectName()).activeRules;
        const result = await llm.callLLM([
            { role: 'system', content: '你是项目专属小说写作 Skill 维护师。对比 AI 原文和作者亲手抄写修改稿，识别作者真实、反复出现的语言偏好；再与旧 Skill 合并、去重和消除矛盾。保留仍有效的旧规则，只用本次差异新增或修正有证据的规则。重点分析模板句、描写过密、句长、段落节奏、对话潜台词、动作和心理表达、信息重复、衔接与收尾。素材解析提示词只是按需技法，不能变成环境、神态、动作、心理和比喻的逐项清单。禁止学习人名、地点、专有名词、原句和单章剧情。输出10-24条能直接约束子剧情扩写、章节大纲与正文生成的中文规则，每条以“- ”开头，不写前言。' },
            { role: 'user', content: `【当前项目写作 Skill】\n${currentSkill || '尚未建立，这是第一版。'}\n\n【第${chapterIndex()}章 AI 原文】\n${original.slice(0, 60000)}\n\n【作者人工抄写修改稿】\n${revised.slice(0, 60000)}\n\n请产出合并后的完整新版 Skill，不得只列本章新增规则。` }
        ], { temperature: 0.2, maxTokens: 3000 });
        const rules = String(result || '').replace(/^```(?:text|markdown)?\s*/i, '').replace(/```\s*$/i, '').trim();
        if (!rules) throw new Error('AI没有返回有效的提示词优化规则');
        byId('review-learned-rules').value = rules;
        reviewPromptLearning.saveComparison(projectName(), chapterIndex(), { original, revised, rules });
        reviewPromptLearning.applyRules(projectName(), rules, chapterIndex());
        projectContextManager.invalidate(projectName());
        loadReviewSkills();
        byId('review-learning-status').textContent = `项目写作 Skill 已更新至第${chapterIndex()}章版本，可继续人工调整后确认。`;
        document.dispatchEvent(new CustomEvent('review-prompt-rules-updated', { detail: { projectName: projectName(), chapterIndex: chapterIndex() } }));
        setStatus('已从本次人工改写中更新项目 Skill；后续子剧情、大纲与正文会自动执行。', 'success');
    }

    function applyLearnedRules() {
        if (!projectName()) throw new Error('请先选择小说项目');
        const rules = byId('review-learned-rules').value.trim();
        if (!rules) throw new Error('请先生成或填写提示词优化规则');
        reviewPromptLearning.applyRules(projectName(), rules, chapterIndex());
        projectContextManager.invalidate(projectName());
        byId('review-learning-status').textContent = `已从第${chapterIndex()}章反哺后续创作。`;
        document.dispatchEvent(new CustomEvent('review-prompt-rules-updated', { detail: { projectName: projectName(), chapterIndex: chapterIndex() } }));
        setStatus('提示词优化规则已应用：章节创作台后续扩写、大纲和正文都会自动读取。', 'success');
    }

    async function overwriteChapterAndLearn() {
        if (!projectName()) throw new Error('请先选择小说项目');
        const original = String(originalText || byId('review-original-editor').value || '').trim();
        const revised = byId('review-editor').value.trim();
        if (!original || !revised) throw new Error('请先载入章节并完成人工抄写修改稿');
        if (original === revised) throw new Error('人工稿与原文相同，尚未形成可学习的修改差异');
        await compareRevisionForPrompt();

        const chaptersDir = path.join(projectsRoot, projectName(), 'chapters');
        const existing = findChapterFile(chaptersDir, chapterIndex());
        if (existing?.fullPath && fs.existsSync(existing.fullPath)) {
            const backupDir = path.join(chaptersDir, 'backups');
            fs.mkdirSync(backupDir, { recursive: true });
            fs.copyFileSync(existing.fullPath, path.join(backupDir, `${path.parse(existing.fileName).name}_审核前_${Date.now()}.txt`));
        }
        if (!generator.saveChapter(projectName(), chapterIndex(), revised)) throw new Error('优化稿覆盖正文失败');
        if (report) reviews.save(projectName(), chapterIndex(), { ...report, overwrittenAt: new Date().toISOString() });
        originalText = revised;
        byId('review-original-editor').value = revised;
        document.dispatchEvent(new CustomEvent('chapterUpdated', { detail: { projectName: projectName(), chapterIndex: chapterIndex(), source: 'review' } }));
        reviewPromptLearning.saveHumanDraft(projectName(), chapterIndex(), revised);
        setStatus(`第${chapterIndex()}章人工稿已覆盖正文；旧原文已备份，项目 Skill 已同步到子剧情、章节大纲和正文生成。`, 'success');
    }

    async function copyOriginalToHumanDraft() {
        const source = String(originalText || byId('review-original-editor').value || '').trim();
        if (!source) throw new Error('请先载入章节原文');
        const editor = byId('review-editor');
        if (editor.value.trim() && editor.value.trim() !== source) {
            const confirmed = await Modal.confirm('人工抄写区已有内容，继续会用原文覆盖当前草稿。确定继续吗？', '覆盖人工草稿');
            if (!confirmed) return;
        }
        editor.value = source;
        reviewPromptLearning.saveHumanDraft(projectName(), chapterIndex(), source);
        updateWordCount();
        setStatus('原文已复制到人工区。你可以逐段重写；草稿会自动保存。', 'success');
    }

    async function openProjectFolder(folderName) {
        if (!projectName()) throw new Error('请先选择小说项目');
        const target = path.join(projectsRoot, projectName(), folderName);
        fs.mkdirSync(target, { recursive: true });
        const error = await shell.openPath(target);
        if (error) throw new Error(`无法打开文件夹：${error}`);
    }

    byId('btn-review-load').addEventListener('click', guard(byId('btn-review-load'), '正在载入…', loadChapter));
    byId('btn-review-local').addEventListener('click', guard(byId('btn-review-local'), '正在检查…', runLocalReview));
    byId('btn-review-ai')?.addEventListener('click', guard(byId('btn-review-ai'), 'AI审查中…', runAIReviewAndOptimize));
    byId('btn-review-chat-send')?.addEventListener('click', guard(byId('btn-review-chat-send'), 'AI修改中…', sendReviewChat));
    byId('btn-review-import-skill')?.addEventListener('click', () => { try { importReviewSkill(); } catch (error) { setStatus(error.message, 'error'); } });
    byId('review-skill-file')?.addEventListener('change', event => {
        try {
            const file = event.target.files?.[0];
            if (!file?.path) return;
            const directory = path.join(projectsRoot, projectName(), 'configs', 'review-skills');
            fs.mkdirSync(directory, { recursive: true });
            const safeName = path.basename(file.name).replace(/[^\w\u4e00-\u9fa5. -]/g, '_');
            fs.copyFileSync(file.path, path.join(directory, safeName));
            loadReviewSkills();
            byId('review-skill-select').value = `file:${safeName}`;
            setStatus(`已导入 Skill：${safeName}`, 'success');
        } catch (error) { setStatus(error.message, 'error'); }
        event.target.value = '';
    });
    byId('btn-review-overwrite')?.addEventListener('click', guard(byId('btn-review-overwrite'), '正在覆盖并同步…', overwriteChapterAndLearn));
    byId('btn-review-copy-original')?.addEventListener('click', guard(byId('btn-review-copy-original'), '正在复制…', copyOriginalToHumanDraft));
    byId('btn-review-save').addEventListener('click', guard(byId('btn-review-save'), '正在保存…', saveChapter));
    byId('btn-review-save-outline').addEventListener('click', guard(byId('btn-review-save-outline'), '正在保存…', saveOutline));
    byId('btn-review-optimize-by-outline').addEventListener('click', guard(byId('btn-review-optimize-by-outline'), '正在按大纲优化…', optimizeByOutline));
    byId('btn-review-open-outline-folder').addEventListener('click', guard(byId('btn-review-open-outline-folder'), '打开中…', () => openProjectFolder('storylines')));
    byId('btn-review-open-chapter-folder').addEventListener('click', guard(byId('btn-review-open-chapter-folder'), '打开中…', () => openProjectFolder('chapters')));
    byId('btn-review-optimize-selection').addEventListener('click', guard(byId('btn-review-optimize-selection'), 'AI正在修改…', optimizeSelection));
    byId('btn-review-compare-revision').addEventListener('click', guard(byId('btn-review-compare-revision'), 'AI正在对比…', compareRevisionForPrompt));
    byId('btn-review-apply-learned-rules').addEventListener('click', () => { try { applyLearnedRules(); } catch (error) { setStatus(error.message, 'error'); } });
    byId('btn-review-apply-selection').addEventListener('click', () => { try { applySelection(); } catch (error) { setStatus(error.message, 'error'); } });
    byId('btn-review-undo').addEventListener('click', undoReplace);
    byId('review-editor').addEventListener('select', captureSelection);
    byId('review-editor').addEventListener('keyup', captureSelection);
    byId('review-editor').addEventListener('input', () => { updateWordCount(); scheduleHumanDraftSave(); });
    byId('review-issues').addEventListener('click', event => {
        const fix = event.target.closest('[data-review-fix]');
        if (fix) return guard(fix, '修复中…', () => fixReviewIssue(fix.dataset.reviewFix))();
        locateExcerpt(event.target.closest('[data-review-excerpt]')?.dataset.reviewExcerpt);
    });
    document.querySelectorAll('[data-review-filter]').forEach(button => button.addEventListener('click', () => {
        activeFilter = button.dataset.reviewFilter;
        document.querySelectorAll('[data-review-filter]').forEach(item => item.classList.toggle('active', item === button));
        renderIssues();
    }));
    byId('review-project').addEventListener('change', () => { if (projectName()) { AppState.setNovel(projectName()); loadReviewSkills(); } });
    AppState.subscribe(type => { if (type === 'novel' || type === 'projectListUpdated') refreshProjects(); });
    document.addEventListener('projects-updated', refreshProjects);
    document.addEventListener('open-review-chapter', event => {
        const project = String(event.detail?.projectName || '').trim();
        const chapter = Math.max(1, Number(event.detail?.chapterIndex) || 1);
        refreshProjects();
        if (project) byId('review-project').value = project;
        byId('review-chapter').value = chapter;
        try { loadChapter(); } catch (error) { setStatus(error.message, 'error'); }
    });
    refreshProjects();
    loadReviewSkills();
})();
