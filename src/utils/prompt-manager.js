const fs = require('fs');
const path = require('path');

class PromptManager {
    constructor(baseDir) {
        this.baseDir = path.resolve(baseDir || path.join(process.cwd(), 'userdata', 'projects'));
    }

    getProjectConfigDir(projectName) {
        return path.join(this.baseDir, projectName, 'configs');
    }

    loadPrompts(projectName) {
        const configDir = this.getProjectConfigDir(projectName);
        if (!fs.existsSync(configDir)) return null;
        const jsonPath = path.join(configDir, 'prompts.json');
        const backupPath = path.join(configDir, 'prompts.backup.json');
        for (const candidate of [jsonPath, backupPath]) {
            try {
                if (!fs.existsSync(candidate)) continue;
                return JSON.parse(fs.readFileSync(candidate, 'utf-8'));
            } catch (error) {
                console.error(`加载配置失败，尝试备用文件 ${candidate}:`, error);
            }
        }
        return null;
    }

    savePrompts(projectName, prompts) {
        try {
            const configDir = this.getProjectConfigDir(projectName);
            if (!fs.existsSync(configDir)) {
                fs.mkdirSync(configDir, { recursive: true });
            }

            const jsonPath = path.join(configDir, 'prompts.json');
            const backupPath = path.join(configDir, 'prompts.backup.json');
            const temporaryPath = path.join(configDir, 'prompts.saving.json');
            const previous = this.loadPrompts(projectName) || {};
            const dataToSave = {
                ...previous,
                ...prompts,
                category: prompts.category || previous.category || 'xuanhuan',
                theme: String(prompts.theme ?? previous.theme ?? ''),
                authorRole: String(prompts.authorRole ?? previous.authorRole ?? ''),
                creationRules: String(prompts.creationRules ?? previous.creationRules ?? ''),
                stateUpdateGuide: String(prompts.stateUpdateGuide ?? previous.stateUpdateGuide ?? ''),
                totalChapters: Number(prompts.totalChapters || previous.totalChapters || 1000),
                minWords: Number(prompts.minWords || previous.minWords || 2500),
                maxWords: Number(prompts.maxWords || previous.maxWords || 3500),
                styleTags: Array.isArray(prompts.styleTags) ? prompts.styleTags : (previous.styleTags || []),
                styleReference: String(prompts.styleReference ?? previous.styleReference ?? ''),
                styleAnalysis: String(prompts.styleAnalysis ?? previous.styleAnalysis ?? ''),
                updatedAt: new Date().toISOString()
            };
            const serialized = JSON.stringify(dataToSave, null, 2);
            if (fs.existsSync(jsonPath)) {
                const oldContent = fs.readFileSync(jsonPath, 'utf8');
                if (oldContent !== serialized) fs.copyFileSync(jsonPath, backupPath);
            }
            fs.writeFileSync(temporaryPath, serialized, 'utf8');
            try {
                fs.renameSync(temporaryPath, jsonPath);
            } catch (_) {
                fs.copyFileSync(temporaryPath, jsonPath);
                fs.rmSync(temporaryPath, { force: true });
            }
            return true;
        } catch (error) {
            console.error('保存配置失败:', error);
            return false;
        }
    }
}

module.exports = PromptManager;
