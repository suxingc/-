const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const originalCwd = process.cwd();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-novel-prompts-'));

try {
    process.chdir(root);
    const PromptManager = require('../src/utils/prompt-manager');
    const manager = new PromptManager();
    const project = '洪荒测试';
    assert.strictEqual(manager.savePrompts(project, {
        category: 'xuanhuan',
        authorRole: '洪荒反派创作大师',
        creationRules: '严格遵守洪荒设定',
        totalChapters: 1000,
        minWords: 2200,
        maxWords: 3000,
        styleTags: ['严肃', '暗黑'],
        styleReference: '苍茫混沌',
        styleAnalysis: '短句与留白'
    }), true);
    const first = manager.loadPrompts(project);
    assert.strictEqual(first.maxWords, 3000, '完整保存字数配置');
    assert.deepStrictEqual(first.styleTags, ['严肃', '暗黑'], '完整保存文风标签');

    manager.savePrompts(project, { authorRole: '更新后的大师', creationRules: '新规则' });
    const second = manager.loadPrompts(project);
    assert.strictEqual(second.maxWords, 3000, '局部更新不得丢失原有扩展字段');
    assert.deepStrictEqual(second.styleTags, ['严肃', '暗黑'], '局部更新不得丢失标签');

    const configDir = manager.getProjectConfigDir(project);
    fs.writeFileSync(path.join(configDir, 'prompts.json'), '{损坏', 'utf8');
    const recovered = manager.loadPrompts(project);
    assert.strictEqual(recovered.authorRole, '洪荒反派创作大师', '主文件损坏时应从自动备份恢复');

    console.log('prompt persistence tests passed');
} finally {
    process.chdir(originalCwd);
    fs.rmSync(root, { recursive: true, force: true });
}
