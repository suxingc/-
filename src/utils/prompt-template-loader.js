const fs = require('fs');
const path = require('path');

/**
 * 提示词模板加载器
 * 统一管理所有AI提示词模板
 */
class PromptTemplateLoader {
    constructor() {
        this.generationPrompts = this.loadGenerationPrompts();
        this.outlineTemplates = this.loadOutlineTemplates();
    }

    getNaturalPacingPolicy() {
        return `【自然章节节奏｜最高优先级】
1. 不是每章都需要冲突、反转、危机、悬念或章末钩子。普通推进章、修炼章、观察章、对话章、过渡章可以没有明显冲突。
2. 只有作者的剧情种子、已确认大概剧情或既有因果明确需要时，才安排冲突与转折；不得为了“精彩”凭空增加阻碍。
3. 不得为了制造悬念而新增敌人、危机、秘密、任务或未解线索。优先推进或回收已有事件和伏笔，避免伏笔越积越多。
4. 本章可以完整解决一个小目标并平稳收束。章末只需交代人物当前状态、地点和下一步自然行动，不强制突发异变或留下谜团。
5. 如果确有必要新增伏笔，必须与当前主线直接相关、规模可控，并给出明确的预计回收方向；否则不要新增。`;
    }

    /**
     * 加载小说生成提示词模板
     */
    loadGenerationPrompts() {
        try {
            const templatePath = path.join(__dirname, '../templates/generation-prompts.json');
            const data = fs.readFileSync(templatePath, 'utf-8');
            return JSON.parse(data);
        } catch (error) {
            console.error('加载生成提示词模板失败:', error);
            return {};
        }
    }

    /**
     * 加载大纲提示词模板
     */
    loadOutlineTemplates() {
        try {
            const templatePath = path.join(__dirname, '../templates/outline-templates.json');
            const data = fs.readFileSync(templatePath, 'utf-8');
            const templates = JSON.parse(data);
            const aliases = {
                yanqing: ['dushi', 'xianshi'],
                erciyuan: ['dongman', 'qihuan']
            };
            Object.entries(aliases).forEach(([target, candidates]) => {
                if (templates[target]) return;
                const source = candidates.map(key => templates[key]).find(Boolean);
                if (source) templates[target] = { ...source, id: target, name: target === 'yanqing' ? '言情小说' : '二次元小说' };
            });
            return templates;
        } catch (error) {
            console.error('加载大纲模板失败:', error);
            return {};
        }
    }

    /**
     * 构建小说生成的用户请求
     */
    buildNovelGenerationRequest(outline, options = {}) {
        const template = this.generationPrompts.novel_generation;
        if (!template) {
            throw new Error('未找到小说生成模板');
        }

        // 在大纲前添加章节号提示
        let chapterPrefix = '';
        if (options.chapterIndex) {
            chapterPrefix = `\n\n【第 ${options.chapterIndex} 章】\n\n`;
        }

        let content = template.user_request_prefix + chapterPrefix + outline;

        // 优先沿用大纲中已经确定的章节名，避免正文生成时擅自改名
        const outlineTitleMatch = String(outline).match(/^(?:\s*)(?:【第\s*\d+\s*章】|第\s*\d+\s*章)\s*([^\r\n]+)/u);
        const outlineTitle = outlineTitleMatch ? outlineTitleMatch[1].trim() : '';
        if (outlineTitle) {
            content += `\n\n【章节标题硬约束】\n本章标题已经确定为“${outlineTitle}”。正文第一行必须写“第${options.chapterIndex || 'X'}章 ${outlineTitle}”，不得改名、另取标题或添加副标题。\n\n然后空一行，再开始正文内容。`;
        } else if (template.chapter_title_requirement) {
            content += template.chapter_title_requirement;
        }

        // 添加状态
        if (options.state) {
            content += template.state_prefix + JSON.stringify(options.state, null, 2);
        } else if (options.isFirstChapter) {
            content += template.first_chapter_character_setup;
        }

        // 添加世界设定
        if (options.worldBible) {
            content += template.world_bible_prefix + JSON.stringify(options.worldBible, null, 2);
        }

        // 添加前面章节
        if (options.previousChapters) {
            content += template.previous_chapters_prefix + options.previousChapters;
        }

        content += `\n\n${this.getNaturalPacingPolicy()}`;
        return content;
    }

