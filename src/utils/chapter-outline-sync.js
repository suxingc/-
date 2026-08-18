const fs = require('fs');
const path = require('path');
const LLMManager = require('./llm-manager');
const {
    extractChapterTitle,
    buildOutlineFilename,
    findOutlineFile,
    findChapterFile,
    chapterFilenameTitle,
    outlineContent
} = require('./chapter-file-manager');

function chinaTime() {
    return new Date().toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    }).replace(/\//g, '-');
}

function safeTimestamp() {
    return new Date().toISOString().replace(/[:.]/g, '-');
}

function cleanModelText(value) {
    return String(value || '')
        .replace(/^```(?:markdown|text)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
}

class ChapterOutlineSync {
    constructor(options = {}) {
        this.llmManager = options.llmManager || new LLMManager();
        this.baseDir = options.baseDir || path.join(process.cwd(), 'userdata', 'projects');
    }

    getProjectDir(projectName) {
        return path.join(this.baseDir, projectName);
    }

    async sync(projectName, chapterIndex, chapterContent) {
        const content = String(chapterContent || '').trim();
        if (!projectName) throw new Error('未选择小说项目。');
        if (!Number.isInteger(Number(chapterIndex)) || Number(chapterIndex) < 1) throw new Error('章节号无效。');
        if (!content) throw new Error('章节正文为空，不能同步大纲。');

        const index = Number(chapterIndex);
        const outlinesDir = path.join(this.getProjectDir(projectName), 'storylines');
        fs.mkdirSync(outlinesDir, { recursive: true });

        const existing = findOutlineFile(outlinesDir, index);
        let existingData = null;
        if (existing) {
            try {
                existingData = JSON.parse(fs.readFileSync(existing.fullPath, 'utf8'));
            } catch (_) {
                existingData = null;
            }
        }
        const chapterEntry = findChapterFile(path.join(this.getProjectDir(projectName), 'chapters'), index);
        const filenameTitle = chapterFilenameTitle(chapterEntry?.file, '未命名');
        const outlineHeadingTitle = extractChapterTitle(outlineContent(existingData), index, filenameTitle);
        const savedTitle = existingData?.chapterTitle && existingData.chapterTitle !== '未命名'
            ? existingData.chapterTitle
            : outlineHeadingTitle;
        const chapterTitle = extractChapterTitle(content, index, savedTitle);
        const response = await this.llmManager.callLLM([
            {
                role: 'system',
                content: '你是长篇小说的事实大纲整理员。只能读取修改后的正文，不会收到旧大纲。正文是唯一事实来源。不得补写正文中没有发生的剧情，不得续写正文，不得根据常见套路猜测结局，不得把未来计划写成已发生事实。正文若停在半途中，大纲也必须如实停在同一处。直接输出新的中文章节大纲，不要解释，不要代码块。大纲包含：主要情节、推进与结果、人物与物品变化、设定推进、已有伏笔状态、本章收束。正文没有冲突或伏笔时必须明确写“无”，不得自行补造。'
            },
            {
                role: 'user',
                content: `【项目】${projectName}\n【章节】第${index}章 ${chapterTitle}\n\n【修改后正文，唯一事实依据】\n${content.slice(0, 60000)}\n\n请据此重写第${index}章大纲。每项只写正文已经确认的内容，并明确记录获得、失去、受伤、关系、地点、能力限制及正文确实出现的伏笔。绝不能写入正文中没有出现的人物、对话、交易、觉醒、冲突、悬念或结局。`
            }
        ], { temperature: 0.15, maxTokens: 3200 });

        let outlineText = cleanModelText(response);
        if (!outlineText || outlineText.length < 80) {
            throw new Error('AI 返回的大纲内容过短，已保留原大纲。');
        }
        if (!new RegExp(`^【?第\\s*${index}\\s*章】?`).test(outlineText)) {
            outlineText = `【第${index}章】${chapterTitle}\n\n${outlineText}`;
        }

        let backupPath = '';
        if (existing && fs.existsSync(existing.fullPath)) {
            const backupDir = path.join(outlinesDir, 'backups');
            fs.mkdirSync(backupDir, { recursive: true });
            backupPath = path.join(backupDir, `${path.parse(existing.file).name}_${safeTimestamp()}.json`);
            fs.copyFileSync(existing.fullPath, backupPath);
        }

        const filename = buildOutlineFilename(index, `第${index}章 ${chapterTitle}`);
        const targetPath = path.join(outlinesDir, filename);
        const data = {
            chapter: index,
            chapterTitle,
            // 正文已被人工修改，原先用于生成正文的剧情预览也随之失效。
            plotSummary: null,
            content: outlineText,
            createdAt: existingData?.createdAt || existingData?.updatedAt || chinaTime(),
            updatedAt: chinaTime(),
            syncSource: 'manual-chapter-edit'
        };

        fs.writeFileSync(targetPath, JSON.stringify(data, null, 2), 'utf8');
        if (existing && existing.fullPath !== targetPath && fs.existsSync(existing.fullPath)) {
            fs.unlinkSync(existing.fullPath);
        }

        return {
            chapterIndex: index,
            chapterTitle,
            filename,
            fullPath: targetPath,
            backupPath,
            content: outlineText
        };
    }
}

module.exports = ChapterOutlineSync;
