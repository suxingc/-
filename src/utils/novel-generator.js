const fs = require('fs');
const path = require('path');
const LLMManager = require('./llm-manager');
const PromptManager = require('./prompt-manager');
const TemplateLoader = require('./template-loader');
const PromptTemplateLoader = require('./prompt-template-loader');
const { buildChapterFilename, findChapterFile, findOutlineFile, chapterFilenameTitle, chapterNumber, outlineContent } = require('./chapter-file-manager');
const IPIncubationManager = require('./ip-incubation-manager');

class NovelGenerator {
    constructor() {
        this.llmManager = new LLMManager();
        this.promptManager = new PromptManager();
        this.templateLoader = TemplateLoader;
        this.promptTemplateLoader = new PromptTemplateLoader();
        this.baseDir = path.join(process.cwd(), 'userdata', 'projects');
    }

    getProjectDir(projectName) {
        return path.join(this.baseDir, projectName);
    }

    async generateChapter(projectName, chapterIndex, options = {}) {
        try {
            const outline = this.loadChapterOutline(projectName, chapterIndex);
            if (!outline) {
                throw new Error(`找不到第${chapterIndex}章的故事线`);
            }

            let prompts;
            if (options.customPrompts && options.customPrompts.authorRole && options.customPrompts.creationRules) {
                prompts = {
                    authorRole: options.customPrompts.authorRole,
                    creationRules: options.customPrompts.creationRules
                };
            } else {
                prompts = this.promptManager.loadPrompts(projectName);
                if (!prompts || (!prompts.authorRole && !prompts.creationRules)) {
                    const template = this.templateLoader.getPromptTemplate('xuanhuan');
                    prompts = {
                        authorRole: template.author_role,
                        creationRules: template.creation_rules
                    };
                }
            }

            let stateUpdateGuide;
            if (prompts.stateUpdateGuide) {
                stateUpdateGuide = prompts.stateUpdateGuide;
            } else {
                const savedPrompts = this.promptManager.loadPrompts(projectName);
                if (savedPrompts && savedPrompts.stateUpdateGuide) {
                    stateUpdateGuide = savedPrompts.stateUpdateGuide;
                } else {
                    const template = this.templateLoader.getPromptTemplate('xuanhuan');
                    stateUpdateGuide = template.state_update_guide;
                }
            }

            // 获取去AI味规则
            const antiAIRules = this.templateLoader.getAntiAITasteRules();
            const styleReference = this.loadWritingStyleReference(projectName);
            const styleTags = Array.isArray(prompts.styleTags) && prompts.styleTags.length ? `\n\n【文风标签】\n${prompts.styleTags.join('、')}` : '';
            const styleAnalysis = prompts.styleAnalysis ? `\n\n【文风分析规范】\n${prompts.styleAnalysis}` : '';
            const stylePrompt = styleReference
                ? `\n\n【最高优先级文风样本】\n请学习下列样本的句子节奏、段落停顿、叙述语气、规则呈现方式和悬念收束。只模仿文风，不重复样本情节，不擅自添加样本之外的设定。\n\n${styleReference}`
                : '';
            const forbiddenRules = this.loadTextConfig(projectName, 'forbidden-rules.txt');
            const timeline = this.loadTextConfig(projectName, 'timeline.txt');
            const forbiddenPrompt = forbiddenRules
                ? `\n\n【绝对禁区】\n以下规则不可违反；若大纲与禁区冲突，以禁区为准：\n${forbiddenRules}`
                : '';
            const timelinePrompt = timeline
                ? `\n\n【已确认时间线】\n必须保持事件先后、因果关系和伏笔状态一致：\n${timeline}`
                : '';
            const StoryArchive = require('./story-archive');
            const archiveContext = new StoryArchive().loadAllForPrompt(projectName);
            let bibleContext = '';
            try {
                const StoryBible = require('./story-bible');
                bibleContext = new StoryBible().contextForPrompt(projectName);
            } catch (_) { /* 故事圣经可选 */ }
            const archivePrompt = (archiveContext || bibleContext)
                ? `\n\n【故事档案】\n以下为已确认的章节设定、人物关系、故事线、故事走向与故事圣经，生成正文时保持一致，不与之矛盾：\n${archiveContext || ''}\n${bibleContext || ''}`
                : '';
            const ipContext = new IPIncubationManager().buildIPContext(projectName);
            const ipPrompt = ipContext
                ? `\n\n【IP数据库｜已确认事实】\n以下人物档案、世界观、时间线、地图、势力关系和能力边界必须遵守。若与临时推测冲突，以IP数据库为准；不得擅自改名、改身份、改外貌锚点、改阵营或改时间顺序：\n${ipContext}`
                : '';
            const ForeshadowTracker = require('./foreshadow-tracker');
            const openForeshadows = new ForeshadowTracker().openListText(projectName);
            const foreshadowPrompt = openForeshadows
                ? `\n\n【未回收伏笔清单｜不得遗忘】\n以下伏笔已在正文中埋设但尚未回收。本章若未安排回收，不得让它们凭空消失或与已知事实矛盾；若本章内容触及其中任何一条，必须自然衔接其状态（回收或推进）：\n${openForeshadows}`
                : '';
            const characterRulesPrompt = `\n\n【主角行动与反派规则｜写作红线】\n1. 主角禁止降智、禁止无理由失败、禁止重复受辱；主角已明确的目标（复仇/夺宝/突破/救人等）应当立即行动，除非存在剧情上合理解释的阻碍。\n2. 反派不得工具化：每个出场的反派都要有动机、背景、目标、实力、性格与资源；同一个反派不得重复羞辱主角超过一次——第一次羞辱后主角必须有实质应对或成长。`;
            const themePrompt = prompts.theme ? `\n\n【小说核心主题｜不得偏离】\n${prompts.theme}` : '';
            const systemPrompt = `${prompts.authorRole}\n\n${prompts.creationRules}${themePrompt}${antiAIRules}${styleTags}${styleAnalysis}${stylePrompt}${forbiddenPrompt}${timelinePrompt}${archivePrompt}${ipPrompt}${foreshadowPrompt}${characterRulesPrompt}\n\n${this.promptTemplateLoader.getNaturalPacingPolicy()}`.trim();

            // 构建用户请求的选项
            const requestOptions = {
                chapterIndex: chapterIndex  // 传递章节号
            };

            if (options.useState) {
                const state = this.loadLatestState(projectName);
                if (state) {
                    requestOptions.state = state;
                } else if (chapterIndex === 1) {
                    requestOptions.isFirstChapter = true;
                }
            }

            if (options.useWorldBible) {
                const worldBible = this.loadWorldBible(projectName);
                if (worldBible) {
                    requestOptions.worldBible = worldBible;
                }
            }

            if (options.usePreviousChapters) {
                if (chapterIndex === 1) {
                    console.log('第一章无前面章节，自动跳过"使用前面章节"选项');
                } else {
                    const previousContent = this.loadPreviousChapters(
                        projectName,
                        chapterIndex,
                        options.previousChaptersCount || 1,
                        options.smartSummary
                    );
                    if (previousContent) {
                        requestOptions.previousChapters = previousContent;
                    } else {
                        console.log(`第 ${chapterIndex} 章没有找到前面章节，自动跳过"使用前面章节"选项`);
                    }
                }
            }

            // 使用模板构建用户请求
            const targetWordCount = Math.max(500, Number(options.targetWordCount || prompts.maxWords || 3000));
            const userContent = `${this.promptTemplateLoader.buildNovelGenerationRequest(outline, requestOptions)}${options.elements ? `\n\n${options.elements}` : ''}\n\n【篇幅硬要求】\n正文目标约${targetWordCount}字，允许上下浮动10%；不要用总结、设定说明或重复段落凑字数。`;

            const messages = [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userContent }
            ];

            const content = await this.llmManager.callLLM(messages, {
                temperature: options.temperature
            });

            this.saveChapter(projectName, chapterIndex, content);

            return {
                success: true,
                content: content,
                wordCount: content.length,
                chapterIndex: chapterIndex
            };
        } catch (error) {
            console.error('生成章节失败:', error);
            throw error;
        }
    }

    async expandChapter(projectName, chapterIndex, currentContent, targetAdditionalWords) {
        try {
            const prompts = this.promptManager.loadPrompts(projectName);
            if (!prompts) {
                throw new Error('未找到项目提示词配置');
            }

            // 使用模板加载器构建扩写提示词
            const styleReference = this.loadWritingStyleReference(projectName);
            const stylePrompt = styleReference
                ? `\n\n【最高优先级文风样本】\n扩写时必须保持下列样本的句子节奏、段落停顿和叙述语气，只模仿文风，不重复样本情节。\n\n${styleReference}`
                : '';
            const systemPrompt = this.promptTemplateLoader.buildExpansionSystemPrompt(prompts.authorRole) + stylePrompt;
            const userPrompt = this.promptTemplateLoader.buildExpansionUserRequest(currentContent, targetAdditionalWords);

            const messages = [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt }
            ];

            const expandedContent = await this.llmManager.callLLM(messages, {
                temperature: 0.7
            });

            // 保存扩写后的内容
            this.saveChapter(projectName, chapterIndex, expandedContent);

            return {
                success: true,
                content: expandedContent,
                wordCount: expandedContent.length,
                chapterIndex: chapterIndex
            };
        } catch (error) {
            console.error('扩写章节失败:', error);
            throw error;
        }
    }

    loadChapterOutline(projectName, chapterIndex) {
        try {
            const outlineEntry = findOutlineFile(path.join(this.getProjectDir(projectName), 'storylines'), chapterIndex);
            if (outlineEntry) {
                const data = JSON.parse(fs.readFileSync(outlineEntry.fullPath, 'utf-8'));
                return outlineContent(data);
            }
            return null;
        } catch (error) {
            console.error('加载故事线失败:', error);
            return null;
        }
    }

    /**
     * 章节质量检测（剧情质量分析系统 + 爽点密度检测）。
     * AI 审稿：四维评分（剧情推进/爽感/人物/期待）、五大检查项（冲突/爽点/人物成长/主线推进/钩子，
     * 冲突与钩子为可选项，推进章允许缺失）、爽点密度（500字小爽点/3000字大爽点）、问题清单与建议。
     * 结果存 configs/chapter-quality.json，失败返回 null 不影响正文流程。
     */
    async analyzeChapterQuality(projectName, chapterIndex, chapterContent, outline) {
        try {
            const messages = [
                {
                    role: 'system',
                    content: '你是资深网文审稿人。对给定章节做质量检测，只返回严格 JSON 对象：{scores:{plot(剧情推进0-100),satisfaction(爽感0-100),character(人物塑造0-100),expectation(期待感0-100)},checks:[{item(检查项),present(是否出现),note(说明)}],density:{small_points_500(每500字内小爽点数),big_points_3000(每3000字内大爽点数),note(密度评价)},issues:[问题清单],suggestion(一句修改建议)}。规则：1. 五大检查项=冲突/爽点/人物成长/主线推进/章节钩子；冲突与钩子是可选项——普通推进章/修炼章/过渡章允许缺失，缺失时 present=false 但 note 注明"可选，本章无需强制"；2. issues 只列真实问题（逻辑矛盾/设定违背/人物降智/与大纲偏离/对话生硬/节奏拖沓），没有则空数组；3. 评分要实事求是，不虚高。只输出 JSON。'
                },
                {
                    role: 'user',
                    content: `【本章大纲】\n${String(outline || '').slice(0, 8000)}\n\n【本章正文】\n${String(chapterContent || '').slice(0, 40000)}`
                }
            ];
            const response = await this.llmManager.callLLM(messages, { temperature: 0.2, maxTokens: 2500 });
            const cleaned = String(response || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
            const start = cleaned.indexOf('{');
            const end = cleaned.lastIndexOf('}');
            if (start < 0 || end < start) return null;
            const data = JSON.parse(cleaned.slice(start, end + 1));
            const report = {
                chapterIndex: Number(chapterIndex),
                scores: {
                    plot: Math.max(0, Math.min(100, Number(data.scores?.plot) || 0)),
                    satisfaction: Math.max(0, Math.min(100, Number(data.scores?.satisfaction) || 0)),
                    character: Math.max(0, Math.min(100, Number(data.scores?.character) || 0)),
                    expectation: Math.max(0, Math.min(100, Number(data.scores?.expectation) || 0))
                },
                checks: Array.isArray(data.checks) ? data.checks : [],
                density: data.density || {},
                issues: Array.isArray(data.issues) ? data.issues : [],
                suggestion: String(data.suggestion || ''),
                checkedAt: new Date().toISOString()
            };
            const configDir = path.join(this.getProjectDir(projectName), 'configs');
            fs.mkdirSync(configDir, { recursive: true });
            const file = path.join(configDir, 'chapter-quality.json');
            const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { chapters: {} };
            current.chapters = current.chapters || {};
            current.chapters[String(chapterIndex)] = report;
            fs.writeFileSync(file, JSON.stringify(current, null, 2), 'utf8');
            return report;
        } catch (error) {
            console.warn('[章节质量检测] 失败（不影响正文）:', error.message);
            return null;
        }
    }

    async updateTimeline(projectName, chapterIndex, chapterContent) {
        const currentTimeline = this.loadTextConfig(projectName, 'timeline.txt');
        const messages = [
            {
                role: 'system',
                content: '你是长篇小说时间线记录员。根据新章节更新既有时间线，只记录正文中已经发生的事实、人物状态变化、因果、获得或失去的物品、埋下与回收的伏笔。不得把猜测、大纲或未来规划写成已发生事实。保留尚未回收的旧伏笔。直接输出更新后的纯文本时间线，每行一项，不要解释。'
            },
            {
                role: 'user',
                content: `【现有时间线】\n${currentTimeline || '暂无'}\n\n【第${chapterIndex}章正文】\n${chapterContent.slice(0, 30000)}`
            }
        ];
        const updated = await this.llmManager.callLLM(messages, { temperature: 0.2, maxTokens: 2200 });
        const configDir = path.join(this.getProjectDir(projectName), 'configs');
        fs.mkdirSync(configDir, { recursive: true });
        fs.writeFileSync(path.join(configDir, 'timeline.txt'), updated.trim(), 'utf8');
        return updated.trim();
    }

    loadWritingStyleReference(projectName) {
        try {
            const stylePath = path.join(this.getProjectDir(projectName), 'configs', 'writing-style-reference.txt');
            if (!fs.existsSync(stylePath)) {
                return '';
            }
            return fs.readFileSync(stylePath, 'utf-8').trim();
        } catch (error) {
            console.error('加载文风样本失败:', error);
            return '';
        }
    }

    loadTextConfig(projectName, filename) {
        try {
            const configPath = path.join(this.getProjectDir(projectName), 'configs', filename);
            return fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf-8').trim() : '';
        } catch (error) {
            console.error(`加载配置 ${filename} 失败:`, error);
            return '';
        }
    }

    saveChapter(projectName, chapterIndex, content) {
        try {
            const chaptersDir = path.join(this.getProjectDir(projectName), 'chapters');
            if (!fs.existsSync(chaptersDir)) {
                fs.mkdirSync(chaptersDir, { recursive: true });
            }

            const existing = findChapterFile(chaptersDir, chapterIndex);
            const fallbackTitle = existing ? chapterFilenameTitle(existing.file, '未命名') : '';
            const filename = buildChapterFilename(chapterIndex, content, fallbackTitle);
            const chapterPath = path.join(chaptersDir, filename);
            if (existing && existing.fullPath !== chapterPath && fs.existsSync(existing.fullPath)) {
                fs.renameSync(existing.fullPath, chapterPath);
            }
            fs.writeFileSync(chapterPath, content, 'utf-8');
            
            // 保存进度到JSON
            this.saveProgress(projectName, chapterIndex, content.length);
            
            return true;
        } catch (error) {
            console.error('保存章节失败:', error);
            return false;
        }
    }

    loadPreviousChapters(projectName, currentChapterIndex, count, smartSummary = false) {
        try {
            // 如果是第一章，直接返回null
            if (currentChapterIndex <= 1) {
                return null;
            }

            const contents = [];
            const startIndex = Math.max(1, currentChapterIndex - count);
            const chaptersDir = path.join(this.getProjectDir(projectName), 'chapters');

            // 检查章节目录是否存在
            if (!fs.existsSync(chaptersDir)) {
                console.log('章节目录不存在，无前面章节可用');
                return null;
            }

            for (let i = startIndex; i < currentChapterIndex; i++) {
                const chapterEntry = findChapterFile(chaptersDir, i);

                if (chapterEntry) {
                    let content = fs.readFileSync(chapterEntry.fullPath, 'utf-8');
                    if (smartSummary && content.length > 5000) {
                        content = `${content.slice(0, 900)}\n……【中段已压缩】……\n${content.slice(-3200)}`;
                    }
                    contents.push(`【第${i}章内容】\n${content}`);
                }
            }

            // 如果没有找到任何章节，返回null
            if (contents.length === 0) {
                console.log(`第 ${currentChapterIndex} 章之前没有找到任何已生成的章节`);
                return null;
            }

            return contents.join('\n\n');
        } catch (error) {
            console.error('加载前面章节失败:', error);
            return null;
        }
    }

    loadLatestState(projectName) {
        try {
            const dataDir = path.join(this.getProjectDir(projectName), 'data');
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

    loadWorldBible(projectName) {
        try {
            const dataDir = path.join(this.getProjectDir(projectName), 'data');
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

    async generateStateSuggestion(projectName, chapterIndex, chapterContent) {
        try {
            let currentState = this.loadLatestState(projectName);
            
            // 如果没有找到状态文件，加载默认状态模板
            if (!currentState) {
                const prompts = this.promptManager.loadPrompts(projectName);
                const categoryId = prompts && prompts.category ? prompts.category : 'xuanhuan';
                currentState = this.templateLoader.getDefaultCharacterState(categoryId);
                
                if (!currentState) {
                    throw new Error('无法加载默认状态模板，请先在设定管理中配置角色状态');
                }
            }

            const prompts = this.promptManager.loadPrompts(projectName);
            let updateGuide;
            if (prompts && prompts.stateUpdateGuide) {
                updateGuide = prompts.stateUpdateGuide;
            } else {
                const categoryId = prompts && prompts.category ? prompts.category : 'xuanhuan';
                const template = this.templateLoader.getPromptTemplate(categoryId);
                updateGuide = template.state_update_guide;
            }

            const systemPrompt = updateGuide;

            // 使用模板构建用户请求
            const userContent = this.promptTemplateLoader.buildStateUpdateRequest(currentState, chapterContent);

            const messages = [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userContent }
            ];

            const response = await this.llmManager.callLLM(messages);

            const jsonMatch = response.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const suggestedState = JSON.parse(jsonMatch[0]);
                suggestedState.chapter_index = chapterIndex;
                return suggestedState;
            }

            throw new Error('AI未返回有效的JSON格式');
        } catch (error) {
            console.error('生成状态建议失败:', error);
            throw error;
        }
    }

    async generateWorldBibleSuggestion(projectName, chapterIndex, chapterContent) {
        try {
            let currentWorld = this.loadWorldBible(projectName);
            
            // 如果没有找到世界设定，加载默认模板
            if (!currentWorld) {
                const prompts = this.promptManager.loadPrompts(projectName);
                const categoryId = prompts && prompts.category ? prompts.category : 'xuanhuan';
                currentWorld = this.templateLoader.getDefaultWorldBible(categoryId);
                
                if (!currentWorld) {
                    throw new Error('无法加载默认世界设定模板');
                }
            }

            // 使用模板加载器构建提示词
            const systemPrompt = this.promptTemplateLoader.buildWorldBibleUpdateSystemPrompt();
            const userContent = this.promptTemplateLoader.buildWorldBibleUpdateRequest(currentWorld, chapterContent);

            const messages = [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userContent }
            ];

            const response = await this.llmManager.callLLM(messages);

            const jsonMatch = response.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const suggestedWorld = JSON.parse(jsonMatch[0]);
                return suggestedWorld;
            }

            throw new Error('AI未返回有效的JSON格式');
        } catch (error) {
            console.error('生成世界设定建议失败:', error);
            throw error;
        }
    }

    getProjectProgress(projectName) {
        try {
            const progressFile = path.join(this.getProjectDir(projectName), 'configs', 'progress.json');
            const chaptersDir = path.join(this.getProjectDir(projectName), 'chapters');
            let savedProgress = { chapters: {} };
            if (fs.existsSync(progressFile)) {
                try {
                    savedProgress = JSON.parse(fs.readFileSync(progressFile, 'utf-8'));
                } catch (error) {
                    console.warn('旧进度文件无法读取，将按正文目录重建:', error.message);
                }
            }

            // progress.json 只是缓存，真实进度始终以 chapters 目录中的非空正文为准。
            // 这样删除正文、只生成大纲或生成中途失败，都不会制造“幽灵章节”。
            const actualByNumber = new Map();
            if (fs.existsSync(chaptersDir)) {
                fs.readdirSync(chaptersDir)
                    .filter(file => file.toLowerCase().endsWith('.txt'))
                    .forEach(file => {
                        const index = chapterNumber(file);
                        if (!index || actualByNumber.has(index)) return;
                        const fullPath = path.join(chaptersDir, file);
                        const content = fs.readFileSync(fullPath, 'utf-8');
                        if (!content.trim()) return;
                        actualByNumber.set(index, { file, fullPath, content });
                    });
            }

            const chapterList = [...actualByNumber.keys()].sort((a, b) => a - b);
            const chapterSet = new Set(chapterList);
            let nextChapter = 1;
            while (chapterSet.has(nextChapter)) nextChapter++;

            const chapters = {};
            chapterList.forEach(index => {
                const entry = actualByNumber.get(index);
                const previous = savedProgress.chapters?.[index] || {};
                chapters[index] = {
                    ...previous,
                    title: chapterFilenameTitle(entry.file, previous.title || '未命名'),
                    wordCount: entry.content.length,
                    file: entry.file
                };
            });

            const progress = {
                maxChapter: chapterList.length ? chapterList[chapterList.length - 1] : 0,
                totalChapters: chapterList.length,
                consecutiveChapters: nextChapter - 1,
                nextChapter,
                chapterList,
                chapters,
                updatedAt: savedProgress.updatedAt || null,
                reconciledFrom: 'chapters-directory'
            };

            const configsDir = path.dirname(progressFile);
            if (!fs.existsSync(configsDir)) fs.mkdirSync(configsDir, { recursive: true });
            fs.writeFileSync(progressFile, JSON.stringify(progress, null, 2), 'utf-8');
            return progress;
        } catch (error) {
            console.error('获取进度失败:', error);
            return { maxChapter: 0, totalChapters: 0, consecutiveChapters: 0, nextChapter: 1, chapterList: [], chapters: {} };
        }
    }

    saveProgress(projectName, chapterIndex, wordCount) {
        try {
            const configsDir = path.join(this.getProjectDir(projectName), 'configs');
            if (!fs.existsSync(configsDir)) {
                fs.mkdirSync(configsDir, { recursive: true });
            }

            const progressFile = path.join(configsDir, 'progress.json');
            
            // 读取现有进度
            let progress = { maxChapter: 0, totalChapters: 0, chapters: {}, updatedAt: null };
            if (fs.existsSync(progressFile)) {
                progress = JSON.parse(fs.readFileSync(progressFile, 'utf-8'));
            }

            // 更新进度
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

            progress.chapters[chapterIndex] = {
                wordCount: wordCount,
                generatedAt: getChinaTime()
            };
            
            const chapterNumbers = Object.keys(progress.chapters).map(k => parseInt(k));
            progress.maxChapter = Math.max(...chapterNumbers);
            progress.totalChapters = chapterNumbers.length;
            progress.chapterList = chapterNumbers.sort((a, b) => a - b);
            progress.updatedAt = getChinaTime();

            fs.writeFileSync(progressFile, JSON.stringify(progress, null, 2), 'utf-8');
            return true;
        } catch (error) {
            console.error('保存进度失败:', error);
            return false;
        }
    }
}

module.exports = NovelGenerator;
