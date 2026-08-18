const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const LLMManager = require('./llm-manager');
const PromptTemplateLoader = require('./prompt-template-loader');
const { buildOutlineFilename, findOutlineFile, findChapterFile, chapterNumber, outlineContent, extractChapterTitle } = require('./chapter-file-manager');
const ProjectContextManager = require('./project-context-manager');

/**
 * 大纲生成器
 * 根据小说设定自动生成章节大纲
 */
class OutlineGenerator {
    constructor() {
        this.llmManager = new LLMManager();
        this.promptTemplateLoader = new PromptTemplateLoader();
        this.projectContextManager = new ProjectContextManager();
    }

    /**
     * 自动读取前文并生成下一章标题和详细大纲。
     */
    async generateNextOutline(projectName, chapterIndex, storyIdea, options = {}) {
        const index = Number(chapterIndex);
        if (!projectName || !Number.isInteger(index) || index < 1) {
            throw new Error('项目或章节号无效');
        }

        const outlinesDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines');
        if (findOutlineFile(outlinesDir, index)) {
            throw new Error(`第${index}章大纲已经存在，请刷新后生成下一章`);
        }

        const PromptManager = require('./prompt-manager');
        const promptManager = new PromptManager();
        const prompts = promptManager.loadPrompts(projectName);
        if (!prompts || !prompts.category) {
            throw new Error('项目配置不完整，请先在提示词管理中配置项目');
        }

        const previousOutlines = this._loadPreviousOutlines(projectName, index);
        const previousChapterContent = this._loadPreviousChapter(projectName, index);
        if (index > 1 && !previousChapterContent) {
            throw new Error(`找不到第${index - 1}章正文，无法连续生成第${index}章大纲`);
        }

        const TemplateLoader = require('./template-loader');
        const characterState = this.projectContextManager.loadLatestCharacterState(projectName) || TemplateLoader.getDefaultCharacterState(prompts.category);
        const worldBible = this.projectContextManager.loadLatestWorldBible(projectName) || TemplateLoader.getDefaultWorldBible(prompts.category);
        const completeStoryline = this._loadCompleteStoryline(projectName, index);
        const userContent = this.promptTemplateLoader.buildAutomaticOutlineRequest(
            index,
            storyIdea,
            prompts.category,
            characterState,
            worldBible,
            previousOutlines,
            { previousChapterContent, completeStoryline }
        );

        const response = await this.llmManager.callLLM([
            { role: 'system', content: this.promptTemplateLoader.getOutlineSystemRole(prompts.category) },
            { role: 'user', content: userContent }
        ], {
            temperature: options.temperature ?? 0.75,
            maxTokens: options.maxTokens || 8192
        });

        let content = String(response || '').trim();
        if (!content) throw new Error('AI没有返回有效的章节大纲');

        const chapterTitle = extractChapterTitle(content, index, '自动续写');
        const requiredHeading = `【第${index}章】${chapterTitle}`;
        const headingPattern = /^\s*(?:【第\s*[零一二三四五六七八九十百千万两〇0-9]+\s*章】|第\s*[零一二三四五六七八九十百千万两〇0-9]+\s*章)[^\r\n]*/u;
        content = headingPattern.test(content)
            ? content.replace(headingPattern, requiredHeading)
            : `${requiredHeading}\n\n${content}`;

        const outline = {
            index,
            chapterTitle,
            content,
            generationMode: 'automatic-continuation'
        };
        this._saveSingleOutline(projectName, outline);
        return outline;
    }

