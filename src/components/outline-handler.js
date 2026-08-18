(function() {
    const OutlineGenerator = require('../utils/outline-generator');
    const NovelManager = require('../utils/novel-manager');
    const StoryIdeaManager = require('../utils/story-idea-manager');
    const OutlineDraftManager = require('../utils/outline-draft-manager');
    const AppState = require('../utils/app-state');
    const { outlineContent, outlineContentSource } = require('../utils/chapter-file-manager');
    
    const generator = new OutlineGenerator();
    const novelManager = new NovelManager();
    const storyIdeaManager = new StoryIdeaManager();
    const outlineDraftManager = new OutlineDraftManager();

    let isGenerating = false;
    let isGeneratingPlot = false;
    let plotPreviewContext = '';
    let confirmedPlotContext = '';
    let confirmedPlotText = '';
    let draftSaveTimer = null;

    const novelSelect = document.getElementById('outline-novel-select');
    const chapterCountInput = document.getElementById('outline-chapter-count');
    const currentCountInput = document.getElementById('outline-current-count');
    const nextChapterInput = document.getElementById('outline-next-chapter');
    const previousStatus = document.getElementById('outline-previous-status');
    const chapterTitleInput = document.getElementById('outline-chapter-title');
    const storyIdeaTextarea = document.getElementById('outline-story-idea');
    const authorDraftTextarea = document.getElementById('outline-author-draft');
    const nextChapterTitleInput = document.getElementById('outline-followup-title');
    const nextChapterPlanTextarea = document.getElementById('outline-followup-plan');
    const plotSummaryTextarea = document.getElementById('outline-plot-summary');
    const plotStatus = document.getElementById('outline-plot-status');
    const btnGeneratePlot = document.getElementById('btn-generate-plot-preview');
    const btnConfirmPlot = document.getElementById('btn-confirm-plot');
    const btnGenerate = document.getElementById('btn-generate-outline');
    const btnAutoNextOutline = document.getElementById('btn-auto-next-outline');
    const btnRefreshList = document.getElementById('btn-refresh-outline-list');
    const btnRefreshListAuto = document.getElementById('btn-refresh-outline-list-auto');
    const btnSaveStoryIdea = document.getElementById('btn-save-story-idea');
    const progressContainer = document.getElementById('outline-progress-container');
    const progressBar = document.getElementById('outline-progress-bar');
    const progressText = document.getElementById('outline-progress-text');
    const outlineListContainer = document.getElementById('outline-list-container');
    const outlineFilesList = document.getElementById('outline-files-list');
    const outlineContentDisplay = document.getElementById('outline-content-display');
    const outlineContentTitle = document.getElementById('outline-content-title');

    function buildPlotContext(projectName, chapterIndex, chapterTitle, storyIdea, authorDraft, nextChapterTitle, nextChapterPlan) {
        return JSON.stringify({
            projectName: String(projectName || ''),
            chapterIndex: Number(chapterIndex || 0),
            chapterTitle: String(chapterTitle || '').trim(),
            storyIdea: String(storyIdea || '').trim(),
            authorDraft: String(authorDraft || '').trim(),
            nextChapterTitle: String(nextChapterTitle || '').trim(),
            nextChapterPlan: String(nextChapterPlan || '').trim(),
            previousSourceFingerprint: projectName
                ? generator.getPreviousSourceFingerprint(projectName, chapterIndex)
                : ''
        });
    }

    function currentPlotContext() {
        const projectName = novelSelect.value;
        const chapterIndex = projectName ? generator.getMaxOutlineChapter(projectName) + 1 : 1;
        return buildPlotContext(projectName, chapterIndex, chapterTitleInput.value, storyIdeaTextarea.value, authorDraftTextarea.value, nextChapterTitleInput.value, nextChapterPlanTextarea.value);
    }

    function getCurrentChapterIndex(projectName = novelSelect.value) {
        return projectName ? generator.getMaxOutlineChapter(projectName) + 1 : 1;
    }

    function collectDraftSnapshot(projectName = novelSelect.value, chapterIndex = getCurrentChapterIndex(projectName)) {
        return {
            projectName,
            chapterIndex,
            chapterTitle: chapterTitleInput.value,
            authorDraft: authorDraftTextarea.value,
            nextChapterTitle: nextChapterTitleInput.value,
            nextChapterPlan: nextChapterPlanTextarea.value,
            plotSummary: plotSummaryTextarea.value,
            plotPreviewContext,
            confirmedPlotContext,
            confirmedPlotText
        };
    }

    function saveDraftSnapshot(snapshot) {
        if (!snapshot?.projectName) return;
        outlineDraftManager.save(snapshot.projectName, snapshot.chapterIndex, snapshot);
    }

    function scheduleDraftSave() {
        const snapshot = collectDraftSnapshot();
        clearTimeout(draftSaveTimer);
        draftSaveTimer = setTimeout(() => saveDraftSnapshot(snapshot), 300);
    }

    function saveDraftNow() {
        clearTimeout(draftSaveTimer);
        draftSaveTimer = null;
        saveDraftSnapshot(collectDraftSnapshot());
    }

    function restoreDraft() {
        const projectName = novelSelect.value;
        if (!projectName) return;
        const chapterIndex = getCurrentChapterIndex(projectName);
        const draft = outlineDraftManager.load(projectName, chapterIndex);
        if (!draft) return;

        chapterTitleInput.value = draft.chapterTitle || '';
        authorDraftTextarea.value = draft.authorDraft || '';
        nextChapterTitleInput.value = draft.nextChapterTitle || '';
        nextChapterPlanTextarea.value = draft.nextChapterPlan || '';
        plotSummaryTextarea.value = draft.plotSummary || '';

        const expectedContext = currentPlotContext();
        plotPreviewContext = draft.plotPreviewContext === expectedContext ? draft.plotPreviewContext : '';
        confirmedPlotContext = draft.confirmedPlotContext === expectedContext ? draft.confirmedPlotContext : '';
        confirmedPlotText = confirmedPlotContext && draft.confirmedPlotText === plotSummaryTextarea.value.trim()
            ? draft.confirmedPlotText
            : '';

        if (authorDraftTextarea.value.trim() || plotSummaryTextarea.value.trim()) {
            setPlotStatus(
                plotSummaryTextarea.value.trim()
                    ? '已自动恢复上次保存的本章剧情草稿。'
                    : '已自动恢复上次填写的本章剧情种子。',
                'ready'
            );
        }
        updatePlotWorkflow();
    }

    function setPlotStatus(message, state = '') {
        plotStatus.textContent = message;
        plotStatus.className = `outline-plot-status${state ? ` ${state}` : ''}`;
    }

    function updatePlotWorkflow() {
        const hasDraft = Boolean(authorDraftTextarea.value.trim());
        const hasSummary = Boolean(plotSummaryTextarea.value.trim());
        const isCurrent = Boolean(plotPreviewContext) && plotPreviewContext === currentPlotContext();
        const isConfirmed = hasSummary
            && isCurrent
            && confirmedPlotContext === currentPlotContext()
            && confirmedPlotText === plotSummaryTextarea.value.trim();
        const ready = isConfirmed && !isGeneratingPlot && !isGenerating;
        btnGenerate.disabled = !ready;
        btnConfirmPlot.disabled = !hasSummary || !isCurrent || isGeneratingPlot || isGenerating;
        btnGeneratePlot.disabled = !hasDraft || isGeneratingPlot || isGenerating;

        document.getElementById('outline-step-draft')?.classList.toggle('active', !hasDraft);
        document.getElementById('outline-step-plot')?.classList.toggle('active', hasDraft && !hasSummary);
        document.getElementById('outline-step-confirm')?.classList.toggle('active', hasSummary && !isConfirmed);
        document.getElementById('outline-step-detail')?.classList.toggle('active', isConfirmed);
    }

    function resetPlotPreview(message = '尚未生成。本章详细大纲按钮暂不可用。') {
        plotPreviewContext = '';
        confirmedPlotContext = '';
        confirmedPlotText = '';
        plotSummaryTextarea.value = '';
        setPlotStatus(message);
        updatePlotWorkflow();
    }

    function markPlotPreviewStale() {
        confirmedPlotContext = '';
        confirmedPlotText = '';
        if (!plotPreviewContext) {
            updatePlotWorkflow();
            return;
        }
        if (plotPreviewContext !== currentPlotContext()) {
            setPlotStatus('章节名、项目或故事要求已变化，请重新生成大概剧情。', 'stale');
        }
        updatePlotWorkflow();
    }

    function loadProjectList() {
        const projects = novelManager.listProjects();
        novelSelect.innerHTML = '<option value="">选择项目...</option>';
        
        projects.forEach(project => {
            const option = document.createElement('option');
            option.value = project;
            option.textContent = project;
            novelSelect.appendChild(option);
        });

        // 恢复全局状态的选择
        const savedNovel = AppState.getNovel();
        if (savedNovel && novelSelect.querySelector(`option[value="${savedNovel}"]`)) {
            novelSelect.value = savedNovel;
            updateOutlineCount();
            loadStoryIdea();  // 加载故事创意
            restoreDraft();
        }
    }

    function updateOutlineCount() {
        const projectName = novelSelect.value;
        if (!projectName) {
            currentCountInput.value = '0';
            nextChapterInput.value = '第1章';
            previousStatus.textContent = '📖 请先选择项目';
            return;
        }

        const count = generator.getOutlineCount(projectName);
        const nextChapter = generator.getMaxOutlineChapter(projectName) + 1;
        const previousInfo = generator.getPreviousChapterInfo(projectName, nextChapter);
        currentCountInput.value = `${count} 章`;
        nextChapterInput.value = `第${nextChapter}章`;
        chapterTitleInput.placeholder = `第${nextChapter}章章节名（必填）`;

        if (nextChapter === 1) {
            previousStatus.textContent = '📖 第一章无需读取上一章正文，将根据全书设定起笔';
            previousStatus.style.background = '#f7fafc';
            previousStatus.style.color = '#4a5568';
        } else if (previousInfo.found) {
            previousStatus.textContent = `✅ 已找到第${nextChapter - 1}章正文：${previousInfo.file}（${previousInfo.characters}字），生成时将自动续接`;
            previousStatus.style.background = '#f0fff4';
            previousStatus.style.color = '#276749';
        } else {
            previousStatus.textContent = `⛔ 未找到第${nextChapter - 1}章正文；请先生成或导入上一章，当前不能生成连续大纲`;
            previousStatus.style.background = '#fffaf0';
            previousStatus.style.color = '#9c4221';
        }
    }

    function loadStoryIdea() {
        const projectName = novelSelect.value;
        // console.log('[大纲生成] 加载故事创意，项目:', projectName);
        
        if (!projectName) {
            storyIdeaTextarea.value = '';
            return;
        }

        const data = storyIdeaManager.loadStoryIdeaData(projectName);
        if (data) {
            storyIdeaTextarea.value = data.storyIdea || '';
            const fieldMap = {
                'idea-novel-type': 'novel_type', 'idea-core-theme': 'core_theme', 'idea-worldview': 'worldview',
                'idea-protagonist': 'protagonist', 'idea-villain': 'villain',
                'idea-main-goal': 'main_goal', 'idea-final-ending': 'final_ending'
            };
            Object.entries(fieldMap).forEach(([id, key]) => {
                const el = document.getElementById(id);
                if (el) el.value = data[key] || '';
            });
        } else {
            storyIdeaTextarea.value = '';
        }
    }


    function updateProgress(current, total) {
        const percentage = total > 0 ? (current / total) * 100 : 0;
        progressBar.style.width = `${percentage}%`;
        progressText.textContent = `进度: ${current}/${total} (${percentage.toFixed(1)}%)`;
    }

    function loadOutlineList(projectName) {
        const fs = require('fs');
        const path = require('path');
        
        const outlinesDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines');
        
        if (!fs.existsSync(outlinesDir)) {
            window.Modal.alert('该项目还没有生成大纲！', '提示');
            return;
        }
        
        const files = fs.readdirSync(outlinesDir)
            .filter(file => file.endsWith('.json') && file.includes('大纲'))
            .sort((a, b) => {
                // 从"第X章大纲.json"提取章节号
                const numA = parseInt(a.match(/第(\d+)章/)[1]);
                const numB = parseInt(b.match(/第(\d+)章/)[1]);
                return numA - numB;
            });
        
        if (files.length === 0) {
            window.Modal.alert('该项目还没有生成大纲！', '提示');
            return;
        }
        
        // 显示列表容器
        outlineListContainer.style.display = 'block';
        
        // 清空列表
        outlineFilesList.innerHTML = '';
        
        // 添加文件列表
        files.forEach(file => {
            const fileItem = document.createElement('div');
            fileItem.className = 'outline-file-item';
            fileItem.style.cssText = 'padding: 10px; margin-bottom: 5px; background: #fff; border-radius: 6px; cursor: pointer; transition: all 0.2s; border: 2px solid transparent;';
            // 显示时不显示.json后缀
            fileItem.textContent = file.replace('.json', '');
            
            fileItem.addEventListener('mouseover', () => {
                fileItem.style.background = '#edf2f7';
            });
            fileItem.addEventListener('mouseout', () => {
                if (!fileItem.classList.contains('active')) {
                    fileItem.style.background = '#fff';
                }
            });
            
            fileItem.addEventListener('click', () => {
                // 移除其他项的active状态
                document.querySelectorAll('.outline-file-item').forEach(item => {
                    item.classList.remove('active');
                    item.style.background = '#fff';
                    item.style.borderColor = 'transparent';
                });
                
                // 添加active状态
                fileItem.classList.add('active');
                fileItem.style.background = '#e6f2ff';
                fileItem.style.borderColor = '#667eea';
                
                // 加载内容
                loadOutlineContent(projectName, file);
            });
            
            outlineFilesList.appendChild(fileItem);
        });
        
        // 默认选中第一个
        if (files.length > 0) {
            const firstItem = outlineFilesList.firstChild;
            firstItem.click();
        }
    }

    function loadOutlineContent(projectName, filename) {
        const fs = require('fs');
        const path = require('path');
        
        const filePath = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines', filename);
        
        try {
            const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
            const content = outlineContent(data);
            const contentSource = outlineContentSource(data);
            const nextBridge = data.nextChapterTitle || data.nextChapterPlan
                ? `\n\n【下一章承接】\n章节名：${data.nextChapterTitle || '未指定'}\n大概内容：${data.nextChapterPlan || '未指定'}`
                : '';
            // 显示时不显示.json后缀
            outlineContentTitle.textContent = filename.replace('.json', '');
            if (!content) {
                outlineContentDisplay.textContent = '此文件缺少可用的大纲内容，请重新生成或补充详细大纲。';
            } else if (data.plotSummary) {
                outlineContentDisplay.textContent = `【已确认的大概剧情】\n${data.plotSummary}\n\n【详细章节大纲】\n${content}${nextBridge}`;
            } else if (contentSource === 'current_plot_summary' || contentSource === 'currentPlotSummary') {
                outlineContentDisplay.textContent = `【从章节状态恢复的剧情】\n${content}${nextBridge}`;
            } else {
                outlineContentDisplay.textContent = `${content}${nextBridge}`;
            }
        } catch (error) {
            outlineContentTitle.textContent = '加载失败';
            outlineContentDisplay.textContent = '无法读取大纲内容：' + error.message;
        }
    }

    loadProjectList();

    // 监听项目列表更新和小说选择变化
    AppState.subscribe((type, value) => {
        if (type === 'projectListUpdated') {
            const currentValue = novelSelect.value;
            loadProjectList();
            if (value && novelSelect.querySelector(`option[value="${value}"]`)) {
                novelSelect.value = value;
            } else if (currentValue) {
                novelSelect.value = currentValue;
            }
            updateOutlineCount();
            loadStoryIdea();  // 加载故事创意
        } else if (type === 'novel') {
            if (value && novelSelect.querySelector(`option[value="${value}"]`)) {
                novelSelect.value = value;
                updateOutlineCount();
                loadStoryIdea();  // 加载故事创意
                resetPlotPreview('项目已切换，请为当前章节重新生成大概剧情。');
                restoreDraft();
            }
        } else if (type === 'chapterUpdated' && value?.projectName === novelSelect.value) {
            updateOutlineCount();
            resetPlotPreview(`第${value.chapterIndex}章正文或大纲已修改，原有下一章剧情已作废，请重新生成。`);
        }
    });

    novelSelect.addEventListener('change', () => {
        const projectName = novelSelect.value;
        AppState.setNovel(projectName);
        updateOutlineCount();
        loadStoryIdea();
        resetPlotPreview('项目已切换，请为当前章节重新生成大概剧情。');
        restoreDraft();
    });

    chapterTitleInput.addEventListener('input', () => {
        markPlotPreviewStale();
        scheduleDraftSave();
    });
    authorDraftTextarea.addEventListener('input', () => {
        markPlotPreviewStale();
        scheduleDraftSave();
    });
    nextChapterTitleInput.addEventListener('input', () => {
        markPlotPreviewStale();
        scheduleDraftSave();
    });
    nextChapterPlanTextarea.addEventListener('input', () => {
        markPlotPreviewStale();
        scheduleDraftSave();
    });
    plotSummaryTextarea.addEventListener('input', () => {
        confirmedPlotContext = '';
        confirmedPlotText = '';
        if (plotPreviewContext === currentPlotContext() && plotSummaryTextarea.value.trim()) {
            setPlotStatus('扩写剧情已修改，请检查后点击“确认当前剧情”。', 'ready');
        }
        updatePlotWorkflow();
        scheduleDraftSave();
    });

    btnGeneratePlot.addEventListener('click', async () => {
        if (isGeneratingPlot || isGenerating) {
            await window.Modal.alert('AI正在处理，请稍候...', '提示');
            return;
        }

        const projectName = novelSelect.value;
        const storyIdea = storyIdeaTextarea.value.trim();
        const authorDraft = authorDraftTextarea.value.trim();
        const chapterTitle = chapterTitleInput.value.trim();
        const nextChapterTitle = nextChapterTitleInput.value.trim();
        const nextChapterPlan = nextChapterPlanTextarea.value.trim();
        if (!projectName) {
            await window.Modal.alert('请先选择一个项目！', '提示');
            return;
        }
        if (!authorDraft) {
            await window.Modal.alert('请先写一点本章剧情！\n\n写几句核心事件即可，AI会在不改变方向的前提下扩写。', '缺少本章剧情');
            authorDraftTextarea.focus();
            return;
        }
        if (!chapterTitle) {
            await window.Modal.alert('请先填写自定义章节名！\n\nAI会围绕章节名设计本章大概剧情。', '章节名必填');
            chapterTitleInput.focus();
            return;
        }
        if (chapterTitle.length > 60) {
            await window.Modal.alert('章节名不能超过60个字符！', '提示');
            return;
        }

        const chapterIndex = generator.getMaxOutlineChapter(projectName) + 1;
        const previousChapterInfo = generator.getPreviousChapterInfo(projectName, chapterIndex);
        if (chapterIndex > 1 && !previousChapterInfo.found) {
            await window.Modal.alert(`找不到第${chapterIndex - 1}章正文！\n\n请先生成或导入上一章正文，再设计第${chapterIndex}章剧情。`, '缺少上一章');
            return;
        }

        const LLMManager = require('../utils/llm-manager');
        const llmManager = new LLMManager();
        const provider = llmManager.getCurrentProvider();
        if (!provider || !provider.enabled) {
            await window.Modal.alert('当前 API 尚未配置或未启用！\n\n请先到“AI 服务”页面保存接口配置。', '提示');
            return;
        }
        if (provider.type === 'ollama' && !String(provider.model || '').trim()) {
            await window.Modal.alert('Ollama 模型未配置！\n\n请到“AI 服务”页面选择模型。', '提示');
            return;
        }

        const PromptManager = require('../utils/prompt-manager');
        const promptManager = new PromptManager();
        const prompts = promptManager.loadPrompts(projectName);
        if (!prompts || !prompts.authorRole || !prompts.creationRules || !prompts.category) {
            await window.Modal.alert(`项目《${projectName}》还没有完整提示词！\n\n请先到“提示词管理”页面完成项目配置。`, '提示');
            return;
        }

        isGeneratingPlot = true;
        plotPreviewContext = '';
        updatePlotWorkflow();
        setPlotStatus('AI正在读取你的剧情、上一章正文和完整故事线，并进行扩写...');
        const loading = window.Modal.loading(
            chapterIndex === 1 ? '正在根据设定设计第一章剧情...' : `正在读取第${chapterIndex - 1}章正文并续接剧情...`,
            '生成大概剧情'
        );

        try {
            const result = await generator.generatePlotPreview(
                projectName,
                chapterIndex,
                storyIdea,
                { chapterTitle, authorDraft, nextChapterTitle, nextChapterPlan, temperature: 0.7 }
            );
            if (!result.content) throw new Error('AI没有返回有效的大概剧情');

            plotSummaryTextarea.value = result.content;
            plotPreviewContext = buildPlotContext(projectName, chapterIndex, chapterTitle, storyIdea, authorDraft, nextChapterTitle, nextChapterPlan);
            confirmedPlotContext = '';
            confirmedPlotText = '';
            setPlotStatus('AI已按你的剧情完成扩写。可以继续修改；满意后点击“确认当前剧情”。', 'ready');
            saveDraftNow();
            loading.update('大概剧情已生成，请在页面中修改并确认。', '生成完成', 'success');
        } catch (error) {
            setPlotStatus(`生成失败：${error.message}`, 'stale');
            loading.update(error.message, '生成失败', 'error');
        } finally {
            isGeneratingPlot = false;
            updatePlotWorkflow();
        }
    });

    btnConfirmPlot.addEventListener('click', async () => {
        const plotSummary = plotSummaryTextarea.value.trim();
        if (!plotSummary || plotPreviewContext !== currentPlotContext()) {
            await window.Modal.alert('当前大概剧情无效或已经过期，请先重新进行AI扩写。', '无法确认');
            return;
        }
        confirmedPlotContext = currentPlotContext();
        confirmedPlotText = plotSummary;
        setPlotStatus('当前剧情已确认。现在可以生成详细章节大纲；再次修改会自动取消确认。', 'ready');
        updatePlotWorkflow();
        saveDraftNow();
    });

    btnRefreshList.addEventListener('click', () => {
        const projectName = novelSelect.value;
        if (!projectName) {
            window.Modal.alert('请先选择一个项目！', '提示');
            return;
        }
        
        loadOutlineList(projectName);
    });

    btnRefreshListAuto.addEventListener('click', () => {
        const projectName = novelSelect.value;
        if (!projectName) {
            window.Modal.alert('请先选择一个项目！', '提示');
            return;
        }
        loadOutlineList(projectName);
    });

    btnSaveStoryIdea.addEventListener('click', () => {
        const projectName = novelSelect.value;
        if (!projectName) {
            window.Modal.alert('请先选择一个项目！', '提示');
            return;
        }
        const value = storyIdeaTextarea.value.trim();
        if (!value) {
            window.Modal.alert('全书故事线内容为空，请先粘贴内容。', '提示');
            return;
        }
        const field = id => (document.getElementById(id)?.value || '').trim();
        const ok = storyIdeaManager.saveStoryIdea(projectName, value, {
            novel_type: field('idea-novel-type'),
            core_theme: field('idea-core-theme'),
            worldview: field('idea-worldview'),
            protagonist: field('idea-protagonist'),
            villain: field('idea-villain'),
            main_goal: field('idea-main-goal'),
            final_ending: field('idea-final-ending')
        });
        if (ok) {
            setPlotStatus('全书故事线已保存，后续生成会自动读取。', 'ready');
        } else {
            window.Modal.alert('保存失败，请检查项目目录权限。', '错误');
        }
    });

    btnAutoNextOutline.addEventListener('click', async () => {
        if (isGenerating || isGeneratingPlot) {
            await window.Modal.alert('正在生成大纲，请稍候...', '提示');
            return;
        }

        const projectName = novelSelect.value;
        if (!projectName) {
            await window.Modal.alert('请先选择一个项目！', '提示');
            return;
        }

        const startChapter = generator.getMaxOutlineChapter(projectName) + 1;
        const previousChapterInfo = generator.getPreviousChapterInfo(projectName, startChapter);
        if (startChapter > 1 && !previousChapterInfo.found) {
            await window.Modal.alert(`找不到第${startChapter - 1}章正文！\n\n请先生成或导入上一章正文，再自动续写第${startChapter}章大纲。`, '缺少上一章');
            return;
        }

        const LLMManager = require('../utils/llm-manager');
        const currentProvider = new LLMManager().getCurrentProvider();
        if (!currentProvider || !currentProvider.enabled) {
            await window.Modal.alert('尚未配置或启用 API！\n\n请先到“AI 服务”页面保存接口配置。', '提示');
            return;
        }
        if (currentProvider.type === 'ollama' && !String(currentProvider.model || '').trim()) {
            await window.Modal.alert('Ollama 模型未配置！\n\n请到“AI 服务”页面选择模型。', '提示');
            return;
        }

        const PromptManager = require('../utils/prompt-manager');
        const prompts = new PromptManager().loadPrompts(projectName);
        if (!prompts || !prompts.authorRole || !prompts.creationRules || !prompts.category) {
            await window.Modal.alert(`项目《${projectName}》还没有完整配置提示词！\n\n请先到“提示词管理”页面完成配置。`, '提示');
            return;
        }

        const confirmed = await window.Modal.confirm(
            `确认自动续写《${projectName}》第${startChapter}章大纲？\n\n${startChapter === 1 ? '将依据全书设定生成第一章' : `将从上一章正文“${previousChapterInfo.file}”结尾继续`}。\nAI会自动拟定章节名并生成详细大纲，不强制制造冲突、反转或新伏笔。`,
            '自动续写下一章'
        );
        if (!confirmed) return;

        const logContainer = document.getElementById('gen-log');
        const addLog = (message, type = 'info') => {
            const timestamp = new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
            const logEntry = document.createElement('div');
            logEntry.className = `log-entry log-${type}`;
            logEntry.textContent = `[${timestamp}] ${message}`;
            logContainer.appendChild(logEntry);
            logContainer.scrollTop = logContainer.scrollHeight;
        };

        isGenerating = true;
        btnAutoNextOutline.disabled = true;
        progressContainer.style.display = 'block';
        logContainer.innerHTML = '';

        try {
            updateProgress(0.2, 1);
            progressText.textContent = '读取上一章正文和历史大纲...';
            addLog(startChapter === 1 ? '正在读取全书设定' : `已读取上一章正文：${previousChapterInfo.file}`, 'success');
            addLog('AI 正在自动确定章节名并生成详细大纲...', 'info');

            updateProgress(0.45, 1);
            const outline = await generator.generateNextOutline(
                projectName,
                startChapter,
                storyIdeaTextarea.value.trim(),
                { temperature: 0.75 }
            );

            updateProgress(1, 1);
            progressText.textContent = '生成完成！';
            addLog(`第${outline.index}章《${outline.chapterTitle}》大纲已生成`, 'success');
            updateOutlineCount();
            loadOutlineList(projectName);

            await window.Modal.alert(
                `第${outline.index}章《${outline.chapterTitle}》大纲生成成功！\n\n再次点击即可在上一章正文完成后继续生成下一章。`,
                '生成成功'
            );
        } catch (error) {
            addLog(`生成失败：${error.message}`, 'error');
            await window.Modal.alert(`自动续写大纲失败：\n\n${error.message}`, '错误');
        } finally {
            isGenerating = false;
            btnAutoNextOutline.disabled = false;
            progressContainer.style.display = 'none';
        }
    });

    btnGenerate.addEventListener('click', async () => {
        if (isGenerating || isGeneratingPlot) {
            await window.Modal.alert('正在生成大纲，请稍候...', '提示');
            return;
        }

        const projectName = novelSelect.value;
        if (!projectName) {
            await window.Modal.alert('请先选择一个项目！', '提示');
            return;
        }

        const storyIdea = storyIdeaTextarea.value.trim();
        const authorDraft = authorDraftTextarea.value.trim();
        const nextChapterTitle = nextChapterTitleInput.value.trim();
        const nextChapterPlan = nextChapterPlanTextarea.value.trim();

        const chapterTitle = chapterTitleInput.value.trim();
        if (!chapterTitle) {
            await window.Modal.alert('请填写自定义章节名！\n\n章节大纲将围绕该名称和上一章正文生成。', '章节名必填');
            chapterTitleInput.focus();
            return;
        }
        if (chapterTitle.length > 60) {
            await window.Modal.alert('章节名不能超过60个字符！', '提示');
            return;
        }

        // 自动获取下一章节号（从已有大纲的最大章节+1开始）
        const maxChapter = generator.getMaxOutlineChapter(projectName);
        const startChapter = maxChapter + 1;
        const previousChapterInfo = generator.getPreviousChapterInfo(projectName, startChapter);
        if (startChapter > 1 && !previousChapterInfo.found) {
            await window.Modal.alert(`找不到第${startChapter - 1}章正文！\n\n请先生成或导入上一章正文，再生成第${startChapter}章大纲。`, '缺少上一章');
            return;
        }

        const plotSummary = plotSummaryTextarea.value.trim();
        const expectedPlotContext = buildPlotContext(projectName, startChapter, chapterTitle, storyIdea, authorDraft, nextChapterTitle, nextChapterPlan);
        if (!plotSummary || !plotPreviewContext) {
            await window.Modal.alert('请先点击“AI生成大概剧情”，检查并修改后，再生成详细大纲。', '缺少大概剧情');
            return;
        }
        if (plotPreviewContext !== expectedPlotContext) {
            await window.Modal.alert('项目、章节名或故事要求已经变化。\n\n请重新生成本章大概剧情，避免详细大纲使用旧内容。', '剧情需要更新');
            return;
        }
        if (confirmedPlotContext !== expectedPlotContext || confirmedPlotText !== plotSummary) {
            await window.Modal.alert('请先点击“③ 确认当前剧情”。\n\n如果您修改了AI扩写结果，需要重新确认后才能生成详细大纲。', '剧情尚未确认');
            return;
        }
        
        const chapterCount = parseInt(chapterCountInput.value);

        if (isNaN(chapterCount) || chapterCount < 1 || chapterCount > 100) {
            await window.Modal.alert('生成数量必须在1-100之间！', '提示');
            return;
        }

        // 限制一次只能生成一章
        if (chapterCount > 1) {
            await window.Modal.alert('由于Token限制，一次只能生成一章大纲！\n\n生成完成后可以继续生成下一章。', '提示');
            return;
        }
        
        // 使用小说生成的日志容器
        const logContainer = document.getElementById('gen-log');
        function addLog(message, type = 'info') {
            const timestamp = new Date().toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
            const logEntry = document.createElement('div');
            logEntry.className = `log-entry log-${type}`;
            logEntry.textContent = `[${timestamp}] ${message}`;
            logContainer.appendChild(logEntry);
            logContainer.scrollTop = logContainer.scrollHeight;
        }
        
        addLog(`当前已有 ${maxChapter} 章大纲，将从第 ${startChapter} 章开始生成 ${chapterCount} 章`, 'info');

        // 检查 API 配置
        const LLMManager = require('../utils/llm-manager');
        const llmManager = new LLMManager();
        const currentProvider = llmManager.getCurrentProvider();
        
        if (!currentProvider) {
            await window.Modal.alert('尚未配置 API！\n\n请先到“AI 服务”页面配置接口。', '提示');
            return;
        }

        if (!currentProvider.enabled) {
            await window.Modal.alert('当前 API 未启用！\n\n请到“AI 服务”页面保存接口配置。', '提示');
            return;
        }

        // 检查Ollama配置
        if (currentProvider.type === 'ollama') {
            if (!currentProvider.model || currentProvider.model.trim() === '') {
                await window.Modal.alert('Ollama 模型未配置！\n\n请到“AI 服务”页面选择模型。', '提示');
                return;
            }
        }

        // 检查项目配置
        const PromptManager = require('../utils/prompt-manager');
        const promptManager = new PromptManager();
        const prompts = promptManager.loadPrompts(projectName);

        if (!prompts || !prompts.authorRole || !prompts.creationRules) {
            await window.Modal.alert(`项目《${projectName}》还没有配置提示词！\n\n请先到"提示词管理"页面为该项目配置提示词。`, '提示');
            return;
        }

        const confirmed = await window.Modal.confirm(
            `确认使用当前“大概剧情”为项目《${projectName}》生成详细大纲？\n\n章节：第${startChapter}章\n章节名：${chapterTitle}\n下一章承接：${nextChapterTitle || '未指定'}\n上一章正文：${startChapter === 1 ? '第一章无需前文' : `已读取 ${previousChapterInfo.file}`}\n\nAI会同时核对剧情种子与下一章规划，只扩展本章剧情，不会提前演完下一章。`,
            '确认生成'
        );

        if (!confirmed) {
            return;
        }

        isGenerating = true;
        btnGenerate.disabled = true;
        btnGeneratePlot.disabled = true;
        progressContainer.style.display = 'block';
        logContainer.innerHTML = '';  // 清空日志

        try {
            addLog('已读取全书故事线、作者剧情种子和确认后的大概剧情', 'success');

            addLog(`开始为项目《${projectName}》生成大纲...`, 'info');
            addLog(`起始章节：第${startChapter}章，生成数量：${chapterCount}章`, 'info');
            addLog(startChapter === 1
                ? '第一章将根据故事设定起笔'
                : `已读取上一章正文：${previousChapterInfo.file}`,
            'success');

            updateProgress(0.1, 1);
            progressText.textContent = '准备中...';

            updateProgress(0.2, 1);
            progressText.textContent = '加载项目配置...';

            updateProgress(0.3, 1);
            progressText.textContent = '调用AI生成大纲...';

            const outlines = await generator.generateOutlines(
                projectName,
                startChapter,
                chapterCount,
                storyIdea,
                { temperature: 0.8, chapterTitle, plotSummary, authorDraft, nextChapterTitle, nextChapterPlan }
            );

            updateProgress(0.9, 1);
            progressText.textContent = '保存大纲文件...';

            addLog(`✅ 成功生成${outlines.length}章大纲！`, 'success');
            outlines.forEach(outline => {
                addLog(`第${outline.index}章大纲已生成`, 'success');
            });

            updateProgress(1, 1);
            progressText.textContent = '生成完成！';

            updateOutlineCount();
            outlineDraftManager.remove(projectName, startChapter);
            chapterTitleInput.value = nextChapterTitle;
            authorDraftTextarea.value = nextChapterPlan;
            nextChapterTitleInput.value = '';
            nextChapterPlanTextarea.value = '';
            resetPlotPreview('详细大纲已生成。请填写下一章章节名，再生成下一章大概剧情。');
            saveDraftNow();

            await window.Modal.alert(
                `成功生成${outlines.length}章大纲！\n\n大纲已保存到 storylines 目录，您可以：\n1. 查看并修改大纲内容\n2. 直接开始生成小说内容`,
                '生成成功'
            );

        } catch (error) {
            addLog(`❌ 生成失败: ${error.message}`, 'error');
            await window.Modal.alert(`生成大纲失败：\n\n${error.message}`, '错误');
        } finally{
            isGenerating = false;
            progressContainer.style.display = 'none';
            updatePlotWorkflow();
        }
    });

    window.addEventListener('beforeunload', saveDraftNow);
    updatePlotWorkflow();
})();