    /**
     * 构建状态更新的用户请求
     */
    buildStateUpdateRequest(oldState, chapterContent) {
        const template = this.generationPrompts.state_update;
        if (!template) {
            throw new Error('未找到状态更新模板');
        }

        return template.user_request_template
            .replace('{old_state}', JSON.stringify(oldState, null, 2))
            .replace('{chapter_content}', chapterContent);
    }

    /**
     * 构建世界设定更新的系统提示词
     */
    buildWorldBibleUpdateSystemPrompt() {
        const template = this.generationPrompts.world_bible_update;
        if (!template) {
            throw new Error('未找到世界设定更新模板');
        }

        let prompt = template.system_prompt + '\n\n**规则:**\n';
        template.rules.forEach((rule, index) => {
            prompt += `${index + 1}. ${rule}\n`;
        });

        return prompt;
    }

    /**
     * 构建世界设定更新的用户请求
     */
    buildWorldBibleUpdateRequest(oldWorld, chapterContent) {
        const template = this.generationPrompts.world_bible_update;
        if (!template) {
            throw new Error('未找到世界设定更新模板');
        }

        return template.user_request_template
            .replace('{old_world}', JSON.stringify(oldWorld, null, 2))
            .replace('{chapter_content}', chapterContent);
    }

    /**
     * 构建大纲生成的用户请求
     */
    buildAutomaticOutlineRequest(chapterIndex, storyIdea, categoryId, characterState, worldBible, previousOutlines = [], options = {}) {
        const outlineTemplate = this.outlineTemplates[categoryId];
        if (!outlineTemplate) {
            throw new Error(`未找到分类 ${categoryId} 的大纲模板`);
        }

        const previousChapterContent = String(options.previousChapterContent || '').trim();
        const completeStoryline = String(options.completeStoryline || '').trim();
        const history = (previousOutlines || [])
            .map(item => `【第${item.index}章历史大纲】\n${item.content}`)
            .join('\n\n');

        return `请为小说自动续写第${chapterIndex}章的详细章节大纲，不要写正文。

【题材】${outlineTemplate.name}
【全书故事线】${String(storyIdea || '').trim() || '未单独填写，以已有正文、历史大纲和项目设定为准'}
【人物状态】\n${JSON.stringify(characterState, null, 2)}
【世界设定】\n${JSON.stringify(worldBible, null, 2)}
${completeStoryline ? `\n【本章之前的完整故事记录】\n${completeStoryline}` : ''}
${history ? `\n【最近章节大纲】\n${history}` : ''}
${previousChapterContent ? `\n【上一章正文｜连续性最高依据】\n${previousChapterContent}` : ''}

【自动续写规则】
1. 由你自动拟定本章标题，标题应简洁、准确，来自本章真正发生的核心事件，不要照抄上一章标题。
2. 输出第一行必须严格写成：\`【第${chapterIndex}章】<你拟定的章节名>\`。随后输出详细大纲。
3. 从上一章结尾的时间、地点、人物状态、未完成动作和直接因果自然续接；上一章正文优先于历史大纲，历史大纲优先于远期故事设想。
4. 只推进当前因果链上最近的一步，不要跳到数章之后的事件，不得重复已经发生的剧情或擅自改写既定事实。
5. 不要求每章都制造新冲突、反转、悬念或伏笔。剧情需要平稳过渡、修炼、探索、交流、收获或阶段收束时，就自然书写，不得硬挖坑。
6. 新人物只在本章确有需要时出现，姓名和细节可由你依据现有世界观自然生成；不得无故塞入新势力、新危机或幕后黑手。
7. 大纲需明确开场如何承接、核心事件如何推进、人物行动与结果、本章结束时的状态；不要输出“冲突与变化”这类机械标题，不要写创作说明。

${this.getNaturalPacingPolicy()}`;
    }

