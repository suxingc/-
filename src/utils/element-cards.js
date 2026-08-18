// 元素卡片库模块：解析结果 → 可选择/编辑的元素卡片
// 卡片类型：世界观/世界规则/人物/关系/人物目标/人物缺陷/能力/组织/地点/道具/
// 剧情桥段/冲突/悬念/反转/爽点/虐点/感情线/伏笔/高潮/结局/对话/奖励
const fs = require('fs');
const path = require('path');

const CARD_TYPES = [
    'world', 'world_rule', 'character', 'relationship', 'character_goal', 'character_flaw', 'time',
    'ability', 'organization', 'location', 'item', 'plot_beat', 'conflict', 'suspense',
    'twist', 'satisfaction', 'angst', 'romance', 'foreshadowing', 'climax', 'ending',
    'dialogue', 'reward'
];

const CARD_TYPE_LABELS = {
    world: '世界观卡', world_rule: '世界规则卡', character: '人物卡', relationship: '关系卡',
    character_goal: '人物目标卡', character_flaw: '人物缺陷卡', ability: '能力卡',
    organization: '组织卡', time: '时间卡', location: '地点卡', item: '道具卡', plot_beat: '剧情桥段卡',
    conflict: '冲突卡', suspense: '悬念卡', twist: '反转卡', satisfaction: '爽点卡',
    angst: '虐点卡', romance: '感情线卡', foreshadowing: '伏笔卡', climax: '高潮卡', ending: '结局卡',
    dialogue: '对话卡', reward: '奖励卡'
};

// 小说元素 10 大类（章节创作台分类 / 抽卡分组 / 解析元素归类）：
// 场景 / 时间 / 人物 / 冲突 / 对话 / 行动 / 爽点 / 奖励 / 伏笔 / 钩子
const ELEMENT10 = [
    { key: 'scene', label: '🎬 场景' }, { key: 'time', label: '🕐 时间' },
    { key: 'character', label: '🧑 人物' }, { key: 'conflict', label: '⚔️ 冲突' },
    { key: 'dialogue', label: '💬 对话' }, { key: 'action', label: '🏃 行动' },
    { key: 'satisfaction', label: '🎉 爽点' }, { key: 'reward', label: '🎁 奖励' },
    { key: 'foreshadowing', label: '🕳️ 伏笔' }, { key: 'hook', label: '🪝 钩子' }
];
const ELEMENT10_KEYS = ELEMENT10.map(item => item.key);

// 卡片类型 → 10 大类映射（解析的小说元素按此归类展示）
const CARD_TYPE_TO_ELEMENT10 = {
    location: 'scene', world: 'scene', world_rule: 'scene', organization: 'scene',
    time: 'time',
    character: 'character', relationship: 'character', character_goal: 'character', character_flaw: 'character', romance: 'character',
    conflict: 'conflict', twist: 'conflict', angst: 'conflict',
    dialogue: 'dialogue',
    plot_beat: 'action', ending: 'action',
    satisfaction: 'satisfaction', climax: 'satisfaction',
    item: 'reward', ability: 'reward', reward: 'reward',
    foreshadowing: 'foreshadowing',
    suspense: 'hook'
};

class ElementCards {
    constructor(libraryRoot) {
        this.root = libraryRoot || path.join(process.cwd(), 'userdata', 'rewrite-library');
    }

    cardsPath(bookName) { return path.join(this.root, bookName, 'cards.json'); }

    loadCards(bookName) {
        const file = this.cardsPath(bookName);
        if (!fs.existsSync(file)) return [];
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return []; }
    }

    saveCards(bookName, cards) {
        fs.mkdirSync(path.join(this.root, bookName), { recursive: true });
        fs.writeFileSync(this.cardsPath(bookName), JSON.stringify(cards, null, 2), 'utf8');
        return true;
    }

    /** 由解析报告生成卡片（不覆盖已存在卡片）。返回新增数量。 */
    generateFromReport(bookName, report) {
        const existing = this.loadCards(bookName);
        const existingKeys = new Set(existing.map(c => `${c.type}:${c.name}`));
        const now = new Date().toISOString();
        const make = (type, name, summary, sourceChapter = '', extra = {}) => {
            const key = `${type}:${name}`;
            if (existingKeys.has(key)) return null;
            existingKeys.add(key);
            return {
                id: `${bookName}_${type}_${existing.length + existingKeys.size}`.replace(/[^\w\u4e00-\u9fa5]/g, '_'),
                type, name, summary: String(summary || '').slice(0, 500),
                sourceBook: bookName, sourceChapter, createdAt: now, updatedAt: now,
                locked: false, favorite: false, tags: [], category: CARD_TYPE_LABELS[type] || type,
                role: '', borrowable: '', similarRisk: '', transformSuggestion: ''
            };
        };

        const cards = [];
        if (report.world) cards.push(make('world', '世界观', report.world));
        if (report.power_system) cards.push(make('ability', '力量体系', report.power_system));
        if (report.main_conflicts) cards.push(make('conflict', '主要冲突', report.main_conflicts));
        if (report.opening_hook) cards.push(make('suspense', '开篇钩子', report.opening_hook));
        if (report.ending_structure) cards.push(make('ending', '结局结构', report.ending_structure));
        if (Array.isArray(report.chapter_summaries)) {
            // 章节摘要转剧情桥段卡
        } else if (report.chapter_summaries && typeof report.chapter_summaries === 'object') {
            const entries = Object.entries(report.chapter_summaries).slice(0, 50);
            entries.forEach(([chapter, value]) => {
                const text = typeof value === 'string' ? value : (value?.summary || '');
                if (text) cards.push(make('plot_beat', chapter, text, chapter));
            });
        }

        const added = cards.filter(Boolean);
        if (added.length) this.saveCards(bookName, [...existing, ...added]);
        return added.length;
    }

    updateCard(bookName, cardId, patch) {
        const cards = this.loadCards(bookName);
        const index = cards.findIndex(c => c.id === cardId);
        if (index < 0) return false;
        // 锁定的卡片除锁定状态外不允许修改
        if (cards[index].locked && !('locked' in patch)) return false;
        cards[index] = { ...cards[index], ...patch, updatedAt: new Date().toISOString() };
        this.saveCards(bookName, cards);
        return true;
    }

    deleteCard(bookName, cardId) {
        const cards = this.loadCards(bookName);
        const next = cards.filter(c => c.id !== cardId);
        this.saveCards(bookName, next);
        return next.length !== cards.length;
    }

    /** 汇总所有书的卡片，供融合创作选择 */
    allCards() {
        if (!fs.existsSync(this.root)) return [];
        const books = fs.readdirSync(this.root).filter(n => {
            const p = path.join(this.root, n);
            return fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'cards.json'));
        });
        return books.flatMap(book => this.loadCards(book).map(c => ({ ...c, sourceBook: book })));
    }
}

module.exports = { ElementCards, CARD_TYPES, CARD_TYPE_LABELS, ELEMENT10, ELEMENT10_KEYS, CARD_TYPE_TO_ELEMENT10 };
