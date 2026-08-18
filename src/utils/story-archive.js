// 故事档案读写模块
// 职责：章节设定、人物关系、人物剧情、故事线、故事走向档案的持久化读写。
// 档案存放在项目 configs/ 下：
//   chapter-settings.json    章节设定（每章：时间/地点/人物/核心事件/关联）
//   character-relations.json 人物关系
//   character-plots.json     人物剧情与状态
//   storyline.json           故事线（主线/支线/伏笔/事件链）
//   story-direction.json     故事走向（短期/中期规划）
const fs = require('fs');
const path = require('path');

const ARCHIVE_FILES = {
    settings: 'chapter-settings.json',
    relations: 'character-relations.json',
    characterPlots: 'character-plots.json',
    storyline: 'storyline.json',
    direction: 'story-direction.json'
};

const ARCHIVE_NAMES = Object.keys(ARCHIVE_FILES);

class StoryArchive {
    constructor(baseDir) {
        this.baseDir = baseDir || path.join(process.cwd(), 'userdata', 'projects');
    }

    projectConfigDir(projectName) {
        return path.join(this.baseDir, projectName, 'configs');
    }

    archiveFile(projectName, name) {
        const file = ARCHIVE_FILES[name];
        if (!file) throw new Error(`未知档案类型: ${name}`);
        return path.join(this.projectConfigDir(projectName), file);
    }

    /** 读取整个档案；不存在返回 null。 */
    load(projectName, name) {
        const filePath = this.archiveFile(projectName, name);
        if (!fs.existsSync(filePath)) return null;
        try {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        } catch (error) {
            console.warn(`[故事档案] ${name} 解析失败:`, error.message);
            return null;
        }
    }

    /** 整体保存档案（覆盖）。返回是否成功。 */
    save(projectName, name, data) {
        try {
            const dir = this.projectConfigDir(projectName);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(this.archiveFile(projectName, name), JSON.stringify(data, null, 2), 'utf8');
            return true;
        } catch (error) {
            console.error(`[故事档案] ${name} 保存失败:`, error.message);
            return false;
        }
    }

    /** 保存/合并某一章的章节设定。 */
    saveChapterSettings(projectName, chapterIndex, entry) {
        const current = this.load(projectName, 'settings') || { chapters: {}, meta: { updatedAt: new Date().toISOString() } };
        current.chapters = current.chapters || {};
        current.chapters[String(chapterIndex)] = {
            ...(current.chapters[String(chapterIndex)] || {}),
            ...entry,
            chapter: Number(chapterIndex),
            updatedAt: new Date().toISOString()
        };
        return this.save(projectName, 'settings', current);
    }

    /**
     * 按章节追加长期档案。同一章重新分析时只替换该章，其他章节不会丢失。
     * 同时生成 text 字段，兼容既有大纲与正文生成流程。
     */
    saveChapterArchive(projectName, name, chapterIndex, text) {
        if (!['relations', 'characterPlots', 'storyline', 'direction'].includes(name)) {
            throw new Error(`不支持按章节追加的档案类型: ${name}`);
        }
        const current = this.load(projectName, name) || { chapters: {} };
        current.chapters = current.chapters || {};
        current.chapters[String(chapterIndex)] = String(text || '').trim();
        current.text = Object.entries(current.chapters)
            .sort((a, b) => Number(a[0]) - Number(b[0]))
            .filter(([, value]) => String(value || '').trim())
            .map(([index, value]) => `【第${index}章】\n${String(value).trim()}`)
            .join('\n\n');
        current.updatedAt = new Date().toISOString();
        return this.save(projectName, name, current);
    }

    /** 读取某一章的章节设定，没有返回 null。 */
    loadChapterSettings(projectName, chapterIndex) {
        const all = this.load(projectName, 'settings');
        return all?.chapters?.[String(chapterIndex)] || null;
    }

    /** 读取全部档案，用于生成流程注入提示词。返回可拼接文本。 */
    loadAllForPrompt(projectName) {
        const parts = [];
        const relations = this.load(projectName, 'relations');
        if (relations?.text) parts.push(`【人物关系档案】\n${relations.text}`);

        const characterPlots = this.load(projectName, 'characterPlots');
        if (characterPlots?.text) parts.push(`【人物剧情与状态档案】\n${characterPlots.text}`);

        const storyline = this.load(projectName, 'storyline');
        if (storyline?.text) parts.push(`【故事线档案】\n${storyline.text}`);

        const direction = this.load(projectName, 'direction');
        if (direction?.text) parts.push(`【故事走向档案】\n${direction.text}`);

        const settings = this.load(projectName, 'settings');
        if (settings?.chapters) {
            const lines = Object.entries(settings.chapters)
                .sort((a, b) => Number(a[0]) - Number(b[0]))
                .map(([index, entry]) => `第${index}章: ${entry.time || '时间未定'} | ${entry.location || '地点未定'} | 人物:${(entry.characters || []).join('、') || '未定'} | ${entry.summary || ''}`);
            if (lines.length) parts.push(`【章节设定档案】\n${lines.join('\n')}`);
        }

        return parts.join('\n\n');
    }
}

module.exports = StoryArchive;
module.exports.ARCHIVE_FILES = ARCHIVE_FILES;
module.exports.ARCHIVE_NAMES = ARCHIVE_NAMES;