    /**
     * 第一步：生成可编辑的大概剧情，不保存为正式大纲。
     */
    async generatePlotPreview(projectName, chapterIndex, storyIdea, options = {}) {
        const chapterTitle = String(options.chapterTitle || '').trim();
        if (!chapterTitle) throw new Error('自定义章节名不能为空');
        const authorDraft = String(options.authorDraft || '').trim();
        if (!authorDraft) throw new Error('请先写一点本章剧情，再让AI扩写');

        const PromptManager = require('./prompt-manager');
        const promptManager = new PromptManager();
        const prompts = promptManager.loadPrompts(projectName);
        if (!prompts || !prompts.category) {
            throw new Error('项目配置不完整，请先在提示词管理中配置项目');
        }

        const previousOutlines = this._loadPreviousOutlines(projectName, chapterIndex);
        const previousChapterContent = this._loadPreviousChapter(projectName, chapterIndex);
        const completeStoryline = this._loadCompleteStoryline(projectName, chapterIndex);
        if (Number(chapterIndex) > 1 && !previousChapterContent) {
            throw new Error(`找不到第${Number(chapterIndex) - 1}章正文，无法连续设计第${chapterIndex}章剧情`);
        }

        const TemplateLoader = require('./template-loader');
        const characterState = this.projectContextManager.loadLatestCharacterState(projectName) || TemplateLoader.getDefaultCharacterState(prompts.category);
        const worldBible = this.projectContextManager.loadLatestWorldBible(projectName) || TemplateLoader.getDefaultWorldBible(prompts.category);
        const request = this.promptTemplateLoader.buildPlotPreviewRequest(
            chapterIndex,
            storyIdea,
            prompts.category,
            characterState,
            worldBible,
            previousOutlines,
            {
                chapterTitle,
                authorDraft,
                nextChapterTitle: options.nextChapterTitle,
                nextChapterPlan: options.nextChapterPlan,
                previousChapterContent,
                completeStoryline
            }
        );
        const messages = [
            { role: 'system', content: this.promptTemplateLoader.getPlotPreviewSystemRole(prompts.category) },
            {
                role: 'user',
                content: `${request}\n\n【连续性最高优先级】\n上一章正文是已经发生事实的唯一权威。若历史大纲、全书创意或其他设定与上一章正文冲突，必须以正文为准；不得复活正文已删除的对话、人物、交易或结尾。`
            }
        ];

        const response = await this.llmManager.callLLM(messages, {
            temperature: options.temperature ?? 0.7,
            maxTokens: options.maxTokens || 8192
        });

        return {
            index: Number(chapterIndex),
            chapterTitle,
            content: String(response || '').trim()
        };
    }

    /**
     * 生成章节大纲（逐章生成）
     * @param {string} projectName - 项目名称
     * @param {number} startChapter - 起始章节
     * @param {number} chapterCount - 生成章节数
     * @param {string} storyIdea - 故事创意/主题
     * @param {Object} options - 可选参数
     * @returns {Promise<Array>} 生成的大纲列表
     */
    async generateOutlines(projectName, startChapter, chapterCount, storyIdea, options = {}) {
        try {
            const chapterTitle = String(options.chapterTitle || '').trim();
            if (!chapterTitle) {
                throw new Error('自定义章节名不能为空');
            }
            const plotSummary = String(options.plotSummary || '').trim();
            if (!plotSummary) {
                throw new Error('请先生成、修改并确认本章大概剧情');
            }
            // 加载项目配置
            const PromptManager = require('./prompt-manager');
            const promptManager = new PromptManager();
            const prompts = promptManager.loadPrompts(projectName);

            if (!prompts || !prompts.category) {
                throw new Error('项目配置不完整，请先在提示词管理中配置项目');
            }

            const categoryId = prompts.category;
            const outlines = [];

            // 逐章生成大纲
            for (let i = 0; i < chapterCount; i++) {
                const chapterIndex = startChapter + i;
                
                // 检查大纲文件是否已存在
                const outlinesDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines');
                const outlineEntry = findOutlineFile(outlinesDir, chapterIndex);
                
                if (outlineEntry) {
                    console.log(`第 ${chapterIndex} 章大纲已存在，自动跳过`);
                    // 加载已存在的大纲
                    const data = JSON.parse(fs.readFileSync(outlineEntry.fullPath, 'utf-8'));
                    outlines.push({
                        index: chapterIndex,
                        content: outlineContent(data)
                    });
                    continue;
                }
                
                // 加载前面的大纲（如果有）
                const previousOutlines = this._loadPreviousOutlines(projectName, chapterIndex);
                const previousChapterContent = this._loadPreviousChapter(projectName, chapterIndex);
                if (chapterIndex > 1 && !previousChapterContent) {
                    throw new Error(`找不到第${chapterIndex - 1}章正文，无法连续生成第${chapterIndex}章大纲`);
                }
                
                // 生成单章大纲
                const outline = await this._generateSingleOutline(
                    projectName,
                    chapterIndex,
                    storyIdea,
                    categoryId,
                    previousOutlines,
                    previousChapterContent,
                    options
                );

                outlines.push(outline);

                // 保存单章大纲
                this._saveSingleOutline(projectName, outline);
            }

            return outlines;
        } catch (error) {
            console.error('生成大纲失败:', error);
            throw error;
        }
    }

