const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OutlineDraftManager = require('../src/utils/outline-draft-manager');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'outline-draft-test-'));
const manager = new OutlineDraftManager(root);

try {
    const first = {
        chapterTitle: '第六章 凝聚魔神之躯',
        authorDraft: '罗天以世界胚胎为根基凝聚肉身。',
        nextChapterTitle: '鸿蒙空间',
        nextChapterPlan: '罗天发现混沌海位于鸿蒙空间之中，并开始游历鸿蒙空间。',
        plotSummary: '第一版大概剧情',
        plotPreviewContext: 'context-1',
        confirmedPlotContext: '',
        confirmedPlotText: ''
    };

    manager.save('洪荒：大反派', 6, first);
    assert.deepStrictEqual(
        Object.fromEntries(Object.keys(first).map(key => [key, manager.load('洪荒：大反派', 6)[key]])),
        first
    );

    manager.save('洪荒：大反派', 6, { ...first, authorDraft: '修改后的剧情种子' });
    assert.strictEqual(manager.load('洪荒：大反派', 6).authorDraft, '修改后的剧情种子');

    manager.remove('洪荒：大反派', 6);
    assert.strictEqual(manager.load('洪荒：大反派', 6), null);
} finally {
    fs.rmSync(root, { recursive: true, force: true });
}

console.log('outline draft persistence tests passed');
