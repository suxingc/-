// 审核反馈学习：保存原文/人工稿对照、断点草稿和作者确认的项目写作 Skill。
const fs = require('fs');
const path = require('path');

class ReviewPromptLearning {
    constructor(projectsRoot) {
        this.projectsRoot = projectsRoot || path.join(process.cwd(), 'userdata', 'projects');
    }

    file(project) {
        return path.join(this.projectsRoot, project, 'configs', 'review-prompt-learning.json');
    }

    draftFile(project, chapter) {
        return path.join(this.projectsRoot, project, 'configs', 'review-human-drafts', `chapter-${Number(chapter) || 1}.txt`);
    }

    load(project) {
        try {
            const data = JSON.parse(fs.readFileSync(this.file(project), 'utf8'));
            return {
                schemaVersion: 2,
                activeRules: '',
                comparisons: [],
                skillVersions: [],
                ...data,
                comparisons: Array.isArray(data.comparisons) ? data.comparisons : [],
                skillVersions: Array.isArray(data.skillVersions) ? data.skillVersions : []
            };
        } catch (_) {
            return { schemaVersion: 2, activeRules: '', comparisons: [], skillVersions: [] };
        }
    }

    save(project, data) {
        const file = this.file(project);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ ...data, schemaVersion: 2, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
        return true;
    }

    saveHumanDraft(project, chapter, text) {
        const file = this.draftFile(project, chapter);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, String(text || ''), 'utf8');
        return file;
    }

    loadHumanDraft(project, chapter) {
        try { return fs.readFileSync(this.draftFile(project, chapter), 'utf8'); } catch (_) { return ''; }
    }

    saveComparison(project, chapter, comparison) {
        const data = this.load(project);
        const entry = {
            chapter: Number(chapter),
            original: String(comparison.original || ''),
            revised: String(comparison.revised || ''),
            rules: String(comparison.rules || '').trim(),
            comparedAt: new Date().toISOString()
        };
        const index = data.comparisons.findIndex(item => item.chapter === entry.chapter);
        if (index >= 0) data.comparisons[index] = entry; else data.comparisons.push(entry);
        this.save(project, data);
        return entry;
    }

    applyRules(project, rules, chapter) {
        const data = this.load(project);
        const nextRules = String(rules || '').trim();
        data.activeRules = nextRules;
        data.appliedFromChapter = Number(chapter) || 0;
        data.appliedAt = new Date().toISOString();
        data.skillVersions.push({ chapter: data.appliedFromChapter, rules: nextRules, appliedAt: data.appliedAt });
        return this.save(project, data);
    }

    contextForPrompt(project) {
        const rules = this.load(project).activeRules.trim();
        if (!rules) return '';
        return `【审核反哺的项目写作规则｜项目专属 Skill｜子剧情、章节大纲与正文都必须执行】\n${rules}\n约束：只学习作者的表达方法、节奏、对话、心理和叙事技巧；不允许复制原章节的具体人名、地点、句子或事件。素材提示词只提供剧情技法，若与本 Skill 冲突，以本 Skill 为准。`;
    }
}

module.exports = ReviewPromptLearning;
