const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildStructuredPrompt, inferPromptType } = require('./workflow-normalizer');

class WritingPromptLibrary {
    constructor(root = path.join(process.cwd(), 'userdata', 'prompt-library')) {
        this.root = path.resolve(root);
        this.file = path.join(this.root, 'material-writing-prompts.json');
    }

    sourceKey(book, chapterFile, index) {
        return `${String(book || '').trim()}\u0000${String(chapterFile || '').trim()}\u0000${Number(index) || 0}`;
    }

    promptId(sourceKey) {
        return `material-${crypto.createHash('sha1').update(sourceKey).digest('hex').slice(0, 16)}`;
    }

    normalize(raw) {
        const prompts = Array.isArray(raw?.prompts) ? raw.prompts : [];
        return {
            schemaVersion: 1,
            prompts: prompts.map(item => ({
                id: String(item?.id || crypto.randomUUID()),
                sourceKey: String(item?.sourceKey || ''),
                sourceBook: String(item?.sourceBook || ''),
                sourceChapter: String(item?.sourceChapter || ''),
                stepIndex: Math.max(0, Number(item?.stepIndex) || 0),
                title: String(item?.title || '未命名写作提示词'),
                tags: Array.isArray(item?.tags) ? item.tags.map(value => String(value)).filter(Boolean).slice(0, 8) : [],
                promptType: inferPromptType(item),
                promptText: String(item?.promptText || ''),
                updatedAt: String(item?.updatedAt || new Date().toISOString())
            })).filter(item => item.promptText.trim()),
            updatedAt: String(raw?.updatedAt || new Date().toISOString())
        };
    }

    load() {
        try { return this.normalize(JSON.parse(fs.readFileSync(this.file, 'utf8'))); }
        catch (_) { return this.normalize({ prompts: [] }); }
    }

    save(data) {
        const normalized = this.normalize({ ...data, updatedAt: new Date().toISOString() });
        fs.mkdirSync(this.root, { recursive: true });
        const temporary = `${this.file}.${process.pid}.tmp`;
        fs.writeFileSync(temporary, JSON.stringify(normalized, null, 2), 'utf8');
        try { fs.renameSync(temporary, this.file); }
        catch (_) {
            try { fs.rmSync(this.file, { force: true }); } catch (_) { /* retry below */ }
            fs.renameSync(temporary, this.file);
        }
        return normalized;
    }

    upsertWorkflow(workflow) {
        const data = this.load();
        const keep = new Map(data.prompts.map(item => [item.sourceKey, item]));
        const now = new Date().toISOString();
        (workflow?.steps || []).forEach((step, index) => {
            const sourceKey = this.sourceKey(workflow.book, workflow.chapterFile, index);
            const existing = keep.get(sourceKey);
            keep.set(sourceKey, {
                id: existing?.id || this.promptId(sourceKey),
                sourceKey,
                sourceBook: String(workflow.book || ''),
                sourceChapter: String(workflow.chapterTitle || workflow.chapterFile || ''),
                stepIndex: index,
                title: String(step.promptTitle || step.title || `剧情提示词${index + 1}`),
                tags: Array.isArray(step.tags) ? step.tags : [],
                promptType: inferPromptType(step),
                promptText: String(step.promptText || buildStructuredPrompt(step, index)),
                updatedAt: now
            });
        });
        return this.save({ prompts: [...keep.values()] });
    }

    syncFromRewriteLibrary(rewriteRoot = path.join(process.cwd(), 'userdata', 'rewrite-library')) {
        const root = path.resolve(rewriteRoot);
        if (!fs.existsSync(root)) return { scanned: 0, imported: 0, total: this.list().length };
        const before = this.load();
        const known = new Set(before.prompts.map(item => item.sourceKey));
        let scanned = 0;
        let imported = 0;
        for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
            const file = path.join(root, entry.name, 'latest-writing-workflow.json');
            if (!fs.existsSync(file)) continue;
            try {
                const workflow = JSON.parse(fs.readFileSync(file, 'utf8'));
                workflow.book = String(workflow.book || entry.name);
                const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
                scanned += steps.length;
                steps.forEach((_, index) => {
                    if (!known.has(this.sourceKey(workflow.book, workflow.chapterFile, index))) imported += 1;
                });
                this.upsertWorkflow(workflow);
                steps.forEach((_, index) => known.add(this.sourceKey(workflow.book, workflow.chapterFile, index)));
            } catch (_) { /* 跳过损坏或尚未完成的素材分析文件 */ }
        }
        return { scanned, imported, total: this.list().length };
    }

    list() {
        return this.load().prompts.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    }

    listTypes() {
        const groups = new Map();
        this.list().forEach(prompt => {
            const type = String(prompt.promptType || prompt.tags?.[0] || '其他剧情').trim() || '其他剧情';
            if (!groups.has(type)) groups.set(type, []);
            groups.get(type).push(prompt);
        });
        return [...groups.entries()].map(([type, prompts]) => ({ type, count: prompts.length, prompts }));
    }
}

module.exports = WritingPromptLibrary;
