// 灵感抽卡：先确定题材，再从兼容卡池中组合人物、世界、目标、冲突与转折。
(function () {
    const fs = require('fs');
    const path = require('path');
    const { inferNovelCategory } = require('../utils/novel-category');
    const { normalizeSelection } = require('../utils/creative-foundation');
    const { DRAW_GROUPS, getDrawKinds, mergeDecks, drawCoherentSelection, buildStructuredSeed, categoryTags } = require('../utils/creative-draw-engine');
    const byId = id => document.getElementById(id);
    if (!byId('draw-board')) return;

    const baseDeck = require('../data/creative-decks.json');
    const structureDeck = require('../data/creative-structure-decks.json');
    const DECK = mergeDecks(baseDeck, structureDeck);
    const KINDS = getDrawKinds();
    const HISTORY_PATH = path.join(process.cwd(), 'userdata', 'creative-draw-history.json');
    const state = Object.fromEntries(KINDS.map(kind => [kind.key, { name: '', desc: '', locked: false }]));

    function drawSelection() { return normalizeSelection(state); }

    function drawAll() {
        const next = drawCoherentSelection(DECK, state);
        KINDS.forEach(kind => { state[kind.key] = { ...state[kind.key], ...next[kind.key] }; });
        renderAll();
    }

    function drawOne(kind) {
        if (kind === 'theme') return drawAll();
        const frozen = Object.fromEntries(KINDS.map(item => [item.key, { ...state[item.key], locked: item.key !== kind }]));
        const next = drawCoherentSelection(DECK, frozen);
        state[kind] = { ...state[kind], ...next[kind] };
        renderAll();
    }

    function buildSeed() { return buildStructuredSeed(drawSelection()); }

    function loadHistory() {
        try { return fs.existsSync(HISTORY_PATH) ? JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8')) : []; }
        catch (_) { return []; }
    }

    async function saveDraw({ silent = false } = {}) {
        const seed = buildSeed().trim();
        if (!seed) return false;
        const history = loadHistory();
        const record = { seed, drawSelection: drawSelection(), savedAt: new Date().toISOString() };
        if (!history[0] || history[0].seed !== seed) history.unshift(record);
        fs.mkdirSync(path.dirname(HISTORY_PATH), { recursive: true });
        fs.writeFileSync(HISTORY_PATH, JSON.stringify(history.slice(0, 100), null, 2), 'utf8');
        renderHistory();
        if (!silent) await Modal.alert(`本次抽卡已保存到：\n${HISTORY_PATH}`, '保存成功');
        return true;
    }

    function escapeHtml(value) {
        return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function renderBoard() {
        byId('draw-board').innerHTML = DRAW_GROUPS.map(group => `<section class="draw-board-group">
            <h4>${group.label}</h4>
            <div class="draw-board-grid">${group.kinds.map(kind => {
                const item = state[kind.key];
                return `<article class="draw-card${item.locked ? ' is-locked' : ''}" data-kind="${kind.key}">
                    <div class="draw-card-label">${kind.emoji} ${kind.label}</div>
                    <div class="draw-card-name">${escapeHtml(item.name || '—')}</div>
                    <div class="draw-card-actions">
                        <button class="draw-mini-btn" data-act="lock">${item.locked ? '🔓 解锁' : '🔒 锁定'}</button>
                        <button class="draw-mini-btn" data-act="redraw">↩ 换一张</button>
                    </div>
                </article>`;
            }).join('')}</div>
        </section>`).join('');
    }

    function renderSeed() { byId('draw-seed').value = buildSeed(); }

    function renderDecks() {
        const activeTags = categoryTags(state);
        byId('draw-decks').innerHTML = DRAW_GROUPS.map(group => `<div class="draw-deck-section"><h3>${group.label}</h3>${group.kinds.map(kind => {
            const items = DECK.decks[kind.key]?.items || [];
            return `<div class="draw-deck-group"><h4>${kind.emoji} ${kind.label}卡池（${items.length}张）</h4><div class="draw-chip-wrap">${items.map(item => {
                const active = state[kind.key].name === item.name ? ' is-active' : '';
                const compatible = !item.tags?.length || item.tags.some(tag => activeTags.includes(tag) || tag === '通用');
                return `<button class="draw-chip${active}${compatible ? '' : ' is-incompatible'}" data-kind="${kind.key}" data-name="${escapeHtml(item.name)}" data-desc="${escapeHtml(item.desc || '')}" title="${compatible ? '点击选用' : '可手动混搭，但与当前主题关联较弱'}">${escapeHtml(item.name)}</button>`;
            }).join('')}</div></div>`;
        }).join('')}</div>`).join('');
    }

    function renderHistory() {
        const rows = loadHistory().slice(0, 10);
        byId('draw-history').innerHTML = rows.length
            ? `<div class="form-label">最近保存的灵感（点击恢复）</div>${rows.map((row, index) => `<button class="draw-chip" data-history-index="${index}">${escapeHtml(row.seed.split('\n')[0])}</button>`).join('')}`
            : '<div class="page-hint">保存或进入创意孵化后，本次完整抽卡会记录在这里。</div>';
    }

    function renderAll() { renderBoard(); renderSeed(); renderDecks(); }

    byId('btn-draw-all')?.addEventListener('click', drawAll);
    byId('btn-draw-save')?.addEventListener('click', () => saveDraw());
    byId('btn-draw-copy')?.addEventListener('click', async () => {
        const text = buildSeed();
        try { await navigator.clipboard.writeText(text); } catch (_) {
            const input = document.createElement('textarea'); input.value = text; document.body.appendChild(input); input.select(); document.execCommand('copy'); input.remove();
        }
        Modal.alert('完整故事种子已复制。', '灵感抽卡');
    });
    byId('btn-draw-to-ip')?.addEventListener('click', async () => {
        const text = buildSeed().trim();
        if (!text) return Modal.alert('请先抽一组卡。', '提示');
        await saveDraw({ silent: true });
        window.navigateToPage('ip-incubator');
        const input = byId('ip-one-line-idea');
        if (input) {
            input.value = text;
            input.dataset.drawTheme = state.theme.name || '';
            input.dataset.drawSelection = JSON.stringify(drawSelection());
            input.dataset.suggestedCategory = inferNovelCategory({ drawTheme: state.theme.name, text });
            input.dataset.drawSyncedAt = new Date().toISOString();
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
    });

    byId('draw-board')?.addEventListener('click', event => {
        const button = event.target.closest('.draw-mini-btn');
        const kind = button?.closest('.draw-card')?.dataset.kind;
        if (!button || !kind) return;
        if (button.dataset.act === 'lock') { state[kind].locked = !state[kind].locked; renderBoard(); }
        else drawOne(kind);
    });
    byId('draw-decks')?.addEventListener('click', event => {
        const chip = event.target.closest('.draw-chip');
        if (!chip) return;
        state[chip.dataset.kind] = { ...state[chip.dataset.kind], name: chip.dataset.name, desc: chip.dataset.desc || '' };
        renderAll();
    });
    byId('draw-history')?.addEventListener('click', event => {
        const button = event.target.closest('[data-history-index]');
        if (!button) return;
        const saved = normalizeSelection(loadHistory()[Number(button.dataset.historyIndex)]?.drawSelection);
        KINDS.forEach(kind => { state[kind.key] = { ...state[kind.key], ...saved[kind.key] }; });
        renderAll();
    });

    drawAll();
    renderHistory();
})();
