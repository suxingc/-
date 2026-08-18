(function () {
    const fs = require('fs');
    const path = require('path');
    const LLMManager = require('../utils/llm-manager');
    const NovelManager = require('../utils/novel-manager');
    const PromptManager = require('../utils/prompt-manager');
    const AppState = require('../utils/app-state');
    const IPIncubationManager = require('../utils/ip-incubation-manager');

    const llm = new LLMManager();
    const novels = new NovelManager();
    const prompts = new PromptManager();
    const ipManager = new IPIncubationManager();
    const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');
    let storyboardData = [];

    const byId = id => document.getElementById(id);
    const escapeHtml = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    const chapterNumber = file => Number(file.match(/第\s*(\d+)\s*章|chapter[_-]?(\d+)/i)?.[1] || file.match(/chapter[_-]?(\d+)/i)?.[1] || 0);
    const projectDir = project => path.join(projectsRoot, project);

    function chapterFiles(project) {
        const dir = path.join(projectDir(project), 'chapters');
        if (!project || !fs.existsSync(dir)) return [];
        return fs.readdirSync(dir).filter(file => file.toLowerCase().endsWith('.txt'))
            .map(file => ({ file, number: chapterNumber(file), fullPath: path.join(dir, file) }))
            .sort((a, b) => a.number - b.number);
    }

    function fillChapterSelect(projectId, chapterId) {
        const project = byId(projectId)?.value;
        const select = byId(chapterId);
        if (!select) return;
        select.innerHTML = '<option value="">选择章节…</option>' + chapterFiles(project)
            .map(item => `<option value="${escapeHtml(item.file)}">第 ${item.number || '?'} 章 · ${escapeHtml(item.file)}</option>`).join('');
        if (select.options.length > 1) select.selectedIndex = select.options.length - 1;
    }

    function readTextConfig(project, filename) {
        const file = path.join(projectDir(project), 'configs', filename);
        return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    }

    function latestJson(project, prefix) {
        const dir = path.join(projectDir(project), 'data');
        if (!fs.existsSync(dir)) return null;
        const files = fs.readdirSync(dir).filter(file => file.startsWith(prefix) && file.endsWith('.json'))
            .map(file => ({ file, time: fs.statSync(path.join(dir, file)).mtimeMs })).sort((a, b) => b.time - a.time);
        if (!files.length) return null;
        try { return JSON.parse(fs.readFileSync(path.join(dir, files[0].file), 'utf8')); } catch (_) { return null; }
    }

    function projectContext(project) {
        const config = prompts.loadPrompts(project) || {};
        const role = latestJson(project, 'chapter_');
        const world = latestJson(project, 'world_bible_');
        return [
            config.creationRules && `【创作规则】\n${config.creationRules}`,
            config.styleAnalysis && `【文风要求】\n${config.styleAnalysis}`,
            role && `【角色状态】\n${JSON.stringify(role, null, 2)}`,
            world && `【世界设定】\n${JSON.stringify(world, null, 2)}`,
            readTextConfig(project, 'forbidden-rules.txt') && `【绝对禁区】\n${readTextConfig(project, 'forbidden-rules.txt')}`,
            readTextConfig(project, 'timeline.txt') && `【时间线】\n${readTextConfig(project, 'timeline.txt')}`
            , ipManager.buildIPContext(project) && `【IP数据库｜最高优先级】\n${ipManager.buildIPContext(project)}`
        ].filter(Boolean).join('\n\n');
    }

    function parseJsonArray(text) {
        const cleaned = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
        const start = cleaned.indexOf('['); const end = cleaned.lastIndexOf(']');
        if (start < 0 || end < start) throw new Error('AI 未返回有效的分镜数组。');
        return JSON.parse(cleaned.slice(start, end + 1));
    }

    byId('btn-analyze-style-ref')?.addEventListener('click', async () => {
        const source = byId('style-ref-textarea').value.trim();
        if (source.length < 100) return Modal.alert('请至少粘贴 100 字文风样本。', '提示');
        const button = byId('btn-analyze-style-ref'); const old = button.textContent;
        button.disabled = true; button.textContent = '正在分析…';
        try {
            byId('style-analysis').value = await llm.callLLM([
                { role: 'system', content: '你是中文小说文风分析师。分析叙事视角、句长节奏、段落密度、对白比例、情绪、信息释放、爽点与悬念方式。不要复述原文，不评价作者，只输出可执行的原创写作规范。' },
                { role: 'user', content: source.slice(0, 6000) }
            ], { temperature: 0.3, maxTokens: 1500 });
        } catch (error) { await Modal.alert(error.message, '分析失败'); }
        finally { button.disabled = false; button.textContent = old; }
    });
    byId('btn-clear-style-ref')?.addEventListener('click', () => { byId('style-ref-textarea').value = ''; byId('style-analysis').value = ''; });

    ['storyboard', 'voice'].forEach(prefix => {
        byId(`${prefix}-project`)?.addEventListener('change', () => {
            fillChapterSelect(`${prefix}-project`, `${prefix}-chapter`);
            if (prefix === 'voice') loadVoiceChapter();
        });
    });
    byId('voice-chapter')?.addEventListener('change', loadVoiceChapter);

    function loadVoiceChapter() {
        const project = byId('voice-project')?.value;
        const file = byId('voice-chapter')?.value;
        if (!project || !file) return;
        byId('voice-text').value = fs.readFileSync(path.join(projectDir(project), 'chapters', file), 'utf8');
    }

    byId('btn-check-consistency')?.addEventListener('click', async () => {
        const project = byId('consistency-project').value;
        if (!project) return Modal.alert('请选择小说项目。', '提示');
        const files = chapterFiles(project);
        if (!files.length) return Modal.alert('项目还没有正文章节。', '提示');
        const selected = byId('consistency-chapter').value === 'all' ? files : [files.at(-1)];
        const content = selected.map(item => `【${item.file}】\n${fs.readFileSync(item.fullPath, 'utf8')}`).join('\n\n').slice(-80000);
        const button = byId('btn-check-consistency'); const old = button.textContent;
        button.disabled = true; button.textContent = '正在核对…';
        try {
            byId('consistency-output').value = await llm.callLLM([
                { role: 'system', content: '你是长篇小说连续性审校员。逐项核对人物姓名、身份、性别、年龄、关系、境界能力、持有物、地点、时间顺序、因果、伏笔与世界规则。不得改写正文。按“严重问题 / 警告 / 建议 / 通过项”输出，每个问题指出章节和依据；没有证据不要猜。' },
                { role: 'user', content: `${projectContext(project)}\n\n【待检查正文】\n${content}` }
            ], { temperature: 0.2, maxTokens: 3500 });
        } catch (error) { await Modal.alert(error.message, '检查失败'); }
        finally { button.disabled = false; button.textContent = old; }
    });

    byId('btn-save-consistency')?.addEventListener('click', async () => {
        const project = byId('consistency-project').value; const output = byId('consistency-output').value.trim();
        if (!project || !output) return Modal.alert('没有可保存的检查报告。', '提示');
        const dir = path.join(projectDir(project), 'reports'); fs.mkdirSync(dir, { recursive: true });
        const file = `一致性检查_${new Date().toISOString().replace(/[:.]/g, '-')}.txt`;
        fs.writeFileSync(path.join(dir, file), output, 'utf8');
        await Modal.alert(`已保存到 reports/${file}`, '保存成功');
    });

    function renderStoryboard(items) {
        byId('storyboard-output').innerHTML = items.map((item, index) => `<article class="storyboard-card"><h3>镜头 ${index + 1} · ${escapeHtml(item.title || item.shot || '')}</h3><p><strong>景别：</strong>${escapeHtml(item.framing || '')}</p><p><strong>画面：</strong>${escapeHtml(item.scene || item.visual || '')}</p><p><strong>动作：</strong>${escapeHtml(item.action || '')}</p><p><strong>对白/旁白：</strong>${escapeHtml(item.audio || item.dialogue || '')}</p><p><strong>提示词：</strong>${escapeHtml(item.prompt || '')}</p></article>`).join('') || '<div class="empty-state">未生成分镜</div>';
    }

    byId('btn-generate-storyboard')?.addEventListener('click', async () => {
        const project = byId('storyboard-project').value; const file = byId('storyboard-chapter').value;
        if (!project || !file) return Modal.alert('请选择小说项目和章节。', '提示');
        const count = Math.max(1, Math.min(30, Number(byId('storyboard-count').value || 6)));
        const chapter = fs.readFileSync(path.join(projectDir(project), 'chapters', file), 'utf8');
        const style = byId('storyboard-style').value.trim();
        const button = byId('btn-generate-storyboard'); const old = button.textContent;
        button.disabled = true; button.textContent = '正在拆分镜头…';
        try {
            const raw = await llm.callLLM([
                { role: 'system', content: '你是小说影视分镜师。只返回严格 JSON 数组，不要 Markdown。每项字段：title, framing, scene, action, audio, prompt。镜头必须覆盖章节的起承转合，人物外观与场景保持连续。prompt 应是可直接用于中文图像模型的画面提示词。' },
                { role: 'user', content: `${projectContext(project)}\n\n把以下章节拆成 ${count} 个镜头。统一风格：${style}\n角色外貌、服装、标志物、场景空间和势力标识必须与IP数据库一致。\n\n${chapter.slice(0, 50000)}` }
            ], { temperature: 0.5, maxTokens: 5000 });
            storyboardData = parseJsonArray(raw); renderStoryboard(storyboardData);
        } catch (error) { await Modal.alert(error.message, '分镜失败'); }
        finally { button.disabled = false; button.textContent = old; }
    });

    byId('btn-save-storyboard')?.addEventListener('click', async () => {
        const project = byId('storyboard-project').value; const file = byId('storyboard-chapter').value;
        if (!project || !file || !storyboardData.length) return Modal.alert('没有可保存的分镜。', '提示');
        const dir = path.join(projectDir(project), 'storyboards'); fs.mkdirSync(dir, { recursive: true });
        const target = `${path.parse(file).name}_分镜.json`; fs.writeFileSync(path.join(dir, target), JSON.stringify(storyboardData, null, 2), 'utf8');
        await Modal.alert(`已保存到 storyboards/${target}`, '保存成功');
    });

    // 朗读引擎：msedge-tts（微软神经网络，甜美音色，替代系统自带 speechSynthesis）
    const TtsEngine = require('../utils/tts-engine');
    let voiceAudios = [];
    let voiceStopFlag = false;

    function loadVoices() {
        const select = byId('voice-name');
        if (!select) return;
        select.innerHTML = TtsEngine.VOICES.map(v =>
            `<option value="${v.id}"${v.id === 'zh-CN-XiaoxiaoNeural' ? ' selected' : ''}>${v.name}</option>`).join('');
    }
    loadVoices();

    function voiceCleanup() {
        voiceAudios.forEach(a => { try { a.pause(); a.src = ''; } catch (_) { /* ignore */ } });
        voiceAudios = [];
    }

    byId('btn-voice-play')?.addEventListener('click', async () => {
        const text = byId('voice-text').value.trim(); if (!text) return Modal.alert('请输入或载入试听文本。', '提示');
        const voice = byId('voice-name').value;
        // 语速/音调换算：原 0.5-2 语速 → -50%~+100%；音调 0.5-2 → -50%~+100%
        const rate = Math.round((Number(byId('voice-rate').value || 1) - 1) * 100);
        const pitch = Math.round((Number(byId('voice-pitch').value || 1) - 1) * 100);
        const button = byId('btn-voice-play'); const old = button.textContent;
        button.disabled = true; button.textContent = '生成中…';
        voiceStopFlag = false; voiceCleanup();
        try {
            const files = await TtsEngine.synthesizeLong(text, { voice, rate, pitch });
            if (voiceStopFlag) return;
            await new Promise(resolve => {
                let index = 0;
                const next = () => {
                    if (voiceStopFlag || index >= files.length) { resolve(); return; }
                    try {
                        const audio = new Audio('data:audio/mpeg;base64,' + fs.readFileSync(files[index]).toString('base64'));
                        voiceAudios.push(audio);
                        audio.onended = () => { index += 1; next(); };
                        audio.onerror = () => { index += 1; next(); };
                        audio.play().catch(() => { index += 1; next(); });
                    } catch (_) { index += 1; next(); }
                };
                next();
            });
        } catch (error) {
            await Modal.alert(error.message, '朗读失败');
        } finally {
            button.disabled = false; button.textContent = old;
            voiceCleanup();
        }
    });
    byId('btn-voice-stop')?.addEventListener('click', () => {
        voiceStopFlag = true;
        voiceCleanup();
    });

    AppState.subscribe((type, value) => {
        if (type === 'novel' || type === 'projectListUpdated') {
            ['storyboard', 'voice'].forEach(prefix => {
                const select = byId(`${prefix}-project`);
                if (value && select?.querySelector(`option[value="${CSS.escape(value)}"]`)) select.value = value;
                fillChapterSelect(`${prefix}-project`, `${prefix}-chapter`);
            });
        }
    });
    ['storyboard', 'voice'].forEach(prefix => fillChapterSelect(`${prefix}-project`, `${prefix}-chapter`));
})();