    buildOutlineGenerationRequest(chapterIndex, storyIdea, categoryId, characterState, worldBible, previousOutlines = [], options = {}) {
        const template = this.generationPrompts.outline_generation;
        if (!template) {
            throw new Error('未找到大纲生成模板');
        }

        const outlineTemplate = this.outlineTemplates[categoryId];
        if (!outlineTemplate) {
            throw new Error(`未找到分类 ${categoryId} 的大纲模板`);
        }

        let content = template.user_request_prefix
            .replace('{category_name}', outlineTemplate.name)
            .replace(/{chapter_index}/g, chapterIndex)
            .replace('{story_idea}', storyIdea)
            .replace('{character_state}', JSON.stringify(characterState, null, 2))
            .replace('{world_bible}', JSON.stringify(worldBible, null, 2));

        const chapterTitle = String(options.chapterTitle || '').trim();
        if (!chapterTitle) {
            throw new Error('自定义章节名不能为空');
        }
        const plotSummary = String(options.plotSummary || '').trim();
        if (!plotSummary) {
            throw new Error('请先生成并确认本章大概剧情');
        }
        const authorDraft = String(options.authorDraft || '').trim();
        const nextChapterTitle = String(options.nextChapterTitle || '').trim();
        const nextChapterPlan = String(options.nextChapterPlan || '').trim();
        const completeStoryline = String(options.completeStoryline || '').trim();
        content += `\n\n【用户指定章节名｜最高优先级】\n本章标题必须使用“${chapterTitle}”，输出第一行必须为“【第${chapterIndex}章】${chapterTitle}”，不得改写、追加副标题或另取标题。章节名决定本章的发展方向，核心事件和最终状态必须服务于该标题；冲突、转折与悬念仅在剧情确实需要时使用。具体情节细节、新登场人物及其姓名由你结合现有设定自然生成。`;
        if (authorDraft) {
            content += `\n\n【作者亲自填写的剧情种子｜不得违背】\n${authorDraft}\n\n这是作者的原始意图，用来校验详细大纲没有偏离。不得删除、颠倒或替换其中的核心事件、人物行动和预期结果。`;
        }
        content += `\n\n【用户已确认的大概剧情｜详细大纲的唯一剧情蓝本】\n${plotSummary}\n\n必须把这份已确认剧情扩展成详细章节大纲，不得擅自改变核心事件、人物动机、推进结果或本章收束。可以补充场景、动作、对话目标和过渡，但不得另起一套剧情，也不得擅自增加新危机或新伏笔。`;
        if (nextChapterTitle || nextChapterPlan) {
            content += `\n\n【下一章承接规划｜最高优先级的近程边界】\n下一章标题：${nextChapterTitle || '未指定'}\n下一章大概内容：${nextChapterPlan || '未指定'}\n\n本章详细大纲只需让结尾的人物状态、地点、目标或下一步行动自然通向上述下一章，不必额外制造悬念。下一章的核心事件、关键行动和结果必须留到下一章，不得在本章提前完成。全书故事线中的盘古、魔神出世、开天及其他更远期节点，只是远景资料；除非作者在本章剧情种子或上述下一章规划中明确指定，否则本章禁止让这些远期人物或事件出场、传音、对视、被主角感知、被主角叫出名字，亦不得用它们替换用户指定的下一章承接。`;
        }
        if (completeStoryline) {
            content += `\n\n【本章之前的完整故事线｜连续性依据】\n${completeStoryline}\n\n完整故事线用于核对长期因果、人物状态、伏笔和世界进程，不得让本章与既有事实冲突。`;
        }

        const previousChapterContent = String(options.previousChapterContent || '').trim();
        if (previousChapterContent) {
            content += `\n\n【上一章正文｜连续性最高依据】\n${previousChapterContent}\n\n【强制续接要求】\n1. 从上一章结尾的时间、地点、人物状态和未完成动作继续，不得跳过关键过程。\n2. 不得重复介绍上一章已经写明的设定，不得让人物忘记已经发生的事件。\n3. 本章标题“${chapterTitle}”必须成为上一章因果自然推进后的新事件，必要时先安排合理过渡。\n4. 若前面大纲与上一章正文冲突，以正文为准。\n5. 大纲必须明确写出开场如何承接上一章结尾。`;
        } else if (Number(chapterIndex) > 1) {
            content += '\n\n【连续性提醒】\n未找到上一章正文。必须参考已有大纲延续人物状态和未完成冲突，不得另起炉灶。';
        }

        // 添加前面的大纲
        if (previousOutlines && previousOutlines.length > 0) {
            content += template.previous_outlines_prefix;
            previousOutlines.forEach(outline => {
                content += template.previous_outline_item
                    .replace('{index}', outline.index)
                    .replace('{content}', outline.content);
            });
            content += template.previous_outlines_suffix;
        }

        if (Number(chapterIndex) === 1) {
            content += template.first_chapter_requirements;
        }

        content += `\n\n${this.getNaturalPacingPolicy()}`;
        content += template.generation_suffix.replace('{chapter_index}', chapterIndex);

        return content;
    }

