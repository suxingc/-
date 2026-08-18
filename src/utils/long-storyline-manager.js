// 长篇故事线总控：在既有逐章故事线和伏笔档案之上，生成每十章一个阶段的可编辑视图。
// 逐章事实仍以 StoryArchive 为唯一来源，本文件只保存阶段目标、阶段摘要与全书终局。
const fs = require('fs');
const path = require('path');
const StoryArchive = require('./story-archive');
const ForeshadowTracker = require('./foreshadow-tracker');
const { chapterNumber } = require('./chapter-file-manager');

const FILE_NAME = 'long-storyline.json';
// 一章就是一条故事线。旧版本按十章分段，导致摘要过长且不利于逐章衔接。
const ARC_SIZE = 1;

class LongStorylineManager {
    constructor(projectsRoot) {
        this.projectsRoot = projectsRoot || path.join(process.cwd(), 'userdata', 'projects');
        this.archive = new StoryArchive(this.projectsRoot);
        this.foreshadowTracker = new ForeshadowTracker(this.projectsRoot);
    }

    file(projectName) { return path.join(this.projectsRoot, projectName, 'configs', FILE_NAME); }

    load(projectName) {
        try {
            const file = this.file(projectName);
            if (!fs.existsSync(file)) return { schemaVersion: 2, arcSize: ARC_SIZE, endingGoal: '', arcs: {} };
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            return { schemaVersion: 2, endingGoal: '', arcs: {}, ...data, schemaVersion: 2, arcSize: ARC_SIZE, arcs: data.arcs || {} };
        } catch (_) {
            return { schemaVersion: 2, arcSize: ARC_SIZE, endingGoal: '', arcs: {} };
        }
    }

    save(projectName, data) {
        const file = this.file(projectName);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ ...data, schemaVersion: 2, arcSize: ARC_SIZE, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
        return true;
    }

    chapterRows(projectName) {
        const storyline = this.archive.load(projectName, 'storyline')?.chapters || {};
        const settings = this.archive.load(projectName, 'settings')?.chapters || {};
        const rows = new Map(Object.entries(storyline)
            .map(([index, text]) => ({
                chapter: Number(index),
                title: String(settings[index]?.title || settings[index]?.chapterTitle || `第${index}章`),
                text: String(text || '').trim(),
                time: String(settings[index]?.time || ''),
                location: String(settings[index]?.location || ''),
                characters: Array.isArray(settings[index]?.characters) ? settings[index].characters : []
            }))
            .filter(item => item.chapter > 0 && item.text)
            .map(item => [item.chapter, item]));

        const projectDir = path.join(this.projectsRoot, projectName);
        const chapterDir = path.join(projectDir, 'chapters');
        const canvasDir = path.join(projectDir, 'chapter-canvases');
        let chapterFiles = [];
        let canvasFiles = [];
        try { chapterFiles = fs.readdirSync(chapterDir).filter(name => name.toLowerCase().endsWith('.txt')); } catch (_) { /* no completed chapters */ }
        try { canvasFiles = fs.readdirSync(canvasDir).filter(name => name.toLowerCase().endsWith('.json')); } catch (_) { /* no saved canvases */ }
        const indexes = [...new Set([...chapterFiles, ...canvasFiles].map(chapterNumber).filter(Boolean))];
        indexes.forEach(index => {
            if (rows.has(index)) return;
            const chapterFile = chapterFiles.find(name => chapterNumber(name) === index);
            const canvasFile = canvasFiles.find(name => chapterNumber(name) === index);
            let body = '';
            let canvas = null;
            try { if (chapterFile) body = fs.readFileSync(path.join(chapterDir, chapterFile), 'utf8').trim(); } catch (_) { /* keep recoverable data */ }
            try { if (canvasFile) canvas = JSON.parse(fs.readFileSync(path.join(canvasDir, canvasFile), 'utf8')); } catch (_) { /* keep chapter text */ }
            const modules = Array.isArray(canvas?.modules) ? canvas.modules.map((module, moduleIndex) => ({
                index: moduleIndex + 1,
                title: String(module?.title || `子剧情${moduleIndex + 1}`),
                type: String(module?.categoryName || module?.customTypeName || module?.type || '剧情'),
                text: String(module?.aiText || module?.authorText || '').trim(),
                status: String(module?.status || '')
            })).filter(module => module.text) : [];
            if (!body && !modules.length) return;
            const moduleStoryline = modules.map(module => `${module.index}. ${module.title}：${module.text}`).join('\n');
            rows.set(index, {
                chapter: index,
                title: String(canvas?.chapterTitle || `第${index}章`),
                text: moduleStoryline || body,
                body,
                modules,
                recovered: true,
                time: String(settings[index]?.time || ''),
                location: String(settings[index]?.location || ''),
                characters: Array.isArray(settings[index]?.characters) ? settings[index].characters : []
            });
        });
        return [...rows.values()].sort((a, b) => a.chapter - b.chapter);
    }

