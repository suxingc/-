(function () {
    const path = require('path');
    const crypto = require('crypto');
    const { ipcRenderer } = require('electron');
    const ContinuityPlanner = require('../utils/continuity-planner');
    const ProjectContextManager = require('../utils/project-context-manager');

    const params = new URLSearchParams(location.search);
    const project = params.get('project') || '';
    const chapter = Math.max(1, Number(params.get('chapter')) || 1);
    const projectsRoot = path.join(process.cwd(), 'userdata', 'projects');
    const manager = new ContinuityPlanner(projectsRoot);
    const projectContextManager = new ProjectContextManager(projectsRoot);
    let state = manager.load(project);
    let dirty = false;
    let timer = null;

    const listConfig = {
        characters: { list: 'character-list', template: 'character-template', label: '人物' },
        locations: { list: 'location-list', template: 'location-template', label: '地点' },
        scenes: { list: 'scene-list', template: 'scene-template', label: '场景' },
        relationships: { list: 'relationship-list', template: 'relationship-template', label: '关系' },
        items: { list: 'item-list', template: 'item-template', label: '物品' },
        factions: { list: 'faction-list', template: 'faction-template', label: '势力' }
    };
    const kindByList = Object.fromEntries(Object.entries(listConfig).map(([kind, config]) => [config.list, kind]));
    const byId = id => document.getElementById(id);

    byId('planner-project').textContent = `${project} · 当前规划第 ${chapter} 章`;
    state.story.currentChapter = chapter;

    function recordTitle(kind, item) {
        if (kind === 'relationships') return `${item.from || '未指定'} → ${item.to || '未指定'}`;
        return item.name || `未命名${listConfig[kind].label}`;
    }
    function markDirty() {
        dirty = true;
        byId('planner-save-state').textContent = '未保存';
        clearTimeout(timer);
        timer = setTimeout(save, 450);
    }
    function save() {
        clearTimeout(timer);
        timer = null;
        state = manager.save(project, state);
        projectContextManager.syncContinuityToStoryBible(project);
        dirty = false;
        byId('planner-save-state').textContent = '已保存并同步';
        ipcRenderer.send('continuity-planner:updated', { project, chapter, updatedAt: state.updatedAt });
    }
    function emptyText(label) {
        return `<div class="empty">暂无${label}，点击右上角按钮添加。</div>`;
    }
    function renderList(kind) {
        const config = listConfig[kind];
        const list = byId(config.list);
        list.innerHTML = '';
        const records = Array.isArray(state[kind]) ? state[kind] : [];
        if (!records.length) {
            list.innerHTML = emptyText(config.label);
            return;
        }
        records.forEach(item => {
            const fragment = byId(config.template).content.cloneNode(true);
            const card = fragment.querySelector('[data-record]');
            card.dataset.id = item.id;
            card.querySelector('[data-record-title]').textContent = recordTitle(kind, item);
            card.querySelectorAll('[data-field]').forEach(input => { input.value = item[input.dataset.field] || ''; });
            list.appendChild(fragment);
        });
    }
    function renderStory() {
        document.querySelectorAll('[data-story-field]').forEach(input => {
            input.value = state.story[input.dataset.storyField] ?? '';
        });
    }
    function render() {
        Object.keys(listConfig).forEach(renderList);
        renderStory();
    }
    function add(kind, defaults = {}) {
        state[kind] = Array.isArray(state[kind]) ? state[kind] : [];
        state[kind].push({ id: crypto.randomUUID(), ...defaults });
        renderList(kind);
        markDirty();
        document.querySelector(`#${listConfig[kind].list} [data-record]:last-child input`)?.focus();
    }

    document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => {
        document.querySelector('.planner-tabs .active')?.classList.remove('active');
        document.querySelector('.planner-panel.active')?.classList.remove('active');
        button.classList.add('active');
        document.querySelector(`[data-panel="${button.dataset.tab}"]`)?.classList.add('active');
    }));

    document.querySelectorAll('.record-list').forEach(list => {
        list.addEventListener('input', event => {
            const card = event.target.closest('[data-record]');
            const field = event.target.dataset.field;
            const kind = kindByList[list.id];
            if (!card || !field || !kind) return;
            const item = state[kind].find(entry => entry.id === card.dataset.id);
            if (!item) return;
            item[field] = event.target.value;
            if (field === 'name' || field === 'from' || field === 'to') {
                card.querySelector('[data-record-title]').textContent = recordTitle(kind, item);
            }
            markDirty();
        });
        list.addEventListener('click', event => {
            const card = event.target.closest('[data-record]');
            const kind = kindByList[list.id];
            if (!card || !kind || !event.target.closest('[data-delete]')) return;
            if (!window.confirm('确定删除这条连续性记录吗？删除后将不再提供给 AI。')) return;
            state[kind] = state[kind].filter(item => item.id !== card.dataset.id);
            renderList(kind);
            markDirty();
        });
    });

    document.querySelectorAll('[data-story-field]').forEach(input => input.addEventListener('input', () => {
        state.story[input.dataset.storyField] = input.value;
        markDirty();
    }));
    byId('btn-add-character').addEventListener('click', () => add('characters', { role: '主角' }));
    byId('btn-add-location').addEventListener('click', () => add('locations'));
    byId('btn-add-scene').addEventListener('click', () => add('scenes'));
    byId('btn-add-relationship').addEventListener('click', () => add('relationships'));
    byId('btn-add-item').addEventListener('click', () => add('items'));
    byId('btn-add-faction').addEventListener('click', () => add('factions'));
    byId('btn-planner-save').addEventListener('click', save);
    window.addEventListener('beforeunload', () => { if (dirty) save(); });
    render();
})();