    /**
     * 构建“章节大概剧情”预览请求。该阶段只供用户审阅，不直接生成详细大纲。
     */
    buildPlotPreviewRequest(chapterIndex, storyIdea, categoryId, characterState, worldBible, previousOutlines = [], options = {}) {
        const outlineTemplate = this.outlineTemplates[categoryId];
        if (!outlineTemplate) {
            throw new Error(`未找到分类 ${categoryId} 的大纲模板`);
        }

        const chapterTitle = String(options.chapterTitle || '').trim();
        if (!chapterTitle) {
            throw new Error('自定义章节名不能为空');
        }
        const authorDraft = String(options.authorDraft || '').trim();
        if (!authorDraft) {
            throw new Error('请先写一点本章剧情，再让AI扩写');
        }
        const completeStoryline = String(options.completeStoryline || '').trim();
        const nextChapterTitle = String(options.nextChapterTitle || '').trim();
        const nextChapterPlan = String(options.nextChapterPlan || '').trim();

        let content = `请把作者为第${chapterIndex}章“${chapterTitle}”写下的剧情种子扩写成一份可供审阅和修改的【大概剧情】，暂时不要生成详细章节大纲，也不要写正文。

【作者亲自填写的本章剧情种子｜最高优先级】
${authorDraft}

只能在上述剧情种子的基础上补足必要的因果、过程、人物行动、场景衔接和本章结果。冲突与转折不是必填项，作者没有要求、既有因果也不需要时就不要添加。不得删除、替换、反转作者指定的核心事件，不得另起一套剧情；资料不足时优先做最小幅度的合理补充。

【题材】
${outlineTemplate.name}

【全书故事创意】
${storyIdea}

【人物状态参考】
${JSON.stringify(characterState, null, 2)}

【世界设定参考】
${JSON.stringify(worldBible, null, 2)}`;

        if (nextChapterTitle || nextChapterPlan) {
            content += `\n\n【下一章承接规划｜最高优先级的近程边界】\n下一章标题：${nextChapterTitle || '未指定'}\n下一章大概内容：${nextChapterPlan || '未指定'}\n\n本章大概剧情必须为下一章留下自然入口，但只能铺垫条件、动机、线索或未完成动作。不得让下一章的核心事件、正式相遇、关键战斗、突破结果或主要揭晓在本章提前发生。全书故事线中的盘古、魔神出世、开天及其他更远期节点，仅供长期方向参考；只要作者没有在本章剧情种子或下一章规划中明确写出，本章就禁止让远期人物或事件出场、传音、对视、被感知、被点名或充当章末钩子。最近一章规划永远压过远期故事节点。`;
        }

        if (completeStoryline) {
            content += `\n\n【本章之前的完整故事线】\n${completeStoryline}\n\n请用完整故事线校验长期因果、人物关系、伏笔和时代进程；若历史大纲与已生成正文冲突，以上一章正文为准。`;
        }

        const previousChapterContent = String(options.previousChapterContent || '').trim();
        if (previousChapterContent) {
            content += `\n\n【上一章正文｜连续性最高依据】\n${previousChapterContent}\n\n必须从上一章结尾的时间、地点、人物状态、未完成动作和已知信息自然续接；若其他资料与正文冲突，以正文为准。`;
        } else if (Number(chapterIndex) === 1) {
            content += '\n\n【第一章要求】\n这是开篇章节，应自然建立主角处境、核心异常或首个矛盾，但不要一次解释完所有设定。';
        }

        if (previousOutlines && previousOutlines.length > 0) {
            content += '\n\n【前面章节大纲参考】';
            previousOutlines.forEach(outline => {
                content += `\n\n第${outline.index}章：\n${outline.content}`;
            });
        }

        content += `\n\n${this.getNaturalPacingPolicy()}\n\n【输出要求】
1. 章节名固定为“${chapterTitle}”，大概剧情必须围绕标题推进。
2. 只规划本章实际会发生的事件，不写空泛评价，不写正文段落。
3. 只可补全剧情种子没有写明的必要细节；新人物和具体事件必须服务于作者原意并兼容已有设定，不强制设计冲突。
4. 如果填写了下一章承接规划，本章结尾必须准确通向它，但不得提前演完下一章。
5. 控制在400—700字，便于作者直接修改。
6. 严格按以下格式输出，不要使用 JSON 或 Markdown 代码块：

【开场承接】
（如何接住上一章结尾；第一章则写如何开场）

【核心事件】
（本章最重要的剧情推进）

【推进与结果】
（人物做了什么、事情如何推进、得到什么结果；没有阻碍或转折时正常写过程与结果）

【本章收束】
（本章结束时的人物状态、地点和下一步自然行动；可以平稳结束，不强制悬念或钩子）`;

        return content;
    }

