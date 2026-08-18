const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/pages/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
const sprite = fs.readFileSync(path.join(root, 'src/assets/icons/menu-icons.svg'), 'utf8');

const navIcons = ['home', 'settings', 'outline', 'generate', 'rewrite', 'storyboard', 'llm'];
for (const icon of navIcons) {
    assert(html.includes(`menu-icons.svg#icon-${icon}`), `导航缺少独立图标: ${icon}`);
    assert(sprite.includes(`id="icon-${icon}"`), `图标精灵缺少 symbol: ${icon}`);
}

assert(css.includes("url('../assets/clow-magic-circle.svg')"), '魔法阵皮肤必须加载本地矢量资源');
assert(css.includes('@media (prefers-reduced-motion: reduce)'), '皮肤动画必须尊重减少动态效果设置');
assert(fs.existsSync(path.join(root, 'src/assets/THIRD_PARTY_NOTICES.md')), '必须保留开源图标许可证声明');

console.log('magic theme tests passed');
