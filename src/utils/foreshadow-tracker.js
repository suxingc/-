// 伏笔跟踪器
// 职责：维护项目的结构化伏笔状态（configs/foreshadowing-tracker.json），
// 记录每条伏笔的埋设章节、作用、回收状态；生成正文时注入「未回收伏笔清单」，
// 正文完成后由 AI 自动更新（新增/回收/状态变化），避免伏笔遗漏与剧情断层。
const fs = require('fs');
const path = require('path');

const TRACKER_FILE = 'foreshadowing-tracker.json';

class ForeshadowTracker {
    constructor(projectsRoot) {
        this.projectsRoot = projectsRoot || path.join(process.cwd(), 'userdata', 'projects');
    }

    trackerFile(projectName) {
        return path.join(this.projectsRoot, projectName, 'configs', TRACKER_FILE);
    }

    /** 读取伏笔跟踪；不存在返回空结构。 */
    load(projectName) {
        const file = this.trackerFile(projectName);
        if (!fs.existsSync(file)) return { foreshadowings: [], meta: {} };
        try {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            return { foreshadowings: Array.isArray(data.foreshadowings) ? data.foreshadowings : [], meta: data.meta || {} };
        } catch (error) {
            console.warn('[伏笔跟踪] 读取失败:', error.message);
            return { foreshadowings: [], meta: {} };
        }
    }

    save(projectName, data) {
        try {
            const dir = path.dirname(this.trackerFile(projectName));
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(this.trackerFile(projectName), JSON.stringify({
                foreshadowings: data.foreshadowings || [],
                meta: { updatedAt: new Date().toISOString() }
            }, null, 2), 'utf8');
            return true;
        } catch (error) {
            console.error('[伏笔跟踪] 保存失败:', error.message);
            return false;
        }
    }

    /** 未回收伏笔清单（生成正文/大纲时注入提示词）。 */
    openListText(projectName) {
        const data = this.load(projectName);
        const open = data.foreshadowings.filter(item => item.status !== 'recovered');
        if (!open.length) return '';
        const lines = open.map(item => {
            const parts = [`- ${item.desc}`];
            if (item.plantedChapter) parts.push(`（埋设于第${item.plantedChapter}章）`);
            if (item.plannedPayoffChapter) parts.push(`（第${item.plannedPayoffChapter}章计划回收）`);
            if (item.purpose) parts.push(`[作用：${item.purpose}]`);
            if (item.status === 'partial') parts.push('[部分揭露]');
            return parts.join('');
        });
        return lines.join('\n');
    }

    /** 由 AI 依据新章节正文更新伏笔跟踪。失败时静默返回 false，不影响正文流程。 */
    async updateFromChapter(projectName, chapterIndex, chapterContent, llm) {
        try {
            const current = this.load(projectName);
            const currentText = current.foreshadowings.length
                ? current.foreshadowings.map(item =>
                    `- ${item.desc} | 埋设:第${item.plantedChapter || '?'}章${item.plannedPayoffChapter ? ` | 计划回收:第${item.plannedPayoffChapter}章` : ''} | 状态:${item.status || 'open'}${item.purpose ? ` | 作用:${item.purpose}` : ''}${item.note ? ` | 备注:${item.note}` : ''}`).join('\n')
                : '（暂无）';
            const response = await llm.callLLM([
                {
                    role: 'system',
                    content: '你是长篇小说的伏笔记录员。根据新章节正文更新既有伏笔清单，只返回严格 JSON 对象：{foreshadowings:[{desc, plantedChapter, plannedPayoffChapter, recoveredChapter, purpose, status(open/partial/recovered), note}]}。旧伏笔的计划回收章节必须原样保留；正文明确交代结果才标记 recovered 并写 recoveredChapter；新伏笔加入列表；未提及的旧伏笔不得删除；不得编造。只输出 JSON。'
                },
                {
                    role: 'user',
                    content: `【当前伏笔清单】\n${currentText}\n\n【第${chapterIndex}章正文】\n${String(chapterContent || '').slice(0, 30000)}`
                }
            ], { temperature: 0.2, maxTokens: 3000 });
            const cleaned = String(response || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
            const start = cleaned.indexOf('{');
            const end = cleaned.lastIndexOf('}');
            if (start < 0 || end < start) return false;
            const data = JSON.parse(cleaned.slice(start, end + 1));
            const list = Array.isArray(data.foreshadowings) ? data.foreshadowings : [];
            const normalized = list.map(item => ({
                desc: String(item.desc || '').trim(),
                plantedChapter: Number(item.plantedChapter) || chapterIndex,
                plannedPayoffChapter: Number(item.plannedPayoffChapter) || undefined,
                recoveredChapter: Number(item.recoveredChapter) || undefined,
                purpose: String(item.purpose || '').trim(),
                status: ['recovered', 'partial'].includes(item.status) ? item.status : 'open',
                note: String(item.note || '').trim()
            })).filter(item => item.desc);
            if (!normalized.length) return false;
            return this.save(projectName, { foreshadowings: normalized });
        } catch (error) {
            console.warn('[伏笔跟踪] 更新失败（不影响正文）:', error.message);
            return false;
        }
    }
}

module.exports = ForeshadowTracker;
module.exports.TRACKER_FILE = TRACKER_FILE;
