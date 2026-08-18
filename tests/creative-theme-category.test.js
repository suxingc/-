const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const categoryFile = path.join(root, 'src/utils/novel-category.js');
assert(fs.existsSync(categoryFile), '缺少灵感抽卡主题到小说类型的统一映射器');

const { inferNovelCategory } = require(categoryFile);

assert.strictEqual(inferNovelCategory({ drawTheme: '修仙', text: '二人在都市相遇' }), 'xianxia', '抽卡明确主题必须优先于故事种子中的干扰词');
assert.strictEqual(inferNovelCategory({ drawTheme: '科幻', text: '主角与女主相遇并产生爱情' }), 'kehuan', '科幻主题不能被相遇、爱情等剧情词误判为言情');
assert.strictEqual(inferNovelCategory({ drawTheme: 'AI科幻', text: '' }), 'kehuan');
assert.strictEqual(inferNovelCategory({ drawTheme: '都市言情', text: '' }), 'yanqing');
assert.strictEqual(inferNovelCategory({ drawTheme: '传统武侠', text: '' }), 'wuxia');
assert.strictEqual(inferNovelCategory({ drawTheme: '宿命', text: '女强者与贵公子卷入豪门婚约' }), 'yanqing', '抽到抽象主题时应结合其他抽卡内容判断类型');

const drawHandler = fs.readFileSync(path.join(root, 'src/components/creative-draw-handler.js'), 'utf8');
const incubationHandler = fs.readFileSync(path.join(root, 'src/components/ip-incubation-handler.js'), 'utf8');
const settingsHandler = fs.readFileSync(path.join(root, 'src/components/settings-handler.js'), 'utf8');

assert(drawHandler.includes('drawTheme') && drawHandler.includes('suggestedCategory'), '灵感抽卡进入创意孵化时必须携带主题及建议类型');
assert(incubationHandler.includes('drawTheme') && incubationHandler.includes('suggestedCategory'), '创意孵化保存项目时必须保留抽卡主题及建议类型');
assert(settingsHandler.includes('suggestedCategory') && settingsHandler.includes('drawTheme'), '小说设定必须优先读取抽卡建议类型');

console.log('creative theme category tests passed');
