const fs = require('fs');
const path = require('path');

class OutlineDraftManager {
    constructor(baseDir = path.join(process.cwd(), 'userdata', 'projects')) {
        this.baseDir = baseDir;
    }

    getDraftFile(projectName, chapterIndex) {
        const safeChapter = Math.max(1, Number(chapterIndex) || 1);
        return path.join(
            this.baseDir,
            projectName,
            'configs',
            'outline-drafts',
            `第${safeChapter}章剧情草稿.json`
        );
    }

    save(projectName, chapterIndex, draft = {}) {
        if (!projectName) return null;

        const filePath = this.getDraftFile(projectName, chapterIndex);
        const dir = path.dirname(filePath);
        fs.mkdirSync(dir, { recursive: true });

        const payload = {
            chapterIndex: Math.max(1, Number(chapterIndex) || 1),
            chapterTitle: String(draft.chapterTitle || ''),
            authorDraft: String(draft.authorDraft || ''),
            nextChapterTitle: String(draft.nextChapterTitle || ''),
            nextChapterPlan: String(draft.nextChapterPlan || ''),
            plotSummary: String(draft.plotSummary || ''),
            plotPreviewContext: String(draft.plotPreviewContext || ''),
            confirmedPlotContext: String(draft.confirmedPlotContext || ''),
            confirmedPlotText: String(draft.confirmedPlotText || ''),
            updatedAt: new Date().toISOString()
        };

        const temporaryPath = `${filePath}.tmp`;
        fs.writeFileSync(temporaryPath, JSON.stringify(payload, null, 2), 'utf8');
        fs.renameSync(temporaryPath, filePath);
        return filePath;
    }

    load(projectName, chapterIndex) {
        if (!projectName) return null;
        const filePath = this.getDraftFile(projectName, chapterIndex);
        if (!fs.existsSync(filePath)) return null;

        try {
            return JSON.parse(fs.readFileSync(filePath, 'utf8'));
        } catch (error) {
            console.warn('[章节草稿] 读取失败:', error.message);
            return null;
        }
    }

    remove(projectName, chapterIndex) {
        if (!projectName) return;
        const filePath = this.getDraftFile(projectName, chapterIndex);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
}

module.exports = OutlineDraftManager;
