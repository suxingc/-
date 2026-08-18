(function() {
    const fs = require('fs');
    const path = require('path');
    const PromptManager = require('../utils/prompt-manager');
    const NovelManager = require('../utils/novel-manager');
    const TemplateLoader = require('../utils/template-loader');
    const AppState = require('../utils/app-state');
    
    const promptManager = new PromptManager();
    const novelManager = new NovelManager();
    const templateLoader = TemplateLoader;

    const categorySelect = document.getElementById('prompt-category-select');
    const novelSelect = document.getElementById('prompt-novel-select');
    const writerRoleTextarea = document.getElementById('prompt-writer-role');
    const writingRulesTextarea = document.getElementById('prompt-writing-rules');
    const totalChaptersInput = document.getElementById('prompt-total-chapters');
    const minWordsInput = document.getElementById('prompt-min-words');
    const maxWordsInput = document.getElementById('prompt-max-words');
    const styleReferenceInput = document.getElementById('style-ref-textarea');
    const styleAnalysisInput = document.getElementById('style-analysis');

    function readStyleTags() {
        return [...document.querySelectorAll('#prompt-style-tags input:checked')].map(input => input.value);
    }

    function applyExtraFields(data = {}) {
        totalChaptersInput.value = data.totalChapters || 1000;
        minWordsInput.value = data.minWords || 2500;
        maxWordsInput.value = data.maxWords || 3500;
        const projectName = novelSelect?.value;
        const styleFile = projectName ? path.join(process.cwd(), 'userdata', 'projects', projectName, 'configs', 'writing-style-reference.txt') : '';
        styleReferenceInput.value = styleFile && fs.existsSync(styleFile) ? fs.readFileSync(styleFile, 'utf8') : (data.styleReference || '');
        styleAnalysisInput.value = data.styleAnalysis || '';
        const selected = new Set(data.styleTags || []);
        document.querySelectorAll('#prompt-style-tags input').forEach(input => { input.checked = selected.has(input.value); });
    }

    let currentCategory = '';
    let currentStateUpdateGuide = '';

    function loadCategories() {
        const categories = templateLoader.getAllPromptCategories();
        categorySelect.innerHTML = '<option value="">选择分类...</option>';
        
        categories.forEach(cat => {
            const option = document.createElement('option');
            option.value = cat.id;
            option.textContent = `${cat.name} - ${cat.description}`;
            categorySelect.appendChild(option);
        });
    }

    function loadProjectList() {
        const projects = novelManager.listProjects();
        novelSelect.innerHTML = '<option value="">默认提示词</option>';
        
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
            // 自动加载该项目的提示词
            const prompts = promptManager.loadPrompts(savedNovel);
            if (prompts && (prompts.authorRole || prompts.creationRules)) {
                writerRoleTextarea.value = prompts.authorRole || '';
                writingRulesTextarea.value = prompts.creationRules || '';
                currentCategory = prompts.category || AppState.getCategory() || 'xuanhuan';
                categorySelect.value = currentCategory;
                if (prompts.stateUpdateGuide) {
                    currentStateUpdateGuide = prompts.stateUpdateGuide;
                }
                applyExtraFields(prompts);
            }
        }
    }

    function loadPromptsByCategory(categoryId) {
        const template = templateLoader.getPromptTemplate(categoryId || 'xuanhuan');
        if (template) {
            writerRoleTextarea.value = template.author_role;
            writingRulesTextarea.value = template.creation_rules;
            currentStateUpdateGuide = template.state_update_guide;
            currentCategory = categoryId || 'xuanhuan';
        }
    }

    loadCategories();
    loadProjectList();

    // 项目专属提示词优先级最高，初始化后不得再被分类默认模板覆盖。
    if (novelSelect.value) {
        const projectPrompts = promptManager.loadPrompts(novelSelect.value);
        currentCategory = projectPrompts?.category || AppState.getCategory() || 'xuanhuan';
        categorySelect.value = currentCategory;
        AppState.setCategory(currentCategory);
    } else {
        const savedCategory = AppState.getCategory() || 'xuanhuan';
        categorySelect.value = savedCategory;
        loadPromptsByCategory(savedCategory);
        AppState.setCategory(savedCategory);
    }

    // novelSelect 的初始化已在 loadProjectList() 中完成

    // 监听全局状态变化
    AppState.subscribe((type, value) => {
        if (type === 'novel') {
            // 其他页面选择了小说，同步到当前页面
            if (value && novelSelect.querySelector(`option[value="${value}"]`)) {
                novelSelect.value = value;
                // 自动加载该项目的提示词
                const prompts = promptManager.loadPrompts(value);
                if (prompts && (prompts.authorRole || prompts.creationRules)) {
                    writerRoleTextarea.value = prompts.authorRole || '';
                    writingRulesTextarea.value = prompts.creationRules || '';
                    currentCategory = prompts.category || currentCategory || 'xuanhuan';
                    categorySelect.value = currentCategory;
                    if (prompts.stateUpdateGuide) {
                        currentStateUpdateGuide = prompts.stateUpdateGuide;
                    }
                    applyExtraFields(prompts);
                }
            }
        }
    });

    categorySelect.addEventListener('change', () => {
        const categoryId = categorySelect.value;
        if (categoryId) {
            loadPromptsByCategory(categoryId);
            AppState.setCategory(categoryId); // 同步到全局状态
        }
    });

    novelSelect.addEventListener('change', () => {
        const projectName = novelSelect.value;
        AppState.setNovel(projectName); // 同步到全局状态
        if (!projectName) {
            if (currentCategory) {
                loadPromptsByCategory(currentCategory);
            } else {
                loadPromptsByCategory('xuanhuan');
            }
        } else {
            const prompts = promptManager.loadPrompts(projectName);
            if (prompts && (prompts.authorRole || prompts.creationRules)) {
                writerRoleTextarea.value = prompts.authorRole || '';
                writingRulesTextarea.value = prompts.creationRules || '';
                if (prompts.stateUpdateGuide) {
                    currentStateUpdateGuide = prompts.stateUpdateGuide;
                }
                applyExtraFields(prompts);
            } else {
                if (currentCategory) {
                    loadPromptsByCategory(currentCategory);
                } else {
                    loadPromptsByCategory('xuanhuan');
                }
            }
        }
    });

    document.getElementById('btn-load-prompts').addEventListener('click', async () => {
        const projectName = novelSelect.value;
        if (!projectName) {
            await Modal.alert('当前显示的是默认分类提示词', '提示');
            return;
        }

        try {
            const prompts = promptManager.loadPrompts(projectName);
            if (prompts && (prompts.authorRole || prompts.creationRules)) {
                writerRoleTextarea.value = prompts.authorRole;
                writingRulesTextarea.value = prompts.creationRules;
                if (prompts.stateUpdateGuide) {
                    currentStateUpdateGuide = prompts.stateUpdateGuide;
                }
                applyExtraFields(prompts);
                await Modal.alert(`已加载项目《${projectName}》的提示词`, '加载成功');
            } else {
                if (currentCategory) {
                    loadPromptsByCategory(currentCategory);
                } else {
                    loadPromptsByCategory('xuanhuan');
                }
                await Modal.alert(`项目《${projectName}》暂无自定义提示词，已加载默认分类提示词`, '提示');
            }
        } catch (error) {
            await Modal.alert(`加载失败: ${error.message}`, '错误');
        }
    });

    document.getElementById('btn-save-prompts').addEventListener('click', async () => {
        let projectName = novelSelect.value;
        
        if (!projectName) {
            projectName = await Modal.prompt('请输入项目名称（用于保存提示词）', '', '保存提示词');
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
            const prompts = {
                category: currentCategory || 'xuanhuan',
                authorRole: writerRoleTextarea.value,
                creationRules: writingRulesTextarea.value,
                stateUpdateGuide: currentStateUpdateGuide,
                totalChapters: Number(totalChaptersInput.value || 1000),
                minWords: Number(minWordsInput.value || 2500),
                maxWords: Number(maxWordsInput.value || 3500),
                styleTags: readStyleTags(),
                styleReference: styleReferenceInput.value.trim(),
                styleAnalysis: styleAnalysisInput.value.trim()
            };

            const success = promptManager.savePrompts(projectName, prompts);
            if (success) {
                const configDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'configs');
                fs.mkdirSync(configDir, { recursive: true });
                fs.writeFileSync(path.join(configDir, 'writing-style-reference.txt'), prompts.styleReference || '', 'utf8');
                // 通知全局状态：项目列表已更新
                AppState.notify('projectListUpdated', projectName);
                await Modal.alert(`提示词已保存到项目《${projectName}》`, '保存成功');
            } else {
                await Modal.alert('保存失败，请重试', '错误');
            }
        } catch (error) {
            await Modal.alert(`保存失败: ${error.message}`, '错误');
        }
    });

    const saveStatus = document.getElementById('prompt-save-status');
    let autoSaveTimer = null;

    function collectCurrentPrompts() {
        return {
            category: currentCategory || categorySelect.value || 'xuanhuan',
            authorRole: writerRoleTextarea.value,
            creationRules: writingRulesTextarea.value,
            stateUpdateGuide: currentStateUpdateGuide,
            totalChapters: Number(totalChaptersInput.value || 1000),
            minWords: Number(minWordsInput.value || 2500),
            maxWords: Number(maxWordsInput.value || 3500),
            styleTags: readStyleTags(),
            styleReference: styleReferenceInput.value.trim(),
            styleAnalysis: styleAnalysisInput.value.trim()
        };
    }

    function autoSaveCurrentProject() {
        const projectName = novelSelect.value;
        if (!projectName) return false;
        const prompts = collectCurrentPrompts();
        const success = promptManager.savePrompts(projectName, prompts);
        if (success) {
            const configDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'configs');
            fs.mkdirSync(configDir, { recursive: true });
            fs.writeFileSync(path.join(configDir, 'writing-style-reference.txt'), prompts.styleReference || '', 'utf8');
            if (saveStatus) { saveStatus.textContent = '已自动保存'; saveStatus.className = 'prompt-save-status saved'; }
        } else if (saveStatus) {
            saveStatus.textContent = '自动保存失败';
            saveStatus.className = 'prompt-save-status error';
        }
        return success;
    }

    function scheduleAutoSave() {
        if (!novelSelect.value) return;
        if (saveStatus) { saveStatus.textContent = '修改待保存…'; saveStatus.className = 'prompt-save-status dirty'; }
        clearTimeout(autoSaveTimer);
        autoSaveTimer = setTimeout(autoSaveCurrentProject, 800);
    }

    [writerRoleTextarea, writingRulesTextarea, totalChaptersInput, minWordsInput, maxWordsInput, styleReferenceInput, styleAnalysisInput]
        .forEach(element => element?.addEventListener('input', scheduleAutoSave));
    document.querySelectorAll('#prompt-style-tags input').forEach(input => input.addEventListener('change', scheduleAutoSave));
    window.addEventListener('beforeunload', () => {
        if (autoSaveTimer) {
            clearTimeout(autoSaveTimer);
            autoSaveCurrentProject();
        }
    });
})();
