(function() {
    const fs = require('fs');
    const path = require('path');
    const { ipcRenderer } = require('electron');
    const NovelManager = require('../utils/novel-manager');
    const TemplateLoader = require('../utils/template-loader');
    const NovelGenerator = require('../utils/novel-generator');
    const PromptManager = require('../utils/prompt-manager');
    const AppState = require('../utils/app-state');
    const ProjectContextManager = require('../utils/project-context-manager');
    const LLMManager = require('../utils/llm-manager');
    const StoryCanvasManager = require('../utils/story-canvas-manager');
    const IPIncubationManager = require('../utils/ip-incubation-manager');
    const ContinuityPlanner = require('../utils/continuity-planner');
    const { parseJsonLoose } = require('../utils/novel-analysis');
    const { findChapterFile } = require('../utils/chapter-file-manager');
    const { inferNovelCategory } = require('../utils/novel-category');
    const { resolveDrawSelection, buildCreativeFoundation, foundationMatchesDraw } = require('../utils/creative-foundation');
    const creativeDeck = require('../data/creative-decks.json');
    const {
        FOUNDATION_SYNC_VERSION,
        isFoundationCompatible,
        tagFoundation,
        prepareCategoryFoundation
    } = require('../utils/foundation-category-sync');
    
    const novelManager = new NovelManager();
    const templateLoader = TemplateLoader;
    const generator = new NovelGenerator();
    const promptManager = new PromptManager();
    const projectContextManager = new ProjectContextManager();
    const llm = new LLMManager();
    const storyCanvasManager = new StoryCanvasManager(path.join(process.cwd(), 'userdata', 'projects'));
    const ipManager = new IPIncubationManager({ baseDir: path.join(process.cwd(), 'userdata', 'projects') });
    const continuityPlanner = new ContinuityPlanner(path.join(process.cwd(), 'userdata', 'projects'));

    const novelSelect = document.getElementById('settings-novel-select');
    const characterTextarea = document.getElementById('settings-character');
    const worldTextarea = document.getElementById('settings-world');
    const chapterIndexInput = document.getElementById('suggest-chapter-index');
    const categoryDisplay = document.getElementById('current-category-display');
    const categorySelect = document.getElementById('settings-category-select');
    const themeInput = document.getElementById('settings-theme');
    const writerRoleInput = document.getElementById('settings-writer-role');
    const writingRulesInput = document.getElementById('settings-writing-rules');
    const templateStatus = document.getElementById('settings-template-status');
    const chapterSeedInput = document.getElementById('settings-chapter-seed');
    let templateSaveTimer = null;
    let foundationSyncPromise = null;

    function renderEvolutionSummary(projectName = novelSelect.value) {
        const empty = { characters: 0, locations: 0, scenes: 0, relationships: 0, items: 0, factions: 0 };
        if (projectName) continuityPlanner.syncFromChapterArchives(projectName);
        const summary = projectName ? continuityPlanner.summary(projectName) : empty;
        const map = { characters: 'settings-evolution-characters', locations: 'settings-evolution-locations', relationships: 'settings-evolution-relations', items: 'settings-evolution-items', factions: 'settings-evolution-factions', scenes: 'settings-evolution-scenes' };
        Object.entries(map).forEach(([key, id]) => { document.getElementById(id).textContent = summary[key] || 0; });
        const planner = projectName ? continuityPlanner.load(projectName) : null;
        document.getElementById('settings-evolution-progress').textContent = planner
            ? [`当前章节：${planner.story.currentChapter || 1}`, planner.story.currentTime ? `当前时间：${planner.story.currentTime}` : '', planner.story.progress || '故事尚未开始', planner.story.worldChanges ? `世界变化：${planner.story.worldChanges}` : ''].filter(Boolean).join('\n')
            : '选择项目后显示写作进化记录。';
        document.getElementById('btn-settings-open-evolution').disabled = !projectName;
    }

    function novelSettingsFile(projectName) {
        return path.join(process.cwd(), 'userdata', 'projects', projectName, 'configs', 'novel-settings.json');
    }

    function loadNovelSettings(projectName) {
        if (!projectName) return {};
        const file = novelSettingsFile(projectName);
        try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}; } catch (_) { return {}; }
    }

    function saveNovelTemplateConfig(extra = {}) {
        const projectName = novelSelect.value;
        if (!projectName) return;
        const category = categorySelect.value || 'xuanhuan';
        const template = templateLoader.getPromptTemplate(category) || {};
        const configDir = path.dirname(novelSettingsFile(projectName));
        fs.mkdirSync(configDir, { recursive: true });
        const previousSettings = loadNovelSettings(projectName);
        fs.writeFileSync(novelSettingsFile(projectName), JSON.stringify({
            ...previousSettings,
            ...extra,
            category,
            theme: themeInput.value.trim(),
            writerRole: writerRoleInput.value.trim(),
            writingRules: writingRulesInput.value.trim(),
            updatedAt: new Date().toISOString()
        }, null, 2), 'utf8');
        promptManager.savePrompts(projectName, {
            category,
            theme: themeInput.value.trim(),
            authorRole: writerRoleInput.value.trim() || template.author_role || '',
            creationRules: writingRulesInput.value.trim() || template.creation_rules || '',
            stateUpdateGuide: template.state_update_guide || ''
        });
        if (themeInput.value.trim()) projectContextManager.syncTheme(projectName, themeInput.value.trim());
        AppState.setCategory(category);
        AppState.notify('settingsUpdated', { projectName, type: 'novel-template' });
        templateStatus.textContent = '已自动保存';
        templateStatus.dataset.tone = 'success';
    }

    function scheduleTemplateSave() {
        clearTimeout(templateSaveTimer);
        templateStatus.textContent = '正在保存…';
        templateSaveTimer = setTimeout(saveNovelTemplateConfig, 350);
    }

    function loadTemplateControls(projectName) {
        const categories = templateLoader.getAllPromptCategories();
        if (!categorySelect.options.length) {
            categorySelect.innerHTML = categories.map(item => `<option value="${item.id}">${item.name}</option>`).join('');
        }
        const savedPrompts = projectName ? (promptManager.loadPrompts(projectName) || {}) : {};
        const saved = loadNovelSettings(projectName);
        const category = saved.category || savedPrompts.category || AppState.getCategory() || 'xuanhuan';
        const template = templateLoader.getPromptTemplate(category) || {};
        categorySelect.value = category;
        themeInput.value = (projectName ? projectContextManager.resolveTheme(projectName) : '') || saved.theme || '';
        themeInput.placeholder = '请先到“创意孵化”生成并同步小说主题';
        writerRoleInput.value = saved.writerRole || savedPrompts.authorRole || template.author_role || '';
        writingRulesInput.value = saved.writingRules || savedPrompts.creationRules || template.creation_rules || '';
        for (const control of [categorySelect, themeInput, writerRoleInput, writingRulesInput, document.getElementById('btn-settings-apply-template')]) control.disabled = !projectName;
        templateStatus.textContent = projectName ? '设定已载入' : '请选择小说项目';
        updateCategoryDisplay(category);
    }

    function inferCategoryFromIdea(text = '') {
        return inferNovelCategory({ text });
    }

    function loadStoryIdeaMetadata(projectName) {
        const file = path.join(process.cwd(), 'userdata', 'projects', projectName, 'configs', 'story-idea.json');
        try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}; } catch (_) { return {}; }
    }

    function prepareNovelSettingsFromIdea(projectName, idea = '', options = {}) {
        if (!projectName) return;
        // 创意孵化可以在本页初始化完成之后新建项目。进入小说设定时必须
        // 先刷新项目列表，否则模板看似已载入，实际下拉框仍为空，后续
        // “整理剧情种子”会丢失项目上下文。
        if (![...novelSelect.options].some(option => option.value === projectName)) loadProjectList();
        if ([...novelSelect.options].some(option => option.value === projectName)) novelSelect.value = projectName;
        AppState.setNovel(projectName);
        loadTemplateControls(projectName);
        const existing = loadNovelSettings(projectName);
        const ideaMetadata = loadStoryIdeaMetadata(projectName);
        const suggestedCategory = ideaMetadata.suggestedCategory || (ideaMetadata.drawTheme ? inferNovelCategory({ drawTheme: ideaMetadata.drawTheme, text: idea }) : '');
        const drawSyncedAt = String(ideaMetadata.drawSyncedAt || '').trim();
        const hasNewDrawSelection = Boolean(suggestedCategory && (!existing.drawCategoryAppliedAt || (drawSyncedAt && drawSyncedAt > existing.drawCategoryAppliedAt)));
        if (!existing.category || hasNewDrawSelection) {
            const category = suggestedCategory || inferCategoryFromIdea(`${idea}\n${themeInput.value}`);
            const template = templateLoader.getPromptTemplate(category) || {};
            categorySelect.value = category;
            writerRoleInput.value = template.author_role || '';
            writingRulesInput.value = template.creation_rules || '';
            updateCategoryDisplay(category);
            saveNovelTemplateConfig({
                drawTheme: ideaMetadata.drawTheme || '',
                drawCategoryAppliedAt: drawSyncedAt || new Date().toISOString()
            });
        }
        templateStatus.textContent = '已根据创意载入小说类型、主题、写作角色和规则，正在生成详细设定…';
        templateStatus.dataset.tone = '';
        const activeCategory = categorySelect.value || existing.category || 'xuanhuan';
        const state = loadLatestState(projectName);
        const world = loadLatestWorldBible(projectName);
        const needsRebuild = Boolean(options.forceRebuild)
            || existing.foundationCategory !== activeCategory
            || !isFoundationCompatible(state, activeCategory)
            || !isFoundationCompatible(world, activeCategory)
            || !foundationMatchesDraw(state, world, resolveDrawSelection(ideaMetadata.storyIdea, ideaMetadata.drawSelection, creativeDeck));
        if (needsRebuild) {
            setTimeout(() => rebuildFoundationFromTheme({ automatic: true }).catch(error => {
                templateStatus.textContent = `基础设定自动同步失败：${error.message}`;
                templateStatus.dataset.tone = 'error';
            }), 0);
        }
    }

    window.prepareNovelSettingsFromIdea = prepareNovelSettingsFromIdea;

    function backupCurrentSettings(projectName) {
        const backupDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'configs', 'template-sync-backups');
        fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        fs.writeFileSync(path.join(backupDir, `${stamp}.json`), JSON.stringify({
            character: characterTextarea.value,
            world: worldTextarea.value,
            storedCharacter: loadLatestState(projectName),
            storedWorld: loadLatestWorldBible(projectName),
            novel: loadNovelSettings(projectName)
        }, null, 2), 'utf8');
    }

    function saveFoundationSnapshots(projectName, character, world) {
        const dataDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'data');
        fs.mkdirSync(dataDir, { recursive: true });
        const chapter = Math.max(1, Number(chapterIndexInput.value || 1));
        fs.writeFileSync(
            path.join(dataDir, `chapter_${String(chapter).padStart(3, '0')}_state.json`),
            JSON.stringify(character, null, 2),
            'utf8'
        );
        const worldVersions = fs.readdirSync(dataDir).map(file => Number(file.match(/^world_bible_(\d+)\.json$/)?.[1] || -1));
        const nextWorldVersion = Math.max(-1, ...worldVersions) + 1;
        fs.writeFileSync(
            path.join(dataDir, `world_bible_${String(nextWorldVersion).padStart(2, '0')}.json`),
            JSON.stringify(world, null, 2),
            'utf8'
        );
    }

    function applyTemplateToProject({ automatic = false } = {}) {
        const projectName = novelSelect.value;
        if (!projectName) throw new Error('请先选择小说项目');
        const category = categorySelect.value || 'xuanhuan';
        const template = templateLoader.getPromptTemplate(category) || {};
        backupCurrentSettings(projectName);
        writerRoleInput.value = template.author_role || writerRoleInput.value;
        writingRulesInput.value = template.creation_rules || writingRulesInput.value;
        let currentCharacter = {};
        let currentWorld = {};
        try { currentCharacter = JSON.parse(characterTextarea.value || '{}'); } catch (_) { /* 使用模板兜底 */ }
        try { currentWorld = JSON.parse(worldTextarea.value || '{}'); } catch (_) { /* 使用模板兜底 */ }
        const previousSettings = loadNovelSettings(projectName);
        const ideaMetadata = loadStoryIdeaMetadata(projectName);
        const drawSelection = resolveDrawSelection(ideaMetadata.storyIdea, ideaMetadata.drawSelection, creativeDeck);
        const creativeFoundation = buildCreativeFoundation({
            category,
            storyIdea: ideaMetadata.storyIdea || themeInput.value.trim(),
            drawSelection
        });
        const prepared = prepareCategoryFoundation({
            category,
            theme: themeInput.value.trim(),
            characterTemplate: creativeFoundation.character,
            worldTemplate: creativeFoundation.world,
            currentCharacter,
            currentWorld,
            savedFoundationCategory: previousSettings.foundationCategory || ''
        });
        const { character, world } = prepared;
        characterTextarea.value = JSON.stringify(character || {}, null, 2);
        worldTextarea.value = JSON.stringify(world || {}, null, 2);
        saveFoundationSnapshots(projectName, character, world);
        saveNovelTemplateConfig({ foundationCategory: category, foundationSyncVersion: FOUNDATION_SYNC_VERSION });
        document.dispatchEvent(new CustomEvent('settings-template-applied'));
        templateStatus.textContent = automatic ? '类型已切换，人物与世界观已同步' : '人物与世界观已同步';
        templateStatus.dataset.tone = 'success';
    }

    async function rebuildFoundationFromTheme({ automatic = false } = {}) {
        if (foundationSyncPromise) return foundationSyncPromise;
        const projectName = novelSelect.value;
        const theme = themeInput.value.trim();
        if (!projectName) throw new Error('请先选择小说项目');
        if (!theme) throw new Error('请先在创意孵化中生成小说主题');
        foundationSyncPromise = (async () => {
            templateStatus.textContent = automatic ? '主题已变化，正在同步重构全部基础设定…' : '正在按主题重构全部基础设定…';
            templateStatus.dataset.tone = '';
            applyTemplateToProject({ automatic: false });
            const ideaMetadata = loadStoryIdeaMetadata(projectName);
            const drawSelection = resolveDrawSelection(ideaMetadata.storyIdea, ideaMetadata.drawSelection, creativeDeck);
            const existingContext = projectContextManager.buildPromptContext(projectName, { fresh: true, maxCharacters: 42000 });
            const creativeContract = ipManager.buildCreativeContract(projectName);
            const response = await llm.callLLM([
                { role: 'system', content: '你是长篇小说总设定架构师。根据题材契约、最新小说主题和已完成的孵化资产重构完整设定，同时保留作者已经确认且不冲突的事实。禁止引入题材契约无法推导的流行模板元素；世界规则必须形成“规则—代价—冲突—人物选择”的因果链，人物必须有目标、缺陷、错误信念、能力边界与变化弧。只返回严格JSON对象，不要代码块，Markdown 字段中不要使用表格。人物必须全面：continuity.characters 至少包含8名有姓名、有剧情功能的角色，覆盖抽卡核心人物、主角团、导师或亲属、盟友、反派和势力代表；不得只返回主角、女主和一个配角。continuity.relationships 必须覆盖每个已命名角色，不得产生孤立人物。世界必须可长期演化。字段：worldMarkdown、protagonistsMarkdown、villainsMarkdown、storylineMarkdown、relationshipsMarkdown，以及 continuity。continuity 包含 characters、locations、scenes、relationships、items、factions、story。characters 每项含 name、role、identity、gender、age、personality、appearance、clothing、items、abilities、powerLevel、health、affiliation、location、goal、emotion、relationships、knownFacts、currentState、firstAppearance、lastAppearance、chapterChange、changeHistory；locations 含 name、type、environment、rules、coordinates、relatedFactions、currentState、firstAppearance、lastChange；scenes 含 name、time、location、participants、atmosphere、eventProgress、result、chapter；relationships 含 from、to、type、status、secret、change、chapter；items 含 name、owner、location、status、ability、origin、importance、change、chapter；factions 含 name、leader、members、goal、territory、resources、relationships、currentState、change、chapter；story 含 currentChapter、currentTime、progress、completedEvents、openThreads、nextGoals、emotionalLines、itemContinuity、clothingContinuity、worldChanges、notes。初始设定未知的动态字段可以写“尚未发生”，但人物身份、性格、目标、能力边界、地点规则和人物关系必须明确。' },
                { role: 'user', content: `【项目】${projectName}\n${creativeContract}\n【小说类型】${categorySelect.value}\n【灵感抽卡原始事实｜人物、地点、主题不得替换】\n${JSON.stringify(drawSelection, null, 2)}\n【原始故事种子】\n${ideaMetadata.storyIdea || ''}\n【最新小说主题｜最高依据】\n${theme}\n\n【已有设定｜仅保留不冲突内容】\n${existingContext}\n\n请重构一套与抽卡人物、地点和主题严格一致，可供长期写作并持续进化的完整设定。禁止用类型模板示例身份替换抽卡角色。` }
            ], { temperature: 0.35, maxTokens: 10000, jsonMode: true });
            const data = parseJsonLoose(response, '主题设定同步');
            const continuity = continuityPlanner.save(projectName, data.continuity || {});
            ipManager.saveAsset(projectName, 'world', String(data.worldMarkdown || '# 世界观\n\n待补充'));
            ipManager.saveAsset(projectName, 'protagonists', String(data.protagonistsMarkdown || '# 主角团\n\n待补充'));
            ipManager.saveAsset(projectName, 'villains', String(data.villainsMarkdown || '# 反派\n\n待补充'));
            ipManager.saveAsset(projectName, 'storyline', String(data.storylineMarkdown || '# 故事线\n\n待补充'));
            ipManager.saveAsset(projectName, 'relationships', String(data.relationshipsMarkdown || '# 人物关系\n\n待补充'));
            projectContextManager.syncContinuityToStoryBible(projectName);

            const protagonist = continuity.characters.find(item => /主角/.test(`${item.role}${item.identity}`)) || continuity.characters[0] || {};
            const generatedCharacter = tagFoundation({
                schemaVersion: 2,
                chapter_index: Number(continuity.story.currentChapter) || 1,
                protagonist,
                supporting_characters: continuity.characters.filter(item => item !== protagonist),
                all_characters: continuity.characters,
                relationships: continuity.relationships,
                inventory: continuity.items,
                factions: continuity.factions,
                current_plot_summary: continuity.story.progress || '故事尚未开始'
            }, categorySelect.value, theme);
            const generatedWorld = tagFoundation({
                schemaVersion: 2,
                current_time: continuity.story.currentTime,
                world_changes: continuity.story.worldChanges,
                locations: continuity.locations,
                scenes: continuity.scenes,
                factions: continuity.factions,
                items: continuity.items
            }, categorySelect.value, theme);
            characterTextarea.value = JSON.stringify(generatedCharacter, null, 2);
            worldTextarea.value = JSON.stringify(generatedWorld, null, 2);
            saveFoundationSnapshots(projectName, generatedCharacter, generatedWorld);
            const settings = loadNovelSettings(projectName);
            fs.writeFileSync(novelSettingsFile(projectName), JSON.stringify({
                ...settings,
                foundationTheme: theme,
                foundationCategory: categorySelect.value,
                foundationSyncVersion: FOUNDATION_SYNC_VERSION,
                foundationSyncedAt: new Date().toISOString()
            }, null, 2), 'utf8');
            document.dispatchEvent(new CustomEvent('settings-template-applied'));
            document.dispatchEvent(new CustomEvent('settings-evolution-updated', { detail: { projectName } }));
            AppState.notify('settingsUpdated', { projectName, type: 'foundation-rebuilt' });
            templateStatus.textContent = '主题、人物、世界观、地点、关系与势力已同步';
            templateStatus.dataset.tone = 'success';
            renderEvolutionSummary(projectName);
            return continuity;
        })().finally(() => { foundationSyncPromise = null; });
        return foundationSyncPromise;
    }
    window.rebuildNovelFoundationFromTheme = rebuildFoundationFromTheme;

    function getCategoryFromPrompts(projectName) {
        const prompts = promptManager.loadPrompts(projectName);
        if (prompts && prompts.category) {
            return prompts.category;
        }
        return 'xuanhuan';
    }

    function loadProjectList() {
        const projects = novelManager.listProjects();
        novelSelect.innerHTML = '<option value="">默认设定</option>';
        
        projects.forEach(project => {
            const option = document.createElement('option');
            option.value = project;
            option.textContent = project;
            novelSelect.appendChild(option);
        });

        // 加载完项目列表后，尝试恢复全局状态的选择
        const savedNovel = AppState.getNovel();
        if (savedNovel && novelSelect.querySelector(`option[value="${savedNovel}"]`)) {
            novelSelect.value = savedNovel;
            loadSettingsForSelectedProject();
        }
    }

    function loadDefaultSettings(categoryId = 'xuanhuan') {
        const characterState = templateLoader.getDefaultCharacterState(categoryId);
        const worldBible = templateLoader.getDefaultWorldBible(categoryId);
        
        if (characterState) {
            characterTextarea.value = JSON.stringify(characterState, null, 2);
        }
        
        if (worldBible) {
            worldTextarea.value = JSON.stringify(worldBible, null, 2);
        }
    }

    function loadLatestState(projectName) {
        try {
            const dataDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'data');
            if (!fs.existsSync(dataDir)) {
                return null;
            }

            const files = fs.readdirSync(dataDir);
            const stateFiles = files.filter(f => f.startsWith('chapter_') && f.endsWith('_state.json'));

            if (stateFiles.length === 0) return null;

            stateFiles.sort((a, b) => {
                const aNum = parseInt(a.match(/chapter_(\d+)_/)[1]);
                const bNum = parseInt(b.match(/chapter_(\d+)_/)[1]);
                return bNum - aNum;
            });

            const latestFile = path.join(dataDir, stateFiles[0]);
            return JSON.parse(fs.readFileSync(latestFile, 'utf-8'));
        } catch (error) {
            console.error('加载状态失败:', error);
            return null;
        }
    }

    function loadLatestWorldBible(projectName) {
        try {
            const dataDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'data');
            if (!fs.existsSync(dataDir)) {
                return null;
            }

            const files = fs.readdirSync(dataDir);
            const worldFiles = files.filter(f => f.startsWith('world_bible_') && f.endsWith('.json'));

            if (worldFiles.length === 0) return null;

            worldFiles.sort((a, b) => {
                const aNum = parseInt(a.match(/world_bible_(\d+)/)[1]);
                const bNum = parseInt(b.match(/world_bible_(\d+)/)[1]);
                return bNum - aNum;
            });

            const latestFile = path.join(dataDir, worldFiles[0]);
            return JSON.parse(fs.readFileSync(latestFile, 'utf-8'));
        } catch (error) {
            console.error('加载世界设定失败:', error);
            return null;
        }
    }

    loadProjectList();
    if (!novelSelect.value) {
        loadDefaultSettings();
        loadTemplateControls('');
    }

    // 监听全局状态变化
    AppState.subscribe((type, value) => {
        if (type === 'category') {
            updateCategoryDisplay(value);
            // 如果当前没有选择项目，则自动加载该分类的默认设定
            if (!novelSelect.value) {
                loadDefaultSettings(value);
            }
        } else if (type === 'projectListUpdated') {
            // 项目列表更新，重新加载下拉框
            const currentValue = novelSelect.value;
            loadProjectList();
            // 如果新创建的项目是当前值，保持选中
            if (value && novelSelect.querySelector(`option[value="${value}"]`)) {
                novelSelect.value = value;
            } else if (currentValue) {
                novelSelect.value = currentValue;
            }
        } else if (type === 'novel') {
            // 其他页面选择了小说，同步到当前页面
            if (value && novelSelect.querySelector(`option[value="${value}"]`)) {
                novelSelect.value = value;
                loadSettingsForSelectedProject();
            }
        } else if (type === 'settingsUpdated' && value?.projectName === novelSelect.value) {
            loadTemplateControls(novelSelect.value);
            renderEvolutionSummary(novelSelect.value);
            if (value.type === 'ip-theme-sync') {
                const saved = loadNovelSettings(novelSelect.value);
                if (themeInput.value.trim() && saved.foundationTheme !== themeInput.value.trim()) {
                    rebuildFoundationFromTheme({ automatic: true }).catch(error => {
                        templateStatus.textContent = `主题已同步，但基础设定更新失败：${error.message}`;
                        templateStatus.dataset.tone = 'error';
                    });
                }
            }
        }
    });

    // 初始化显示当前分类
    function updateCategoryDisplay(categoryId) {
        if (!categoryId) {
            categoryDisplay.textContent = '未选择';
            categoryDisplay.style.color = '#999';
            return;
        }
        
        const categories = templateLoader.getAllPromptCategories();
        const category = categories.find(c => c.id === categoryId);
        if (category) {
            categoryDisplay.textContent = category.name;
            categoryDisplay.style.color = '#1976d2';
            categoryDisplay.style.fontWeight = 'bold';
        }
    }

    // 初始化时读取当前分类
    const currentCategory = AppState.getCategory();
    if (novelSelect.value) {
        updateCategoryDisplay(getCategoryFromPrompts(novelSelect.value));
    } else {
        updateCategoryDisplay(currentCategory);
    }
    if (currentCategory && !novelSelect.value) {
        loadDefaultSettings(currentCategory);
    }

    // novelSelect 的初始化已在 loadProjectList() 中完成

    novelSelect.addEventListener('change', () => {
        const projectName = novelSelect.value;
        AppState.setNovel(projectName); // 同步到全局状态
        loadSettingsForSelectedProject();
    });

    function loadSettingsForSelectedProject() {
        const projectName = novelSelect.value;
        if (!projectName) {
            // 没有选择项目时，使用全局状态的分类
            const currentCategory = AppState.getCategory() || 'xuanhuan';
            loadDefaultSettings(currentCategory);
        } else {
            const categoryId = getCategoryFromPrompts(projectName);
            const state = loadLatestState(projectName);
            const worldBible = loadLatestWorldBible(projectName);

            const ideaMetadata = loadStoryIdeaMetadata(projectName);
            const savedDraw = resolveDrawSelection(ideaMetadata.storyIdea, ideaMetadata.drawSelection, creativeDeck);
            const creativeFallback = buildCreativeFoundation({ category: categoryId, storyIdea: ideaMetadata.storyIdea, drawSelection: savedDraw });
            const defaultCharacter = creativeFallback.character;
            const defaultWorld = creativeFallback.world;

            const saved = loadNovelSettings(projectName);
            const compatible = saved.foundationCategory === categoryId
                && isFoundationCompatible(state, categoryId)
                && isFoundationCompatible(worldBible, categoryId)
                && foundationMatchesDraw(state, worldBible, savedDraw);
            characterTextarea.value = compatible ? JSON.stringify(state, null, 2) : JSON.stringify(defaultCharacter, null, 2);
            worldTextarea.value = compatible ? JSON.stringify(worldBible, null, 2) : JSON.stringify(defaultWorld, null, 2);
            if (!compatible) {
                templateStatus.textContent = '检测到旧类型设定，已隔离并等待按当前主题重建';
                templateStatus.dataset.tone = 'warning';
            }
            
            // 更新分类显示
            updateCategoryDisplay(categoryId);
        }
        loadTemplateControls(projectName);
        renderEvolutionSummary(projectName);
        if (projectName) {
            const chapter = Math.max(1, Number(chapterIndexInput.value) || 1);
            storyCanvasManager.load(projectName, chapter).then(canvas => {
                if (novelSelect.value === projectName && Math.max(1, Number(chapterIndexInput.value) || 1) === chapter) {
                    chapterSeedInput.value = canvas.storyOverview || '';
                }
            }).catch(() => { chapterSeedInput.value = ''; });
        } else {
            chapterSeedInput.value = '';
        }
    }

    categorySelect.addEventListener('change', () => {
        try { applyTemplateToProject({ automatic: true }); } catch (error) { templateStatus.textContent = error.message; templateStatus.dataset.tone = 'error'; }
    });
    chapterIndexInput.addEventListener('change', loadSettingsForSelectedProject);
    for (const input of [writerRoleInput, writingRulesInput]) input.addEventListener('input', scheduleTemplateSave);
    document.getElementById('btn-settings-apply-template').addEventListener('click', async () => {
        try {
            await rebuildFoundationFromTheme();
            await Modal.alert('已根据当前主题同步重构人物、世界观、地点、人物关系、物品、势力和故事进度。原设定已自动备份。', '同步完成');
        } catch (error) { await Modal.alert(error.message, '同步失败'); }
    });
    document.getElementById('btn-settings-open-evolution').addEventListener('click', async () => {
        const projectName = novelSelect.value;
        if (!projectName) return Modal.alert('请先选择小说项目', '提示');
        await ipcRenderer.invoke('continuity-planner:open', { projectName });
    });
    document.addEventListener('settings-evolution-updated', event => {
        if (!event.detail?.projectName || event.detail.projectName === novelSelect.value) renderEvolutionSummary(novelSelect.value);
    });

    document.getElementById('btn-load-settings').addEventListener('click', async () => {
        const projectName = novelSelect.value;
        if (!projectName) {
            await Modal.alert('当前显示的是默认设定', '提示');
            return;
        }

        try {
            // 重新加载设定
            loadSettingsForSelectedProject();
            
            // 检查是否有已保存的设定
            const state = loadLatestState(projectName);
            const worldBible = loadLatestWorldBible(projectName);

            if (state || worldBible) {
                await Modal.alert(`已刷新项目《${projectName}》的设定`, '刷新成功');
            } else {
                await Modal.alert(`项目《${projectName}》暂无已保存的设定，当前显示的是该分类的默认设定模板`, '提示');
            }
        } catch (error) {
            await Modal.alert(`刷新失败: ${error.message}`, '错误');
        }
    });

    document.getElementById('btn-save-character').addEventListener('click', async () => {
        let projectName = novelSelect.value;
        
        if (!projectName) {
            projectName = await Modal.prompt('请输入项目名称（用于保存角色状态）', '', '保存角色状态');
            if (!projectName) {
                return;
            }

            novelManager.createProject(projectName);
            
            const option = document.createElement('option');
            option.value = projectName;
            option.textContent = projectName;
            novelSelect.appendChild(option);
            novelSelect.value = projectName;
        }

        try {
            const content = characterTextarea.value.trim();
            if (!content) {
                await Modal.alert('角色状态内容不能为空', '提示');
                return;
            }

            const stateData = JSON.parse(content);
            const chapterIndex = stateData.chapter_index || 1;

            const dataDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'data');
            if (!fs.existsSync(dataDir)) {
                fs.mkdirSync(dataDir, { recursive: true });
            }

            const filename = `chapter_${String(chapterIndex).padStart(3, '0')}_state.json`;
            const filePath = path.join(dataDir, filename);

            fs.writeFileSync(filePath, JSON.stringify(stateData, null, 2), 'utf-8');
            
            // 通知其他组件设定已更新
            AppState.notify('settingsUpdated', { projectName, type: 'character' });
            
            await Modal.alert(`角色状态已保存到项目《${projectName}》`, '保存成功');
        } catch (error) {
            if (error instanceof SyntaxError) {
                await Modal.alert('JSON格式错误，请检查语法', '错误');
            } else {
                await Modal.alert(`保存失败: ${error.message}`, '错误');
            }
        }
    });

    document.getElementById('btn-save-world').addEventListener('click', async () => {
        let projectName = novelSelect.value;
        
        if (!projectName) {
            projectName = await Modal.prompt('请输入项目名称（用于保存世界设定）', '', '保存世界设定');
            if (!projectName) {
                return;
            }

            novelManager.createProject(projectName);
            
            const option = document.createElement('option');
            option.value = projectName;
            option.textContent = projectName;
            novelSelect.appendChild(option);
            novelSelect.value = projectName;
        }

        try {
            const content = worldTextarea.value.trim();
            if (!content) {
                await Modal.alert('世界设定内容不能为空', '提示');
                return;
            }

            const worldData = JSON.parse(content);

            const dataDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'data');
            if (!fs.existsSync(dataDir)) {
                fs.mkdirSync(dataDir, { recursive: true });
            }

            const files = fs.readdirSync(dataDir);
            const worldFiles = files.filter(f => f.startsWith('world_bible_') && f.endsWith('.json'));

            let version = 0;
            if (worldFiles.length > 0) {
                const versions = worldFiles.map(f => {
                    const match = f.match(/world_bible_(\d+)/);
                    return match ? parseInt(match[1]) : 0;
                });
                version = Math.max(...versions) + 1;
            }

            const filename = `world_bible_${String(version).padStart(2, '0')}.json`;
            const filePath = path.join(dataDir, filename);

            fs.writeFileSync(filePath, JSON.stringify(worldData, null, 2), 'utf-8');
            
            // 通知其他组件设定已更新
            AppState.notify('settingsUpdated', { projectName, type: 'world' });
            
            await Modal.alert(`世界设定已保存到项目《${projectName}》 (版本 ${version})`, '保存成功');
        } catch (error) {
            if (error instanceof SyntaxError) {
                await Modal.alert('JSON格式错误，请检查语法', '错误');
            } else {
                await Modal.alert(`保存失败: ${error.message}`, '错误');
            }
        }
    });

    document.getElementById('btn-generate-suggestion').addEventListener('click', async () => {
        const projectName = novelSelect.value;
        const chapterIndex = parseInt(chapterIndexInput.value);

        if (!projectName) {
            await Modal.alert('请先选择项目', '提示');
            return;
        }

        if (!chapterIndex || chapterIndex < 1) {
            await Modal.alert('请输入有效的章节编号', '提示');
            return;
        }

        try {
            const chaptersDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'chapters');
            const chapterEntry = findChapterFile(chaptersDir, chapterIndex);

            if (!chapterEntry) {
                await Modal.alert(`第 ${chapterIndex} 章不存在，请先生成该章节`, '提示');
                return;
            }

            const chapterContent = fs.readFileSync(chapterEntry.fullPath, 'utf-8');

            await Modal.alert('正在生成状态建议和世界设定，请稍候...', '处理中');

            // 生成角色状态建议
            const suggestedState = await generator.generateStateSuggestion(projectName, chapterIndex, chapterContent);
            characterTextarea.value = JSON.stringify(suggestedState, null, 2);

            // 生成世界设定建议
            const suggestedWorld = await generator.generateWorldBibleSuggestion(projectName, chapterIndex, chapterContent);
            worldTextarea.value = JSON.stringify(suggestedWorld, null, 2);

            await Modal.alert('AI已生成状态建议和世界设定，请检查并手动修改后保存', '生成成功');
        } catch (error) {
            await Modal.alert(`生成失败: ${error.message}`, '错误');
        }
    });

    document.getElementById('btn-settings-generate-seed').addEventListener('click', async event => {
        const button = event.currentTarget;
        const projectName = novelSelect.value;
        const chapterIndex = Math.max(1, Number(chapterIndexInput.value) || 1);
        if (!projectName) return Modal.alert('请先选择小说项目', '提示');
        const original = button.textContent;
        try {
            button.disabled = true;
            button.textContent = 'AI整理中…';
            const saved = loadNovelSettings(projectName);
            const activeCategory = categorySelect.value || saved.category || 'xuanhuan';
            if (saved.foundationCategory !== activeCategory
                || !isFoundationCompatible(loadLatestState(projectName), activeCategory)
                || !isFoundationCompatible(loadLatestWorldBible(projectName), activeCategory)
                || !foundationMatchesDraw(
                    loadLatestState(projectName),
                    loadLatestWorldBible(projectName),
                    resolveDrawSelection(loadStoryIdeaMetadata(projectName).storyIdea, loadStoryIdeaMetadata(projectName).drawSelection, creativeDeck)
                )) {
                button.textContent = '正在同步设定…';
                await rebuildFoundationFromTheme({ automatic: true });
                button.textContent = 'AI整理中…';
            }
            const context = projectContextManager.buildPromptContext(projectName, { fresh: true, maxCharacters: 48000 });
            const previousEntry = findChapterFile(path.join(process.cwd(), 'userdata', 'projects', projectName, 'chapters'), chapterIndex - 1);
            const previous = previousEntry ? fs.readFileSync(previousEntry.fullPath, 'utf8').slice(-8000) : '第一章或无上一章正文';
            const seed = await llm.callLLM([
                { role: 'system', content: '你是长篇小说章节策划师。根据已经确认的小说主题、世界观、人物、时间地点、人物关系、故事线、伏笔和上一章进度，整理一份本章剧情种子。剧情种子用于下一步拆分子剧情，不是正文，也不是完整章节大纲。写清本章目标、主要事件、人物行动、冲突变化、必须承接的线索和章末方向；保持约200至500字。不得改变已确认设定。只输出剧情种子。' },
                { role: 'user', content: `【项目】${projectName}\n【小说类型｜不可偏离】${activeCategory}\n【小说主题｜最高优先级】\n${themeInput.value.trim()}\n【目标章节】第${chapterIndex}章\n\n【小说设定与最新连续性】\n${context}\n\n【上一章末尾】\n${previous}\n\n请整理第${chapterIndex}章剧情种子。若历史资料与当前类型或主题冲突，必须忽略冲突的历史资料。` }
            ], { temperature: 0.42, maxTokens: 1800 });
            chapterSeedInput.value = String(seed || '').trim();
            await Modal.alert('本章剧情种子已整理完成。你可以修改后同步到章节创作台。', '整理完成');
        } catch (error) {
            await Modal.alert(`剧情种子整理失败：${error.message}`, '操作未完成');
        } finally {
            button.disabled = false;
            button.textContent = original;
        }
    });

    document.getElementById('btn-settings-send-seed').addEventListener('click', async event => {
        const button = event.currentTarget;
        const projectName = novelSelect.value;
        const chapterIndex = Math.max(1, Number(chapterIndexInput.value) || 1);
        const seed = chapterSeedInput.value.trim();
        if (!projectName) return Modal.alert('请先选择小说项目', '提示');
        if (!seed) return Modal.alert('请先整理或填写本章剧情种子', '提示');
        const original = button.textContent;
        try {
            button.disabled = true;
            button.textContent = '正在同步…';
            const canvas = await storyCanvasManager.load(projectName, chapterIndex);
            canvas.storyOverview = seed;
            canvas.storyOverviewTargetWords = Math.max(80, Math.min(1000, seed.replace(/\s/g, '').length));
            await storyCanvasManager.save(canvas);
            AppState.setNovel(projectName);
            window.navigateToPage?.('chapter-studio');
            document.dispatchEvent(new CustomEvent('open-chapter-studio-seed', { detail: { projectName, chapterIndex } }));
        } catch (error) {
            await Modal.alert(`同步失败：${error.message}`, '操作未完成');
        } finally {
            button.disabled = false;
            button.textContent = original;
        }
    });
})();
