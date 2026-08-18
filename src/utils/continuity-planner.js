const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class ContinuityPlanner {
    constructor(projectsRoot) {
        this.projectsRoot = path.resolve(projectsRoot || path.join(process.cwd(), 'userdata', 'projects'));
    }

    safeProject(project) {
        const name = String(project || '').trim();
        if (!name || name !== path.basename(name) || /[\\/:*?"<>|]/.test(name)) throw new Error('项目名称不合法');
        return name;
    }

    file(project) {
        return path.join(this.projectsRoot, this.safeProject(project), 'configs', 'continuity-planner.json');
    }

    createDefault(project) {
        return {
            schemaVersion: 2,
            project: this.safeProject(project),
            characters: [],
            locations: [],
            scenes: [],
            relationships: [],
            items: [],
            factions: [],
            story: {
                currentChapter: 1,
                currentTime: '',
                progress: '',
                completedEvents: '',
                openThreads: '',
                nextGoals: '',
                emotionalLines: '',
                itemContinuity: '',
                clothingContinuity: '',
                worldChanges: '',
                notes: ''
            },
            updatedAt: new Date().toISOString()
        };
    }

    normalize(data, project) {
        const base = this.createDefault(project);
        const normalizeList = (items, fields) => Array.isArray(items) ? items.map(item => {
            const result = { id: String(item?.id || crypto.randomUUID()) };
            fields.forEach(field => { result[field] = String(item?.[field] || ''); });
            return result;
        }) : [];
        return {
            ...base,
            ...data,
            project: this.safeProject(project),
            schemaVersion: 2,
            characters: normalizeList(data?.characters, ['name', 'role', 'identity', 'gender', 'age', 'personality', 'appearance', 'clothing', 'items', 'abilities', 'powerLevel', 'health', 'affiliation', 'location', 'goal', 'emotion', 'relationships', 'knownFacts', 'currentState', 'firstAppearance', 'lastAppearance', 'chapterChange', 'changeHistory']),
            locations: normalizeList(data?.locations, ['name', 'type', 'environment', 'rules', 'coordinates', 'relatedFactions', 'currentState', 'firstAppearance', 'lastChange']),
            scenes: normalizeList(data?.scenes, ['name', 'time', 'location', 'participants', 'atmosphere', 'eventProgress', 'result', 'chapter']),
            relationships: normalizeList(data?.relationships, ['from', 'to', 'type', 'status', 'secret', 'change', 'chapter']),
            items: normalizeList(data?.items, ['name', 'owner', 'location', 'status', 'ability', 'origin', 'importance', 'change', 'chapter']),
            factions: normalizeList(data?.factions, ['name', 'leader', 'members', 'goal', 'territory', 'resources', 'relationships', 'currentState', 'change', 'chapter']),
            story: { ...base.story, ...(data?.story || {}) },
            updatedAt: String(data?.updatedAt || base.updatedAt)
        };
    }

    load(project) {
        const file = this.file(project);
        try {
            return this.normalize(JSON.parse(fs.readFileSync(file, 'utf8')), project);
        } catch (error) {
            if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
            return this.createDefault(project);
        }
    }

    save(project, data) {
        const normalized = this.normalize({ ...data, updatedAt: new Date().toISOString() }, project);
        const file = this.file(project);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(temp, JSON.stringify(normalized, null, 2), 'utf8');
        fs.renameSync(temp, file);
        return normalized;
    }

    syncFromChapterArchives(project) {
        const name = this.safeProject(project);
        const configDir = path.join(this.projectsRoot, name, 'configs');
        const read = fileName => {
            try { return JSON.parse(fs.readFileSync(path.join(configDir, fileName), 'utf8')); }
            catch (_) { return null; }
        };
        const settings = read('chapter-settings.json');
        const relations = read('character-relations.json');
        const storylines = read('storyline.json');
        const chapters = settings?.chapters && typeof settings.chapters === 'object' ? settings.chapters : {};
        const chapterEntries = Object.entries(chapters).sort((a, b) => Number(a[0]) - Number(b[0]));
        if (!chapterEntries.length) return this.load(name);

        const data = this.load(name);
        const addUnique = (list, key, item) => {
            const value = String(item[key] || '').trim();
            if (!value || list.some(entry => String(entry[key] || '').trim() === value)) return;
            list.push({ id: crypto.randomUUID(), ...item });
        };
        chapterEntries.forEach(([chapterKey, entry = {}]) => {
            const chapter = Math.max(1, Number(chapterKey) || Number(entry.chapter) || 1);
            const characters = Array.isArray(entry.characters) ? entry.characters : String(entry.characters || '').split(/[、,，]/);
            characters.map(item => String(item || '').trim()).filter(Boolean).forEach(character => addUnique(data.characters, 'name', {
                name: character, role: '出场人物', currentState: '已在正文中出场', firstAppearance: String(chapter), lastAppearance: String(chapter)
            }));
            const location = String(entry.location || '').trim();
            if (location) addUnique(data.locations, 'name', { name: location, type: '章节地点', currentState: String(entry.summary || ''), firstAppearance: String(chapter), lastChange: String(chapter) });
            addUnique(data.scenes, 'name', {
                name: `第${chapter}章场景`, time: String(entry.time || ''), location,
                participants: characters.filter(Boolean).join('、'), eventProgress: String(entry.summary || ''), chapter: String(chapter)
            });
        });
        const relationChapters = relations?.chapters && typeof relations.chapters === 'object' ? relations.chapters : {};
        Object.entries(relationChapters).forEach(([chapter, relation]) => {
            const text = String(relation || '').trim();
            if (!text || data.relationships.some(item => item.chapter === String(chapter) && item.change === text)) return;
            const names = data.characters.map(item => item.name).filter(nameValue => text.includes(nameValue));
            data.relationships.push({ id: crypto.randomUUID(), from: names[0] || '本章人物', to: names[1] || '其他人物', type: '章节关系变化', status: text, change: text, chapter: String(chapter) });
        });
        const latestChapter = Number(chapterEntries[chapterEntries.length - 1][0]) || 1;
        const latestLine = String(storylines?.chapters?.[String(latestChapter)] || chapterEntries[chapterEntries.length - 1][1]?.summary || '').trim();
        data.story.currentChapter = Math.max(Number(data.story.currentChapter) || 1, latestChapter + 1);
        if (latestLine) data.story.progress = latestLine;
        data.story.completedEvents = Object.values(storylines?.chapters || {}).map(value => String(value || '').trim()).filter(Boolean).join('\n');
        return this.save(name, data);
    }

    buildPromptContext(project) {
        const data = this.load(project);
        const parts = [];
        if (data.characters.length) {
            parts.push(`【人物一致性档案｜不得无理由改变】\n${data.characters.map((c, index) => [
                `${index + 1}. ${c.name || '未命名人物'}（${c.role || '定位未定'}｜${c.identity || '身份未定'}｜${c.gender || '性别未定'}${c.age ? `｜${c.age}` : ''}）`,
                `性格：${c.personality || '未设定'}；阵营/势力：${c.affiliation || '未设定'}`,
                `外貌：${c.appearance || '未设定'}；服饰：${c.clothing || '未设定'}`,
                `物品：${c.items || '无记录'}；能力：${c.abilities || '无记录'}；实力：${c.powerLevel || '未设定'}；健康：${c.health || '未设定'}`,
                `位置：${c.location || '未设定'}；目标：${c.goal || '未设定'}；情绪：${c.emotion || '未设定'}`,
                `关系：${c.relationships || '未设定'}；已知信息：${c.knownFacts || '未设定'}；当前状态：${c.currentState || '未设定'}；最新变化：${c.chapterChange || '无记录'}；变化历史：${c.changeHistory || '无记录'}`
            ].join('\n')).join('\n\n')}`);
        }
        if (data.locations.length) {
            parts.push(`【地点档案】\n${data.locations.map((l, index) => `${index + 1}. ${l.name || '未命名地点'}（${l.type || '类型未定'}）｜环境：${l.environment || '未设定'}｜规则：${l.rules || '未设定'}｜当前状态：${l.currentState || '未设定'}`).join('\n')}`);
        }
        if (data.scenes.length) {
            parts.push(`【场景进度】\n${data.scenes.map((s, index) => `${index + 1}. ${s.name || '未命名场景'}｜时间：${s.time || '未设定'}｜地点：${s.location || '未设定'}｜人物：${s.participants || '未设定'}｜氛围：${s.atmosphere || '未设定'}｜进展：${s.eventProgress || '未设定'}`).join('\n')}`);
        }
        if (data.relationships.length) parts.push(`【人物关系动态】\n${data.relationships.map((r, index) => `${index + 1}. ${r.from || '未知'} → ${r.to || '未知'}｜${r.type || '关系未定'}｜状态：${r.status || '未设定'}｜秘密：${r.secret || '无记录'}｜变化：${r.change || '无记录'}｜章节：${r.chapter || '未记录'}`).join('\n')}`);
        if (data.items.length) parts.push(`【物品连续性档案】\n${data.items.map((item, index) => `${index + 1}. ${item.name || '未命名物品'}｜持有人：${item.owner || '无'}｜位置：${item.location || '未知'}｜状态：${item.status || '未设定'}｜能力：${item.ability || '无记录'}｜变化：${item.change || '无记录'}`).join('\n')}`);
        if (data.factions.length) parts.push(`【势力动态】\n${data.factions.map((f, index) => `${index + 1}. ${f.name || '未命名势力'}｜领导者：${f.leader || '未设定'}｜目标：${f.goal || '未设定'}｜地盘：${f.territory || '未设定'}｜关系：${f.relationships || '未设定'}｜现状：${f.currentState || '未设定'}`).join('\n')}`);
        const story = data.story;
        const storyLines = [
            ['当前时间', story.currentTime], ['故事最新进度', story.progress], ['已完成事件', story.completedEvents],
            ['未解决线索/伏笔', story.openThreads], ['下一步目标', story.nextGoals], ['感情线', story.emotionalLines],
            ['物品连续性', story.itemContinuity], ['服饰连续性', story.clothingContinuity], ['世界/环境变化', story.worldChanges], ['其他禁改说明', story.notes]
        ].filter(([, value]) => String(value || '').trim());
        if (storyLines.length) parts.push(`【故事连续性总账】\n${storyLines.map(([label, value]) => `${label}：${value}`).join('\n')}`);
        return parts.join('\n\n');
    }

    summary(project) {
        const data = this.load(project);
        return { characters: data.characters.length, locations: data.locations.length, scenes: data.scenes.length, relationships: data.relationships.length, items: data.items.length, factions: data.factions.length, currentChapter: data.story.currentChapter, updatedAt: data.updatedAt };
    }
}

module.exports = ContinuityPlanner;