    /**
     * 生成单章大纲
     */
    async _generateSingleOutline(projectName, chapterIndex, storyIdea, categoryId, previousOutlines, previousChapterContent, options) {
        // 加载默认设定
        const TemplateLoader = require('./template-loader');
        const characterState = this.projectContextManager.loadLatestCharacterState(projectName) || TemplateLoader.getDefaultCharacterState(categoryId);
        const worldBible = this.projectContextManager.loadLatestWorldBible(projectName) || TemplateLoader.getDefaultWorldBible(categoryId);
        const completeStoryline = this._loadCompleteStoryline(projectName, chapterIndex);

        // 使用模板构建系统提示词
        const systemPrompt = this.promptTemplateLoader.getOutlineSystemRole(categoryId);

        // 使用模板构建用户请求
        const userContent = this.promptTemplateLoader.buildOutlineGenerationRequest(
            chapterIndex,
            storyIdea,
            categoryId,
            characterState,
            worldBible,
            previousOutlines,
            {
                chapterTitle: options.chapterTitle,
                plotSummary: options.plotSummary,
                authorDraft: options.authorDraft,
                nextChapterTitle: options.nextChapterTitle,
                nextChapterPlan: options.nextChapterPlan,
                previousChapterContent,
                completeStoryline
            }
        );

        // 调用LLM生成大纲
        const messages = [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent }
        ];

        const response = await this.llmManager.callLLM(messages, {
            temperature: options.temperature || 0.8
        });

        let content = response.trim();
        const chapterTitle = String(options.chapterTitle || '').trim();
        if (chapterTitle) {
            const requiredHeading = `【第${chapterIndex}章】${chapterTitle}`;
            const headingPattern = /^\s*(?:【第\s*\d+\s*章】|第\s*\d+\s*章)[^\r\n]*/u;
            content = headingPattern.test(content)
                ? content.replace(headingPattern, requiredHeading)
                : `${requiredHeading}\n\n${content}`;
        }

