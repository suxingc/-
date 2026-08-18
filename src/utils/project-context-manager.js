const fs = require('fs');
const path = require('path');
const PromptManager = require('./prompt-manager');
const IPIncubationManager = require('./ip-incubation-manager');
const ContinuityPlanner = require('./continuity-planner');
const StoryArchive = require('./story-archive');
const { StoryBible } = require('./story-bible');
const ForeshadowTracker = require('./foreshadow-tracker');
const LongStorylineManager = require('./long-storyline-manager');
const ReviewPromptLearning = require('./review-prompt-learning');

class ProjectContextManager {
    constructor(projectsRoot) {
        this.projectsRoot = path.resolve(projectsRoot || path.join(process.cwd(), 'userdata', 'projects'));
        this.promptManager = new PromptManager(this.projectsRoot);
        this.ipManager = new IPIncubationManager({ baseDir: this.projectsRoot });
        this.continuityPlanner = new ContinuityPlanner(this.projectsRoot);
        this.storyArchive = new StoryArchive(this.projectsRoot);
        this.storyBible = new StoryBible(this.projectsRoot);
        this.foreshadowTracker = new ForeshadowTracker(this.projectsRoot);
        this.longStorylineManager = new LongStorylineManager(this.projectsRoot);
        this.reviewPromptLearning = new ReviewPromptLearning(this.projectsRoot);
        this.contextCache = new Map();
    }

