(function () {
    const { isInternalField } = require('../utils/settings-visual-schema');
    const fs = require('fs');
    const path = require('path');
    const AppState = require('../utils/app-state');

    const projectSelect = document.getElementById('settings-novel-select');
    const characterSource = document.getElementById('settings-character');
    const worldSource = document.getElementById('settings-world');
    const characterEditor = document.getElementById('visual-character-editor');
    const worldEditor = document.getElementById('visual-world-editor');
    const forbiddenEditor = document.getElementById('settings-forbidden');
    const timelineEditor = document.getElementById('settings-timeline');
    const forbiddenList = document.getElementById('forbidden-rule-list');
    const timelineList = document.getElementById('timeline-event-list');
    const projectsRoot = path.resolve(process.cwd(), 'userdata', 'projects');
    let characterData = {};
    let worldData = {};
    let lastCharacterText = '';
    let lastWorldText = '';

    const fieldLabels = {
        chapter_index: '当前章节', protagonist: '主角信息', supporting_characters: '角色列表',
        inventory: '持有物品', relationships: '人物关系', cultivation_info: '修炼信息',
        appearance_tracking: '出场追踪', current_plot_summary: '剧情进度',
        name: '姓名', identity: '身份', gender: '性别', age: '年龄', level: '当前境界',
        status: '状态', personality: '性格特点', abilities: '能力/战斗技能', goal: '当前目标',
        role: '剧情定位', law: '法则', relationship_with_luotian: '与罗天关系',
        debut: '首次出场', current_status: '状态详情', item_name: '物品名称',
        description: '说明', relation: '关系类型', current_level: '当前等级',
        cultivation_method: '功法', combat_skills: '战斗技能', law_control: '法则掌握',
        physical_form: '当前形态', breakthrough_condition: '突破条件', current_chapter: '当前章节',
        long_absent: '长期未出场角色', recently_active: '最近活跃', records: '角色出场记录',
        last_appearance: '最后出场', appearance_count: '出场次数', can_appear: '可出场',
        can_mention: '可提及', importance: '重要性', traits: '特质'
        ,world_name: '世界名称', setting: '核心设定', world_structure: '世界层级',
        levels: '境界/层级列表', inhabitants: '主要生灵', power_system: '修炼体系',
        shortcut: '境界速览', dao_system: '法则与道统', main_rules: '主要体系',
        concept_system: '概念体系', treasure_system: '法宝体系', rules: '规则',
        major_locations: '主要地点', special_rules: '世界规则'
    };

    Object.assign(fieldLabels, {
        all_characters: '全部人物', locations: '地点档案', scenes: '场景档案', factions: '势力档案',
        items: '随身物品', clothing: '服饰', appearance: '外貌', powerLevel: '实力层级', health: '健康状态',
        affiliation: '所属势力', currentState: '当前状态', firstAppearance: '首次出现章节',
        lastAppearance: '最后出现章节', chapterChange: '本章变化', changeHistory: '变化历史',
        from: '人物一', to: '人物二', type: '类型', secret: '隐藏信息', change: '本章关系变化', chapter: '章节',
        owner: '持有人', origin: '来源', ability: '能力/用途', location: '当前位置',
        leader: '首领', members: '成员', territory: '活动范围', resources: '资源',
        environment: '环境', coordinates: '空间位置', relatedFactions: '相关势力', lastChange: '最近变化',
        participants: '参与人物', atmosphere: '场景氛围', eventProgress: '事件进展', result: '事件结果'
    });

    function displayLabel(key) {
        return fieldLabels[key] || key;
    }

    function parseJson(text, fallback = {}) {
        try { return text.trim() ? JSON.parse(text) : fallback; } catch (_) { return fallback; }
    }

    function parseValue(value, original) {
        const text = String(value).trim();
        if (typeof original === 'number' && text !== '' && Number.isFinite(Number(text))) return Number(text);
        if (typeof original === 'boolean') return ['true', '1', '是', 'yes'].includes(text.toLowerCase());
        if (Array.isArray(original)) {
            try { const parsed = JSON.parse(text); return Array.isArray(parsed) ? parsed : original; } catch (_) { return text.split(/[,，\n]/).map(item => item.trim()).filter(Boolean); }
        }
        return value;
    }

    function getAtPath(root, parts) {
        return parts.reduce((value, key) => value?.[key], root);
    }

    function setAtPath(root, parts, value) {
        const parent = getAtPath(root, parts.slice(0, -1));
        if (parent && parts.length) parent[parts.at(-1)] = value;
    }

    function deleteAtPath(root, parts) {
        const parent = getAtPath(root, parts.slice(0, -1));
        if (parent && parts.length) {
            if (Array.isArray(parent)) parent.splice(Number(parts.at(-1)), 1);
            else delete parent[parts.at(-1)];
        }
    }

    function syncSource(kind) {
        const data = kind === 'character' ? characterData : worldData;
        const source = kind === 'character' ? characterSource : worldSource;
        source.value = JSON.stringify(data, null, 2);
        if (kind === 'character') lastCharacterText = source.value;
        else lastWorldText = source.value;
    }

    function removeButton(onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'json-remove';
        button.textContent = '×';
        button.title = '删除字段';
        button.addEventListener('click', onClick);
        return button;
    }

    function actionButton(text, title, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'json-action';
        button.textContent = text;
        button.title = title;
        button.addEventListener('click', onClick);
        return button;
    }

    async function addObjectField(root, parts, kind) {
        const target = parts.length ? getAtPath(root, parts) : root;
        if (!target || typeof target !== 'object' || Array.isArray(target)) return;
        const key = await Modal.prompt('请输入新字段名称', '', '新增字段');
        if (!key?.trim()) return;
        const value = await Modal.prompt('请输入字段初始值', '', '新增字段');
        target[key.trim()] = value ?? '';
        syncSource(kind);
        renderEditor(kind);
    }

    function defaultArrayItem(key) {
        if (key === 'relationships') return { name: '', relation: '', status: '' };
        if (key === 'inventory') return { item_name: '', description: '' };
        if (key === 'supporting_characters') return { name: '', identity: '', role: '', personality: '', law: '', relationship_with_luotian: '', debut: '', current_status: '' };
        if (key === 'all_characters') return { name: '', role: '', identity: '', personality: '', appearance: '', clothing: '', location: '', goal: '', emotion: '', currentState: '' };
        if (key === 'locations') return { name: '', type: '', environment: '', rules: '', currentState: '', firstAppearance: '', lastChange: '' };
        if (key === 'scenes') return { name: '', time: '', location: '', participants: '', eventProgress: '', result: '', chapter: '' };
        if (key === 'items') return { name: '', owner: '', location: '', status: '', ability: '', importance: '', change: '', chapter: '' };
        if (key === 'factions') return { name: '', leader: '', members: '', goal: '', territory: '', resources: '', relationships: '', currentState: '', change: '' };
        if (key === 'records') return { name: '', role: '', status: '', last_appearance: 0, appearance_count: 0, can_appear: true, can_mention: true, importance: '中', traits: [] };
        return {};
    }

    function renderObjectArray(container, root, array, parts, kind, key) {
        array.forEach((item, index) => {
            const itemPath = [...parts, index];
            const card = document.createElement('div');
            card.className = 'json-array-item';
            const header = document.createElement('div');
            header.className = 'json-array-item-header';
            const title = document.createElement('strong');
            title.textContent = item?.name || item?.item_name || `第 ${index + 1} 项`;
            header.appendChild(title);
            header.appendChild(actionButton('+ 字段', '为此项目新增字段', () => addObjectField(root, itemPath, kind)));
            header.appendChild(actionButton('删除', '删除此项目', () => {
                array.splice(index, 1);
                syncSource(kind);
                renderEditor(kind);
            }));
            card.appendChild(header);
            const body = document.createElement('div');
            body.className = 'json-array-item-body';
            renderNode(body, root, item, itemPath, kind);
            card.appendChild(body);
            container.appendChild(card);
        });
        if (!array.length) {
            const empty = document.createElement('div');
            empty.className = 'json-array-empty';
            empty.textContent = '暂无项目，点击右上角“+ 添加”。';
            container.appendChild(empty);
        }
    }

    function renderNode(container, root, value, parts, kind) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        Object.entries(value).forEach(([key, child]) => {
            // 模板来源、同步时间和版本号属于程序内部元数据，作者无需编辑。
            if (isInternalField(key)) return;
            const childPath = [...parts, key];
            const objectArrayKeys = ['relationships', 'inventory', 'supporting_characters', 'all_characters', 'locations', 'scenes', 'items', 'factions', 'records'];
            if (Array.isArray(child) && (objectArrayKeys.includes(key) || (child.length > 0 && child.every(item => item && typeof item === 'object' && !Array.isArray(item))))) {
                const section = document.createElement('section');
                section.className = 'json-section json-array-section';
                const header = document.createElement('div');
                header.className = 'json-section-header';
                const title = document.createElement('strong');
                title.textContent = `📋 ${displayLabel(key)}`;
                header.appendChild(title);
                header.appendChild(actionButton('+ 添加', `向${displayLabel(key)}添加项目`, () => {
                    child.push(defaultArrayItem(key));
                    syncSource(kind);
                    renderEditor(kind);
                }));
                const body = document.createElement('div');
                body.className = 'json-section-body';
                renderObjectArray(body, root, child, childPath, kind, key);
                section.append(header, body);
                container.appendChild(section);
                return;
            }
            if (child && typeof child === 'object' && !Array.isArray(child)) {
                const section = document.createElement('section');
                section.className = 'json-section';
                const header = document.createElement('div');
                header.className = 'json-section-header';
                const title = document.createElement('strong');
                title.textContent = `📁 ${displayLabel(key)}`;
                header.appendChild(title);
                header.appendChild(actionButton('+ 字段', `为${displayLabel(key)}新增字段`, () => addObjectField(root, childPath, kind)));
                header.appendChild(removeButton(() => {
                    deleteAtPath(root, childPath);
                    syncSource(kind);
                    renderEditor(kind);
                }));
                const body = document.createElement('div');
                body.className = 'json-section-body';
                renderNode(body, root, child, childPath, kind);
                section.append(header, body);
                container.appendChild(section);
                return;
            }

            const row = document.createElement('div');
            row.className = 'json-field-row';
            const label = document.createElement('label');
            label.className = 'json-field-label';
            label.textContent = displayLabel(key);
            label.title = `${displayLabel(key)} (${key})`;
            const input = document.createElement(Array.isArray(child) ? 'textarea' : 'input');
            input.className = 'json-field-input';
            input.value = Array.isArray(child) ? JSON.stringify(child) : String(child ?? '');
            input.addEventListener('change', () => {
                setAtPath(root, childPath, parseValue(input.value, child));
                syncSource(kind);
            });
            row.append(label, input, removeButton(() => {
                deleteAtPath(root, childPath);
                syncSource(kind);
                renderEditor(kind);
            }));
            container.appendChild(row);
        });
    }

    function renderEditor(kind) {
        const root = kind === 'character' ? characterData : worldData;
        const editor = kind === 'character' ? characterEditor : worldEditor;
        editor.innerHTML = '';
        if (!root || typeof root !== 'object' || !Object.keys(root).length) {
            editor.innerHTML = '<div class="file-item">暂无字段，点击“新增字段”开始编辑。</div>';
            return;
        }
        renderNode(editor, root, root, [], kind);
    }

    function refreshVisualEditors(force = false) {
        if (force || characterSource.value !== lastCharacterText) {
            characterData = parseJson(characterSource.value, {});
            lastCharacterText = characterSource.value;
            renderEditor('character');
        }
        if (force || worldSource.value !== lastWorldText) {
            worldData = parseJson(worldSource.value, {});
            lastWorldText = worldSource.value;
            renderEditor('world');
        }
    }

    async function addRootField(kind) {
        const key = await Modal.prompt('请输入新字段名称', '', '新增字段');
        if (!key?.trim()) return;
        const value = await Modal.prompt('请输入字段初始值', '', '新增字段');
        const root = kind === 'character' ? characterData : worldData;
        root[key.trim()] = value ?? '';
        syncSource(kind);
        renderEditor(kind);
    }

    function configFile(projectName, filename) {
        const safeName = String(projectName || '').trim();
        if (!safeName || /[<>:"/\\|?*\x00-\x1f]/.test(safeName)) throw new Error('请先选择有效的小说项目。');
        const project = path.resolve(projectsRoot, safeName);
        if (!project.startsWith(projectsRoot + path.sep)) throw new Error('项目路径不安全。');
        const directory = path.join(project, 'configs');
        fs.mkdirSync(directory, { recursive: true });
        return path.join(directory, filename);
    }

    function textItems(editor) {
        return editor.value.split(/\r?\n/).map(item => item.trim()).filter(Boolean);
    }

    function renderTextItems(editor, list, kind) {
        const items = textItems(editor);
        list.innerHTML = '';
        items.forEach((item, index) => {
            const row = document.createElement('div');
            row.className = kind === 'rule' ? 'rule-item' : 'timeline-item';
            const order = document.createElement('span');
            order.className = 'rule-item-index';
            order.textContent = kind === 'rule' ? `${index + 1}.` : '●';
            const text = document.createElement('span');
            text.textContent = item;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '删除';
            remove.addEventListener('click', () => {
                items.splice(index, 1);
                editor.value = items.join('\n');
                renderTextItems(editor, list, kind);
            });
            row.append(order, text, remove);
            list.appendChild(row);
        });
        if (!items.length) list.innerHTML = '<div class="json-array-empty">暂无内容，可在上方输入后添加。</div>';
    }

    function addTextItem(inputId, editor, list, kind) {
        const input = document.getElementById(inputId);
        const value = input.value.trim();
        if (!value) return;
        const items = textItems(editor);
        if (!items.includes(value)) items.push(value);
        editor.value = items.join('\n');
        input.value = '';
        renderTextItems(editor, list, kind);
    }

    function loadExtraSettings() {
        const projectName = projectSelect.value;
        document.getElementById('settings-current-project').textContent = projectName ? `《${projectName}》` : '默认设定模板';
        if (!projectName) {
            forbiddenEditor.value = '';
            timelineEditor.value = '';
            renderTextItems(forbiddenEditor, forbiddenList, 'rule');
            renderTextItems(timelineEditor, timelineList, 'timeline');
            return;
        }
        for (const [editor, filename] of [[forbiddenEditor, 'forbidden-rules.txt'], [timelineEditor, 'timeline.txt']]) {
            const file = configFile(projectName, filename);
            editor.value = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
        }
        renderTextItems(forbiddenEditor, forbiddenList, 'rule');
        renderTextItems(timelineEditor, timelineList, 'timeline');
    }

    async function saveTextSetting(editor, filename, label) {
        try {
            const projectName = projectSelect.value;
            const file = configFile(projectName, filename);
            fs.writeFileSync(file, editor.value.trim(), 'utf8');
            AppState.notify('settingsUpdated', { projectName, type: filename });
            await Modal.alert(`${label}已保存，并会在生成正文时注入。`, '保存成功');
        } catch (error) { await Modal.alert(error.message, '保存失败'); }
    }

    document.querySelectorAll('.settings-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.settings-tab').forEach(item => item.classList.remove('active'));
            document.querySelectorAll('.settings-tab-panel').forEach(panel => panel.classList.remove('active'));
            tab.classList.add('active');
            document.getElementById(`settings-panel-${tab.dataset.settingsTab}`).classList.add('active');
        });
    });

    document.getElementById('btn-add-character-field').addEventListener('click', () => addRootField('character'));
    document.getElementById('btn-add-world-field').addEventListener('click', () => addRootField('world'));
    document.getElementById('btn-save-forbidden').addEventListener('click', () => saveTextSetting(forbiddenEditor, 'forbidden-rules.txt', '禁区配置'));
    document.getElementById('btn-save-timeline').addEventListener('click', () => saveTextSetting(timelineEditor, 'timeline.txt', '时间线'));
    document.getElementById('btn-add-forbidden-rule').addEventListener('click', () => addTextItem('forbidden-new-rule', forbiddenEditor, forbiddenList, 'rule'));
    document.getElementById('btn-add-timeline-event').addEventListener('click', () => addTextItem('timeline-new-event', timelineEditor, timelineList, 'timeline'));
    document.getElementById('forbidden-new-rule').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addTextItem('forbidden-new-rule', forbiddenEditor, forbiddenList, 'rule'); } });
    document.getElementById('timeline-new-event').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addTextItem('timeline-new-event', timelineEditor, timelineList, 'timeline'); } });

    projectSelect.addEventListener('change', () => {
        refreshVisualEditors(true);
        loadExtraSettings();
    });
    document.getElementById('btn-load-settings').addEventListener('click', () => {
        refreshVisualEditors(true);
        loadExtraSettings();
    });
    document.getElementById('btn-generate-suggestion').addEventListener('click', () => {
        const timer = setInterval(refreshVisualEditors, 400);
        setTimeout(() => clearInterval(timer), 180000);
    });
    document.addEventListener('settings-template-applied', () => refreshVisualEditors(true));
    AppState.subscribe((type, value) => {
        if (type === 'settingsUpdated' && value?.projectName === projectSelect.value && ['timeline.txt', 'forbidden-rules.txt'].includes(value.type)) {
            loadExtraSettings();
        }
    });

    document.getElementById('btn-delete-project').addEventListener('click', async () => {
        try {
            const projectName = projectSelect.value;
            if (!projectName) throw new Error('默认设定模板不能删除。');
            const target = path.resolve(projectsRoot, projectName);
            if (!target.startsWith(projectsRoot + path.sep) || !fs.existsSync(target)) throw new Error('项目目录不存在或路径不安全。');
            const confirmed = await Modal.confirm(`确定删除项目《${projectName}》吗？\n\n这会删除该项目的大纲、章节、设定和草稿，无法恢复。`, '删除项目');
            if (!confirmed) return;
            fs.rmSync(target, { recursive: true, force: true });
            AppState.setNovel('');
            AppState.notify('projectListUpdated', '');
            projectSelect.value = '';
            loadExtraSettings();
            await Modal.alert(`项目《${projectName}》已删除。`, '删除完成');
        } catch (error) { await Modal.alert(error.message, '删除失败'); }
    });

    setTimeout(() => {
        refreshVisualEditors(true);
        loadExtraSettings();
    }, 150);
})();