    getPlotPreviewSystemRole(categoryId) {
        const template = this.outlineTemplates[categoryId];
        if (!template) {
            throw new Error(`未找到分类 ${categoryId} 的大纲模板`);
        }
        return `${template.system_role}\n\n你现在是作者的剧情扩写编辑，只负责把作者亲自填写的本章剧情种子扩写成可确认、可修改的大概剧情。作者剧情种子的优先级最高：不得改写其核心方向，不得另起剧情，不得越过确认步骤直接输出详细大纲或章节正文。扩写时结合上一章正文与本章之前的完整故事线，只补足必要因果、行动过程、过渡和本章收束。\n\n${this.getNaturalPacingPolicy()}`;
    }

    /**
     * 构建章节扩写的系统提示词
     */
    buildExpansionSystemPrompt(authorRole) {
        const template = this.generationPrompts.chapter_expansion;
        if (!template) {
            throw new Error('未找到章节扩写模板');
        }

        return `${authorRole}${template.system_prompt_suffix}\n\n${this.getNaturalPacingPolicy()}`;
    }

    /**
     * 构建章节扩写的用户请求
     */
    buildExpansionUserRequest(currentContent, targetWords) {
        const template = this.generationPrompts.chapter_expansion;
        if (!template) {
            throw new Error('未找到章节扩写模板');
        }

        let content = template.user_request_prefix.replace('{target_words}', targetWords);
        content += template.content_prefix + currentContent;
        content += template.requirements_title;
        
        // 添加扩写要求
        template.requirements.forEach((req, index) => {
            content += `${index + 1}. ${req}\n`;
        });

        // 添加去AI味要求
        content += template.anti_ai_taste;
        template.anti_ai_rules.forEach((rule, index) => {
            content += `${index + 1}. ${rule}\n`;
        });

        content += template.warning_suffix;

        return content;
    }

    /**
     * 获取大纲模板的系统角色
     */
    getOutlineSystemRole(categoryId) {
        const template = this.outlineTemplates[categoryId];
        if (!template) {
            throw new Error(`未找到分类 ${categoryId} 的大纲模板`);
        }

        const systemTemplate = this.outlineTemplates.system_prompt_template;
        if (!systemTemplate) {
            throw new Error('未找到系统提示词模板');
        }

        // 构建大纲要求列表
        const requirements = template.outline_requirements
            .filter(req => !/(关键冲突|冲突要|埋设|伏笔|悬念)/u.test(req))
            .map((req, index) => `${index + 1}. ${req}`)
            .join('\n');
        
        // 构建大纲组件列表
        const components = systemTemplate.outline_components
            .map(comp => comp.replace('关键冲突（本章的主要矛盾和冲突点）', '推进与结果（本章的行动、进展和结果；没有冲突时如实写正常推进）'))
            .map((comp, index) => `${index + 1}. ${comp}`)
            .join('\n');
        const outputFormat = systemTemplate.output_format
            .replace('**关键冲突：**', '**推进与结果：**')
            .replace('（冲突描述）', '（行动、推进与结果；无需强行设计冲突）');

        // 使用模板构建系统提示词
        return `${template.system_role}

${systemTemplate.task_description}

每个章节大纲需要包含：
${components}

大纲要求：
${requirements}

输出格式：
${outputFormat}

${systemTemplate.format_instruction}

${this.getNaturalPacingPolicy()}`;
    }
}

module.exports = PromptTemplateLoader;

