const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildChapterFilename, buildOutlineFilename, chapterNumber } = require('./chapter-file-manager');

const MODULE_TYPES = Object.freeze({
    world: '世界观',
    character: '人物',
    dialogue: '对话',
    climax: '高潮',
    foreshadow: '伏笔',
    custom: '自定义'
});

const AI_MODES = Object.freeze({
    novelize: '小说化',
    detail: '增加细节',
    conflict: '增强冲突',
    satisfaction: '增强爽点',
    emotion: '情感强化',
    pacing: '节奏优化'
});

class StoryCanvasManager {
    constructor(projectsRoot) {
        this.projectsRoot = path.resolve(projectsRoot);
    }

    safeProjectName(project) {
        const name = String(project || '').trim();
        if (!name || name === '.' || name === '..' || name !== path.basename(name) || /[\\/:*?"<>|]/.test(name)) {
            throw new Error('项目名称不合法');
        }
        return name;
    }

    createModule(type = 'custom', order = 0) {
        const normalizedType = MODULE_TYPES[type] ? type : 'custom';
        return {
            id: crypto.randomUUID(),
            order: Math.max(0, Number(order) || 0),
            type: normalizedType,
            customTypeName: '',
            typeMode: 'custom',
            categoryName: MODULE_TYPES[normalizedType],
            title: MODULE_TYPES[normalizedType],
            authorText: '',
            aiText: '',
            targetWords: 0,
            source: 'manual',
            optimizeMode: 'novelize',
            promptId: '',
            writingPrompt: '',
            plotPromptId: '',
            plotPromptType: '',
            plotPromptText: '',
            status: 'draft',
            updatedAt: new Date().toISOString()
        };
    }

    createDefault(project, chapterIndex, options = {}) {
        const safe = this.safeProjectName(project);
        const index = Math.max(1, Number(chapterIndex) || 1);
        const targetWordCount = Math.max(500, Number(options.targetWordCount) || 3000);
        const firstModule = this.createModule('custom', 0);
        firstModule.targetWords = targetWordCount;
        return {
            schemaVersion: 6,
            project: safe,
            chapterIndex: index,
            chapterTitle: String(options.chapterTitle || `第${index}章`),
            targetWordCount,
            modules: [firstModule],
            storyOverview: '',
            storyOverviewTargetWords: 200,
            storyOverviewSplitAt: '',
            fusedOutline: '',
            fusedChapter: '',
            nextChapterPlan: '',
            completion: null,
            diagnostics: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
    }

    canvasPath(project, chapterIndex) {
        const safe = this.safeProjectName(project);
        const index = Math.max(1, Number(chapterIndex) || 1);
        return path.join(this.projectsRoot, safe, 'chapter-canvases', `第${index}章.json`);
    }

    normalize(raw, project, chapterIndex) {
        const base = this.createDefault(project, chapterIndex, raw || {});
        const targetWordCount = Math.max(500, Number(raw?.targetWordCount) || 3000);
        let modules = Array.isArray(raw?.modules) && raw.modules.length
            ? raw.modules.map((item, index) => {
                const type = MODULE_TYPES[item?.type] ? item.type : 'custom';
                const categoryName = String(item?.categoryName || (type === 'custom' ? item?.customTypeName : MODULE_TYPES[type]) || '自定义').trim() || '自定义';
                return {
                    ...this.createModule(type, index),
                    ...item,
                    id: String(item?.id || crypto.randomUUID()),
                    order: index,
                    type,
                    typeMode: item?.typeMode === 'auto' || item?.typeMode === 'custom'
                        ? item.typeMode
                        : (item?.source === 'overview-ai' ? 'auto' : 'custom'),
                    categoryName,
                    customTypeName: type === 'custom' ? categoryName : String(item?.customTypeName || ''),
                    title: String(item?.title || MODULE_TYPES[type] || '自定义剧情'),
                    authorText: String(item?.authorText || ''),
                    aiText: String(item?.aiText || ''),
                    targetWords: Math.max(0, Math.round(Number(item?.targetWords) || 0)),
                    source: item?.source === 'overview-ai' ? 'overview-ai' : 'manual',
                    optimizeMode: AI_MODES[item?.optimizeMode] ? item.optimizeMode : 'novelize',
                    promptId: String(item?.promptId || ''),
                    writingPrompt: String(item?.writingPrompt || ''),
                    plotPromptId: String(item?.plotPromptId || item?.promptId || ''),
                    plotPromptType: String(item?.plotPromptType || ''),
                    plotPromptText: String(item?.plotPromptText || (item?.promptId ? item?.writingPrompt : '') || '')
                };
            })
            : base.modules;
        if (!modules.some(module => module.targetWords > 0)) {
            modules = this.distributeWords(modules, targetWordCount, []);
        }
        return {
            ...base,
            ...raw,
            schemaVersion: 6,
            project: this.safeProjectName(project),
            chapterIndex: Math.max(1, Number(chapterIndex) || 1),
            chapterTitle: String(raw?.chapterTitle || base.chapterTitle),
            targetWordCount,
            modules,
            storyOverview: String(raw?.storyOverview || ''),
            storyOverviewTargetWords: Math.max(80, Math.min(1000, Math.round(Number(raw?.storyOverviewTargetWords) || 200))),
            storyOverviewSplitAt: String(raw?.storyOverviewSplitAt || ''),
            fusedOutline: String(raw?.fusedOutline || ''),
            fusedChapter: String(raw?.fusedChapter || ''),
            nextChapterPlan: String(raw?.nextChapterPlan || ''),
            completion: raw?.completion && typeof raw.completion === 'object' ? raw.completion : null,
            diagnostics: Array.isArray(raw?.diagnostics) ? raw.diagnostics : []
        };
    }

    async migrateLegacy(project, chapterIndex) {
        const safe = this.safeProjectName(project);
        const dir = path.join(this.projectsRoot, safe, 'chapter-recipes');
        try {
            const files = await fs.promises.readdir(dir);
            const prefix = `第${Math.max(1, Number(chapterIndex) || 1)}章_`;
            const file = files.find(name => name.startsWith(prefix) && name.endsWith('.json'));
            if (!file) return null;
            const recipe = JSON.parse(await fs.promises.readFile(path.join(dir, file), 'utf8'));
            const canvas = this.createDefault(safe, chapterIndex, recipe);
            canvas.modules = [];
            if (String(recipe.plotPreview || '').trim()) {
                const module = this.createModule('custom', canvas.modules.length);
                module.title = '核心剧情';
                module.authorText = String(recipe.plotPreview).trim();
                canvas.modules.push(module);
            }
            if (String(recipe.outline || '').trim()) {
                const module = this.createModule('custom', canvas.modules.length);
                module.title = '章节结构';
                module.authorText = String(recipe.outline).trim();
                canvas.modules.push(module);
            }
            if (!canvas.modules.length) canvas.modules.push(this.createModule('custom', 0));
            return canvas;
        } catch (_) {
            return null;
        }
    }

    async load(project, chapterIndex) {
        const file = this.canvasPath(project, chapterIndex);
        try {
            const raw = JSON.parse(await fs.promises.readFile(file, 'utf8'));
            return this.normalize(raw, project, chapterIndex);
        } catch (error) {
            if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
            const migrated = await this.migrateLegacy(project, chapterIndex);
            return migrated || this.createDefault(project, chapterIndex);
        }
    }

    async save(canvas) {
        const normalized = this.normalize({ ...canvas, updatedAt: new Date().toISOString() }, canvas.project, canvas.chapterIndex);
        const file = this.canvasPath(normalized.project, normalized.chapterIndex);
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(file, JSON.stringify(normalized, null, 2), 'utf8');
        return normalized;
    }

    normalizeModuleType(value) {
        const input = String(value || '').trim();
        if (MODULE_TYPES[input]) return input;
        return Object.entries(MODULE_TYPES).find(([, label]) => label === input)?.[0] || 'custom';
    }

    moduleCategoryLabel(module) {
        return String(module?.categoryName || (module?.type === 'custom' ? module?.customTypeName : MODULE_TYPES[module?.type]) || '自定义').trim() || '自定义';
    }

    buildDefaultWritingPrompt(module) {
        const title = String(module?.title || '当前剧情模块').trim();
        const category = this.moduleCategoryLabel(module);
        return [
            '【角色】你是擅长长篇网文节奏与人物一致性的分镜作者。',
            `【背景】当前正在创作“${title}”，模块分类为“${category}”。`,
            `【任务】把作者给出的剧情要求扩写成一个完整、连贯、可直接进入章节的小说片段。`,
            `【写作重点】围绕“${category}”完成本段的叙事功能，通过场景、行动、对话和人物反应推进。`,
            '【规则与限制】严格遵守人物身份、性格、时间、地点、服饰、物品、关系和前后因果；不得擅自改变作者指定的事件结果，不得用重复信息凑字数。',
            '【输出格式】只输出小说正文，不写标题、分析、提纲、步骤说明或提示词解释。',
            '【工作流程】核对上下文与人物状态；完成场景—行动—反应—结果；最后检查衔接、设定冲突和重复表达。'
        ].join('\n');
    }

    countContentWords(text) {
        return String(text || '').replace(/\s/g, '').length;
    }

    distributeWords(modules, totalWords, suggestions = []) {
        const list = Array.isArray(modules) ? modules.map(module => ({ ...module })) : [];
        if (!list.length) return list;
        const total = Math.max(1, Math.round(Number(totalWords) || 1));
        const suggestionMap = new Map((Array.isArray(suggestions) ? suggestions : []).map((item, index) => [
            String(item?.id || item?.moduleId || item?.index || index + 1),
            Number(item?.targetWords ?? item?.words ?? item?.weight) || 0
        ]));
        const typeWeights = { climax: 1.35, dialogue: 1.05, character: 1.05, world: 0.9, foreshadow: 0.8, custom: 1 };
        const weights = list.map((module, index) => {
            const suggested = suggestionMap.get(String(module.id)) || suggestionMap.get(String(index + 1));
            if (suggested > 0) return suggested;
            const contentFactor = Math.min(1.4, Math.max(0.8, this.countContentWords(module.authorText) / 180));
            return (typeWeights[module.type] || 1) * contentFactor;
        });
        const minimum = total >= list.length * 60 ? 60 : 1;
        const remaining = Math.max(0, total - minimum * list.length);
        const weightTotal = weights.reduce((sum, weight) => sum + Math.max(0.01, weight), 0);
        const raw = weights.map(weight => remaining * Math.max(0.01, weight) / weightTotal);
        const values = raw.map(value => minimum + Math.floor(value));
        let remainder = total - values.reduce((sum, value) => sum + value, 0);
        const order = raw.map((value, index) => ({ index, fraction: value - Math.floor(value) }))
            .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
        for (let cursor = 0; remainder > 0; cursor += 1, remainder -= 1) values[order[cursor % order.length].index] += 1;
        return list.map((module, index) => ({ ...module, targetWords: values[index] }));
    }

    allocateModuleWords(canvas, suggestions = []) {
        if (!canvas?.project) throw new Error('请先选择小说项目');
        const targetWordCount = Math.max(500, Math.round(Number(canvas.targetWordCount) || 3000));
        return {
            ...canvas,
            schemaVersion: 6,
            targetWordCount,
            modules: this.distributeWords(canvas.modules, targetWordCount, suggestions),
            updatedAt: new Date().toISOString()
        };
    }

    rebalanceModuleWords(canvas, moduleId, requestedWords) {
        if (!canvas?.modules?.length) return canvas;
        const total = Math.max(500, Math.round(Number(canvas.targetWordCount) || 3000));
        const index = canvas.modules.findIndex(module => module.id === moduleId);
        if (index < 0) return canvas;
        if (canvas.modules.length === 1) return { ...canvas, modules: [{ ...canvas.modules[0], targetWords: total }] };
        const minimum = total >= canvas.modules.length * 60 ? 60 : 1;
        const pinned = Math.max(minimum, Math.min(total - minimum * (canvas.modules.length - 1), Math.round(Number(requestedWords) || minimum)));
        const others = canvas.modules.filter((_, itemIndex) => itemIndex !== index);
        const distributed = this.distributeWords(others, total - pinned, others.map(module => ({ id: module.id, targetWords: module.targetWords || 1 })));
        let cursor = 0;
        return {
            ...canvas,
            modules: canvas.modules.map((module, itemIndex) => itemIndex === index ? { ...module, targetWords: pinned } : distributed[cursor++]),
            updatedAt: new Date().toISOString()
        };
    }

    applyOverviewSplit(canvas, items) {
        if (!canvas?.project) throw new Error('请先选择小说项目');
        const sourceItems = Array.isArray(items) ? items : [];
        const usableItems = sourceItems.filter(item => String(item?.content || item?.authorText || item?.plot || '').trim());
        if (!usableItems.length) throw new Error('AI 没有返回可用的剧情模块');

        const current = Array.isArray(canvas.modules) ? canvas.modules : [];
        const previousGenerated = current.filter(module => module.source === 'overview-ai');
        const manualModules = previousGenerated.length
            ? current.filter(module => module.source !== 'overview-ai')
            : [];
        const fingerprint = module => [module.type, module.title, module.authorText].map(value => String(value || '').trim()).join('\u0000');
        const previousByFingerprint = new Map(previousGenerated.map(module => [fingerprint(module), module]));

        const generated = usableItems.slice(0, 30).map((item, index) => {
            const rawType = String(item?.type || item?.category || '').trim();
            const type = this.normalizeModuleType(rawType);
            const module = this.createModule(type, index);
            module.source = 'overview-ai';
            module.typeMode = 'auto';
            module.categoryName = String(item?.category || (type === 'custom' ? rawType : MODULE_TYPES[type]) || '自动分类').trim();
            module.customTypeName = type === 'custom' && rawType ? rawType : '';
            module.title = String(item?.title || item?.name || `AI剧情${index + 1}`).trim();
            module.authorText = String(item?.content || item?.authorText || item?.plot || '').trim();
            module.targetWords = Math.max(0, Math.round(Number(item?.targetWords ?? item?.words ?? item?.weight) || 0));
            module.writingPrompt = String(item?.writingPrompt || item?.prompt || this.buildDefaultWritingPrompt(module)).trim();
            module.plotPromptText = String(item?.plotPromptText || item?.plotPrompt || '').trim();
            module.plotPromptId = String(item?.plotPromptId || '');
            module.plotPromptType = String(item?.plotPromptType || '').trim();
            const previous = previousByFingerprint.get(fingerprint(module));
            if (previous) {
                module.id = previous.id;
                module.aiText = String(previous.aiText || '');
                module.optimizeMode = AI_MODES[previous.optimizeMode] ? previous.optimizeMode : 'novelize';
                module.promptId = String(previous.promptId || '');
                module.writingPrompt = String(previous.writingPrompt || module.writingPrompt);
                module.plotPromptId = String(previous.plotPromptId || previous.promptId || module.plotPromptId || '');
                module.plotPromptType = String(previous.plotPromptType || module.plotPromptType || '');
                module.plotPromptText = String(previous.plotPromptText || (previous.promptId ? previous.writingPrompt : '') || module.plotPromptText || '');
                module.status = module.aiText.trim() ? 'ready' : 'draft';
            }
            return module;
        });
        const modules = [...generated, ...manualModules].map((module, order) => ({ ...module, order }));
        const normalized = this.normalize({
            ...canvas,
            modules,
            storyOverviewSplitAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        }, canvas.project, canvas.chapterIndex);
        return this.allocateModuleWords(normalized, usableItems);
    }

    async saveFusedChapter(canvas, content) {
        const normalized = this.normalize({ ...canvas, fusedChapter: String(content || '') }, canvas.project, canvas.chapterIndex);
        if (!normalized.fusedChapter.trim()) throw new Error('章节正文不能为空');
        const projectDir = path.join(this.projectsRoot, normalized.project);
        const chaptersDir = path.join(projectDir, 'chapters');
        await fs.promises.mkdir(chaptersDir, { recursive: true });
        const files = await fs.promises.readdir(chaptersDir);
        const existing = files.find(file => file.toLowerCase().endsWith('.txt') && chapterNumber(file) === normalized.chapterIndex);
        const filename = buildChapterFilename(normalized.chapterIndex, normalized.fusedChapter, normalized.chapterTitle);
        if (existing && existing !== filename) await fs.promises.rename(path.join(chaptersDir, existing), path.join(chaptersDir, filename));
        await fs.promises.writeFile(path.join(chaptersDir, filename), normalized.fusedChapter, 'utf8');

        const outlinesDir = path.join(projectDir, 'storylines');
        await fs.promises.mkdir(outlinesDir, { recursive: true });
        const outlineFiles = await fs.promises.readdir(outlinesDir);
        const existingOutline = outlineFiles.find(file => file.toLowerCase().endsWith('.json') && chapterNumber(file) === normalized.chapterIndex);
        const outlineContent = normalized.fusedOutline.trim() || this.buildFusionSource(normalized);
        const outlineName = buildOutlineFilename(normalized.chapterIndex, outlineContent, normalized.chapterTitle);
        if (existingOutline && existingOutline !== outlineName) await fs.promises.rename(path.join(outlinesDir, existingOutline), path.join(outlinesDir, outlineName));
        await fs.promises.writeFile(path.join(outlinesDir, outlineName), JSON.stringify({
            index: normalized.chapterIndex,
            chapterTitle: normalized.chapterTitle,
            content: outlineContent,
            generationMode: 'story-canvas',
            confirmedAt: new Date().toISOString()
        }, null, 2), 'utf8');

        const configsDir = path.join(projectDir, 'configs');
        const progressFile = path.join(configsDir, 'progress.json');
        await fs.promises.mkdir(configsDir, { recursive: true });
        let progress = { chapters: {} };
        try { progress = JSON.parse(await fs.promises.readFile(progressFile, 'utf8')); } catch (_) { /* create cache */ }
        const chapterList = [...new Set(files.filter(file => file.toLowerCase().endsWith('.txt')).map(chapterNumber).filter(Boolean).concat(normalized.chapterIndex))].sort((a, b) => a - b);
        let nextChapter = 1;
        while (chapterList.includes(nextChapter)) nextChapter += 1;
        progress = {
            ...progress,
            maxChapter: chapterList.at(-1) || 0,
            totalChapters: chapterList.length,
            consecutiveChapters: nextChapter - 1,
            nextChapter,
            chapterList,
            chapters: {
                ...(progress.chapters || {}),
                [normalized.chapterIndex]: { title: normalized.chapterTitle, wordCount: normalized.fusedChapter.length, file: filename }
            },
            updatedAt: new Date().toISOString()
        };
        await fs.promises.writeFile(progressFile, JSON.stringify(progress, null, 2), 'utf8');
        await this.save(normalized);
        return { canvas: normalized, file: filename };
    }

    buildFusionSource(canvas) {
        return canvas.modules.map((module, index) => {
            const typeName = this.moduleCategoryLabel(module);
            const material = String(module.aiText || module.authorText || '').trim();
            return `【剧情${index + 1}｜${typeName}｜${module.title || '未命名'}｜目标${module.targetWords || 0}字｜已写${this.countContentWords(material)}字】\n${material}`;
        }).join('\n\n');
    }

    buildTimeline(canvas) {
        return canvas.modules.map((module, index) => ({
            index: index + 1,
            title: module.title || `剧情${index + 1}`,
            type: this.moduleCategoryLabel(module),
            summary: String(module.aiText || module.authorText || '').trim().slice(0, 120)
        }));
    }

    buildRelations(canvas) {
        const nodes = this.buildTimeline(canvas).map(item => ({ id: canvas.modules[item.index - 1].id, label: item.title, type: item.type }));
        const edges = nodes.slice(0, -1).map((node, index) => ({
            from: node.id,
            to: nodes[index + 1].id,
            kind: canvas.modules[index + 1].type === 'climax' ? '冲突升级' : '剧情递进'
        }));
        return { nodes, edges };
    }

    quickInspect(canvas) {
        const modules = canvas.modules || [];
        return [
            { key: 'plot', label: '剧情检测', items: modules.length < 2 ? ['剧情模块较少，融合后可能显得单薄。'] : [] },
            { key: 'character', label: '人物检测', items: modules.some(item => item.type === 'character') ? [] : ['尚未设置人物模块，请确认人物行为有明确依据。'] },
            { key: 'world', label: '世界观检测', items: modules.some(item => item.type === 'world') ? [] : ['本章没有独立世界观模块，将沿用项目既有设定。'] },
            { key: 'foreshadow', label: '伏笔检测', items: modules.some(item => item.type === 'foreshadow') ? [] : ['本章没有新增或回收伏笔模块。'] }
        ];
    }
}

StoryCanvasManager.MODULE_TYPES = MODULE_TYPES;
StoryCanvasManager.AI_MODES = AI_MODES;

module.exports = StoryCanvasManager;