        return {
            index: chapterIndex,
            content,
            chapterTitle: chapterTitle || null,
            plotSummary: String(options.plotSummary || '').trim(),
            authorDraft: String(options.authorDraft || '').trim(),
            nextChapterTitle: String(options.nextChapterTitle || '').trim(),
            nextChapterPlan: String(options.nextChapterPlan || '').trim()
        };
    }


    /**
     * 加载前面的大纲（最多3章）
     */
    _loadPreviousOutlines(projectName, currentChapter) {
        const outlines = [];
        const outlinesDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines');

        if (!fs.existsSync(outlinesDir)) {
            return outlines;
        }

        // 加载前面最多3章的大纲
        const startChapter = Math.max(1, currentChapter - 3);
        for (let i = startChapter; i < currentChapter; i++) {
            const outlineEntry = findOutlineFile(outlinesDir, i);
            if (outlineEntry) {
                const data = JSON.parse(fs.readFileSync(outlineEntry.fullPath, 'utf-8'));
                outlines.push({
                    index: i,
                    content: outlineContent(data)
                });
            }
        }

        return outlines;
    }

    /**
     * 加载本章之前的完整故事线。完整故事线用于把作者的剧情种子放回全书因果中，
     * 最近三章大纲仍作为近距离续接资料单独提供。
     */
    _loadCompleteStoryline(projectName, currentChapter) {
        const projectDir = path.join(process.cwd(), 'userdata', 'projects', projectName);
        const configDir = path.join(projectDir, 'configs');
        const parts = [];
        const unifiedContext = this.projectContextManager.buildPromptContext(projectName, { maxCharacters: 42000 });
        if (unifiedContext) parts.push(unifiedContext);
        try {
            const IPIncubationManager = require('./ip-incubation-manager');
            const ipContext = new IPIncubationManager().buildIPContext(projectName);
            if (ipContext) parts.push(`【IP数据库｜已确认事实】\n${ipContext}`);
        } catch (error) {
            console.warn('[大纲生成] IP数据库读取失败:', error.message);
        }

        const storyIdeaPath = path.join(configDir, 'story-idea.json');
        if (fs.existsSync(storyIdeaPath)) {
            try {
                const data = JSON.parse(fs.readFileSync(storyIdeaPath, 'utf-8'));
                const value = String(data.storyIdea || '').trim();
                if (value) parts.push(`【全书故事创意】\n${value}`);
                // 小说项目结构化信息（v2.21.0+）
                const fields = [
                    ['novel_type', '小说类型'], ['core_theme', '核心主题'], ['worldview', '世界观'],
                    ['protagonist', '主角'], ['villain', '反派'], ['main_goal', '主线目标'], ['final_ending', '最终结局']
                ];
                const filled = fields.map(([key, label]) => [label, String(data[key] || '').trim()]).filter(([, v]) => v);
                if (filled.length) {
                    parts.push(`【小说项目信息｜生成时必须遵守】\n${filled.map(([label, v]) => `${label}：${v}`).join('\n')}`);
                }
            } catch (error) {
                console.warn('[大纲生成] 全书故事创意读取失败:', error.message);
            }
        }

        const timelinePath = path.join(configDir, 'timeline.txt');
        if (fs.existsSync(timelinePath)) {
            const timeline = fs.readFileSync(timelinePath, 'utf-8').trim();
            if (timeline) parts.push(`【已确认时间线】\n${timeline}`);
        }

        // 故事档案：章节设定 / 人物关系 / 故事线 / 故事走向
        const StoryArchive = require('./story-archive');
        const archiveContext = new StoryArchive().loadAllForPrompt(projectName);
        if (archiveContext) parts.push(archiveContext);

        const ContinuityPlanner = require('./continuity-planner');
        const continuityContext = new ContinuityPlanner().buildPromptContext(projectName);
        if (continuityContext) parts.push(continuityContext);

        // 未回收伏笔清单（防止伏笔遗漏与剧情断层）
        try {
            const ForeshadowTracker = require('./foreshadow-tracker');
            const openForeshadows = new ForeshadowTracker().openListText(projectName);
            if (openForeshadows) parts.push(`【未回收伏笔清单｜不得遗忘】\n${openForeshadows}`);
        } catch (error) {
            console.warn('[大纲生成] 未回收伏笔读取失败:', error.message);
        }

        // 主角行动与反派规则（防降智/防反派工具化）
        parts.push(`【主角行动与反派规则｜写作红线】\n1. 主角禁止降智、禁止无理由失败、禁止重复受辱；主角已明确的目标（复仇/夺宝/突破/救人等）应当立即行动，除非存在剧情上合理解释的阻碍。\n2. 反派不得工具化：每个出场的反派都要有动机、背景、目标、实力、性格与资源；同一个反派不得重复羞辱主角超过一次——第一次羞辱后主角必须有实质应对或成长。`);

        const outlinesDir = path.join(projectDir, 'storylines');
        if (fs.existsSync(outlinesDir)) {
            const entries = fs.readdirSync(outlinesDir)
                .map(file => ({ file, number: chapterNumber(file) }))
                .filter(entry => entry.file.endsWith('.json') && entry.number > 0 && entry.number < Number(currentChapter))
                .sort((a, b) => a.number - b.number);

            for (const entry of entries) {
                try {
                    const data = JSON.parse(fs.readFileSync(path.join(outlinesDir, entry.file), 'utf-8'));
                    const value = outlineContent(data);
                    if (value) parts.push(`【第${entry.number}章已确认剧情】\n${value}`);
                } catch (error) {
                    console.warn(`[大纲生成] 第${entry.number}章大纲读取失败:`, error.message);
                }
            }
        }

        const complete = parts.join('\n\n');
        const maxCharacters = 60000;
        if (complete.length <= maxCharacters) return complete;
        return `${complete.slice(0, 12000)}\n\n【中段历史因上下文长度自动压缩】\n\n${complete.slice(-46000)}`;
    }

    /**
     * 加载上一章正文。正文优先级高于历史大纲，用于直接续接场景与人物状态。
     * 超长章节保留开头和更完整的结尾，避免提示词超过模型上下文。
     */
    _loadPreviousChapter(projectName, currentChapter) {
        if (Number(currentChapter) <= 1) return '';

        const chaptersDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'chapters');
        const entry = findChapterFile(chaptersDir, Number(currentChapter) - 1);
        if (!entry) return '';

        const content = fs.readFileSync(entry.fullPath, 'utf-8').trim();
        const maxCharacters = 20000;
        if (content.length <= maxCharacters) return content;

        return `${content.slice(0, 6000)}\n\n【中间内容因篇幅自动压缩】\n\n${content.slice(-12000)}`;
    }

    getPreviousChapterInfo(projectName, currentChapter) {
        if (!projectName || Number(currentChapter) <= 1) {
            return { found: false, file: '', characters: 0 };
        }

        const chaptersDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'chapters');
        const entry = findChapterFile(chaptersDir, Number(currentChapter) - 1);
        if (!entry) return { found: false, file: '', characters: 0 };

        const content = fs.readFileSync(entry.fullPath, 'utf-8');
        return { found: true, file: entry.file, characters: content.length };
    }

    getPreviousSourceFingerprint(projectName, currentChapter) {
        if (!projectName || Number(currentChapter) <= 1) return 'first-chapter';
        const index = Number(currentChapter) - 1;
        const projectDir = path.join(process.cwd(), 'userdata', 'projects', projectName);
        const chapter = findChapterFile(path.join(projectDir, 'chapters'), index);
        const outline = findOutlineFile(path.join(projectDir, 'storylines'), index);
        const hash = crypto.createHash('sha256');
        for (const entry of [chapter, outline]) {
            if (!entry || !fs.existsSync(entry.fullPath)) {
                hash.update('missing');
                continue;
            }
            hash.update(entry.file);
            hash.update(fs.readFileSync(entry.fullPath));
        }
        return hash.digest('hex');
    }

    /**
     * 保存单章大纲到文件（JSON格式）
     */
    _saveSingleOutline(projectName, outline) {
        const outlinesDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines');
        
        if (!fs.existsSync(outlinesDir)) {
            fs.mkdirSync(outlinesDir, { recursive: true });
        }

        const filePath = path.join(outlinesDir, buildOutlineFilename(outline.index, outline.content));
        const existing = findOutlineFile(outlinesDir, outline.index);
        if (existing && existing.fullPath !== filePath && fs.existsSync(existing.fullPath)) {
            fs.renameSync(existing.fullPath, filePath);
        }
        
        // 获取中国时区时间
        const getChinaTime = () => {
            return new Date().toLocaleString('zh-CN', { 
                timeZone: 'Asia/Shanghai',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
            }).replace(/\//g, '-').replace(/\s/g, ' ');
        };
        
        const data = {
            chapter: outline.index,
            chapterTitle: outline.chapterTitle || null,
            generationMode: outline.generationMode || null,
            authorDraft: outline.authorDraft || null,
            plotSummary: outline.plotSummary || null,
            nextChapterTitle: outline.nextChapterTitle || null,
            nextChapterPlan: outline.nextChapterPlan || null,
            content: outline.content,
            createdAt: getChinaTime()
        };
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    }

    /**
     * 检查项目是否有大纲
     */
    hasOutlines(projectName) {
        const outlinesDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines');
        
        if (!fs.existsSync(outlinesDir)) {
            return false;
        }

        const files = fs.readdirSync(outlinesDir);
        return files.filter(f => f.endsWith('.json') && f.includes('大纲')).length > 0;
    }

    /**
     * 获取项目的大纲数量
     */
    getOutlineCount(projectName) {
        const outlinesDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines');
        
        if (!fs.existsSync(outlinesDir)) {
            return 0;
        }

        const files = fs.readdirSync(outlinesDir);
        return files.filter(f => f.endsWith('.json') && f.includes('大纲')).length;
    }

    /**
     * 获取项目当前最大章节号。正文可能由导入产生，因此同时检查正文和大纲。
     */
    getMaxOutlineChapter(projectName) {
        const outlinesDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'storylines');
        
        const chaptersDir = path.join(process.cwd(), 'userdata', 'projects', projectName, 'chapters');
        const outlineNumbers = fs.existsSync(outlinesDir)
            ? fs.readdirSync(outlinesDir)
                .filter(file => file.endsWith('.json') && file.includes('大纲'))
                .map(chapterNumber)
            : [];
        const chapterNumbers = fs.existsSync(chaptersDir)
            ? fs.readdirSync(chaptersDir)
                .filter(file => file.endsWith('.txt'))
                .map(chapterNumber)
            : [];

        return Math.max(0, ...outlineNumbers, ...chapterNumbers);
    }
}

module.exports = OutlineGenerator;

