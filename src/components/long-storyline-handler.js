(function () {
    const fs = require('fs');
    const path = require('path');
    const AppState = require('../utils/app-state');
    const LLMManager = require('../utils/llm-manager');
    const LongStorylineManager = require('../utils/long-storyline-manager');

    const byId = id => document.getElementById(id);
    if (!byId('page-long-storyline')) return;
    const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');
    const manager = new LongStorylineManager(projectsRoot);
    const llm = new LLMManager();
    let data = null;
    let selectedArcKey = '';

    const escapeHtml = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const projectName = () => String(byId('long-storyline-project').value || '').trim();
    const setStatus = (message, tone = '') => { byId('long-storyline-status').textContent = message; byId('long-storyline-status').dataset.tone = tone; };

    async function listProjects() {
        try {
            const entries = await fs.promises.readdir(projectsRoot, { withFileTypes: true });
            return entries.filter(item => item.isDirectory()).map(item => item.name).sort((a, b) => a.localeCompare(b, 'zh-CN'));
        } catch (_) { return []; }
    }

    async function refreshProjects(preferred = '') {
        const projects = await listProjects();
        const current = preferred || projectName() || AppState.getNovel();
        byId('long-storyline-project').innerHTML = '<option value="">选择项目…</option>' + projects.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
        if (projects.includes(current)) byId('long-storyline-project').value = current;
        return byId('long-storyline-project').value;
    }

    function selectedArc() { return data?.arcs?.find(item => item.key === selectedArcKey) || null; }

    function renderStats() {
        byId('long-storyline-stats').innerHTML = [
            ['已完成章节', data.chapters.length], ['已提取故事线', data.arcs.length]
        ].map(([label, value]) => `<article><strong>${value}</strong><span>${label}</span></article>`).join('');
    }

    // 一章一条，固定按章节号展示，空间排布不会改变剧情顺序。
    function renderArcList() {
        byId('long-storyline-arcs').innerHTML = data.arcs.length ? data.arcs.map(item => `<button type="button" class="long-storyline-arc-button ${item.key === selectedArcKey ? 'active' : ''}" data-arc-key="${item.key}"><strong>第${item.key}章</strong><span>${escapeHtml(item.chapters[0]?.title || '')}</span><small>故事线已提取</small></button>`).join('') : '<p class="page-hint">完成并保存章节后，AI 会自动提取故事线并按章节显示。</p>';
    }

    function renderArc() {
        const arc = selectedArc();
        const disabled = !arc;
        byId('long-storyline-arc-title').textContent = arc ? `第${arc.key}章故事线` : '选择一个章节';
        byId('long-storyline-arc-summary').value = arc ? (arc.summary || arc.localSummary) : '';
        byId('long-storyline-arc-summary').disabled = disabled;
    }

    function render() {
        renderStats(); renderArcList(); renderArc();
    }

    function load(rebuild = false) {
        const project = projectName();
        if (!project) { setStatus('请先选择小说项目。', 'warning'); return; }
        data = rebuild ? manager.rebuild(project) : manager.snapshot(project);
        if (!data.arcs.some(item => item.key === selectedArcKey)) selectedArcKey = data.arcs[0]?.key || '';
        render();
        setStatus(`已读取 ${data.chapters.length} 个完成章节，已形成 ${data.arcs.length} 条逐章故事线。`, 'success');
    }

    byId('btn-long-storyline-refresh').addEventListener('click', () => load(true));
    byId('long-storyline-arcs').addEventListener('click', event => { const button = event.target.closest('[data-arc-key]'); if (!button) return; selectedArcKey = button.dataset.arcKey; renderArcList(); renderArc(); });
    byId('long-storyline-project').addEventListener('change', () => { if (projectName()) AppState.setNovel(projectName()); selectedArcKey = ''; load(); });

    AppState.subscribe(async (type, value) => { if (type === 'novel' || type === 'projectListUpdated') { const project = await refreshProjects(type === 'novel' ? value : projectName()); if (project) load(); } });
    document.addEventListener('projects-updated', async () => { const project = await refreshProjects(projectName()); if (project) load(); });
    document.addEventListener('chapter-archive-updated', event => { if (event.detail?.projectName === projectName()) load(true); });
    refreshProjects().then(project => { if (project) load(); });
})();
