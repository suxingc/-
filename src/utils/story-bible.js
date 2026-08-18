// 故事圣经模块：全书统一事实档案（人物/关系/世界/时间线/伏笔/剧情进度）
// 存放位置：projects/<项目>/story-bible/*.json
const fs = require('fs');
const path = require('path');

const BIBLE_FILES = {
    characters: 'characters.json',      // 人物档案
    relations: 'relations.json',        // 人物关系
    world: 'world.json',                // 世界规则与势力
    timeline: 'timeline.json',          // 时间线
    foreshadowing: 'foreshadowing.json',// 伏笔管理
    plot: 'plot.json'                   // 剧情进度与故事线
};

class StoryBible {
    constructor(projectsRoot) {
        this.root = projectsRoot || path.join(process.cwd(), 'userdata', 'projects');
    }

    bibleDir(projectName) {
        return path.join(this.root, String(projectName || '').trim(), 'story-bible');
    }

    filePath(projectName, name) {
        const file = BIBLE_FILES[name];
        if (!file) throw new Error(`未知圣经类型: ${name}`);
        return path.join(this.bibleDir(projectName), file);
    }

    load(projectName, name) {
        const file = this.filePath(projectName, name);
        if (!fs.existsSync(file)) return null;
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
    }

    save(projectName, name, data) {
        try {
            fs.mkdirSync(this.bibleDir(projectName), { recursive: true });
            fs.writeFileSync(this.filePath(projectName, name), JSON.stringify(data, null, 2), 'utf8');
            return true;
        } catch (error) {
            console.error(`[故事圣经] ${name} 保存失败:`, error.message);
            return false;
        }
    }

    // 人物档案
    loadCharacters(projectName) { return this.load(projectName, 'characters') || []; }
    upsertCharacter(projectName, character) {
        const list = this.loadCharacters(projectName);
        const index = list.findIndex(c => c.name === character.name);
        const entry = { ...character, updatedAt: new Date().toISOString() };
        if (index >= 0) list[index] = { ...list[index], ...entry };
        else list.push({ ...entry, createdAt: new Date().toISOString() });
        this.save(projectName, 'characters', list);
        return true;
    }

    // 伏笔管理
    loadForeshadowing(projectName) { return this.load(projectName, 'foreshadowing') || []; }
    addForeshadowing(projectName, item) {
        const list = this.loadForeshadowing(projectName);
        list.push({ id: `fs_${Date.now()}`, status: '埋设', ...item, createdAt: new Date().toISOString() });
        this.save(projectName, 'foreshadowing', list);
        return true;
    }
    updateForeshadowing(projectName, id, patch) {
        const list = this.loadForeshadowing(projectName);
        const index = list.findIndex(f => f.id === id);
        if (index < 0) return false;
        list[index] = { ...list[index], ...patch, updatedAt: new Date().toISOString() };
        this.save(projectName, 'foreshadowing', list);
        return true;
    }

    // 时间线
    loadTimeline(projectName) { return this.load(projectName, 'timeline') || []; }
    addTimelineEvent(projectName, event) {
        const list = this.loadTimeline(projectName);
        list.push({ id: `tl_${Date.now()}`, ...event, createdAt: new Date().toISOString() });
        list.sort((a, b) => String(a.time || '').localeCompare(String(b.time || ''), 'zh-CN'));
        this.save(projectName, 'timeline', list);
        return true;
    }

    /** 汇总为提示词上下文（生成前注入） */
    contextForPrompt(projectName) {
        const parts = [];
        const chars = this.loadCharacters(projectName);
        if (chars.length) parts.push(`【故事圣经·人物】\n${chars.map(c => `${c.name}: ${c.identity || ''} | 状态:${c.status || ''} | 位置:${c.location || ''}`).join('\n')}`);
        const relations = this.load(projectName, 'relations');
        if (relations?.text || relations?.continuityText) parts.push(`【故事圣经·人物关系】\n${[relations.text, relations.continuityText].filter(Boolean).join('\n')}`);
        const fsList = this.loadForeshadowing(projectName).filter(f => f.status !== '已回收');
        if (fsList.length) parts.push(`【故事圣经·未回收伏笔】\n${fsList.map(f => `${f.name || f.content || ''}（埋设于${f.chapter || '?'}章）`).join('\n')}`);
        const tl = this.loadTimeline(projectName);
        if (tl.length) parts.push(`【故事圣经·时间线】\n${tl.map(t => `${t.time || ''} ${t.location || ''} ${t.event || ''}`).join('\n')}`);
        return parts.join('\n\n');
    }
}

module.exports = { StoryBible, BIBLE_FILES };
