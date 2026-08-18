// 小说素材工作台：素材库 / 单本解析 / 剧情链 / 多书对比 / 元素卡片 / 融合创作 / 原创度 / 故事圣经
(function () {
    const fs = require('fs');
    const path = require('path');
    const LLMManager = require('../utils/llm-manager');
    const { parseNovelFile, chunkChapters } = require('../utils/novel-parser');
    const { deepAnalyzeBook, buildPlotChain } = require('../utils/novel-analysis');
    const { ElementCards, CARD_TYPE_LABELS } = require('../utils/element-cards');
    const { timelineToCards, valueToText, NODE_TYPE_LABELS } = require('../utils/chapter-timeline');
    const { NovelCompare } = require('../utils/novel-compare');
    const { OriginalityCheck } = require('../utils/originality-check');
    const { StoryBible } = require('../utils/story-bible');
    const WritingPromptLibrary = require('../utils/writing-prompt-library');
    const AppState = require('../utils/app-state');

    const llm = new LLMManager();
    const rewriteRoot = path.join(process.cwd(), 'userdata', 'rewrite-library');
    const cards = new ElementCards(rewriteRoot);
    const compare = new NovelCompare(rewriteRoot);
    const checker = new OriginalityCheck(rewriteRoot);
    const bible = new StoryBible(path.join(process.cwd(), 'userdata', 'projects'));
    const writingPrompts = new WritingPromptLibrary();

    const byId = id => document.getElementById(id);
    const exists = id => !!byId(id);
    const escapeHtml = value => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    let paused = false;
    let fusionDirections = [];
    let fusionSelected = null;

    // ============ 工具 ============
    function books() {
        if (!fs.existsSync(rewriteRoot)) return [];
        return fs.readdirSync(rewriteRoot).filter(n => {
            if (n.startsWith('_')) return false; // 过滤隔离/隐藏目录
            const p = path.join(rewriteRoot, n);
            return fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'chapters'));
        });
    }
    function bookMeta(book) {
        try { return JSON.parse(fs.readFileSync(path.join(rewriteRoot, book, 'meta.json'), 'utf8')); } catch (_) { return {}; }
    }
    function hasAnalysis(book) { return fs.existsSync(path.join(rewriteRoot, book, 'analysis.json')); }
    function hasPlotChain(book) { return fs.existsSync(path.join(rewriteRoot, book, 'plot-chain.json')); }
    function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } }
    function setProgress(id, text) { const el = byId(id); if (el) el.textContent = text; }

    async function readChapterRecords(book, selectedNumbers = null, knownFiles = null) {
        const chapterDir = path.join(rewriteRoot, book, 'chapters');
        const chapterFiles = (knownFiles || await fs.promises.readdir(chapterDir))
            .filter(file => file.endsWith('.txt'))
            .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
        const records = new Array(chapterFiles.length);
        const indexes = selectedNumbers
            ? [...new Set(selectedNumbers.map(number => Number(number) - 1))].filter(index => index >= 0 && index < chapterFiles.length)
            : chapterFiles.map((_, index) => index);
        let cursor = 0;
        const worker = async () => {
            while (cursor < indexes.length) {
                const index = indexes[cursor++];
                const file = chapterFiles[index];
                records[index] = {
                    title: path.parse(file).name.replace(/^\d+_/, ''),
                    content: await fs.promises.readFile(path.join(chapterDir, file), 'utf8')
                };
            }
        };
        await Promise.all(Array.from({ length: Math.min(8, Math.max(1, indexes.length)) }, worker));
        return { chapterFiles, records };
    }

    // ============ 素材库 ============
    function bookHasGarbledChapters(book) {
        const chapterDir = path.join(rewriteRoot, book, 'chapters');
        if (!fs.existsSync(chapterDir)) return false;
        const first = fs.readdirSync(chapterDir).find(f => f.endsWith('.txt'));
        if (!first) return false;
        try {
            const { isLikelyUtf8 } = require('../utils/novel-parser');
            return !isLikelyUtf8(fs.readFileSync(path.join(chapterDir, first)));
        } catch (_) { return false; }
    }

    function fixGarbledBook(book) {
        const chapterDir = path.join(rewriteRoot, book, 'chapters');
        const { decodeText, isLikelyUtf8 } = require('../utils/novel-parser');
        let fixed = 0;
        let skipped = 0;
        for (const file of fs.readdirSync(chapterDir).filter(f => f.endsWith('.txt'))) {
            const filePath = path.join(chapterDir, file);
            const buffer = fs.readFileSync(filePath);
            if (isLikelyUtf8(buffer)) { skipped += 1; continue; } // 真 UTF-8，跳过
            // 先备份，再转码，验证失败则回滚
            fs.copyFileSync(filePath, `${filePath}.bak`);
            const text = decodeText(buffer);
            // 验证：正常中文占比 > 30%、替换符极少、且无乱码特征词
            const chineseRatio = (text.match(/[\u4e00-\u9fa5]/g) || []).length / Math.max(1, text.length);
            const fffdCount = (text.match(/\uFFFD/g) || []).length;
            const garbageMarks = ['锟斤拷', '閿熸枻', '烫烫', '闁跨喐', '鐠囨挳', '鎷?', '鏂?', '顣?', '銆?'];
            const hasGarbage = garbageMarks.some(m => text.includes(m));
            if (hasGarbage || chineseRatio < 0.3 || fffdCount > text.length / 200) {
                // 恢复失败：回滚
                fs.copyFileSync(`${filePath}.bak`, filePath);
                fs.rmSync(`${filePath}.bak`, { force: true });
                skipped += 1;
                continue;
            }
            fs.writeFileSync(filePath, text, 'utf8');
            fs.rmSync(`${filePath}.bak`, { force: true });
            fixed += 1;
        }
        return { fixed, skipped };
    }

    function parseSettings() {
        const rangeEl = byId('lib-parse-range');
        const chapterRangeEl = byId('lib-chapter-range');
        const usePartial = rangeEl?.value === 'partial';
        const range = usePartial && chapterRangeEl?.value.trim() ? chapterRangeEl.value.trim() : '';
        const maxPerChapter = Number(byId('lib-max-per-chapter')?.value || 4000) || 4000;
        const maxTotal = Number(byId('lib-max-total')?.value || 0) || 0;
        return { range, maxPerChapter, maxTotal };
    }

    // ===== 剧情窗口：章节元素解析与融合 =====
    function parseChapterInput(input) {
        const nums = [];
        for (const part of String(input || '').split(/[,，、\s]+/)) {
            if (!part) continue;
            const m = part.match(/^(\d+)\s*[-~至]\s*(\d+)$/);
            if (m) { for (let i = Number(m[1]); i <= Number(m[2]); i++) nums.push(i); }
            else if (/^\d+$/.test(part)) nums.push(Number(part));
        }
        return [...new Set(nums)].sort((a, b) => a - b);
    }

    function elementsPath(book) { return path.join(rewriteRoot, book, 'elements.json'); }

    function loadElements(book) {
        const file = elementsPath(book);
        if (!fs.existsSync(file)) return null;
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
    }

    function saveElements(book, batch) {
        const current = loadElements(book) || { book, batches: [] };
        current.batches = current.batches || [];
        current.batches.push(batch);
        fs.mkdirSync(path.join(rewriteRoot, book), { recursive: true });
        fs.writeFileSync(elementsPath(book), JSON.stringify(current, null, 2), 'utf8');
        return true;
    }

    const ELEMENT_LABELS = {
        story: '剧情', world: '世界观', core_theme: '核心主题', romance: '感情戏',
        key_events: '重要事件', time: '时间', place: '地点', time_place: '时间地点', characters: '人物',
        hook: '钩子', climax: '高潮节点', satisfaction: '爽点', conflict: '冲突', foreshadowing: '伏笔'
    };

    async function analyzeChapterNumbers(book, nums) {
        const chapterDir = path.join(rewriteRoot, book, 'chapters');
        const chapterFiles = (await fs.promises.readdir(chapterDir)).filter(f => f.endsWith('.txt')).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
        const validNums = [...new Set((Array.isArray(nums) ? nums : []).map(Number))]
            .filter(num => Number.isInteger(num) && num >= 1 && num <= chapterFiles.length)
            .sort((a, b) => a - b);
        if (!validNums.length) throw new Error('没有可解析的有效章节');
        if (validNums.length > 10) throw new Error('一次最多解析10章');
        const { maxPerChapter, maxTotal } = parseSettings();
        const { extractElements } = require('../utils/novel-analysis');
        const { records: chapters } = await readChapterRecords(book, validNums, chapterFiles);
        setProgress('lib-progress', `正在解析《${book}》第 ${validNums.join('、')} 章（${validNums.length}章，每章≤${maxPerChapter}字${maxTotal ? `，总≤${maxTotal}` : ''}）…`);
        if (byId('material-card-state')) byId('material-card-state').textContent = '正在生成解析卡片…';
        const data = await extractElements({ title: book, chapters, llm, chapterNums: validNums, maxPerChapter, maxTotal });
        const batch = { chapters: validNums, elements: data.elements, maxPerChapter, parsedAt: new Date().toISOString() };
        saveElements(book, batch);
        const cardCount = elementsToCards(book, batch);
        renderMaterialTimeline(book, batch);
        setProgress('lib-progress', `《${book}》第 ${validNums.join('、')} 章解析完成：已生成 ${cardCount.length} 张元素卡片。`);
        renderLibrary();
        renderPlotbank();
        renderCardSelects(book);
        renderCards(book, byId('cards-type-filter')?.value || '');
        if (byId('material-card-state')) byId('material-card-state').textContent = `本次新增 ${cardCount.length} 张卡片`;
        AppState.notify('libraryUpdated');
        return { book, chapters: validNums, cardCount: cardCount.length, batch };
    }

    async function analyzeSelectedChapters(book) {
        const chapterDir = path.join(rewriteRoot, book, 'chapters');
        const chapterFiles = (await fs.promises.readdir(chapterDir)).filter(f => f.endsWith('.txt')).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
        const chapterCount = chapterFiles.length;
        const input = await Modal.prompt(
            `《${book}》共 ${chapterCount} 章。\n输入要解析的章节（可多选/范围，最多10章，例：1,3,5-7）：`,
            chapterCount >= 10 ? '1-10' : `1-${chapterCount}`,
            '选择章节解析'
        );
        if (input === null) return;
        const nums = parseChapterInput(input);
        if (!nums.length) return Modal.alert('章节号无效，请输入如 1,3,5-7 的格式。', '提示');
        if (nums.length > 10) return Modal.alert('一次最多解析10章，请减少选择。', '提示');
        try {
            return await analyzeChapterNumbers(book, nums);
        } catch (error) {
            setProgress('lib-progress', `解析失败：${error.message}`);
            if (byId('material-card-state')) byId('material-card-state').textContent = '卡片生成失败';
        }
    }

    function batchText(book, batch) {
        const el = batch.elements || {};
        const lines = [`《${book}》第 ${(batch.chapters || []).join('、')} 章解析报告`, '='.repeat(30)];
        Object.entries(ELEMENT_LABELS).forEach(([key, label]) => {
            const v = el[key];
            if (!v || (Array.isArray(v) && !v.length)) return;
            const text = Array.isArray(v) ? v.map((x, i) => `${i + 1}. ${x}`).join('\n') : v;
            lines.push(`【${label}】\n${text}`);
        });
        return lines.join('\n');
    }

    function renderMaterialTimeline(book, batch) {
        const host = byId('material-timeline');
        if (!host) return;
        const timelines = Array.isArray(batch?.elements?.chapter_timelines) ? batch.elements.chapter_timelines : [];
        const total = timelines.reduce((sum, timeline) => sum + (timeline.nodes || []).length, 0);
        if (byId('material-timeline-count')) byId('material-timeline-count').textContent = `${total}个节点`;
        if (!total) {
            host.innerHTML = '<p class="page-hint">本次分析没有返回有效的剧情节点，请重新分析该章节。</p>';
            return;
        }
        host.innerHTML = timelines
            .sort((a, b) => Number(a.chapterIndex) - Number(b.chapterIndex))
            .map(timeline => `<article class="material-timeline-chapter">
                <h4>《${escapeHtml(book)}》第${Number(timeline.chapterIndex)}章 ${escapeHtml(timeline.chapterTitle || '')}</h4>
                <div class="material-node-track">${(timeline.nodes || [])
                    .sort((a, b) => Number(a.sequence) - Number(b.sequence))
                    .map(node => `<div class="material-node">
                        <span class="material-node-order">${Number(node.sequence)}</span>
                        <div><div class="material-node-meta"><b>${escapeHtml(node.title || '剧情节点')}</b><em>${escapeHtml(NODE_TYPE_LABELS[node.type] || node.type || '人物行动')}</em></div>
                        <p>${escapeHtml(node.content || '')}</p>
                        <small>${[node.time, node.location, node.storyFunction].filter(Boolean).map(escapeHtml).join(' · ')}</small></div>
                    </div>`).join('')}</div>
            </article>`).join('');
    }

    function renderLatestMaterialTimeline() {
        const candidates = [];
        books().forEach(book => {
            const data = loadElements(book);
            (data?.batches || []).forEach(batch => candidates.push({ book, batch }));
        });
        candidates.sort((a, b) => String(b.batch.parsedAt || '').localeCompare(String(a.batch.parsedAt || '')));
        if (candidates[0]) renderMaterialTimeline(candidates[0].book, candidates[0].batch);
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch (_) {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
    }

    function renderPlotbank() {
        const list = byId('plotbank-list');
        if (!list) return;
        const items = books().filter(b => loadElements(b));
        if (!items.length) { list.innerHTML = '<p class="page-hint">还没有解析元素。到「素材与仿写」点书本的「📖 选章节解析」，元素会自动出现在这里。</p>'; return; }
        list.innerHTML = items.map(book => {
            const data = loadElements(book);
            const batches = (data.batches || []).map((batch, bi) => {
                const el = batch.elements || {};
                const parts = Object.entries(ELEMENT_LABELS).map(([key, label]) => {
                    const v = el[key];
                    if (!v || (Array.isArray(v) && !v.length)) return '';
                    const text = Array.isArray(v) ? v.join('；') : v;
                    return `<div style="font-size:12px;color:var(--theme-muted);"><b>${label}：</b>${String(text).slice(0, 120)}</div>`;
                }).filter(Boolean).join('');
                return `<div class="plotbank-batch" style="border:1px solid var(--theme-border);border-radius:10px;padding:10px;margin-top:8px;background:rgba(255,255,255,.7);">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                        <label style="display:flex;align-items:center;gap:6px;cursor:pointer;flex:1;"><input type="checkbox" class="plotbank-check" value="${book}::${bi}" checked><b>第 ${(batch.chapters || []).join('、')} 章</b><small style="color:var(--theme-muted);">（${(batch.chapters || []).length}章，${batch.parsedAt ? new Date(batch.parsedAt).toLocaleString() : ''}）</small></label>
                        <button class="btn btn-secondary btn-sm" data-copy-batch="${book}::${bi}" title="复制本批次解析报告">📋 复制</button>
                    </div>
                    <div style="margin-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:4px 12px;">${parts || '<span style="font-size:12px;color:var(--theme-muted);">无元素</span>'}</div>
                </div>`;
            }).join('');
            return `<div class="plotbank-book" style="border:1px solid var(--theme-border);border-radius:12px;padding:12px;margin-bottom:12px;background:rgba(248,245,255,.7);">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                    <div style="font-weight:600;">📖 ${book}</div>
                    <button class="btn btn-secondary btn-sm" data-copy-book="${book}" title="复制本书全部解析报告">📋 复制本书</button>
                </div>${batches}</div>`;
        }).join('');
    }

    function renderPlotbankPromptTypes() {
        const host = byId('plotbank-prompt-type-list');
        const count = byId('plotbank-prompt-count');
        if (!host || !count) return;
        const groups = writingPrompts.listTypes();
        const total = groups.reduce((sum, group) => sum + group.count, 0);
        count.textContent = `${total} 条`;
        host.innerHTML = groups.length ? groups.map(group => {
            const examples = group.prompts.slice(0, 3).map(item => item.title).join('、');
            return `<article class="plotbank-prompt-type-card"><strong>${escapeHtml(group.type)} · ${group.count}条</strong><span>${escapeHtml(examples || '素材剧情提示词')}</span></article>`;
        }).join('') : '<p class="page-hint">完成素材拆解后，提示词类型会自动出现在这里，并可在章节创作台选择。</p>';
    }

    async function mergePlotbank() {
        const checked = [...document.querySelectorAll('.plotbank-check:checked')].map(el => el.value);
        if (!checked.length) return Modal.alert('请至少勾选一个解析批次。', '提示');
        const payload = [];
        for (const key of checked) {
            const [book, bi] = key.split('::');
            const data = loadElements(book);
            const batch = data.batches[Number(bi)];
            payload.push(`【《${book}》第 ${(batch.chapters || []).join('、')} 章元素】\n${JSON.stringify(batch.elements, null, 1)}`);
        }
        const requirement = byId('plotbank-requirement')?.value.trim() || '';
        const button = byId('btn-plotbank-merge'); const old = button.textContent;
        button.disabled = true; button.textContent = '融合中…';
        setProgress('plotbank-progress', 'AI 正在融合选中元素…');
        try {
            const result = await llm.callLLM([
                { role: 'system', content: '你是网文主编与原创架构师。把多本书解析出的剧情元素（剧情/世界观/核心主题/感情戏/重要事件/时间地点/人物/钩子/高潮/爽点/冲突/伏笔）融合成一个全新故事。硬性要求：重新设计人物姓名/身份/动机、世界规则、事件因果与结局；不得简单拼接原剧情、不得照搬识别度设定；输出结构完整可连载。直接输出融合后的新故事文本（800-1500字），包含：故事名、一句话卖点、故事简介、世界观、核心冲突、主要人物、剧情线（含钩子/高潮/爽点/冲突/伏笔如何安排）。' },
                { role: 'user', content: `${payload.join('\n\n')}\n\n【融合要求】\n${requirement || '融合各书精华，生成有完整因果的新故事'}` }
            ], { temperature: 0.6, maxTokens: 6000 });
            byId('plotbank-output').value = String(result).trim();
            setProgress('plotbank-progress', '融合完成，可编辑后保存为新书项目。');
        } catch (error) {
            setProgress('plotbank-progress', `融合失败：${error.message}`);
            await Modal.alert(error.message, '融合失败');
        } finally {
            button.disabled = false; button.textContent = old;
        }
    }

    async function savePlotbank() {
        const text = byId('plotbank-output').value.trim();
        if (!text) return Modal.alert('还没有融合结果。', '提示');
        const firstLine = text.split('\n')[0].replace(/[【】书名：:]/g, '').trim();
        const name = await Modal.prompt('新书项目名称：', firstLine || '剧情融合新书');
        if (!name) return;
        try {
            const projectName = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim();
            const dir = path.join(process.cwd(), 'userdata', 'projects', projectName);
            fs.mkdirSync(path.join(dir, 'configs'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'configs', 'story-idea.json'), JSON.stringify({ storyIdea: text, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
            fs.writeFileSync(path.join(dir, 'configs', 'progress.json'), JSON.stringify({ maxChapter: 0, totalChapters: 0, consecutiveChapters: 0, nextChapter: 1, chapterList: [], chapters: {} }, null, 2), 'utf8');
            AppState.notify('projectListUpdated');
            await Modal.alert(`新书项目《${projectName}》已创建。`, '创建成功');
        } catch (error) {
            await Modal.alert(error.message, '创建失败');
        }
    }

    // 元素 → 卡片库(解析结果自动生成元素卡片)
    const ELEMENT_TO_CARD = {
        story: { type: 'plot_beat', name: '剧情' },
        world: { type: 'world', name: '世界观' },
        core_theme: { type: 'plot_beat', name: '核心主题' },
        romance: { type: 'romance', name: '感情线' },
        time: { type: 'time', name: '时间' },
        place: { type: 'location', name: '地点' },
        time_place: { type: 'location', name: '时间地点' },
        characters: { type: 'character', name: '人物' },
        hook: { type: 'suspense', name: '钩子' },
        climax: { type: 'climax', name: '高潮节点' },
        satisfaction: { type: 'satisfaction', name: '爽点' },
        conflict: { type: 'conflict', name: '冲突' },
        foreshadowing: { type: 'foreshadowing', name: '伏笔' },
        // 深度创作元素（章节智能解析 v2.19.1+）
        character_detail: { type: 'character', name: '人物细节' },
        plot_elements: { type: 'plot_beat', name: '情节', fields: {
            mainline: { type: 'plot_beat', name: '主线' }, subline: { type: 'plot_beat', name: '支线' },
            tasks: { type: 'plot_beat', name: '任务目标' }, revelations: { type: 'plot_beat', name: '信息揭露' },
            progression: { type: 'plot_beat', name: '剧情推进' }
        } },
        writing_techniques: { type: 'plot_beat', name: '写作技巧', fields: {
            opening: { type: 'plot_beat', name: '开篇技巧' }, dialogue: { type: 'plot_beat', name: '对话设计' },
            environment: { type: 'plot_beat', name: '环境描写' }, character_desc: { type: 'plot_beat', name: '人物描写' },
            psychology: { type: 'plot_beat', name: '心理描写' }, battle: { type: 'plot_beat', name: '战斗描写' },
            pacing: { type: 'plot_beat', name: '节奏变化' }
        } },
        emotions: { type: 'satisfaction', name: '情绪', fields: {
            hot: { type: 'satisfaction', name: '燃点' }, funny: { type: 'satisfaction', name: '笑点' },
            tear: { type: 'angst', name: '泪点' }, angst: { type: 'angst', name: '虐点' },
            shock: { type: 'climax', name: '震撼点' }
        } },
        foreshadowing_detail: { type: 'foreshadowing', name: '伏笔', fields: {
            current: { type: 'foreshadowing', name: '当前伏笔' }, new: { type: 'foreshadowing', name: '新增伏笔' },
            purpose: { type: 'foreshadowing', name: '伏笔作用' }, recovery: { type: 'foreshadowing', name: '伏笔回收' },
            hook_details: { type: 'suspense', name: '章节钩子' }, suspense: { type: 'suspense', name: '悬念设置' },
            next_guide: { type: 'suspense', name: '下一章引导' }
        } },
        // 小说元素十大类（v2.21.0+）
        scene: { type: 'location', name: '场景' },
        dialogue: { type: 'dialogue', name: '对话' },
        action: { type: 'plot_beat', name: '行动' },
        reward: { type: 'reward', name: '奖励' }
    };

    function pushCard(book, existing, added, type, name, summary, chapterLabel, extra = {}) {
        const normalizedSummary = valueToText(summary).slice(0, 500);
        if (!normalizedSummary || normalizedSummary === '[object Object]') return;
        const duplicate = existing.some(card => card.type === type && card.name === name
            && card.sourceBook === book && card.sourceChapter === chapterLabel
            && valueToText(card.summary) === normalizedSummary);
        if (duplicate) return;
        const now = new Date().toISOString();
        existing.push({
            id: `${type}_${Date.now()}_${added.length}`.replace(/[^\w\u4e00-\u9fa5]/g, '_'),
            type, name, summary: normalizedSummary,
            sourceBook: book, sourceChapter: chapterLabel,
            createdAt: now, updatedAt: now, locked: false, favorite: false,
            tags: [], category: CARD_TYPE_LABELS[type] || type,
            role: '', borrowable: '', similarRisk: '', transformSuggestion: '', ...extra
        });
        added.push(name);
    }

    function elementsToCards(book, batch) {
        const el = batch.elements || {};
        const existing = cards.loadCards(book);
        const added = [];
        const chapterLabel = `第${(batch.chapters || []).join('、')}章`;
        const timelines = Array.isArray(el.chapter_timelines) ? el.chapter_timelines : [];
        timelines.forEach(timeline => {
            timelineToCards(book, timeline).forEach(card => {
                if (existing.some(item => item.id === card.id)) return;
                existing.push({ ...card, category: CARD_TYPE_LABELS[card.type] || card.type });
                added.push(card.name);
            });
        });
        const replacedByTimeline = new Set([
            'story', 'key_events', 'time', 'place', 'time_place', 'hook', 'climax',
            'satisfaction', 'conflict', 'foreshadowing', 'plot_elements',
            'writing_techniques', 'emotions', 'foreshadowing_detail',
            'scene', 'dialogue', 'action', 'reward', 'chapter_timelines'
        ]);
        Object.entries(ELEMENT_TO_CARD).forEach(([key, mapping]) => {
            if (timelines.length && replacedByTimeline.has(key)) return;
            const v = el[key];
            if (!v || (Array.isArray(v) && !v.length)) return;
            if (mapping.fields && typeof v === 'object' && !Array.isArray(v)) {
                Object.entries(mapping.fields).forEach(([field, fm]) => {
                    const fv = v[field];
                    if (!fv || (Array.isArray(fv) && !fv.length)) return;
                    const items = Array.isArray(fv) ? fv : [fv];
                    items.forEach((item, i) => {
                        const text = valueToText(item);
                        if (!text) return;
                        pushCard(book, existing, added, fm.type, `${fm.name}·${chapterLabel}${items.length > 1 ? `·${i + 1}` : ''}`, text, chapterLabel);
                    });
                });
                return;
            }
            if (key === 'character_detail' && Array.isArray(v)) {
                v.forEach((person, i) => {
                    if (!person || typeof person !== 'object') return;
                    const name = String(person.name || '').trim();
                    if (!name) return;
                    const summary = [person.identity, person.image, person.personality, person.relationship, person.goal, person.state].filter(Boolean).join('；');
                    pushCard(book, existing, added, 'character', `${name}·${chapterLabel}`, summary || name, chapterLabel);
                });
                return;
            }
            const items = Array.isArray(v) ? v : [v];
            items.forEach((item, i) => {
                const text = valueToText(item);
                if (!text) return;
                pushCard(book, existing, added, mapping.type, `${mapping.name}·${chapterLabel}${items.length > 1 ? `·${i + 1}` : ''}`, text, chapterLabel);
            });
        });
        if (added.length) cards.saveCards(book, existing);
        return added;
    }

    function renderLibrary() {
        const list = byId('lib-book-list');
        if (!list) return;
        const items = books();
        if (!items.length) { list.innerHTML = '<p class="page-hint">暂无素材。上传 TXT/DOCX/EPUB 开始。</p>'; return; }
        list.innerHTML = items.map(book => {
            const meta = bookMeta(book);
            const chapterDir = path.join(rewriteRoot, book, 'chapters');
            const chapterCount = fs.existsSync(chapterDir) ? fs.readdirSync(chapterDir).filter(f => f.endsWith('.txt')).length : 0;
            const analysis = hasAnalysis(book) ? '✓ 已解析' : '未解析';
            const plotchain = hasPlotChain(book) ? '✓ 剧情链' : '';
            const garbled = bookHasGarbledChapters(book) ? ' ⚠ 编码异常' : '';
            return `<div class="library-book-item" style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border:1px solid var(--theme-border);border-radius:10px;margin-bottom:8px;background:rgba(255,255,255,.6);">
                <div><strong>${book}</strong><small style="color:var(--theme-muted);margin-left:8px;">${meta.format || ''} · ${chapterCount}章 · ${analysis} ${plotchain}${garbled ? '<span style="color:#9a3412;">（单本解析会乱码，建议点“修复编码”）</span>' : ''}</small></div>
                <div style="display:flex;gap:6px;">
                    <button class="btn btn-primary btn-sm" data-lib-analyze="${book}" title="选择章节(可多选,最多10章)解析,元素存入卡片库与剧情窗口">📖 选章节解析</button>
                    <button class="btn btn-secondary btn-sm" data-lib-load="${book}" title="载入指定章节到下方仿写参考文本">✍️ 载入章节</button>
                    <button class="btn btn-primary btn-sm" data-lib-parse="${book}" title="按上方解析范围/字数设置解析这本书">🔍 解析</button>
                    ${garbled ? `<button class="btn btn-secondary btn-sm" data-lib-fix="${book}">🔧 修复编码</button>` : ''}
                    <button class="btn btn-secondary btn-sm" data-lib-reupload="${book}">重新上传</button>
                    <button class="btn btn-secondary btn-sm" data-lib-delete="${book}">删除</button>
                </div>
            </div>`;
        }).join('');
    }

    async function handleUpload(files) {
        // 批量上传已统一由「素材与仿写」页的 rewrite-book-file 处理（workspace-handler）
        // 此函数保留仅用于兼容旧页面引用，实际不执行。
        setProgress('lib-progress', '上传请使用上方「批量上传小说」入口。');
    }

    // ============ 单本解析 ============
    async function deepAnalyzeSelected(book, range = '', maxPerChapter = 0, maxTotal = 0) {
        const { records: chapters } = await readChapterRecords(book);
        const report = await deepAnalyzeBook({
            title: book, chapters, llm, range, maxPerChapter, maxTotal,
            onProgress: (text, ratio) => setProgress('analysis-progress', `${text} ${Math.round(ratio * 100)}%`)
        });
        fs.writeFileSync(path.join(rewriteRoot, book, 'analysis.json'), JSON.stringify(report, null, 2), 'utf8');
        return report;
    }

    const REPORT_LABELS = {
        selling_point: '一句话故事卖点', summary: '完整故事简介', core_theme: '核心主题',
        genre_style: '题材与风格', world: '世界观与世界规则', power_system: '力量体系',
        main_plot: '主线剧情', sub_plots: '支线剧情', romance_line: '感情线',
        protagonist_goal_growth: '主角目标与成长', supporting_roles: '配角作用',
        villain_goal_logic: '反派目标与行动逻辑', character_relations: '人物关系',
        timeline: '故事时间线', volume_outline: '分卷大纲', key_events: '重要事件',
        main_conflicts: '主要冲突', opening_hook: '开篇钩子', highs_lows: '爽点/虐点/悬念/反转',
        climax_nodes: '高潮节点', foreshadowing: '伏笔埋设与回收', emotion_curve: '情绪曲线与节奏',
        ending_structure: '结局结构', why_attractive: '吸引读者的原因',
        learnable_methods: '可借鉴的创作方法', cliche_risks: '俗套与不合理之处'
    };

    function renderReport(report) {
        const pre = byId('analysis-report-pre');
        if (!pre) return;
        if (!report) { pre.textContent = '尚无解析报告。'; return; }
        const lines = [];
        if (report.range) {
            lines.push(`【本次解析范围】第 ${report.range.start}-${report.range.end} 章（仅基于该范围，超范围内容为AI推测）`);
        } else {
            lines.push('【本次解析范围】全书（首/中/尾采样 + 全部章节摘要）');
        }
        Object.entries(REPORT_LABELS).forEach(([key, label]) => {
            const value = report[key];
            if (value) lines.push(`【${label}】\n${typeof value === 'string' ? value : JSON.stringify(value, null, 1)}`);
        });
        if (report.chapter_summaries) {
            lines.push(`【每章剧情摘要】\n${Object.entries(report.chapter_summaries).slice(0, 200).map(([ch, v]) => `· ${ch}: ${typeof v === 'string' ? v : (v?.summary || '')}`).join('\n')}`);
        }
        pre.textContent = lines.join('\n\n');
    }

    async function buildPlotChainSelected(book) {
        const { records: chapters } = await readChapterRecords(book);
        const nodes = await buildPlotChain({ title: book, chapters, llm, onProgress: r => setProgress('analysis-progress', `剧情链拆解中… ${Math.round(r * 100)}%`) });
        fs.writeFileSync(path.join(rewriteRoot, book, 'plot-chain.json'), JSON.stringify(nodes, null, 2), 'utf8');
        return nodes;
    }

    function renderPlotChain(book, filter = '') {
        const nodes = readJson(path.join(rewriteRoot, book, 'plot-chain.json'));
        const list = byId('plotchain-list');
        if (!list) return;
        if (!Array.isArray(nodes) || !nodes.length) { list.innerHTML = '<p class="page-hint">暂无剧情链，点击「拆解剧情链」生成。</p>'; return; }
        const filtered = filter ? nodes.filter(n => {
            const text = [n.mainline_impact, n.relationship_impact, n.emotion, n.name].join('');
            return filter === '主线' ? /主线|主剧情/i.test(text)
                : filter === '感情线' ? /感情|情感|爱|恋/i.test(text)
                : filter === '人物成长线' ? /成长|蜕变|觉醒/i.test(text)
                : filter === '反派行动线' ? /反派|敌人|对手/i.test(text)
                : filter === '伏笔线' ? /伏笔|埋|线索/i.test(text)
                : filter === '支线' ? /支线/i.test(text)
                : true;
        }) : nodes;
        list.innerHTML = filtered.map(n => `
            <div class="plotchain-node" style="border:1px solid var(--theme-border);border-radius:10px;padding:12px;margin-bottom:10px;background:rgba(255,255,255,.65);">
                <div style="display:flex;justify-content:space-between;"><strong>${n.name || '未命名剧情'}</strong><span class="badge" style="font-size:12px;">${n.importance || ''} · ${n.chapter || ''}</span></div>
                <div style="font-size:13px;color:var(--theme-muted);margin-top:4px;">人物：${(n.characters || []).join('、') || '-'} ｜ 地点：${n.location || '-'}</div>
                <details style="margin-top:8px;font-size:13px;">
                    <summary>详情</summary>
                    <div style="margin-top:6px;line-height:1.7;">
                        <div><b>前置条件：</b>${n.preconditions || '-'}</div>
                        <div><b>人物动机：</b>${n.motivation || '-'}</div>
                        <div><b>核心冲突：</b>${n.conflict || '-'}</div>
                        <div><b>事件经过：</b>${n.process || '-'}</div>
                        <div><b>事件结果：</b>${n.result || '-'}</div>
                        <div><b>对主线推动：</b>${n.mainline_impact || '-'}</div>
                        <div><b>对关系影响：</b>${n.relationship_impact || '-'}</div>
                        <div><b>埋下伏笔：</b>${n.foreshadowing || '-'}</div>
                        <div><b>后续承接：</b>${n.next_events || '-'}</div>
                        <div><b>情绪类型：</b>${n.emotion || '-'}</div>
                    </div>
                </details>
            </div>`).join('') || '<p class="page-hint">该筛选下暂无节点。</p>';
    }

    // ============ 多书对比 ============
    function renderCompareChecks() {
        const box = byId('compare-book-checks');
        if (!box) return;
        const items = books().filter(hasAnalysis);
        box.innerHTML = items.length ? items.map(b => `<label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" value="${b}">${b}</label>`).join('')
            : '暂无已解析小说，请先在素材库/单本解析中完成解析。';
    }
    function checkedBooks(elId) { return [...document.querySelectorAll(`#${elId} input:checked`)].map(el => el.value); }
    function renderCompareTable(result) {
        const out = byId('compare-output');
        if (!out) return;
        const books = Object.keys(result.dimensions?.[0]?.books || {});
        if (!books.length) { out.innerHTML = '<p class="page-hint">无对比数据。</p>'; return; }
        const rows = result.dimensions.map(d => {
            const cells = books.map(b => `<td style="padding:8px;border:1px solid var(--theme-border);font-size:13px;max-width:260px;">${d.books[b] || '-'}</td>`).join('');
            const mark = d.mark ? `<br><span style="font-size:12px;color:#9a3412;">标记:${d.mark}</span>` : '';
            const sim = d.similarity != null ? ` <span style="font-size:12px;">相似度 ${d.similarity}%</span>` : '';
            return `<tr><td style="padding:8px;border:1px solid var(--theme-border);font-weight:600;white-space:nowrap;">${d.dimension}${sim}${mark}</td>${cells}</tr>`;
        }).join('');
        out.innerHTML = `<table style="border-collapse:collapse;width:100%;font-size:13px;"><thead><tr><th style="padding:8px;border:1px solid var(--theme-border);">维度</th>${books.map(b => `<th style="padding:8px;border:1px solid var(--theme-border);">${b}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>${result.summary ? `<p style="margin-top:10px;font-size:13px;color:var(--theme-muted);">【结论】${result.summary}</p>` : ''}`;
    }

    // ============ 元素卡片 ============
    function renderCardSelects(preferredBook = '') {
        const bookSel = byId('cards-book-select');
        const typeSel = byId('cards-type-filter');
        if (!bookSel || !typeSel) return;
        const currentBook = preferredBook || bookSel.value;
        const currentType = typeSel.value;
        const items = books();
        bookSel.innerHTML = '<option value="">全部书籍</option>' + items.map(b => `<option value="${b}">${b}</option>`).join('');
        typeSel.innerHTML = '<option value="">全部类型</option>' + Object.entries(CARD_TYPE_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
        if (items.includes(currentBook)) bookSel.value = currentBook;
        if (CARD_TYPE_LABELS[currentType]) typeSel.value = currentType;
    }

    function renderCards(bookFilter, typeFilter) {
        const list = byId('cards-list');
        if (!list) return;
        const all = bookFilter ? cards.loadCards(bookFilter) : cards.allCards();
        const filtered = typeFilter ? all.filter(c => c.type === typeFilter) : all;
        if (!filtered.length) { list.innerHTML = '<p class="page-hint">暂无卡片。可点击「从解析报告生成卡片」。</p>'; return; }
        list.innerHTML = filtered.map(c => `
            <div class="card-item" style="border:1px solid var(--theme-border);border-radius:10px;padding:12px;background:rgba(255,255,255,.7);display:flex;flex-direction:column;gap:6px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <strong style="font-size:13px;">${CARD_TYPE_LABELS[c.type] || c.type} · ${c.name}</strong>
                    <span style="font-size:12px;color:var(--theme-muted);">${c.locked ? '🔒' : ''}${c.favorite ? '⭐' : ''}</span>
                </div>
                <div style="font-size:12px;color:var(--theme-muted);">来源：${c.sourceBook}${c.sourceChapter ? ' / ' + c.sourceChapter : ''}</div>
                <div style="font-size:13px;line-height:1.6;max-height:96px;overflow:auto;">${typeof c.summary === 'string' ? c.summary : (c.summary ? JSON.stringify(c.summary) : '')}</div>
                <textarea class="form-input" data-card-edit="${c.id}" rows="2" style="font-size:12px;" placeholder="可编辑摘要">${typeof c.summary === 'string' ? c.summary : (c.summary ? JSON.stringify(c.summary) : '')}</textarea>
                <div style="display:flex;gap:4px;flex-wrap:wrap;font-size:12px;">
                    <button class="btn btn-secondary btn-sm" data-card-action="lock" data-card-id="${c.id}">${c.locked ? '解锁' : '锁定'}</button>
                    <button class="btn btn-secondary btn-sm" data-card-action="fav" data-card-id="${c.id}">${c.favorite ? '取消收藏' : '收藏'}</button>
                    <button class="btn btn-secondary btn-sm" data-card-action="save" data-card-id="${c.id}">保存</button>
                    <button class="btn btn-secondary btn-sm" data-card-action="delete" data-card-id="${c.id}">删除</button>
                </div>
            </div>`).join('');
    }

    // ============ 融合创作 ============
    function renderFusionChecks() {
        const box = byId('fusion-book-checks');
        if (!box) return;
        const items = books().filter(hasAnalysis);
        box.innerHTML = items.length ? items.map(b => `<label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" value="${b}">${b}</label>`).join('')
            : '暂无已解析小说';
    }

    async function generateDirections() {
        const selected = checkedBooks('fusion-book-checks');
        if (!selected.length) return Modal.alert('请先勾选素材书（需已解析）。', '提示');
        const analyses = selected.map(b => `【《${b}》】\n${fs.readFileSync(path.join(rewriteRoot, b, 'analysis.json'), 'utf8')}`).join('\n\n');
        const mode = byId('fusion-mode').value;
        const genre = byId('fusion-genre').value.trim();
        const words = byId('fusion-words').value;
        const chapters = byId('fusion-chapters').value;
        const readers = byId('fusion-readers').value.trim();
        const tone = byId('fusion-tone').value.trim();
        const theme = byId('fusion-theme').value.trim();
        const requirement = byId('fusion-requirements').value.trim();
        const result = await llm.callLLM([
            { role: 'system', content: '你是网文主编与原创架构师。基于素材解析，生成 3-5 个完全不同方向的新小说创意。硬性要求：每个方向必须重新设计人物姓名/身份/动机、世界规则、事件因果、冲突与结局，不得沿用素材书的人名地名与识别度设定，不得简单拼接剧情。只返回严格 JSON 数组，元素字段：title(书名建议)、selling_point(一句话卖点)、summary(故事简介)、core_theme(核心主题)、protagonist(主角设定)、main_conflict(核心冲突)、world(世界观方向)、innovation(主要创新点)、difference(与素材的区别)、appeal(商业吸引力)。' },
            { role: 'user', content: `融合模式：${mode}\n目标题材：${genre}\n目标字数：${words} / 章节数：${chapters}\n目标读者：${readers}\n故事基调：${tone}\n核心主题：${theme}\n额外要求：${requirement || '无'}\n\n素材解析：\n${analyses}` }
        ], { temperature: 0.7, maxTokens: 8000 });
        const cleaned = String(result).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
        const start = cleaned.indexOf('['); const end = cleaned.lastIndexOf(']');
        try { fusionDirections = JSON.parse(cleaned.slice(start, end + 1)); } catch (_) { fusionDirections = [{ title: '解析失败', summary: cleaned }]; }
        fusionSelected = null;
        renderDirections();
    }

    function renderDirections() {
        const box = byId('fusion-directions');
        if (!box) return;
        if (!fusionDirections.length) { box.innerHTML = '<p class="page-hint">生成方向后显示。</p>'; return; }
        box.innerHTML = `<p class="page-hint">共 ${fusionDirections.length} 个方向，选择其一继续生成大纲：</p>` + fusionDirections.map((d, i) => `
            <div class="fusion-direction" style="border:1px solid var(--theme-border);border-radius:10px;padding:12px;margin-bottom:10px;background:${fusionSelected === i ? 'rgba(22,101,52,.12)' : 'rgba(255,255,255,.65)'};cursor:pointer;" data-direction="${i}">
                <strong>方向 ${i + 1}：${d.title || '未命名'}</strong>
                <div style="font-size:13px;color:#166534;margin-top:2px;">${d.selling_point || ''}</div>
                <div style="font-size:13px;line-height:1.6;margin-top:6px;">${typeof d.summary === 'string' ? d.summary : (d.summary ? JSON.stringify(d.summary) : '')}</div>
                <details style="font-size:12px;margin-top:6px;"><summary>设定详情</summary>
                    <div style="margin-top:4px;line-height:1.7;">主题：${d.core_theme || '-'}<br>主角：${d.protagonist || '-'}<br>核心冲突：${d.main_conflict || '-'}<br>世界观：${d.world || '-'}<br>创新点：${d.innovation || '-'}<br>与素材区别：${d.difference || '-'}<br>商业吸引力：${d.appeal || '-'}</div>
                </details>
            </div>`).join('');
    }

    async function buildFusionOutline() {
        if (fusionSelected == null || !fusionDirections[fusionSelected]) return Modal.alert('请先选择一个新小说方向。', '提示');
        const direction = fusionDirections[fusionSelected];
        const selected = checkedBooks('fusion-book-checks');
        const analyses = selected.map(b => `【《${b}》】\n${fs.readFileSync(path.join(rewriteRoot, b, 'analysis.json'), 'utf8')}`).join('\n\n');
        const mode = byId('fusion-mode').value;
        const result = await llm.callLLM([
            { role: 'system', content: '你是网文主编。基于选定方向与素材解析，生成可连载的新书大纲。硬性要求：重新设计全部人物/因果/冲突/结局；不得复刻素材书关键事件顺序与识别度设定。只返回严格 JSON 对象：title、world、protagonist、supporting、main_conflict、storyline、arcs(分卷数组)、chapters(前10章名数组)、style_notes。' },
            { role: 'user', content: `融合模式：${mode}\n选定方向：${JSON.stringify(direction, null, 1)}\n\n素材解析：\n${analyses}` }
        ], { temperature: 0.4, maxTokens: 8000 });
        const cleaned = String(result).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
        const start = cleaned.indexOf('{'); const end = cleaned.lastIndexOf('}');
        const data = JSON.parse(cleaned.slice(start, end + 1));
        byId('fusion-output').value = JSON.stringify(data, null, 2);
        return data;
    }

    async function saveFusionProject() {
        const text = byId('fusion-output').value.trim();
        if (!text) return Modal.alert('没有可保存的融合结果。', '提示');
        let data = {}; try { data = JSON.parse(text); } catch (_) { return Modal.alert('融合结果不是有效 JSON。', '提示'); }
        const title = String(data.title || '融合新书').trim();
        const name = await Modal.prompt('新书项目名称：', title);
        if (!name) return;
        try {
            const projectName = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim();
            const dir = path.join(process.cwd(), 'userdata', 'projects', projectName);
            fs.mkdirSync(path.join(dir, 'configs'), { recursive: true });
            const storyIdea = `《${title}》（融合创作）\n\n【世界观】\n${data.world || ''}\n\n【主角】\n${data.protagonist || ''}\n\n【配角】\n${data.supporting || ''}\n\n【核心冲突】\n${data.main_conflict || ''}\n\n【主线故事线】\n${data.storyline || ''}\n\n【分卷规划】\n${Array.isArray(data.arcs) ? data.arcs.join('\n') : (data.arcs || '')}\n\n【章节规划】\n${Array.isArray(data.chapters) ? data.chapters.join('\n') : (data.chapters || '')}\n\n【文风要点】\n${data.style_notes || ''}`;
            fs.writeFileSync(path.join(dir, 'configs', 'story-idea.json'), JSON.stringify({ storyIdea, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
            fs.writeFileSync(path.join(dir, 'configs', 'progress.json'), JSON.stringify({ maxChapter: 0, totalChapters: 0, consecutiveChapters: 0, nextChapter: 1, chapterList: [], chapters: {} }, null, 2), 'utf8');
            fs.mkdirSync(path.join(dir, 'storylines'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'storylines', '融合大纲参考.txt'), text, 'utf8');
            AppState.notify('projectListUpdated');
            await Modal.alert(`新书项目《${projectName}》已创建。`, '创建成功');
        } catch (error) { await Modal.alert(error.message, '创建失败'); }
    }

    // ============ 原创度 ============
    function renderOriginalityChecks() {
        const box = byId('originality-book-checks');
        if (!box) return;
        const items = books().filter(hasAnalysis);
        box.innerHTML = items.length ? items.map(b => `<label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" value="${b}">${b}</label>`).join('')
            : '暂无已解析小说';
    }

    function renderOriginalityResult(result) {
        const out = byId('originality-output');
        if (!out) return;
        const rows = (result.dimensions || []).map(d => `
            <tr>
                <td style="padding:6px;border:1px solid var(--theme-border);">${d.dimension}</td>
                <td style="padding:6px;border:1px solid var(--theme-border);">${d.similarity ?? '-'}%</td>
                <td style="padding:6px;border:1px solid var(--theme-border);">${d.risk || '-'}</td>
                <td style="padding:6px;border:1px solid var(--theme-border);">${d.sourceBook || '-'}</td>
                <td style="padding:6px;border:1px solid var(--theme-border);font-size:12px;">${d.suggestion || d.evidence || '-'}</td>
            </tr>`).join('');
        out.innerHTML = `<div style="font-size:15px;font-weight:600;margin-bottom:8px;">整体相似度：${result.overall_similarity ?? '-'}%</div>
            <table style="border-collapse:collapse;width:100%;font-size:12px;"><thead><tr><th style="padding:6px;border:1px solid var(--theme-border);">维度</th><th style="padding:6px;border:1px solid var(--theme-border);">相似度</th><th style="padding:6px;border:1px solid var(--theme-border);">风险</th><th style="padding:6px;border:1px solid var(--theme-border);">来源</th><th style="padding:6px;border:1px solid var(--theme-border);">建议/依据</th></tr></thead><tbody>${rows}</tbody></table>
            <p style="margin-top:8px;font-size:13px;color:var(--theme-muted);">${result.conclusion || ''}</p>`;
    }

    // ============ 故事圣经 ============
    function renderBibleProjects(preferred = '') {
        const sel = byId('bible-project');
        if (!sel) return;
        const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');
        const items = fs.existsSync(projectsRoot) ? fs.readdirSync(projectsRoot).filter(n => fs.statSync(path.join(projectsRoot, n)).isDirectory()) : [];
        sel.innerHTML = '<option value="">选择项目…</option>' + items.map(n => `<option value="${n}">${n}</option>`).join('');
        if (items.includes(preferred)) sel.value = preferred;
    }

    function renderBible() {
        const project = byId('bible-project').value;
        const type = byId('bible-tab-select').value;
        const out = byId('bible-output');
        if (!out) return;
        if (!project) { out.textContent = '请选择项目。'; return; }
        if (type === 'characters') {
            out.textContent = JSON.stringify(bible.loadCharacters(project), null, 2);
        } else if (type === 'foreshadowing') {
            out.textContent = JSON.stringify(bible.loadForeshadowing(project), null, 2);
        } else if (type === 'timeline') {
            out.textContent = JSON.stringify(bible.loadTimeline(project), null, 2);
        } else {
            const data = bible.load(project, type);
            out.textContent = data ? JSON.stringify(data, null, 2) : `暂无${byId('bible-tab-select').selectedOptions[0]?.textContent}档案。`;
        }
    }

    function addBibleEntry() {
        const project = byId('bible-project').value;
        const type = byId('bible-tab-select').value;
        const raw = byId('bible-entry').value.trim();
        if (!project) return Modal.alert('请先选择项目。', '提示');
        if (!raw) return Modal.alert('请输入条目内容。', '提示');
        try {
            let entry = {};
            try { entry = JSON.parse(raw); } catch (_) {
                raw.split('\n').forEach(line => {
                    const m = line.match(/^([^:：]+)[:：]\s*(.*)$/);
                    if (m) entry[m[1].trim()] = m[2].trim();
                });
            }
            if (type === 'characters') {
                if (!entry.name) return Modal.alert('人物档案需要 name 字段。', '提示');
                bible.upsertCharacter(project, entry);
            } else if (type === 'foreshadowing') {
                bible.addForeshadowing(project, entry);
            } else if (type === 'timeline') {
                bible.addTimelineEvent(project, entry);
            } else {
                const current = bible.load(project, type) || {};
                bible.save(project, type, { ...current, ...entry, updatedAt: new Date().toISOString() });
            }
            byId('bible-entry').value = '';
            renderBible();
            Modal.alert('已添加到故事圣经。', '成功');
        } catch (error) { Modal.alert(error.message, '错误'); }
    }

    // ============ 事件绑定 ============
    function refreshSelects() {
        const analysisSel = byId('analysis-book-select');
        if (analysisSel) {
            const items = books();
            analysisSel.innerHTML = '<option value="">选择已导入小说…</option>' + items.map(b => `<option value="${b}">${b}</option>`).join('');
        }
        renderCardSelects();
        renderCompareChecks();
        renderFusionChecks();
        renderOriginalityChecks();
    }

    if (exists('lib-book-list')) {
        byId('lib-parse-range').addEventListener('change', () => { byId('lib-parse-options').style.display = byId('lib-parse-range').value === 'partial' ? 'block' : 'none'; });
        byId('btn-lib-pause').addEventListener('click', () => { paused = true; setProgress('lib-progress', '解析已暂停。'); });
        byId('btn-lib-resume').addEventListener('click', () => { paused = false; setProgress('lib-progress', '已继续。'); });
        byId('lib-book-list').addEventListener('click', async e => {
            const del = e.target.closest('[data-lib-delete]');
            const re = e.target.closest('[data-lib-reupload]');
            const fix = e.target.closest('[data-lib-fix]');
            const parseBtn = e.target.closest('[data-lib-parse]');
            const analyzeBtn = e.target.closest('[data-lib-analyze]');
            const loadBtn = e.target.closest('[data-lib-load]');
            if (analyzeBtn) {
                await analyzeSelectedChapters(analyzeBtn.dataset.libAnalyze);
                return;
            }
            if (loadBtn) {
                const book = loadBtn.dataset.libLoad;
                const chapterDir = path.join(rewriteRoot, book, 'chapters');
                const chapterFiles = (await fs.promises.readdir(chapterDir)).filter(f => f.endsWith('.txt')).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
                const input = await Modal.prompt(`《${book}》共 ${chapterFiles.length} 章。\n输入要载入的章节号（单选，如 3）：`, '', '载入章节到仿写');
                if (input === null) return;
                const idx = Number(input.trim());
                if (!Number.isInteger(idx) || idx < 1 || idx > chapterFiles.length) return Modal.alert('章节号无效。', '提示');
                const source = document.getElementById('rewrite-source');
                if (source) source.value = await fs.promises.readFile(path.join(chapterDir, chapterFiles[idx - 1]), 'utf8');
                setProgress('lib-progress', `已载入《${book}》第${idx}章到仿写参考文本。`);
                const rewritePanel = document.querySelector('.rewrite-analysis-tabs')?.closest('.rewrite-library') || document.querySelector('.rewrite-analysis-tabs')?.parentElement;
                return;
            }
            if (parseBtn) {
                const book = parseBtn.dataset.libParse;
                const { range, maxPerChapter, maxTotal } = parseSettings();
                const button = parseBtn; const old = button.textContent;
                button.disabled = true; button.textContent = '解析中…';
                try {
                    await deepAnalyzeSelected(book, range, maxPerChapter, maxTotal);
                    setProgress('lib-progress', `《${book}》${range ? `第${range}章` : '整本'}解析完成${maxTotal ? `（字数上限${maxTotal}）` : ''}，报告已保存，可用于对比/融合/卡片。`);
                    renderLibrary(); refreshSelects();
                } catch (error) {
                    setProgress('lib-progress', `《${book}》解析失败：${error.message}`);
                } finally {
                    button.disabled = false; button.textContent = old;
                }
                return;
            }
            if (fix) {
                const { fixed, skipped } = fixGarbledBook(fix.dataset.libFix);
                setProgress('lib-progress', `《${fix.dataset.libFix}》修复完成：转码 ${fixed} 个章节；${skipped} 个章节为正常 UTF-8 或损坏严重已跳过（需重新上传原始文件）。`);
                renderLibrary();
                return;
            }
            if (del) {
                if (!await Modal.confirm(`确定删除《${del.dataset.libDelete}》吗？`, '删除素材')) return;
                fs.rmSync(path.join(rewriteRoot, del.dataset.libDelete), { recursive: true, force: true });
                renderLibrary(); refreshSelects();
            }
            if (re) {
                const input = document.createElement('input'); input.type = 'file'; input.accept = '.txt,.docx,.epub';
                input.addEventListener('change', async ev => {
                    const file = ev.target.files?.[0]; if (!file) return;
                    try {
                        const parsed = parseNovelFile(file.path);
                        const dir = path.join(rewriteRoot, re.dataset.libReupload, 'chapters');
                        fs.mkdirSync(dir, { recursive: true });
                        parsed.chapters.forEach((chapter, index) => fs.writeFileSync(path.join(dir, `${String(index + 1).padStart(4, '0')}_${chapter.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 60)}.txt`), chapter.content, 'utf8'));
                        fs.writeFileSync(path.join(rewriteRoot, re.dataset.libReupload, 'meta.json'), JSON.stringify({ name: re.dataset.libReupload, sourceFile: file.name, format: parsed.format, chapterCount: parsed.chapters.length, importedAt: new Date().toISOString(), status: 'imported' }, null, 2), 'utf8');
                        setProgress('lib-progress', `《${re.dataset.libReupload}》重新上传完成，共 ${parsed.chapters.length} 章。`);
                        renderLibrary();
                    } catch (error) { Modal.alert(error.message, '重新上传失败'); }
                });
                input.click();
            }
        });
        renderLibrary();
    }

    if (exists('btn-analysis-deep')) {
        byId('btn-analysis-deep').addEventListener('click', async () => {
            const book = byId('analysis-book-select').value;
            if (!book) return Modal.alert('请先选择素材书。', '提示');
            const range = byId('analysis-range').value.trim();
            const button = byId('btn-analysis-deep'); const old = button.textContent;
            button.disabled = true; button.textContent = '解析中…';
            try {
                const report = await deepAnalyzeSelected(book, range);
                renderReport(report);
                setProgress('analysis-progress', `《${book}》${range ? `第${range}章` : '全书'}解析完成，报告已保存。`);
                renderCardSelects();
            } catch (error) { Modal.alert(`解析失败：${error.message}`, '错误'); }
            finally { button.disabled = false; button.textContent = old; }
        });
        byId('btn-analysis-plotchain').addEventListener('click', async () => {
            const book = byId('analysis-book-select').value;
            if (!book) return Modal.alert('请先选择素材书。', '提示');
            const range = byId('analysis-range').value.trim();
            const button = byId('btn-analysis-plotchain'); const old = button.textContent;
            button.disabled = true; button.textContent = '拆解中…';
            try {
                const { records: chapters } = await readChapterRecords(book);
                const nodes = await buildPlotChain({ title: book, chapters, llm, range, onProgress: r => setProgress('analysis-progress', `剧情链拆解中… ${Math.round(r * 100)}%`) });
                fs.writeFileSync(path.join(rewriteRoot, book, 'plot-chain.json'), JSON.stringify(nodes, null, 2), 'utf8');
                renderPlotChain(book);
                setProgress('analysis-progress', `《${book}》${range ? `第${range}章` : '全书'}剧情链拆解完成。`);
            } catch (error) { Modal.alert(`拆解失败：${error.message}`, '错误'); }
            finally { button.disabled = false; button.textContent = old; }
        });
        byId('analysis-book-select').addEventListener('change', () => {
            const book = byId('analysis-book-select').value;
            if (!book) return;
            const report = readJson(path.join(rewriteRoot, book, 'analysis.json'));
            renderReport(report);
            renderPlotChain(book, byId('plotchain-filter').value);
        });
        byId('plotchain-filter').addEventListener('change', () => {
            const book = byId('analysis-book-select').value;
            if (book) renderPlotChain(book, byId('plotchain-filter').value);
        });
        document.querySelectorAll('[data-analysis-tab]').forEach(tab => tab.addEventListener('click', () => {
            document.querySelectorAll('[data-analysis-tab]').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            byId('analysis-report').style.display = tab.dataset.analysisTab === 'report' ? 'block' : 'none';
            byId('analysis-plotchain').style.display = tab.dataset.analysisTab === 'plotchain' ? 'block' : 'none';
        }));
        refreshSelects();
    }

    if (exists('btn-compare-local')) {
        async function ensureAnalysisForCompare(books, range) {
            if (!range) return;
            for (const book of books) {
                const existing = readJson(path.join(rewriteRoot, book, 'analysis.json'));
                if (existing?.range && range && existing.range.start === Number(range.split('-')[0]) && existing.range.end === Number(range.split('-')[1])) continue;
                setProgress('compare-progress', `正在按第${range}章解析《${book}》…`);
                await deepAnalyzeSelected(book, range);
            }
        }
        byId('btn-compare-local').addEventListener('click', async () => {
            const selected = checkedBooks('compare-book-checks');
            if (selected.length < 2) return Modal.alert('请至少选择两本已解析的书。', '提示');
            const range = byId('compare-range').value.trim();
            const button = byId('btn-compare-local'); const old = button.textContent;
            button.disabled = true; button.textContent = '准备中…';
            try {
                await ensureAnalysisForCompare(selected, range);
                renderCompareTable(compare.localCompare(selected));
            } catch (error) { Modal.alert(error.message, '对比失败'); }
            finally { button.disabled = false; button.textContent = old; }
        });
        byId('btn-compare-ai').addEventListener('click', async () => {
            const selected = checkedBooks('compare-book-checks');
            if (selected.length < 2) return Modal.alert('请至少选择两本已解析的书。', '提示');
            const range = byId('compare-range').value.trim();
            const button = byId('btn-compare-ai'); const old = button.textContent;
            button.disabled = true; button.textContent = 'AI 对比中…';
            try {
                await ensureAnalysisForCompare(selected, range);
                renderCompareTable(await compare.aiCompare(selected, llm));
            }
            catch (error) { Modal.alert(error.message, '对比失败'); }
            finally { button.disabled = false; button.textContent = old; }
        });
        renderCompareChecks();
    }

    if (exists('btn-cards-generate')) {
        byId('btn-cards-generate').addEventListener('click', () => {
            const book = byId('cards-book-select').value;
            if (!book) return Modal.alert('请先选择素材书。', '提示');
            const report = readJson(path.join(rewriteRoot, book, 'analysis.json'));
            if (!report) return Modal.alert('该书还没有解析报告，请先在「单本解析」中解析。', '提示');
            const added = cards.generateFromReport(book, report);
            renderCards(book, byId('cards-type-filter').value);
            Modal.alert(added ? `已生成 ${added} 张卡片（已存在的未重复生成）。` : '没有新增卡片（可能已全部生成）。', '完成');
        });
        byId('cards-book-select').addEventListener('change', () => renderCards(byId('cards-book-select').value, byId('cards-type-filter').value));
        byId('cards-type-filter').addEventListener('change', () => renderCards(byId('cards-book-select').value, byId('cards-type-filter').value));
        byId('cards-list').addEventListener('click', async e => {
            const action = e.target.closest('[data-card-action]');
            if (!action) return;
            const cardId = action.dataset.cardId;
            const book = byId('cards-book-select').value;
            const targetBook = book || cards.allCards().find(c => c.id === cardId)?.sourceBook;
            if (!targetBook) return;
            if (action.dataset.cardAction === 'delete') {
                if (!await Modal.confirm('确定删除这张卡片吗？', '删除卡片')) return;
                cards.deleteCard(targetBook, cardId);
            } else if (action.dataset.cardAction === 'lock') {
                const list = cards.loadCards(targetBook); const card = list.find(c => c.id === cardId);
                cards.updateCard(targetBook, cardId, { locked: !card?.locked });
            } else if (action.dataset.cardAction === 'fav') {
                const list = cards.loadCards(targetBook); const card = list.find(c => c.id === cardId);
                cards.updateCard(targetBook, cardId, { favorite: !card?.favorite });
            } else if (action.dataset.cardAction === 'save') {
                const textarea = e.target.closest('.card-item')?.querySelector('[data-card-edit]');
                if (textarea) cards.updateCard(targetBook, cardId, { summary: textarea.value.trim() });
            }
            renderCards(byId('cards-book-select').value, byId('cards-type-filter').value);
        });
        renderCardSelects();
    }

    if (exists('btn-fusion-directions')) {
        byId('btn-fusion-directions').addEventListener('click', async () => {
            const button = byId('btn-fusion-directions'); const old = button.textContent;
            button.disabled = true; button.textContent = '生成方向中…';
            try { await generateDirections(); }
            catch (error) { Modal.alert(`生成失败：${error.message}`, '错误'); }
            finally { button.disabled = false; button.textContent = old; }
        });
        byId('fusion-directions').addEventListener('click', e => {
            const el = e.target.closest('[data-direction]');
            if (!el) return;
            fusionSelected = Number(el.dataset.direction);
            renderDirections();
        });
        byId('btn-fusion-build').addEventListener('click', async () => {
            const button = byId('btn-fusion-build'); const old = button.textContent;
            button.disabled = true; button.textContent = '生成大纲中…';
            try { await buildFusionOutline(); Modal.alert('新书大纲已生成，可编辑后保存为新书项目。', '完成'); }
            catch (error) { Modal.alert(`生成失败：${error.message}`, '错误'); }
            finally { button.disabled = false; button.textContent = old; }
        });
        byId('btn-fusion-save').addEventListener('click', saveFusionProject);
        renderFusionChecks();
    }

    if (exists('btn-originality-local')) {
        byId('btn-originality-local').addEventListener('click', () => {
            const story = byId('originality-story').value.trim();
            if (!story) return Modal.alert('请先粘贴新故事文本。', '提示');
            const selected = checkedBooks('originality-book-checks');
            const reports = selected.map(b => ({ name: b, report: readJson(path.join(rewriteRoot, b, 'analysis.json')) })).filter(x => x.report);
            renderOriginalityResult(checker.localCheck(story, reports));
        });
        byId('btn-originality-ai').addEventListener('click', async () => {
            const story = byId('originality-story').value.trim();
            if (!story) return Modal.alert('请先粘贴新故事文本。', '提示');
            const selected = checkedBooks('originality-book-checks');
            if (!selected.length) return Modal.alert('请至少选择一本素材书。', '提示');
            const button = byId('btn-originality-ai'); const old = button.textContent;
            button.disabled = true; button.textContent = '检测中…';
            try {
                const result = await checker.aiCheck(story, selected, llm, byId('originality-intensity').value);
                renderOriginalityResult(result);
            } catch (error) { Modal.alert(error.message, '检测失败'); }
            finally { button.disabled = false; button.textContent = old; }
        });
        renderOriginalityChecks();
    }

    if (exists('bible-project')) {
        byId('btn-bible-refresh').addEventListener('click', renderBible);
        byId('btn-bible-add').addEventListener('click', addBibleEntry);
        byId('bible-project').addEventListener('change', renderBible);
        byId('bible-tab-select').addEventListener('change', renderBible);
        renderBibleProjects();
    }

    AppState.subscribe((type) => {
        if (type === 'projectListUpdated') renderBibleProjects();
        if (type === 'libraryUpdated') { renderLibrary(); refreshSelects(); renderPlotbank(); renderPlotbankPromptTypes(); renderLatestMaterialTimeline(); }
    });

    window.MaterialLibraryAPI = {
        analyzeChapters: analyzeChapterNumbers,
        showCardsForBook(book) {
            renderCardSelects(book);
            renderCards(book, byId('cards-type-filter')?.value || '');
        }
    };

    // ===== 剧情窗口事件 =====
    if (exists('btn-plotbank-merge')) {
        byId('btn-plotbank-merge').addEventListener('click', mergePlotbank);
        byId('btn-plotbank-save').addEventListener('click', savePlotbank);
        byId('btn-plotbank-refresh').addEventListener('click', () => { renderPlotbank(); renderPlotbankPromptTypes(); });
        byId('plotbank-list').addEventListener('click', async e => {
            const copyBatch = e.target.closest('[data-copy-batch]');
            const copyBook = e.target.closest('[data-copy-book]');
            if (copyBatch) {
                const [book, bi] = copyBatch.dataset.copyBatch.split('::');
                const data = loadElements(book);
                if (data?.batches?.[Number(bi)]) {
                    await copyText(batchText(book, data.batches[Number(bi)]));
                    setProgress('plotbank-progress', `《${book}》第 ${(data.batches[Number(bi)].chapters || []).join('、')} 章解析报告已复制。`);
                }
            } else if (copyBook) {
                const book = copyBook.dataset.copyBook;
                const data = loadElements(book);
                if (data?.batches?.length) {
                    const all = data.batches.map(b => batchText(book, b)).join('\n\n');
                    await copyText(all);
                    setProgress('plotbank-progress', `《${book}》全部 ${data.batches.length} 批解析报告已复制。`);
                }
            }
        });
        renderPlotbank();
        renderPlotbankPromptTypes();
    }
    renderLatestMaterialTimeline();
})();