    snapshot(projectName) {
        const stored = this.load(projectName);
        const chapters = this.chapterRows(projectName);
        const groups = new Map();
        chapters.forEach(item => {
            const start = item.chapter;
            const key = String(item.chapter);
            if (!groups.has(key)) groups.set(key, { key, startChapter: start, endChapter: start, chapters: [] });
            groups.get(key).chapters.push(item);
        });
        const arcs = [...groups.values()].map(group => {
            const saved = stored.arcs[group.key] || {};
            const localSummary = String(group.chapters[0]?.text || '').trim();
            return { ...group, chapterCount: group.chapters.length, localSummary, summary: String(saved.summary || ''), goal: String(saved.goal || '') };
        });
        return { ...stored, chapters, arcs, foreshadowings: this.foreshadowTracker.load(projectName).foreshadowings };
    }

    rebuild(projectName) {
        const data = this.snapshot(projectName);
        const storedArcs = { ...(data.arcs.reduce((all, item) => {
            all[item.key] = { summary: item.summary, goal: item.goal, updatedAt: new Date().toISOString() };
            return all;
        }, {})) };
        this.save(projectName, { ...this.load(projectName), arcs: storedArcs });
        return data;
    }

    saveArc(projectName, key, patch) {
        const data = this.load(projectName);
        data.arcs[key] = { ...(data.arcs[key] || {}), ...patch, updatedAt: new Date().toISOString() };
        return this.save(projectName, data);
    }

    saveEndingGoal(projectName, endingGoal) {
        const data = this.load(projectName);
        data.endingGoal = String(endingGoal || '').trim();
        return this.save(projectName, data);
    }

    saveForeshadows(projectName, foreshadowings) {
        return this.foreshadowTracker.save(projectName, { foreshadowings });
    }

    buildPromptContext(projectName, currentChapter = 1) {
        const data = this.snapshot(projectName);
        if (!data.chapters.length && !data.endingGoal && !data.foreshadowings.length) return '';
        const chapter = Math.max(1, Number(currentChapter) || 1);
        // 长篇生成只注入最近二十章的简洁事件链；更早信息由跨章伏笔表继续携带。
        const relevant = data.arcs.filter(item => item.startChapter < chapter).slice(-20);
        const arcText = relevant.map(item => {
            const summary = item.summary || item.localSummary;
            return `【第${item.key}章故事线】${item.goal ? `\n本章作用：${item.goal}` : ''}\n${summary}`;
        }).join('\n\n');
        const open = data.foreshadowings.filter(item => item.status !== 'recovered').map(item =>
            `- ${item.desc}（第${item.plantedChapter || '?'}章埋设${item.plannedPayoffChapter ? `，第${item.plannedPayoffChapter}章计划回收` : '，回收章节待定'}）${item.purpose ? `｜作用：${item.purpose}` : ''}`
        ).join('\n');
        return `【逐章故事线总控｜生成下一章时必须遵守】\n${data.endingGoal ? `全书终局：${data.endingGoal}\n` : ''}${arcText}${open ? `\n\n【跨章伏笔计划】\n${open}` : ''}`.trim();
    }
}

module.exports = LongStorylineManager;
module.exports.FILE_NAME = FILE_NAME;
module.exports.ARC_SIZE = ARC_SIZE;
