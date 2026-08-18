const fs = require('fs');
const path = require('path');
const { sanitizeTitle } = require('./chapter-file-manager');
const { CARD_TYPE_LABELS } = require('./element-cards');

class ChapterRecipeManager {
    constructor(projectsRoot) {
        this.projectsRoot = projectsRoot || path.join(process.cwd(), 'userdata', 'projects');
    }

    validateProjectName(projectName) {
        const value = String(projectName || '').trim();
        if (!value || path.basename(value) !== value || /[<>:"/\\|?*\x00-\x1f]/.test(value)) {
            throw new Error('项目名称无效');
        }
        return value;
    }

    normalizeChapterIndex(chapterIndex) {
        const index = Number(chapterIndex);
        if (!Number.isInteger(index) || index < 1) throw new Error('章节序号必须是正整数');
        return index;
    }

    recipesDir(projectName) {
        return path.join(this.projectsRoot, this.validateProjectName(projectName), 'chapter-recipes');
    }

    findRecipeFile(projectName, chapterIndex) {
        const index = this.normalizeChapterIndex(chapterIndex);
        const dir = this.recipesDir(projectName);
        if (!fs.existsSync(dir)) return null;
        const prefix = `第${index}章_`;
        const file = fs.readdirSync(dir).find(name => name.startsWith(prefix) && name.endsWith('.json'));
        return file ? path.join(dir, file) : null;
    }

    recipePath(projectName, chapterIndex, chapterTitle) {
        const index = this.normalizeChapterIndex(chapterIndex);
        const title = sanitizeTitle(chapterTitle, '未命名');
        return path.join(this.recipesDir(projectName), `第${index}章_${title}.json`);
    }

    loadRecipe(projectName, chapterIndex) {
        const file = this.findRecipeFile(projectName, chapterIndex);
        if (!file) return null;
        try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
    }

    normalizeSelectedCards(value) {
        const seen = new Set();
        return (Array.isArray(value) ? value : []).flatMap((entry, position) => {
            const cardId = String(typeof entry === 'string' ? entry : entry?.cardId || '').trim();
            if (!cardId || seen.has(cardId)) return [];
            seen.add(cardId);
            return [{
                cardId,
                required: typeof entry === 'object' ? entry.required !== false : true,
                order: Number(typeof entry === 'object' ? entry.order : position + 1) || position + 1
            }];
        }).sort((a, b) => a.order - b.order);
    }

    saveRecipe(projectName, input) {
        const project = this.validateProjectName(projectName);
        const chapterIndex = this.normalizeChapterIndex(input?.chapterIndex);
        const chapterTitle = String(input?.chapterTitle || '').trim();
        if (!chapterTitle) throw new Error('章节名不能为空');

        const existing = this.loadRecipe(project, chapterIndex) || {};
        const now = new Date().toISOString();
        const normalizedCards = this.normalizeSelectedCards(input.selectedCards ?? existing.selectedCards);
        const customRequirements = String(input.customRequirements ?? existing.customRequirements ?? '').trim();
        const creationPlan = input.creationPlan ?? existing.creationPlan ?? {};
        const normalizedTitle = sanitizeTitle(chapterTitle);
        const planChanged = 'creationPlan' in input && JSON.stringify(input.creationPlan ?? {}) !== JSON.stringify(existing.creationPlan ?? {});
        const recipeChanged = Boolean(existing.chapterIndex) && (
            existing.chapterTitle !== normalizedTitle ||
            String(existing.customRequirements || '') !== customRequirements ||
            JSON.stringify(this.normalizeSelectedCards(existing.selectedCards)) !== JSON.stringify(normalizedCards) ||
            planChanged
        );
        const recipe = {
            ...existing,
            project,
            chapterIndex,
            chapterTitle: normalizedTitle,
            selectedCards: normalizedCards,
            customRequirements,
            creationPlan,
            targetWordCount: Math.max(500, Number(input.targetWordCount ?? existing.targetWordCount ?? 3000)),
            plotPreview: String(input.plotPreview ?? existing.plotPreview ?? ''),
            plotStatus: String(input.plotStatus ?? existing.plotStatus ?? 'none'),
            outline: String(input.outline ?? existing.outline ?? ''),
            outlineStatus: recipeChanged ? 'draft' : String(input.outlineStatus || existing.outlineStatus || 'draft'),
            createdAt: existing.createdAt || now,
            updatedAt: now
        };

        const dir = this.recipesDir(project);
        fs.mkdirSync(dir, { recursive: true });
        const previousFile = this.findRecipeFile(project, chapterIndex);
        const targetFile = this.recipePath(project, chapterIndex, recipe.chapterTitle);
        fs.writeFileSync(targetFile, JSON.stringify(recipe, null, 2), 'utf8');
        if (previousFile && previousFile !== targetFile && fs.existsSync(previousFile)) fs.unlinkSync(previousFile);
        return recipe;
    }

    saveOutlineDraft(projectName, chapterIndex, outline) {
        const existing = this.loadRecipe(projectName, chapterIndex);
        if (!existing) throw new Error('请先保存本章元素配方');
        return this.saveRecipe(projectName, {
            ...existing,
            outline: String(outline || '').trim(),
            outlineStatus: 'draft'
        });
    }

    confirmOutline(projectName, chapterIndex, outline) {
        const value = String(outline || '').trim();
        if (!value) throw new Error('章节大纲不能为空');
        const existing = this.loadRecipe(projectName, chapterIndex);
        if (!existing) throw new Error('请先保存本章元素配方');
        return this.saveRecipe(projectName, { ...existing, outline: value, outlineStatus: 'confirmed' });
    }

    canGenerateBody(projectName, chapterIndex) {
        const recipe = this.loadRecipe(projectName, chapterIndex);
        return Boolean(recipe?.outline?.trim() && recipe.outlineStatus === 'confirmed');
    }

    selectedCards(recipe, allCards) {
        const byId = new Map((Array.isArray(allCards) ? allCards : []).map(card => [String(card.id), card]));
        return this.normalizeSelectedCards(recipe?.selectedCards).flatMap(selection => {
            const card = byId.get(selection.cardId);
            return card ? [{ ...card, required: selection.required, order: selection.order }] : [];
        });
    }

    buildCardConstraintText(recipe, allCards) {
        const selected = this.selectedCards(recipe, allCards);
        const lines = selected.map((card, index) => {
            const label = CARD_TYPE_LABELS[card.type] || card.category || card.type || '元素卡';
            return `${index + 1}. [${card.required ? '必须' : '可选'}][${label}] ${card.name || '未命名'}：${card.summary || ''}`;
        });
        return [
            '【本章已选元素卡片】',
            lines.length ? lines.join('\n') : '未选择素材卡片，仅按用户临时要求创作。',
            '',
            '【执行规则】',
            '标记“必须”的卡片必须在本章中实际落地；可选卡片可按节奏自然使用。',
            '未选中的冲突、反转、伏笔、高潮不得强行加入；不得为了制造钩子擅自挖新坑。',
            '若卡片互相矛盾，停止生成并指出矛盾，不得擅自舍弃。',
            recipe?.customRequirements ? `【用户补充要求】\n${recipe.customRequirements}` : ''
        ].filter(Boolean).join('\n');
    }
}

module.exports = ChapterRecipeManager;
