const fs = require('fs');
const path = require('path');

class TemplateLoader {
    constructor() {
        this.templatesDir = path.join(__dirname, '..', 'templates');
        this.promptTemplates = null;
        this.defaultSettings = null;
        this.loadTemplates();
    }

    loadTemplates() {
        try {
            const promptPath = path.join(this.templatesDir, 'prompt-templates.json');
            const settingsPath = path.join(this.templatesDir, 'default-settings.json');

            if (fs.existsSync(promptPath)) {
                this.promptTemplates = JSON.parse(fs.readFileSync(promptPath, 'utf-8'));
            }

            if (fs.existsSync(settingsPath)) {
                this.defaultSettings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
            }
        } catch (error) {
            console.error('加载模板失败:', error);
        }
    }

    getPromptTemplate(categoryId = 'classic') {
        if (!this.promptTemplates) {
            return null;
        }

        const category = this.promptTemplates.categories[categoryId];
        if (!category) {
            const defaultCat = this.promptTemplates.default_category;
            return this.promptTemplates.categories[defaultCat];
        }

        return category;
    }

    /**
     * 获取去AI味规则
     */
    getAntiAITasteRules() {
        if (!this.promptTemplates) {
            return '';
        }
        return this.promptTemplates.anti_ai_taste_rules || '';
    }

    getAllPromptCategories() {
        if (!this.promptTemplates) {
            return [];
        }

        return Object.values(this.promptTemplates.categories).map(cat => ({
            id: cat.id,
            name: cat.name,
            description: cat.description
        }));
    }

    getDefaultCharacterState(categoryId = 'xuanhuan') {
        return {
            schemaVersion: 3,
            chapter_index: 1,
            protagonist: { name: '待从灵感抽卡生成', role: '主角', identity: '待根据故事种子生成', personality: '待根据题材主题生成', abilities: [], goal: '待根据核心目标生成', currentState: '故事尚未开始' },
            supporting_characters: [], all_characters: [], relationships: [], inventory: [],
            current_plot_summary: '等待创意孵化与小说设定',
            _novel_template: { category: categoryId, source: 'neutral-structure', syncVersion: 2 }
        };
    }

    getDefaultWorldBible(categoryId = 'xuanhuan') {
        return {
            schemaVersion: 3, world_name: '待从地点与时代卡生成',
            setting: '待根据题材主题、时代背景和核心地点生成',
            locations: [], factions: [], special_rules: [], timeline: [],
            story_theme: '待从灵感抽卡生成',
            _novel_template: { category: categoryId, source: 'neutral-structure', syncVersion: 2 }
        };
    }
}

module.exports = new TemplateLoader();

