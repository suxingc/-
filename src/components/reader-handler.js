// 章节朗读页：选择项目/起始章节，自动连续朗读后续章节
(function () {
    const fs = require('fs');
    const path = require('path');
    const TtsEngine = require('../utils/tts-engine');
    const AppState = require('../utils/app-state');

    const byId = id => document.getElementById(id);
    if (!byId('reader-project')) return;

    const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');
    let readerAudios = [];
    let readerStop = false;
    let readerPlaying = false;

    function fillProjects(preferred = '') {
        const sel = byId('reader-project');
        const items = fs.existsSync(projectsRoot) ? fs.readdirSync(projectsRoot).filter(n => fs.statSync(path.join(projectsRoot, n)).isDirectory()) : [];
        sel.innerHTML = '<option value="">选择项目…</option>' + items.map(n => `<option value="${n}">${n}</option>`).join('');
        if (items.includes(preferred)) sel.value = preferred;
        fillChapters();
    }

    function chapterFiles(projectName) {
        const dir = path.join(projectsRoot, String(projectName || '').trim(), 'chapters');
        if (!fs.existsSync(dir)) return [];
        return fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
    }

    function fillChapters() {
        const project = byId('reader-project').value;
        const sel = byId('reader-chapter');
        const list = byId('reader-chapter-list');
        const files = chapterFiles(project);
        sel.innerHTML = files.length
            ? '<option value="">选择起始章节…</option>' + files.map((f, i) => `<option value="${i}">${f.replace(/\.txt$/, '')}</option>`).join('')
            : '<option value="">该项目暂无章节</option>';
        if (files.length) sel.selectedIndex = 1;
        list.innerHTML = files.length
            ? files.map((f, i) => `<div style="padding:4px 8px;font-size:13px;border-bottom:1px solid #f0ece4;${i === Number(sel.value) ? 'background:#fdf3e0;' : ''}" data-chapter-idx="${i}">${i + 1}. ${f.replace(/\.txt$/, '')}</div>`).join('')
            : '<p class="page-hint">该项目暂无章节。</p>';
    }

    function fillVoices() {
        const sel = byId('reader-voice');
        sel.innerHTML = TtsEngine.VOICES.map(v =>
            `<option value="${v.id}"${v.id === 'zh-CN-XiaoxiaoNeural' ? ' selected' : ''}>${v.name}</option>`).join('');
    }

    function stopReader() {
        readerStop = true;
        readerPlaying = false;
        readerAudios.forEach(a => { try { a.pause(); a.src = ''; } catch (_) { /* ignore */ } });
        readerAudios = [];
        byId('btn-reader-start').disabled = false;
        byId('btn-reader-stop').disabled = true;
    }

    function playFiles(files, onProgress) {
        return new Promise(resolve => {
            let index = 0;
            const next = () => {
                if (readerStop || index >= files.length) { resolve(); return; }
                try {
                    const audio = new Audio('data:audio/mpeg;base64,' + fs.readFileSync(files[index]).toString('base64'));
                    readerAudios.push(audio);
                    onProgress?.(index + 1, files.length);
                    audio.onended = () => { index += 1; next(); };
                    audio.onerror = () => { index += 1; next(); };
                    audio.play().catch(() => { index += 1; next(); });
                } catch (_) { index += 1; next(); }
            };
            next();
        });
    }

    async function speakChapter(project, file) {
        const text = fs.readFileSync(path.join(projectsRoot, project, 'chapters', file), 'utf8');
        const voice = byId('reader-voice').value;
        const rate = Number(byId('reader-rate').value || 0);
        const status = byId('reader-status');
        status.textContent = `正在生成语音：${file.replace(/\.txt$/, '')}…`;
        const files = await TtsEngine.synthesizeLong(text, { voice, rate });
        if (readerStop) return;
        status.textContent = `正在朗读：${file.replace(/\.txt$/, '')}（${files.length} 段）…`;
        await playFiles(files, (cur, total) => {
            status.textContent = `正在朗读：${file.replace(/\.txt$/, '')}（第 ${cur}/${total} 段）…`;
        });
    }

    byId('btn-reader-start').addEventListener('click', async () => {
        const project = byId('reader-project').value;
        const startIdx = Number(byId('reader-chapter').value);
        const files = chapterFiles(project);
        if (!project || !files.length) return Modal.alert('请选择项目和章节。', '提示');
        if (!Number.isInteger(startIdx) || startIdx < 0 || startIdx >= files.length) return Modal.alert('请选择有效的起始章节。', '提示');

        stopReader();
        readerStop = false;
        readerPlaying = true;
        byId('btn-reader-start').disabled = true;
        byId('btn-reader-stop').disabled = false;
        const status = byId('reader-status');

        try {
            for (let i = startIdx; i < files.length; i++) {
                if (readerStop) break;
                status.textContent = `（第 ${i + 1}/${files.length} 章）正在准备…`;
                await speakChapter(project, files[i]);
                if (readerStop) break;
                // 自动下一章
                if (i < files.length - 1) status.textContent = `本章完，自动进入下一章…`;
            }
            if (!readerStop) status.textContent = '全部章节朗读完成 🎉';
        } catch (error) {
            status.textContent = `朗读失败：${error.message}`;
        } finally {
            readerPlaying = false;
            byId('btn-reader-start').disabled = false;
            byId('btn-reader-stop').disabled = true;
        }
    });

    byId('btn-reader-stop').addEventListener('click', () => {
        stopReader();
        byId('reader-status').textContent = '已停止朗读';
    });

    byId('reader-project').addEventListener('change', () => { fillChapters(); AppState.setNovel(byId('reader-project').value); });
    byId('reader-chapter').addEventListener('change', fillChapters);

    AppState.subscribe(type => { if (type === 'projectListUpdated') fillProjects(); });
    fillProjects();
    fillVoices();
})();
