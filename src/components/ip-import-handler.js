// IP 孵化中心 - 导入已写章节：解析文件 → 导入到项目（新建或已有）→ 存正文 → 生成下一章大纲
(function () {
    const fs = require('fs');
    const path = require('path');
    const NovelParser = require('../utils/novel-parser');
    const PromptManager = require('../utils/prompt-manager');
    const OutlineGenerator = require('../utils/outline-generator');
    const IPIncubationManager = require('../utils/ip-incubation-manager');
    const LLMManager = require('../utils/llm-manager');
    const { parseJsonLoose } = require('../utils/novel-analysis');
    const { buildChapterFilename, findChapterFile } = require('../utils/chapter-file-manager');
    const AppState = require('../utils/app-state');

    const byId = id => document.getElementById(id);
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
    if (!byId('ip-import-file')) return;

    // 已写稿件属于“审核与修改”，不是创意孵化。启动时把整块工具移入审核页。
    const importCard = byId('ip-import-file').closest('.ip-import-card');
    const reviewPage = byId('page-review');
    const reviewWorkspace = reviewPage?.querySelector('.review-workspace');
    if (importCard && reviewPage) reviewPage.insertBefore(importCard, reviewWorkspace || reviewPage.lastChild);

    let parsed = null; // { title, chapters, format }
    let importedProject = '';

    function log(message) {
        const el = byId('ip-import-log');
        if (el) el.textContent = message;
    }

    function setStatus(text) {
        const el = byId('ip-import-status');
        if (el) el.textContent = text;
    }

    function fillProjectSelect(preferred = '') {
        const sel = byId('ip-import-project-select');
        if (!sel) return;
        const manager = new IPIncubationManager();
        const items = (manager.listProjects ? manager.listProjects() : []).filter(n => !n.startsWith('__'));
        sel.innerHTML = '<option value="__new__">＋ 新建项目…</option>' + items.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
        const wrap = byId('ip-import-new-name-wrap');
        if (preferred && items.includes(preferred)) {
            sel.value = preferred;
            if (wrap) wrap.style.display = 'none';
        } else {
            sel.value = '__new__';
            if (wrap) wrap.style.display = 'flex';
        }
    }

    function targetProjectName() {
        const sel = byId('ip-import-project-select');
        if (!sel) return '';
        if (sel.value !== '__new__') return sel.value;
        return byId('ip-import-project-name').value.trim();
    }

    function readProgress(projectDir) {
        try {
            return JSON.parse(fs.readFileSync(path.join(projectDir, 'configs', 'progress.json'), 'utf8'));
        } catch (_) {
            return { maxChapter: 0, nextChapter: 1, chapterList: [], chapters: {} };
        }
    }

    function writeProgress(projectDir, progress) {
        fs.writeFileSync(path.join(projectDir, 'configs', 'progress.json'), JSON.stringify(progress, null, 2), 'utf8');
    }

    byId('btn-ip-import-pick').addEventListener('click', () => byId('ip-import-file').click());

    byId('ip-import-project-select').addEventListener('change', () => {
        const sel = byId('ip-import-project-select');
        const wrap = byId('ip-import-new-name-wrap');
        if (wrap) wrap.style.display = sel.value === '__new__' ? 'flex' : 'none';
    });

    byId('ip-import-file').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
            parsed = NovelParser.parseNovelFile(file.path);
            byId('ip-import-file-name').textContent = `${file.name}（${parsed.format}，识别到 ${parsed.chapters.length} 章）`;
            renderPreview(parsed);
            setStatus('已解析');
            log('文件解析完成，勾选要导入的章节后点击「导入章节」。');
            const sel = byId('ip-import-project-select');
            if (sel && sel.value === '__new__') {
                byId('ip-import-project-name').value = parsed.title.slice(0, 40);
            }
        } catch (error) {
            byId('ip-import-file-name').textContent = file.name;
            setStatus('解析失败');
            await Modal.alert(error.message, '解析失败');
        }
    });

    function renderPreview(result) {
        const box = byId('ip-import-preview');
        if (!box) return;
        if (!result.chapters.length) {
            box.innerHTML = '<div class="page-hint">未识别到章节内容。</div>';
            return;
        }
        const rows = result.chapters.map((ch, i) => {
            const title = (ch.title || `第${i + 1}章`).slice(0, 40);
            const len = (ch.content || '').replace(/\s/g, '').length;
            return `<label style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px dashed var(--theme-border);font-size:13px;">
                <input type="checkbox" class="ip-import-chk" data-idx="${i}" checked>
                <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(title)}</span>
                <span style="color:var(--theme-muted,#999);font-size:12px;">${len} 字</span>
            </label>`;
        }).join('');
        box.innerHTML = `<div class="form-label" style="margin:10px 0 4px;">📄 识别到的章节（${result.chapters.length} 章，勾选导入）</div>${rows}`;
    }

    async function importChapters() {
        if (!parsed) return Modal.alert('请先选择并解析章节文件。', '提示');
        const target = targetProjectName();
        if (!target) return Modal.alert('请输入新项目名称，或选择要导入的已有项目。', '提示');

        const selected = [...document.querySelectorAll('.ip-import-chk:checked')].map(cb => Number(cb.dataset.idx));
        if (!selected.length) return Modal.alert('请至少勾选一章。', '提示');

        const manager = new IPIncubationManager();
        const safe = manager.safeProjectName(target);
        const projectDir = path.join(process.cwd(), 'userdata', 'projects', safe);
        const isNewProject = !fs.existsSync(projectDir);
        const sel = byId('ip-import-project-select');
        if (sel && sel.value === '__new__' && !isNewProject) {
            return Modal.alert(`项目《${safe}》已存在，请在下拉中选择它。`, '提示');
        }

        const btn = byId('btn-ip-import-run');
        const old = btn.textContent;
        btn.disabled = true;
        btn.textContent = '导入中…';
        try {
            // 1. 项目结构（已有项目则跳过 prompts/story-idea 初始化，保留原配置）
            if (isNewProject) {
                ['configs', 'data', 'chapters', 'storylines', 'ip-assets'].forEach(d => fs.mkdirSync(path.join(projectDir, d), { recursive: true }));
                new PromptManager().savePrompts(safe, { category: 'xuanhuan', totalChapters: 1000 });
                fs.writeFileSync(path.join(projectDir, 'configs', 'story-idea.json'), JSON.stringify({ storyIdea: '', updatedAt: new Date().toISOString() }, null, 2), 'utf8');
            } else {
                ['chapters', 'storylines', 'ip-assets'].forEach(d => fs.mkdirSync(path.join(projectDir, d), { recursive: true }));
            }

            // 2. 保存章节正文：已有项目从现有 maxChapter+1 续接编号
            const progress = readProgress(projectDir);
            const existingMax = Number(progress.maxChapter || 0);
            const chaptersInfo = { ...(progress.chapters || {}) };
            let num = existingMax;
            for (const idx of selected) {
                num += 1;
                const ch = parsed.chapters[idx];
                const content = String(ch.content || '').trim();
                const filename = buildChapterFilename(num, content, ch.title || '');
                fs.writeFileSync(path.join(projectDir, 'chapters', filename), content, 'utf8');
                chaptersInfo[num] = {
                    title: ch.title || '',
                    wordCount: content.replace(/\s/g, '').length,
                    updatedAt: new Date().toISOString(),
                    file: filename
                };
            }

            // 3. 更新进度（保留原有 totalChapters 等设置）
            writeProgress(projectDir, {
                maxChapter: num,
                totalChapters: progress.totalChapters || num,
                consecutiveChapters: num,
                nextChapter: num + 1,
                chapterList: Object.keys(chaptersInfo).map(Number),
                chapters: chaptersInfo
            });

            importedProject = safe;
            byId('ip-import-project-name').value = '';
            byId('btn-ip-import-outline').disabled = false;
            byId('btn-ip-import-rebuild').disabled = false;
            setStatus(`已导入 ${selected.length} 章`);
            log(`${isNewProject ? '创建' : '追加到'}《${safe}》：已导入 ${selected.length} 章正文（第${existingMax + 1}—${num}章）。现在可以解析生成下一章大纲。`);
            // 刷新 IP 项目列表
            const ipSel = byId('ip-project-select');
            if (ipSel) {
                const items = manager.listProjects();
                ipSel.innerHTML = '<option value="">选择项目…</option>' + items.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
                ipSel.value = safe;
            }
            AppState.setNovel(safe);
            fillProjectSelect(safe);
            await Modal.alert(`${isNewProject ? '项目' : ''}《${safe}》已${isNewProject ? '创建并' : ''}导入 ${selected.length} 章正文。\n\n点击「解析生成下一章大纲」即可基于已导入内容生成第 ${num + 1} 章大纲。`, '导入成功');
        } catch (error) {
            log(`导入失败：${error.message}`);
            await Modal.alert(error.message, '导入失败');
        } finally {
            btn.disabled = false;
            btn.textContent = old;
        }
    }

    async function generateImportOutline() {
        if (!importedProject) return Modal.alert('请先导入章节。', '提示');
        const projectDir = path.join(process.cwd(), 'userdata', 'projects', importedProject);
        const progress = readProgress(projectDir);
        const next = Number(progress.nextChapter || 1);
        let idea = '';
        try { idea = JSON.parse(fs.readFileSync(path.join(projectDir, 'configs', 'story-idea.json'), 'utf8')).storyIdea || ''; } catch (_) { /* ignore */ }

        const btn = byId('btn-ip-import-outline');
        const old = btn.textContent;
        btn.disabled = true;
        btn.textContent = '生成中…';
        log(`正在基于已导入正文解析生成第 ${next} 章大纲…`);
        try {
            const generator = new OutlineGenerator();
            const outline = await generator.generateNextOutline(importedProject, next, idea, { temperature: 0.75 });
            setStatus(`第 ${next} 章大纲已生成`);
            log(`第 ${next} 章《${outline.chapterTitle}》大纲已生成并保存。`);
            AppState.setNovel(importedProject);
            await Modal.alert(`第 ${next} 章《${outline.chapterTitle}》大纲已生成！\n\n大纲已保存到 storylines/。可以到「章节创作台」继续确认并生成正文。`, '大纲生成成功');
        } catch (error) {
            log(`大纲生成失败：${error.message}`);
            await Modal.alert(`大纲生成失败：\n\n${error.message}`, '错误');
        } finally {
            btn.disabled = false;
            btn.textContent = old;
        }
    }

    async function rebuildImportedArchives() {
        if (!importedProject) return Modal.alert('请先导入章节。', '提示');
        const projectDir = path.join(process.cwd(), 'userdata', 'projects', importedProject);
        const progress = readProgress(projectDir);
        const chapterNumbers = Object.keys(progress.chapters || {}).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
        if (!chapterNumbers.length) return Modal.alert('项目中没有可分析的章节。', '提示');
        const chosen = [...new Set([...chapterNumbers.slice(0, 3), ...chapterNumbers.slice(-10)])];
        const samples = chosen.map(index => {
            const entry = findChapterFile(path.join(projectDir, 'chapters'), index);
            if (!entry) return '';
            return `【第${index}章】\n${fs.readFileSync(entry.fullPath, 'utf8')}`;
        }).filter(Boolean).join('\n\n').slice(0, 60000);
        const button = byId('btn-ip-import-rebuild');
        const old = button.textContent;
        button.disabled = true;
        button.textContent = '正在重建…';
        log(`正在从开篇与最近章节逆向整理《${importedProject}》的设定、人物、故事线和续写档案…`);
        try {
            const raw = await new LLMManager().callLLM([
                { role: 'system', content: '你是长篇小说迁移编辑。只根据提供的原文章节重建可继续创作的项目档案，事实不足处明确写“待确认”，不得脑补。人物状态必须区分初始设定与当前变化；时间线必须按已发生事件排序；伏笔必须区分已埋设、已回收和疑似线索。只返回严格JSON对象，字段为theme、world、characters、storyline、foreshadowing、relationships、timeline；每个字段值都是可保存的中文Markdown字符串。不要解释，不要代码块。' },
                { role: 'user', content: `【项目】${importedProject}\n【取样说明】开篇最多3章 + 最近最多10章；未提供的中间事实不得推断。\n\n${samples}` }
            ], { temperature: 0.15, maxTokens: 10000 });
            const data = parseJsonLoose(raw);
            const manager = new IPIncubationManager();
            manager.initializeProject(importedProject, manager.loadManifest(importedProject).idea || '由已导入正文逆向重建');
            const mapping = {
                'core-theme': data.theme,
                world: data.world,
                protagonists: data.characters,
                storyline: data.storyline,
                foreshadowing: data.foreshadowing,
                relationships: data.relationships,
                timeline: data.timeline
            };
            const saved = [];
            const preserved = [];
            Object.entries(mapping).forEach(([assetId, content]) => {
                if (!String(content || '').trim()) return;
                if (manager.loadAsset(importedProject, assetId)) preserved.push(manager.assetDefinition(assetId).label);
                else {
                    manager.saveAsset(importedProject, assetId, content);
                    saved.push(manager.assetDefinition(assetId).label);
                }
            });
            log(`逆向重建完成：新建 ${saved.join('、') || '无'}${preserved.length ? `；已有档案未覆盖：${preserved.join('、')}` : ''}。`);
            setStatus('设定档案已重建');
            AppState.notify('projectContextUpdated', { projectName: importedProject });
            await Modal.alert(`已从正文重建设定档案。\n\n新建：${saved.join('、') || '无'}${preserved.length ? `\n为保护手工内容，未覆盖已有档案：${preserved.join('、')}` : ''}\n\n这些档案会同步用于章节创作和续写。`, '重建完成');
        } catch (error) {
            log(`设定档案重建失败：${error.message}`);
            await Modal.alert(error.message, '重建失败');
        } finally {
            button.disabled = false;
            button.textContent = old;
        }
    }

    byId('btn-ip-import-run').addEventListener('click', importChapters);
    byId('btn-ip-import-rebuild').addEventListener('click', rebuildImportedArchives);
    byId('btn-ip-import-outline').addEventListener('click', generateImportOutline);

    // ===== 粘贴保存章节 =====
    const ChapterOutlineSync = require('../utils/chapter-outline-sync');

    function pasteProjectName() {
        const sel = byId('ip-import-project-select');
        if (!sel) return '';
        if (sel.value !== '__new__') return sel.value;
        return byId('ip-import-project-name').value.trim();
    }

    async function savePastedChapter() {
        const content = String(byId('ip-paste-content').value || '').trim();
        if (!content) return Modal.alert('请先粘贴章节内容。', '提示');
        const project = pasteProjectName();
        if (!project) return Modal.alert('请先选择或新建项目（使用上方「导入到项目」）。', '提示');
        const manager = new IPIncubationManager();
        const safe = manager.safeProjectName(project);
        const projectDir = path.join(process.cwd(), 'userdata', 'projects', safe);
        const isNewProject = !fs.existsSync(projectDir);
        const sel = byId('ip-import-project-select');
        if (sel && sel.value === '__new__' && !isNewProject) {
            return Modal.alert(`项目《${safe}》已存在，请在下拉中选择它。`, '提示');
        }
        if (isNewProject) {
            ['configs', 'data', 'chapters', 'storylines', 'ip-assets'].forEach(d => fs.mkdirSync(path.join(projectDir, d), { recursive: true }));
            new PromptManager().savePrompts(safe, { category: 'xuanhuan', totalChapters: 1000 });
            fs.writeFileSync(path.join(projectDir, 'configs', 'story-idea.json'), JSON.stringify({ storyIdea: '', updatedAt: new Date().toISOString() }, null, 2), 'utf8');
        } else {
            fs.mkdirSync(path.join(projectDir, 'chapters'), { recursive: true });
        }

        const progress = readProgress(projectDir);
        const existingMax = Number(progress.maxChapter || 0);
        let index = Number(byId('ip-paste-chapter-index').value);
        if (!Number.isInteger(index) || index < 1) index = existingMax + 1;

        const title = String(byId('ip-paste-title').value || '').trim();
        const filename = buildChapterFilename(index, content, title || '第' + index + '章');
        fs.writeFileSync(path.join(projectDir, 'chapters', filename), content, 'utf8');

        const chaptersInfo = { ...(progress.chapters || {}) };
        chaptersInfo[index] = {
            title: title || '',
            wordCount: content.replace(/\s/g, '').length,
            updatedAt: new Date().toISOString(),
            file: filename
        };
        const maxChapter = Math.max(existingMax, index);
        writeProgress(projectDir, {
            maxChapter,
            totalChapters: progress.totalChapters || maxChapter,
            consecutiveChapters: maxChapter,
            nextChapter: maxChapter + 1,
            chapterList: Object.keys(chaptersInfo).map(Number),
            chapters: chaptersInfo
        });

        importedProject = safe;
        byId('ip-paste-chapter-index').value = '';
        byId('ip-paste-title').value = '';
        byId('btn-ip-paste-sync').disabled = false;
        setStatus(`已保存第${index}章`);
        byId('ip-paste-log').textContent = `《${safe}》第${index}章已保存（${filename}）。可点「同步大纲」为该章生成大纲。`;
        const ipSel = byId('ip-project-select');
        if (ipSel) {
            const items = manager.listProjects();
            ipSel.innerHTML = '<option value="">选择项目…</option>' + items.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
            ipSel.value = safe;
        }
        AppState.setNovel(safe);
        fillProjectSelect(safe);
        await Modal.alert(`《${safe}》第${index}章已保存为「${filename}」。\n\n可点击「同步大纲」生成该章大纲。`, '保存成功');
    }

    async function syncPastedOutline() {
        if (!importedProject) return Modal.alert('请先保存章节。', '提示');
        const projectDir = path.join(process.cwd(), 'userdata', 'projects', importedProject);
        const progress = readProgress(projectDir);
        const index = Math.max(1, Number(progress.maxChapter || 1));
        const entry = findChapterFile(path.join(projectDir, 'chapters'), index);
        if (!entry) return Modal.alert(`找不到第${index}章正文，无法同步大纲。`, '提示');
        const content = fs.readFileSync(entry.fullPath, 'utf8');
        const btn = byId('btn-ip-paste-sync');
        const old = btn.textContent;
        btn.disabled = true;
        btn.textContent = '同步中…';
        byId('ip-paste-log').textContent = `正在为第${index}章生成大纲…`;
        try {
            const syncer = new ChapterOutlineSync();
            const result = await syncer.sync(importedProject, index, content);
            byId('ip-paste-log').textContent = `第${index}章大纲已同步生成：${result.file || '已保存'}`;
            await Modal.alert(`第${index}章大纲已同步生成。\n\n可到「章节创作台」选择该章节继续创作下一章。`, '大纲同步完成');
        } catch (error) {
            byId('ip-paste-log').textContent = `大纲同步失败：${error.message}`;
            await Modal.alert(error.message, '同步失败');
        } finally {
            btn.disabled = false;
            btn.textContent = old;
        }
    }

    byId('btn-ip-paste-save').addEventListener('click', savePastedChapter);
    byId('btn-ip-paste-sync').addEventListener('click', syncPastedOutline);
    fillProjectSelect();
})();