    safeProject(projectName) {
        const name = String(projectName || '').trim();
        if (!name || name !== path.basename(name) || /[\\/:*?"<>|]/.test(name)) throw new Error('项目名称不合法');
        return name;
    }

    projectDir(projectName) { return path.join(this.projectsRoot, this.safeProject(projectName)); }
    configDir(projectName) { return path.join(this.projectDir(projectName), 'configs'); }

    readText(file) {
        try { return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : ''; } catch (_) { return ''; }
    }

    readJson(file, fallback = null) {
        try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; } catch (_) { return fallback; }
    }

    latestJson(projectName, pattern) {
        const dir = path.join(this.projectDir(projectName), 'data');
        try {
            const match = fs.readdirSync(dir)
                .map(file => ({ file, number: Number(file.match(pattern)?.[1] || -1) }))
                .filter(item => item.number >= 0)
                .sort((a, b) => b.number - a.number)[0];
            return match ? this.readJson(path.join(dir, match.file), null) : null;
        } catch (_) { return null; }
    }

    loadNovelSettings(projectName) {
        return this.readJson(path.join(this.configDir(projectName), 'novel-settings.json'), {}) || {};
    }

    loadStoryIdea(projectName) {
        return this.readJson(path.join(this.configDir(projectName), 'story-idea.json'), {}) || {};
    }

    loadLatestCharacterState(projectName) {
        return this.latestJson(projectName, /^chapter_(\d+)_state\.json$/);
    }

    loadLatestWorldBible(projectName) {
        return this.latestJson(projectName, /^world_bible_(\d+)\.json$/);
    }

    extractTheme(text) {
        const source = String(text || '').replace(/\r/g, '').trim();
        if (!source) return '';
        const patterns = [
            /(?:核心主题|主题立意|小说主题)\s*[：:]\s*([^\n#]{2,300})/i,
            /(?:一句话卖点)\s*[：:]\s*([^\n#]{2,300})/i
        ];
        for (const pattern of patterns) {
            const value = source.match(pattern)?.[1]?.trim();
            if (value) return value;
        }
        return source.split('\n').map(line => line.replace(/^#+\s*/, '').trim()).find(line => line && !/^【/.test(line))?.slice(0, 300) || '';
    }

    resolveTheme(projectName) {
        let ipTheme = '';
        try { ipTheme = this.ipManager.loadAsset(projectName, 'core-theme'); } catch (_) { /* optional */ }
        const extracted = this.extractTheme(ipTheme);
        if (extracted) return extracted;
        const storyIdea = this.loadStoryIdea(projectName);
        if (String(storyIdea.core_theme || storyIdea.theme || '').trim()) return String(storyIdea.core_theme || storyIdea.theme).trim();
        const settings = this.loadNovelSettings(projectName);
        if (String(settings.theme || '').trim()) return String(settings.theme).trim();
        try { return String(this.ipManager.loadManifest(projectName).idea || '').trim(); } catch (_) { return ''; }
    }

    syncTheme(projectName, theme) {
        const value = String(theme || '').trim();
        if (!value) return '';
        const name = this.safeProject(projectName);
        const configDir = this.configDir(name);
        fs.mkdirSync(configDir, { recursive: true });
        const settingsFile = path.join(configDir, 'novel-settings.json');
        const settings = this.readJson(settingsFile, {}) || {};
        fs.writeFileSync(settingsFile, JSON.stringify({ ...settings, theme: value, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
        const storyIdeaFile = path.join(configDir, 'story-idea.json');
        const storyIdea = this.readJson(storyIdeaFile, {}) || {};
        fs.writeFileSync(storyIdeaFile, JSON.stringify({ ...storyIdea, core_theme: value, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
        this.promptManager.savePrompts(name, { theme: value });
        this.contextCache.delete(name);
        return value;
    }

    buildPromptContext(projectName, options = {}) {
        const name = this.safeProject(projectName);
        const cached = this.contextCache.get(name);
        if (!options.fresh && cached && Date.now() - cached.at < 3000) return cached.value;
        const parts = [];
        const settings = this.loadNovelSettings(name);
        const prompts = this.promptManager.loadPrompts(name) || {};
        const theme = this.resolveTheme(name);
        const category = settings.category || prompts.category || '';
        if (theme || category) parts.push(`【小说核心设定｜全流程统一】\n${category ? `小说类型：${category}\n` : ''}${theme ? `小说主题：${theme}` : ''}`.trim());

        const storyIdea = this.loadStoryIdea(name);
        const ideaFields = [
            ['storyIdea', '全书创意'], ['novel_type', '小说类型'], ['core_theme', '核心主题'], ['worldview', '世界观'],
            ['protagonist', '主角'], ['villain', '反派'], ['main_goal', '主线目标'], ['final_ending', '最终结局']
        ].map(([key, label]) => [label, String(storyIdea[key] || '').trim()]).filter(([, value]) => value);
        if (ideaFields.length) parts.push(`【全书故事创意】\n${ideaFields.map(([label, value]) => `${label}：${value}`).join('\n')}`);
        if (storyIdea.drawSelection) parts.push(`【灵感抽卡原始事实｜人物、地点、主题不得替换】\n${JSON.stringify(storyIdea.drawSelection, null, 2)}`);

        try {
            const ipContext = this.ipManager.buildIPContext(name);
            if (ipContext) parts.push(`【IP孵化资产｜已确认事实】\n${ipContext}`);
        } catch (_) { /* optional for imported/legacy projects */ }

        const characterState = this.loadLatestCharacterState(name);
        if (characterState) parts.push(`【最新人物状态｜优先于初始模板】\n${JSON.stringify(characterState, null, 2)}`);
        const worldBible = this.loadLatestWorldBible(name);
        if (worldBible) parts.push(`【最新世界观版本｜不得擅自推翻】\n${JSON.stringify(worldBible, null, 2)}`);

        const bible = this.storyBible.contextForPrompt(name);
        if (bible) parts.push(bible);
        const continuity = this.continuityPlanner.buildPromptContext(name);
        if (continuity) parts.push(continuity);
        const longStoryline = this.longStorylineManager.buildPromptContext(name, options.currentChapter || 1);
        if (longStoryline) parts.push(longStoryline);
        const learnedReviewRules = this.reviewPromptLearning.contextForPrompt(name);
        if (learnedReviewRules) parts.push(learnedReviewRules);
        const archive = this.storyArchive.loadAllForPrompt(name);
        if (archive) parts.push(archive);
        const timeline = this.readText(path.join(this.configDir(name), 'timeline.txt'));
        if (timeline) parts.push(`【已确认时间线】\n${timeline}`);
        const foreshadows = this.foreshadowTracker.openListText(name);
        if (foreshadows) parts.push(`【未回收伏笔清单】\n${foreshadows}`);

        const full = parts.filter(Boolean).join('\n\n');
        const max = Math.max(8000, Number(options.maxCharacters) || 60000);
        if (full.length <= max) {
            this.contextCache.set(name, { at: Date.now(), value: full });
            return full;
        }
        const head = Math.floor(max * 0.28);
        const compact = `${full.slice(0, head)}\n\n【中段历史已自动压缩】\n\n${full.slice(-(max - head - 20))}`;
        this.contextCache.set(name, { at: Date.now(), value: compact });
        return compact;
    }

    syncContinuityToStoryBible(projectName) {
        const name = this.safeProject(projectName);
        const planner = this.continuityPlanner.load(projectName);
        if (planner.characters.length) {
            const existing = this.storyBible.loadCharacters(projectName);
            const merged = [...existing];
            planner.characters.forEach(item => {
                const index = merged.findIndex(entry => entry.name === item.name);
                const update = Object.fromEntries(Object.entries(item).filter(([, value]) => String(value ?? '').trim()));
                if (index >= 0) merged[index] = { ...merged[index], ...update };
                else merged.push(update);
            });
            this.storyBible.save(projectName, 'characters', merged);
        }
        const relationLines = [
            ...planner.relationships.map(item => `${item.from} → ${item.to}：${item.type || '关系未定'}｜${item.status || ''}｜${item.change || ''}`),
            ...planner.characters.map(item => `${item.name}：${item.relationships || '暂无关系变化'}`)
        ].filter(Boolean);
        const relations = relationLines.join('\n');
        if (relations.trim()) {
            const existing = this.storyBible.load(projectName, 'relations') || {};
            this.storyBible.save(projectName, 'relations', { ...existing, continuityText: relations, updatedAt: new Date().toISOString() });
        }
        if (planner.locations.length || planner.factions.length || planner.items.length || planner.story.worldChanges) {
            const existing = this.storyBible.load(projectName, 'world') || {};
            this.storyBible.save(projectName, 'world', { ...existing, locations: planner.locations, factions: planner.factions, items: planner.items, changes: planner.story.worldChanges || existing.changes || '', updatedAt: new Date().toISOString() });
        }
        if (planner.scenes.length) {
            const existing = this.storyBible.loadTimeline(projectName);
            const merged = [...existing];
            planner.scenes.forEach(scene => {
                const index = merged.findIndex(item => item.id === scene.id || (item.name === scene.name && item.time === scene.time));
                if (index >= 0) merged[index] = { ...merged[index], ...scene };
                else merged.push(scene);
            });
            this.storyBible.save(projectName, 'timeline', merged);
        }
        const plot = this.storyBible.load(projectName, 'plot') || {};
        this.storyBible.save(projectName, 'plot', { ...plot, ...planner.story, updatedAt: new Date().toISOString() });

        const dataDir = path.join(this.projectDir(name), 'data');
        fs.mkdirSync(dataDir, { recursive: true });
        const snapshotChapter = Math.max(1, Number(planner.story.currentChapter || 1) - 1);
        const protagonist = planner.characters.find(item => /主角|protagonist/i.test(`${item.role} ${item.identity}`)) || planner.characters[0] || {};
        const characterSnapshot = {
            schemaVersion: 2,
            chapter_index: snapshotChapter,
            protagonist,
            supporting_characters: planner.characters.filter(item => item !== protagonist),
            all_characters: planner.characters,
            relationships: planner.relationships,
            inventory: planner.items,
            factions: planner.factions,
            current_plot_summary: planner.story.progress,
            updatedAt: new Date().toISOString()
        };
        fs.writeFileSync(path.join(dataDir, `chapter_${String(snapshotChapter).padStart(3, '0')}_state.json`), JSON.stringify(characterSnapshot, null, 2), 'utf8');
        const worldSnapshot = {
            schemaVersion: 2,
            current_chapter: snapshotChapter,
            current_time: planner.story.currentTime,
            world_changes: planner.story.worldChanges,
            locations: planner.locations,
            scenes: planner.scenes,
            factions: planner.factions,
            items: planner.items,
            updatedAt: new Date().toISOString()
        };
        // 同一章的连续编辑覆盖同一份快照，避免自动保存不断制造无意义版本。
        fs.writeFileSync(path.join(dataDir, `world_bible_${String(snapshotChapter).padStart(2, '0')}.json`), JSON.stringify(worldSnapshot, null, 2), 'utf8');

        const line = (label, value) => value ? `- **${label}**：${value}` : '';
        const characterMarkdown = planner.characters.map((item, index) => `## ${index + 1}. ${item.name || '未命名人物'}\n${[
            line('定位/身份', [item.role, item.identity].filter(Boolean).join(' / ')), line('性格', item.personality), line('外貌', item.appearance), line('服饰', item.clothing),
            line('能力/实力', [item.abilities, item.powerLevel].filter(Boolean).join(' / ')), line('物品', item.items), line('位置', item.location), line('目标', item.goal),
            line('情绪', item.emotion), line('关系', item.relationships), line('当前状态', item.currentState), line('最新变化', item.chapterChange), line('变化历史', item.changeHistory)
        ].filter(Boolean).join('\n')}`).join('\n\n');
        const worldMarkdown = `# 世界观动态档案\n\n## 地点\n${planner.locations.map(item => `- **${item.name || '未命名地点'}**：${[item.type, item.environment, item.rules, item.currentState, item.lastChange].filter(Boolean).join('｜')}`).join('\n') || '暂无'}\n\n## 势力\n${planner.factions.map(item => `- **${item.name || '未命名势力'}**：${[item.goal, item.territory, item.currentState, item.change].filter(Boolean).join('｜')}`).join('\n') || '暂无'}\n\n## 世界最新变化\n${planner.story.worldChanges || '暂无'}`;
        const timelineMarkdown = `# 写作进化时间线\n\n${planner.scenes.map(item => `- 第${item.chapter || '?'}章｜${item.time || '时间未定'}｜${item.location || '地点未定'}｜${item.eventProgress || item.result || item.name || ''}`).join('\n') || '暂无'}`;
        const factionMarkdown = `# 势力关系\n\n${planner.factions.map(item => `- **${item.name || '未命名势力'}**｜领导者：${item.leader || '未定'}｜成员：${item.members || '未定'}｜目标：${item.goal || '未定'}｜关系：${item.relationships || '未定'}｜现状：${item.currentState || '未定'}`).join('\n') || '暂无'}`;
        this.ipManager.saveAsset(name, 'characters', characterMarkdown || '# 人物档案\n\n暂无');
        this.ipManager.saveAsset(name, 'world-archive', worldMarkdown);
        this.ipManager.saveAsset(name, 'timeline', timelineMarkdown);
        this.ipManager.saveAsset(name, 'factions', factionMarkdown);
        this.contextCache.delete(name);
    }

    syncForeshadowsToStoryBible(projectName) {
        const data = this.foreshadowTracker.load(projectName);
        if (data.foreshadowings.length) this.storyBible.save(projectName, 'foreshadowing', data.foreshadowings);
        this.contextCache.delete(this.safeProject(projectName));
    }

    invalidate(projectName) {
        this.contextCache.delete(this.safeProject(projectName));
    }
}

module.exports = ProjectContextManager;
