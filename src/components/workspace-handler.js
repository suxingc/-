(function () {
    const fs = require('fs');
    const path = require('path');
    const { shell, ipcRenderer } = require('electron');
    const LLMManager = require('../utils/llm-manager');
    const NovelManager = require('../utils/novel-manager');
    const NovelGenerator = require('../utils/novel-generator');
    const ChapterOutlineSync = require('../utils/chapter-outline-sync');
    const PromptManager = require('../utils/prompt-manager');
    const AppState = require('../utils/app-state');
    const { chapterNumber, buildChapterFilename, findChapterFile, findOutlineFile } = require('../utils/chapter-file-manager');

    const llm = new LLMManager();
    const novels = new NovelManager();
    const chapterGenerator = new NovelGenerator();
    const chapterOutlineSync = new ChapterOutlineSync();
    const prompts = new PromptManager();
    const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');
    const rewriteLibraryRoot = path.join(process.cwd(), 'userdata', 'rewrite-library');
    let rewriteAnalysisData = {};
    let loadedChapterContent = '';
    let rewriteChapterLoadToken = 0;

    function safeProjectName(value) {
        const name = String(value || '').trim();
        if (!name) throw new Error('请输入小说名称。');
        if (name === '.' || name === '..' || /[<>:"/\\|?*\x00-\x1f]/.test(name)) {
            throw new Error('小说名称包含 Windows 文件名不允许的字符。');
        }
        return name;
    }

    function projectDir(projectName) {
        return path.join(projectsRoot, safeProjectName(projectName));
    }

    function listFiles(directory, extension) {
        if (!fs.existsSync(directory)) return [];
        return fs.readdirSync(directory)
            .filter(file => !extension || file.toLowerCase().endsWith(extension))
            .map(file => ({ file, fullPath: path.join(directory, file), stat: fs.statSync(path.join(directory, file)) }))
            .filter(item => item.stat.isFile())
            .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    }

    function chapterFiles(projectName) {
        return listFiles(path.join(projectDir(projectName), 'chapters'), '.txt')
            .sort((a, b) => chapterNumber(a.file) - chapterNumber(b.file));
    }

    function latestJson(projectName, prefix, suffix = '.json') {
        const files = listFiles(path.join(projectDir(projectName), 'data'), '.json')
            .filter(item => item.file.startsWith(prefix) && item.file.endsWith(suffix));
        if (!files.length) return null;
        try { return JSON.parse(fs.readFileSync(files[0].fullPath, 'utf8')); } catch (_) { return null; }
    }

    function projectContext(projectName) {
        if (!projectName) return '';
        const character = latestJson(projectName, 'chapter_', '_state.json');
        const world = latestJson(projectName, 'world_bible_');
        const config = prompts.loadPrompts(projectName);
        const forbiddenPath = path.join(projectDir(projectName), 'configs', 'forbidden-rules.txt');
        const timelinePath = path.join(projectDir(projectName), 'configs', 'timeline.txt');
        const forbidden = fs.existsSync(forbiddenPath) ? fs.readFileSync(forbiddenPath, 'utf8').trim() : '';
        const timeline = fs.existsSync(timelinePath) ? fs.readFileSync(timelinePath, 'utf8').trim() : '';
        const parts = [];
        if (config?.creationRules) parts.push(`【项目创作规则】\n${config.creationRules}`);
        if (character) parts.push(`【当前角色状态】\n${JSON.stringify(character, null, 2)}`);
        if (world) parts.push(`【世界设定】\n${JSON.stringify(world, null, 2)}`);
        if (forbidden) parts.push(`【绝对禁区】\n${forbidden}`);
        if (timeline) parts.push(`【已确认时间线】\n${timeline}`);
        return parts.join('\n\n');
    }

    function switchPage(target) {
        if (window.navigateToPage) window.navigateToPage(target);
        else document.querySelector(`.menu-item[data-page="${target}"]`)?.click();
    }

    function refreshProjectSelects(selectedName) {
        const projects = novels.listProjects();
        document.querySelectorAll('.project-select').forEach(select => {
            const current = selectedName || select.value || AppState.getNovel() || '';
            select.innerHTML = '<option value="">选择小说项目…</option>';
            projects.forEach(project => {
                const option = document.createElement('option');
                option.value = project;
                option.textContent = project;
                select.appendChild(option);
            });
            if (projects.includes(current)) select.value = current;
        });
        refreshProgress();
    }

    document.querySelectorAll('.quick-nav').forEach(button => {
        button.addEventListener('click', () => switchPage(button.dataset.target));
    });

    document.getElementById('btn-create-project')?.addEventListener('click', async () => {
        try {
            const projectName = safeProjectName(document.getElementById('project-name-input').value);
            const existed = novels.listProjects().includes(projectName);
            novels.createProject(projectName);
            const authorRole = document.getElementById('prompt-writer-role').value;
            const creationRules = document.getElementById('prompt-writing-rules').value;
            prompts.savePrompts(projectName, {
                category: document.getElementById('prompt-category-select').value || 'xuanhuan',
                authorRole,
                creationRules,
                totalChapters: Number(document.getElementById('prompt-total-chapters')?.value || 1000),
                minWords: Number(document.getElementById('prompt-min-words')?.value || 2500),
                maxWords: Number(document.getElementById('prompt-max-words')?.value || 3500),
                styleTags: [...document.querySelectorAll('#prompt-style-tags input:checked')].map(input => input.value),
                styleReference: document.getElementById('style-ref-textarea')?.value.trim() || '',
                styleAnalysis: document.getElementById('style-analysis')?.value.trim() || ''
            });
            const styleReference = document.getElementById('style-ref-textarea')?.value.trim();
            if (styleReference) {
                const configDir = path.join(projectDir(projectName), 'configs');
                fs.mkdirSync(configDir, { recursive: true });
                fs.writeFileSync(path.join(configDir, 'writing-style-reference.txt'), styleReference, 'utf8');
            }
            AppState.setNovel(projectName);
            AppState.notify('projectListUpdated', projectName);
            refreshProjectSelects(projectName);
            document.getElementById('project-name-input').value = '';
            await Modal.alert(existed ? `项目《${projectName}》已经存在，已更新题材配置。` : `项目《${projectName}》创建成功。`, '完成');
        } catch (error) {
            await Modal.alert(error.message, '创建失败');
        }
    });

    function safeLibraryName(value) {
        return String(value || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || '未命名小说';
    }

    function splitNovelChapters(content) {
        const heading = /^(第[零一二三四五六七八九十百千万两〇0-9]{1,12}章[^\r\n]*)\s*$/gm;
        const matches = [...content.matchAll(heading)];
        if (!matches.length) return [{ title: '第1章', content: content.trim() }];
        return matches.map((match, index) => ({
            title: match[1].trim(),
            content: content.slice(match.index, matches[index + 1]?.index ?? content.length).trim()
        })).filter(item => item.content);
    }

    function loadRewriteBooks(selected = '') {
        const select = document.getElementById('rewrite-book-select');
        if (!select) return; // 选书下拉已并入素材列表
        fs.mkdirSync(rewriteLibraryRoot, { recursive: true });
        const books = fs.readdirSync(rewriteLibraryRoot).filter(name => !name.startsWith('_') && fs.statSync(path.join(rewriteLibraryRoot, name)).isDirectory());
        select.innerHTML = '<option value="">选择已导入小说…</option>' + books.map(name => `<option value="${name}">${name}</option>`).join('');
        if (books.includes(selected)) select.value = selected;
        loadRewriteBookChapters();
        renderFusionBooks();
    }

    // ===== 多书融合：解析 / 融合 / 保存 =====
    let fusionResult = null;

    function fusionBookNames() {
        if (!fs.existsSync(rewriteLibraryRoot)) return [];
        return fs.readdirSync(rewriteLibraryRoot).filter(name => {
            if (name.startsWith('_')) return false;
            const p = path.join(rewriteLibraryRoot, name);
            return fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'chapters'));
        });
    }

    function renderFusionBooks(selected = []) {
        const box = document.getElementById('rewrite-fusion-books');
        if (!box) return;
        const books = fusionBookNames();
        if (!books.length) { box.innerHTML = '暂无已导入小说'; return; }
        box.innerHTML = books.map(name => {
            const checked = selected.includes(name) ? ' checked' : '';
            const analyzed = fs.existsSync(path.join(rewriteLibraryRoot, name, 'analysis.json')) ? ' ✓已解析' : '';
            return `<label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" value="${name}"${checked}>${name}${analyzed}</label>`;
        }).join('');
    }

    function selectedFusionBooks() {
        return [...document.querySelectorAll('#rewrite-fusion-books input:checked')].map(el => el.value);
    }

    function sampleBookChapters(bookName) {
        const dir = path.join(rewriteLibraryRoot, bookName, 'chapters');
        const files = fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
        const count = files.length;
        const wanted = [...new Set([0, 1, Math.floor(count / 2), Math.floor(count / 2) + 1, count - 2, count - 1].filter(i => i >= 0 && i < count))];
        return wanted.map(i => `【${path.parse(files[i]).name}】\n${fs.readFileSync(path.join(dir, files[i]), 'utf8').slice(0, 6000)}`).join('\n\n');
    }

    async function readRewriteChapterRecords(bookName) {
        const chapterDir = path.join(rewriteLibraryRoot, bookName, 'chapters');
        const files = (await fs.promises.readdir(chapterDir))
            .filter(file => file.endsWith('.txt'))
            .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
        const chapters = new Array(files.length);
        let cursor = 0;
        const worker = async () => {
            while (cursor < files.length) {
                const index = cursor++;
                const file = files[index];
                chapters[index] = {
                    title: path.parse(file).name.replace(/^\d+_/, ''),
                    content: await fs.promises.readFile(path.join(chapterDir, file), 'utf8')
                };
            }
        };
        await Promise.all(Array.from({ length: Math.min(8, Math.max(1, files.length)) }, worker));
        return chapters;
    }

    async function parseBook(bookName, range = '', maxPerChapter = 0, maxTotal = 0) {
        const dir = path.join(rewriteLibraryRoot, bookName);
        const chapters = await readRewriteChapterRecords(bookName);
        const { deepAnalyzeBook, parseRange } = require('../utils/novel-analysis');
        const data = await deepAnalyzeBook({ title: bookName, chapters, llm, range, maxPerChapter, maxTotal });
        const payload = { book: bookName, ...data, parsedAt: new Date().toISOString() };
        fs.writeFileSync(path.join(dir, 'analysis.json'), JSON.stringify(payload, null, 2), 'utf8');
        return payload;
    }

    document.getElementById('btn-parse-books')?.addEventListener('click', async () => {
        const books = selectedFusionBooks();
        if (!books.length) return Modal.alert('请先在融合区勾选要解析的小说。', '提示');
        // 读取素材与仿写页的解析范围与字数限制
        const rangeEl = document.getElementById('lib-parse-range');
        const chapterRangeEl = document.getElementById('lib-chapter-range');
        const usePartial = rangeEl?.value === 'partial';
        const range = usePartial && chapterRangeEl?.value.trim() ? chapterRangeEl.value.trim() : '';
        const maxPerChapter = Number(document.getElementById('lib-max-per-chapter')?.value || 4000) || 4000;
        const maxTotal = Number(document.getElementById('lib-max-total')?.value || 0) || 0;
        const button = document.getElementById('btn-parse-books'); const old = button.textContent;
        button.disabled = true; button.textContent = '正在解析书籍…';
        try {
            const ok = [];
            for (const book of books) {
                button.textContent = `正在解析《${book}》${range ? `第${range}章` : ''}…`;
                await parseBook(book, range, maxPerChapter, maxTotal);
                ok.push(book);
            }
            renderFusionBooks(books);
            await Modal.alert(`已解析 ${ok.length} 本书${range ? `（第${range}章）` : ''}${maxTotal ? `（字数上限${maxTotal}）` : ''}。可继续勾选并点击「融合生成新书大纲」。`, '解析完成');
        } catch (error) {
            await Modal.alert(`解析失败：${error.message}`, '错误');
        } finally {
            button.disabled = false; button.textContent = old;
        }
    });

    document.getElementById('btn-fusion-generate')?.addEventListener('click', async () => {
        const books = selectedFusionBooks();
        if (!books.length) return Modal.alert('请先勾选要融合的小说。', '提示');
        const analyses = [];
        for (const book of books) {
            const file = path.join(rewriteLibraryRoot, book, 'analysis.json');
            if (!fs.existsSync(file)) return Modal.alert(`《${book}》还没有解析结果，请先点击「解析所选书籍」。`, '提示');
            analyses.push(`【《${book}》拆解档案】\n${fs.readFileSync(file, 'utf8')}`);
        }
        const requirement = document.getElementById('fusion-requirements').value.trim();
        const button = document.getElementById('btn-fusion-generate'); const old = button.textContent;
        button.disabled = true; button.textContent = 'AI 正在融合多本书…';
        try {
            const result = await llm.callLLM([
                { role: 'system', content: '你是资深网文主编与世界观架构师。把多本小说的核心剧情、世界观、人物关系和故事线，融合成一本书的全新大纲。硬性要求：① 新书必须有独立完整的世界观、主角与配角，不得直接沿用原书人名、地名与专有设定；② 核心剧情线必须真正融合多本书的精彩桥段，并重新编排因果，而不是简单拼接；③ 输出必须可用。只返回严格JSON对象，字段为：title（新书名）、world（新世界观）、protagonist（主角设定）、supporting（配角设定）、main_conflict（核心冲突）、storyline（主线故事线，分阶段）、arcs（分卷规划：卷名与大致章节范围）、chapters（前10章章节名数组）、style_notes（融合后的文风要点）。' },
                { role: 'user', content: `${analyses.join('\n\n')}\n\n【融合要求】\n${requirement || '融合各书的精彩剧情与设定，生成一本有完整因果、可连载的新书。'}` }
            ], { temperature: 0.3, maxTokens: 6000 });
            const data = parseAnalysis(result);
            fusionResult = { ...data, fusionBooks: books, createdAt: new Date().toISOString() };
            document.getElementById('fusion-output').value = JSON.stringify(fusionResult, null, 2);
            await Modal.alert(`新书《${data.title || '未命名'}》大纲已生成，可编辑后保存。`, '融合完成');
        } catch (error) {
            await Modal.alert(`融合失败：${error.message}`, '错误');
        } finally {
            button.disabled = false; button.textContent = old;
        }
    });

    document.getElementById('btn-fusion-save-project')?.addEventListener('click', async () => {
        if (!fusionResult) return Modal.alert('还没有融合结果，请先点击「融合生成新书大纲」。', '提示');
        const title = String(fusionResult.title || '').trim();
        const name = await Modal.prompt('新书项目名称（将创建到项目列表）：', title || '融合新书');
        if (!name) return;
        try {
            const projectName = safeProjectName(name);
            const dir = projectDir(projectName);
            const configDir = path.join(dir, 'configs');
            fs.mkdirSync(configDir, { recursive: true });
            const storyIdea = `《${fusionResult.title || projectName}》（多书融合生成）\n\n【世界观】\n${fusionResult.world || ''}\n\n【主角】\n${fusionResult.protagonist || ''}\n\n【配角】\n${fusionResult.supporting || ''}\n\n【核心冲突】\n${fusionResult.main_conflict || ''}\n\n【主线故事线】\n${fusionResult.storyline || ''}\n\n【分卷规划】\n${Array.isArray(fusionResult.arcs) ? fusionResult.arcs.join('\n') : (fusionResult.arcs || '')}\n\n【前10章规划】\n${Array.isArray(fusionResult.chapters) ? fusionResult.chapters.join('\n') : (fusionResult.chapters || '')}\n\n【文风要点】\n${fusionResult.style_notes || ''}`;
            fs.writeFileSync(path.join(configDir, 'story-idea.json'), JSON.stringify({ storyIdea, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
            fs.writeFileSync(path.join(configDir, 'progress.json'), JSON.stringify({ maxChapter: 0, totalChapters: 0, consecutiveChapters: 0, nextChapter: 1, chapterList: [], chapters: {} }, null, 2), 'utf8');
            // 复制融合大纲到 storylines/融合大纲参考.md
            const fusionText = document.getElementById('fusion-output').value;
            fs.mkdirSync(path.join(dir, 'storylines'), { recursive: true });
            fs.writeFileSync(path.join(dir, 'storylines', '融合大纲参考.txt'), fusionText, 'utf8');
            AppState.notify('projectListUpdated');
            await Modal.alert(`新书项目《${projectName}》已创建：\n- configs/story-idea.json（全书创意）\n- storylines/融合大纲参考.txt（完整融合大纲）\n可在「创建题材与项目」或工作台中选择。`, '创建成功');
        } catch (error) {
            await Modal.alert(error.message, '创建失败');
        }
    });

    document.getElementById('btn-fusion-save-draft')?.addEventListener('click', async () => {
        const text = document.getElementById('fusion-output').value.trim();
        if (!text) return Modal.alert('没有可保存的融合结果。', '提示');
        try {
            const dir = path.join(rewriteLibraryRoot, 'fusion-drafts');
            fs.mkdirSync(dir, { recursive: true });
            const filename = `融合大纲_${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
            fs.writeFileSync(path.join(dir, filename), text, 'utf8');
            await Modal.alert(`已保存到 ${path.relative(process.cwd(), path.join(dir, filename))}`, '保存成功');
        } catch (error) {
            await Modal.alert(error.message, '保存失败');
        }
    });

    async function loadRewriteBookChapters() {
        const token = ++rewriteChapterLoadToken;
        const book = document.getElementById('rewrite-book-select')?.value;
        const select = document.getElementById('rewrite-book-chapter');
        if (!select) return;
        select.innerHTML = '<option value="">选择章节…</option>';
        if (!book) return;
        const dir = path.join(rewriteLibraryRoot, book, 'chapters');
        const chapters = (await fs.promises.readdir(dir).catch(() => []))
            .filter(file => file.endsWith('.txt'))
            .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
        if (token !== rewriteChapterLoadToken) return;
        const escapeOption = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        select.innerHTML = '<option value="">选择章节…</option>' + chapters
            .map(file => `<option value="${escapeOption(file)}">${escapeOption(path.parse(file).name)}</option>`)
            .join('');
        if (chapters.length) {
            select.selectedIndex = 1;
            await loadRewriteChapterText(token);
        }
    }

    async function loadRewriteChapterText(expectedToken = rewriteChapterLoadToken) {
        const book = document.getElementById('rewrite-book-select')?.value;
        const chapter = document.getElementById('rewrite-book-chapter')?.value;
        if (!book || !chapter) return;
        const source = document.getElementById('rewrite-source');
        const content = await fs.promises.readFile(path.join(rewriteLibraryRoot, book, 'chapters', chapter), 'utf8').catch(() => '');
        if (source && expectedToken === rewriteChapterLoadToken) source.value = content;
    }

    function parseAnalysis(text) {
        const cleaned = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
        const start = cleaned.indexOf('{'); const end = cleaned.lastIndexOf('}');
        if (start < 0 || end < start) return { summary: cleaned };
        try { return JSON.parse(cleaned.slice(start, end + 1)); } catch (_) { return { summary: cleaned }; }
    }

    function showRewriteAnalysis(tab = 'summary') {
        const value = rewriteAnalysisData[tab] ?? '';
        document.getElementById('rewrite-analysis-output').value = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    }

    const rewriteBookFile = document.getElementById('rewrite-book-file');
    async function importRewriteFiles(files) {
        if (!files.length) return;
        let imported = 0;
        const total = files.length;
        for (const file of files) {
            try {
                const sourcePath = String(file.path || file || '');
                if (!sourcePath) throw new Error('无法读取所选文件路径。');
                const sourceName = file.name || path.basename(sourcePath);
                const { parseNovelFile } = require('../utils/novel-parser');
                const parsed = parseNovelFile(sourcePath);
                const bookName = safeLibraryName(path.parse(sourceName).name);
                const directory = path.join(rewriteLibraryRoot, bookName, 'chapters');
                fs.mkdirSync(directory, { recursive: true });
                parsed.chapters.forEach((chapter, index) => fs.writeFileSync(path.join(directory, `${String(index + 1).padStart(4, '0')}_${safeLibraryName(chapter.title)}.txt`), chapter.content, 'utf8'));
                fs.writeFileSync(path.join(rewriteLibraryRoot, bookName, 'meta.json'), JSON.stringify({ name: bookName, sourceFile: sourceName, format: parsed.format, chapterCount: parsed.chapters.length, importedAt: new Date().toISOString() }, null, 2), 'utf8');
                imported += 1;
            } catch (error) {
                const progress = document.getElementById('lib-progress');
                if (progress) progress.textContent = `《${file.name || path.basename(String(file.path || file || ''))}》导入失败：${error.message}`;
            }
        }
        const firstName = files[0].name || path.basename(String(files[0].path || files[0] || ''));
        loadRewriteBooks(imported === 1 ? safeLibraryName(path.parse(firstName).name) : '');
        AppState.notify('libraryUpdated');
        const progress = document.getElementById('lib-progress');
        if (progress) progress.textContent = `导入完成：${imported}/${total} 本。可在上方列表管理，或在「单本解析 / 多书对比 / 融合创作」中使用。`;
        if (imported) await Modal.alert(`已导入 ${imported} 本书。`, '导入完成');
    }

    document.getElementById('btn-rewrite-book-pick')?.addEventListener('click', async () => {
        const progress = document.getElementById('lib-progress');
        if (progress) progress.textContent = '正在打开文件选择窗口…';
        try {
            const filePaths = await ipcRenderer.invoke('novel:select-files');
            if (!filePaths.length) {
                if (progress) progress.textContent = '已取消选择。';
                return;
            }
            await importRewriteFiles(filePaths);
        } catch (error) {
            if (progress) progress.textContent = `无法打开文件选择窗口：${error.message}`;
            await Modal.alert(error.message, '导入失败');
        }
    });

    rewriteBookFile?.addEventListener('change', async event => {
        const files = [...(event.target.files || [])];
        await importRewriteFiles(files);
        event.target.value = '';
    });
    document.getElementById('rewrite-book-select')?.addEventListener('change', loadRewriteBookChapters);
    document.getElementById('rewrite-book-chapter')?.addEventListener('change', () => loadRewriteChapterText());
    document.getElementById('btn-delete-rewrite-book')?.addEventListener('click', async () => {
        const book = document.getElementById('rewrite-book-select').value;
        if (!book) return Modal.alert('请选择已导入小说。', '提示');
        if (!await Modal.confirm(`确定删除导入库中的《${book}》吗？`, '删除导入小说')) return;
        const target = path.resolve(rewriteLibraryRoot, book);
        if (!target.startsWith(path.resolve(rewriteLibraryRoot) + path.sep)) return Modal.alert('路径不安全。', '删除失败');
        fs.rmSync(target, { recursive: true, force: true });
        loadRewriteBooks();
        AppState.notify('libraryUpdated');
    });
    document.getElementById('btn-analyze-rewrite-chapter')?.addEventListener('click', async () => {
        const source = document.getElementById('rewrite-source').value.trim();
        if (!source) return Modal.alert('请先导入并选择章节。', '提示');
        const button = document.getElementById('btn-analyze-rewrite-chapter'); const old = button.textContent;
        button.disabled = true; button.textContent = '正在分析…';
        try {
            const result = await llm.callLLM([
                { role: 'system', content: '你是小说结构分析师。只返回严格JSON对象，字段为 summary、characters、locations、world、style。summary分析起承转合、冲突、爽点和钩子；其余字段提取人物、地点、世界规则与文风。不得输出原文长句。' },
                { role: 'user', content: source.slice(0, 40000) }
            ], { temperature: 0.2, maxTokens: 3500 });
            rewriteAnalysisData = parseAnalysis(result);
            showRewriteAnalysis(document.querySelector('.rewrite-analysis-tabs .workspace-tab.active')?.dataset.rewriteAnalysisTab || 'summary');
        } catch (error) { await Modal.alert(error.message, '分析失败'); }
        finally { button.disabled = false; button.textContent = old; }
    });
    document.querySelectorAll('[data-rewrite-analysis-tab]').forEach(tab => tab.addEventListener('click', () => {
        document.querySelectorAll('[data-rewrite-analysis-tab]').forEach(item => item.classList.remove('active'));
        tab.classList.add('active'); showRewriteAnalysis(tab.dataset.rewriteAnalysisTab);
    }));
    loadRewriteBooks();

    async function runTextTask(kind) {
        const rewrite = kind === 'rewrite';
        const prefix = rewrite ? 'rewrite' : 'continue';
        const projectName = document.getElementById(`${prefix}-project`).value;
        const source = document.getElementById(`${prefix}-source`).value.trim();
        const direction = document.getElementById(rewrite ? 'rewrite-requirements' : 'continue-direction').value.trim();
        const targetLength = Number(document.getElementById(`${prefix}-length`).value || 2000);
        const button = document.getElementById(rewrite ? 'btn-rewrite' : 'btn-continue');
        if (!source) throw new Error(rewrite ? '请粘贴参考文本。' : '请填写上一章或待续内容。');

        const originalText = button.textContent;
        button.disabled = true;
        button.textContent = 'AI 正在创作…';
        try {
            const context = projectContext(projectName);
            const system = rewrite
                ? '你是专业网文作者。只学习参考文本的叙事视角、节奏、段落密度和冲突结构，必须重新设计人物、场景、事件与表达。不得复述、逐句替换或输出与原文高度相似的句子。直接输出原创正文。'
                : '你是专业长篇网文作者。续写必须承接给定前文，保持人物姓名、身份、能力、关系、世界规则和叙事视角一致，不总结前文，不解释创作过程，直接输出下一章正文。';
            const user = `${context ? `${context}\n\n` : ''}${rewrite ? '【参考文本】' : '【待续前文】'}\n${source}\n\n【本次要求】\n${direction || '根据前文自然推进。本章可以平稳完成一个小目标，不强制新增冲突、危机、伏笔或章末悬念；优先推进和回收已有剧情。'}\n\n【目标字数】\n约${targetLength}字。`;
            const output = await llm.callLLM([{ role: 'system', content: system }, { role: 'user', content: user }], { maxTokens: Math.max(1024, Math.ceil(targetLength * 1.8)) });
            document.getElementById(`${prefix}-output`).value = output;
        } finally {
            button.disabled = false;
            button.textContent = originalText;
        }
    }

    document.getElementById('btn-rewrite')?.addEventListener('click', async () => {
        try { await runTextTask('rewrite'); } catch (error) { await Modal.alert(error.message, '仿写失败'); }
    });
    document.getElementById('btn-continue')?.addEventListener('click', async () => {
        try { await runTextTask('continue'); } catch (error) { await Modal.alert(error.message, '续写失败'); }
    });

    document.getElementById('continue-project')?.addEventListener('change', event => {
        const projectName = event.target.value;
        if (!projectName) return;
        AppState.setNovel(projectName);
        const files = chapterFiles(projectName);
        const latest = files.at(-1);
        document.getElementById('continue-source').value = latest ? fs.readFileSync(latest.fullPath, 'utf8') : '';
    });

    document.getElementById('btn-save-rewrite')?.addEventListener('click', async () => {
        try {
            const projectName = safeProjectName(document.getElementById('rewrite-project').value);
            const content = document.getElementById('rewrite-output').value.trim();
            if (!content) throw new Error('没有可保存的仿写结果。');
            const directory = path.join(projectDir(projectName), 'drafts');
            fs.mkdirSync(directory, { recursive: true });
            const filename = `仿写草稿_${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
            fs.writeFileSync(path.join(directory, filename), content, 'utf8');
            await Modal.alert(`已保存到 drafts/${filename}`, '保存成功');
            refreshProgress();
        } catch (error) { await Modal.alert(error.message, '保存失败'); }
    });

    document.getElementById('btn-save-continue')?.addEventListener('click', async () => {
        try {
            const projectName = safeProjectName(document.getElementById('continue-project').value);
            const content = document.getElementById('continue-output').value.trim();
            if (!content) throw new Error('没有可保存的续写结果。');
            const files = chapterFiles(projectName);
            const nextChapter = Math.max(0, ...files.map(item => chapterNumber(item.file))) + 1;
            const directory = path.join(projectDir(projectName), 'chapters');
            fs.mkdirSync(directory, { recursive: true });
            const filename = buildChapterFilename(nextChapter, content);
            fs.writeFileSync(path.join(directory, filename), content, 'utf8');
            await Modal.alert(`已保存为第 ${nextChapter} 章。`, '保存成功');
            refreshProgress();
        } catch (error) { await Modal.alert(error.message, '保存失败'); }
    });

    function escapeHtml(value) {
        return String(value || '').replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[character]);
    }

    function renderFilePanel(title, files) {
        const rows = files.slice(0, 20).map(item => {
            const index = chapterNumber(item.file);
            return `<button type="button" class="file-item-button" data-chapter-index="${index}">${escapeHtml(item.file)}</button>`;
        }).join('');
        return `<div class="file-panel"><h3>${title}</h3>${rows || '<div class="file-item">暂无文件</div>'}</div>`;
    }

    function realProjectPath(projectName) {
        const base = projectDir(projectName);
        try { return fs.realpathSync.native(base); } catch (_) { return path.resolve(base); }
    }

    async function openProjectLocation(subfolder = '') {
        try {
            const projectName = document.getElementById('progress-project')?.value;
            if (!projectName) throw new Error('请先选择小说项目。');
            const base = projectDir(projectName);
            const target = subfolder ? path.join(base, subfolder) : base;
            fs.mkdirSync(target, { recursive: true });
            const result = await shell.openPath(target);
            if (result) throw new Error(result);
        } catch (error) {
            await Modal.alert(error.message, '无法打开文件夹');
        }
    }

    async function loadStorageSettings() {
        try {
            const settings = await ipcRenderer.invoke('storage:get-settings');
            const input = document.getElementById('workspace-storage-path');
            const badge = document.getElementById('storage-mode-badge');
            if (input) input.value = settings.workspaceDir || '';
            if (badge) {
                badge.textContent = settings.isCustom ? '手动位置' : '软件默认';
                badge.className = `storage-mode-badge${settings.isCustom ? ' custom' : ''}`;
            }
        } catch (error) {
            const badge = document.getElementById('storage-mode-badge');
            if (badge) badge.textContent = '读取失败';
        }
    }

    async function restartAfterStorageChange(result, title) {
        if (!result?.changed) {
            await Modal.alert('当前已经是这个保存位置，不需要迁移。', '无需更改');
            return;
        }
        await Modal.alert(`全部作品数据已经复制到：\n${result.projectsDir}\n\n软件将重新启动。原目录暂时保留，可作为迁移备份。`, title);
        await ipcRenderer.invoke('storage:restart');
    }

    function setChapterSyncStatus(message, state = '') {
        const status = document.getElementById('chapter-sync-status');
        if (!status) return;
        status.textContent = message;
        status.className = `chapter-sync-status${state ? ` ${state}` : ''}`;
    }

    function loadSelectedChapter() {
        const projectName = document.getElementById('progress-project')?.value;
        const chapterIndex = Number(document.getElementById('progress-chapter-select')?.value || 0);
        const textarea = document.getElementById('progress-chapter-content');
        const outlineView = document.getElementById('progress-outline-content');
        const outlineLabel = document.getElementById('progress-outline-label');
        if (!textarea) return;
        if (!projectName || !chapterIndex) {
            textarea.value = '';
            if (outlineView) outlineView.textContent = '选择章节后显示对应大纲';
            if (outlineLabel) outlineLabel.textContent = '对应章节大纲';
            loadedChapterContent = '';
            setChapterSyncStatus('请选择章节');
            return;
        }
        const entry = findChapterFile(path.join(projectDir(projectName), 'chapters'), chapterIndex);
        if (!entry) {
            textarea.value = '';
            if (outlineView) outlineView.textContent = '未找到章节正文';
            loadedChapterContent = '';
            setChapterSyncStatus('章节文件不存在', 'error');
            return;
        }
        loadedChapterContent = fs.readFileSync(entry.fullPath, 'utf8');
        textarea.value = loadedChapterContent;
        const outline = findOutlineFile(path.join(projectDir(projectName), 'storylines'), chapterIndex);
        if (outlineView) {
            if (!outline) {
                outlineView.textContent = '本章暂无对应大纲';
            } else {
                const raw = fs.readFileSync(outline.fullPath, 'utf8');
                try { outlineView.textContent = JSON.stringify(JSON.parse(raw), null, 2); }
                catch (_) { outlineView.textContent = raw; }
            }
        }
        if (outlineLabel) outlineLabel.textContent = outline ? `对应章节大纲 · ${outline.file}` : '对应章节大纲 · 暂无文件';
        setChapterSyncStatus(`已载入第 ${chapterIndex} 章`);
    }

    function refreshChapterEditor(projectName, preferredChapter = 0) {
        const select = document.getElementById('progress-chapter-select');
        if (!select) return;
        const storedChapter = projectName ? Number(sessionStorage.getItem(`progress-chapter-${projectName}`) || 0) : 0;
        const previous = Number(preferredChapter || select.value || storedChapter || 0);
        const files = projectName ? chapterFiles(projectName) : [];
        select.innerHTML = '<option value="">选择章节…</option>';
        files.forEach(item => {
            const index = chapterNumber(item.file);
            const option = document.createElement('option');
            option.value = String(index);
            option.textContent = item.file.replace(/\.txt$/i, '');
            select.appendChild(option);
        });
        const available = files.map(item => chapterNumber(item.file));
        const target = available.includes(previous) ? previous : (available.at(-1) || 0);
        if (target) {
            select.value = String(target);
            if (projectName) sessionStorage.setItem(`progress-chapter-${projectName}`, String(target));
        }
        loadSelectedChapter();
    }

    function refreshProgress() {
        const select = document.getElementById('progress-project');
        const projectName = select?.value;
        const stats = document.getElementById('project-progress-stats');
        const overview = document.getElementById('project-file-overview');
        const storagePath = document.getElementById('project-storage-path');
        if (!select || !stats || !overview) return;
        if (!projectName) {
            stats.innerHTML = '<div class="stat-card"><strong>0</strong><span>请选择项目</span></div>';
            overview.innerHTML = '';
            if (storagePath) storagePath.value = '';
            refreshChapterEditor('');
            return;
        }
        const base = projectDir(projectName);
        const outlines = listFiles(path.join(base, 'storylines'), '.json');
        const chapters = chapterFiles(projectName);
        const drafts = listFiles(path.join(base, 'drafts'), '.txt');
        const data = listFiles(path.join(base, 'data'), '.json');
        if (storagePath) storagePath.value = realProjectPath(projectName);
        stats.innerHTML = [
            [outlines.length, '章节大纲'], [chapters.length, '正文章节'], [drafts.length, '仿写草稿'], [data.length, '设定版本']
        ].map(([value, label]) => `<div class="stat-card"><strong>${value}</strong><span>${label}</span></div>`).join('');
        overview.innerHTML = renderFilePanel('已完成正文', [...chapters].reverse()) + renderFilePanel('对应章节大纲', outlines);
        refreshChapterEditor(projectName);
    }

    const autoSyncOutline = document.getElementById('chapter-auto-sync-outline');
    if (autoSyncOutline) {
        autoSyncOutline.checked = localStorage.getItem('chapter-auto-sync-outline') !== 'false';
        const initialButton = document.getElementById('btn-save-edited-chapter');
        if (initialButton) initialButton.textContent = autoSyncOutline.checked ? '保存正文并同步大纲' : '仅保存正文';
        autoSyncOutline.addEventListener('change', () => {
            localStorage.setItem('chapter-auto-sync-outline', autoSyncOutline.checked ? 'true' : 'false');
            const button = document.getElementById('btn-save-edited-chapter');
            if (button) button.textContent = autoSyncOutline.checked ? '保存正文并同步大纲' : '仅保存正文';
        });
    }

    document.getElementById('progress-chapter-select')?.addEventListener('change', event => {
        const projectName = document.getElementById('progress-project')?.value;
        if (projectName && event.target.value) sessionStorage.setItem(`progress-chapter-${projectName}`, event.target.value);
        loadSelectedChapter();
    });
    document.getElementById('project-file-overview')?.addEventListener('click', event => {
        const button = event.target.closest('[data-chapter-index]');
        if (!button) return;
        const chapterIndex = Number(button.dataset.chapterIndex || 0);
        const select = document.getElementById('progress-chapter-select');
        if (!chapterIndex || !select || ![...select.options].some(option => Number(option.value) === chapterIndex)) return;
        select.value = String(chapterIndex);
        loadSelectedChapter();
        document.querySelector('.chapter-editor-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    document.getElementById('btn-open-project-folder')?.addEventListener('click', () => openProjectLocation());
    document.getElementById('btn-open-chapters-folder')?.addEventListener('click', () => openProjectLocation('chapters'));
    document.getElementById('btn-open-outlines-folder')?.addEventListener('click', () => openProjectLocation('storylines'));
    document.getElementById('btn-refresh-workspace')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        const projectName = document.getElementById('progress-project')?.value || AppState.getNovel() || '';
        const chapterIndex = Number(document.getElementById('progress-chapter-select')?.value || 0);
        const editor = document.getElementById('progress-chapter-content');
        if (editor && editor.value !== loadedChapterContent) {
            const discard = await Modal.confirm('正文编辑框中有尚未保存的修改。\n\n继续刷新将重新读取磁盘文件并丢弃这些修改，是否继续？', '确认刷新');
            if (!discard) return;
        }

        const oldText = button.textContent;
        button.disabled = true;
        button.classList.add('is-refreshing');
        button.textContent = '↻ 正在刷新…';
        try {
            await loadStorageSettings();
            refreshProjectSelects(projectName);
            if (projectName && chapterIndex) refreshChapterEditor(projectName, chapterIndex);
            setChapterSyncStatus(projectName ? '数据已从磁盘重新载入' : '项目列表已刷新', 'success');
            button.textContent = '✓ 刷新完成';
        } catch (error) {
            button.textContent = '刷新失败';
            await Modal.alert(`刷新失败：${error.message}`, '刷新失败');
        } finally {
            button.classList.remove('is-refreshing');
            window.setTimeout(() => {
                button.disabled = false;
                button.textContent = oldText;
            }, 900);
        }
    });
    document.getElementById('workspace-storage-path')?.addEventListener('input', () => {
        const badge = document.getElementById('storage-mode-badge');
        if (badge) {
            badge.textContent = '尚未应用';
            badge.className = 'storage-mode-badge custom';
        }
    });
    document.getElementById('btn-select-storage-folder')?.addEventListener('click', async () => {
        try {
            const selected = await ipcRenderer.invoke('storage:select-directory');
            if (!selected) return;
            document.getElementById('workspace-storage-path').value = selected;
            const badge = document.getElementById('storage-mode-badge');
            if (badge) { badge.textContent = '尚未应用'; badge.className = 'storage-mode-badge custom'; }
        } catch (error) {
            await Modal.alert(error.message, '选择失败');
        }
    });
    document.getElementById('btn-apply-storage-folder')?.addEventListener('click', async event => {
        const target = document.getElementById('workspace-storage-path')?.value.trim() || '';
        if (!target) return Modal.alert('请输入或选择作品数据根目录。', '提示');
        if (!await Modal.confirm(`确定把全部小说、章节大纲和项目设定复制到下面的位置吗？\n\n${target}\n\n迁移完成后软件会重新启动，原目录不会删除。`, '更改保存位置')) return;
        const button = event.currentTarget;
        const oldText = button.textContent;
        button.disabled = true;
        button.textContent = '正在迁移…';
        try {
            const result = await ipcRenderer.invoke('storage:apply-directory', target);
            await restartAfterStorageChange(result, '迁移完成');
        } catch (error) {
            await Modal.alert(error.message, '迁移失败');
        } finally {
            button.disabled = false;
            button.textContent = oldText;
        }
    });
    document.getElementById('btn-restore-default-storage')?.addEventListener('click', async event => {
        if (!await Modal.confirm('确定恢复软件默认保存位置吗？\n\n当前作品会先复制回默认目录，原目录不会删除。', '恢复默认位置')) return;
        const button = event.currentTarget;
        const oldText = button.textContent;
        button.disabled = true;
        button.textContent = '正在迁移…';
        try {
            const result = await ipcRenderer.invoke('storage:restore-default');
            await restartAfterStorageChange(result, '已恢复默认位置');
        } catch (error) {
            await Modal.alert(error.message, '恢复失败');
        } finally {
            button.disabled = false;
            button.textContent = oldText;
        }
    });
    document.getElementById('progress-chapter-content')?.addEventListener('input', event => {
        if (event.target.value !== loadedChapterContent) setChapterSyncStatus('正文有未保存修改', 'dirty');
        else setChapterSyncStatus('正文未修改');
    });
    document.getElementById('btn-reload-edited-chapter')?.addEventListener('click', loadSelectedChapter);
    document.getElementById('btn-save-edited-chapter')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        const projectName = document.getElementById('progress-project')?.value;
        const chapterIndex = Number(document.getElementById('progress-chapter-select')?.value || 0);
        const content = document.getElementById('progress-chapter-content')?.value.trim() || '';
        if (!projectName || !chapterIndex) return Modal.alert('请先选择项目和章节。', '提示');
        if (!content) return Modal.alert('章节正文不能为空。', '提示');

        const oldText = button.textContent;
        button.disabled = true;
        try {
            setChapterSyncStatus('正在保存正文…', 'syncing');
            if (!chapterGenerator.saveChapter(projectName, chapterIndex, content)) {
                throw new Error('正文写入失败。');
            }
            loadedChapterContent = content;
            AppState.notify('chapterUpdated', { projectName, chapterIndex, outlineSynced: false });

            if (autoSyncOutline?.checked) {
                button.textContent = 'AI 正在同步大纲…';
                setChapterSyncStatus('正文已保存，AI 正在重写大纲…', 'syncing');
                try {
                    const result = await chapterOutlineSync.sync(projectName, chapterIndex, content);
                    AppState.notify('chapterUpdated', { projectName, chapterIndex, outlineSynced: true });
                    setChapterSyncStatus('正文与大纲已同步', 'success');
                    await Modal.alert(`第 ${chapterIndex} 章正文已保存，对应大纲已更新为：\n${result.filename}${result.backupPath ? '\n\n旧大纲已自动备份。' : ''}`, '同步完成');
                } catch (syncError) {
                    setChapterSyncStatus('正文已保存，大纲同步失败', 'error');
                    await Modal.alert(`正文已经保存，但大纲未被替换：\n${syncError.message}\n\n请检查 API 后再次点击保存。`, '大纲同步失败');
                }
            } else {
                setChapterSyncStatus('正文已保存（未同步大纲）', 'success');
                await Modal.alert(`第 ${chapterIndex} 章正文已保存。`, '保存完成');
            }
            refreshProgress();
            refreshChapterEditor(projectName, chapterIndex);
        } catch (error) {
            setChapterSyncStatus('保存失败', 'error');
            await Modal.alert(error.message, '保存失败');
        } finally {
            button.disabled = false;
            button.textContent = autoSyncOutline?.checked ? '保存正文并同步大纲' : '仅保存正文';
        }
    });

    document.getElementById('progress-project')?.addEventListener('change', event => {
        AppState.setNovel(event.target.value);
        refreshProgress();
    });
    AppState.subscribe((type, value) => {
        if (type === 'projectListUpdated') refreshProjectSelects(value);
    });

    loadStorageSettings();
    refreshProjectSelects();
})();
