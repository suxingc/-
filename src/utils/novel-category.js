const DIRECT_THEME_RULES = [
    ['yanqing', /都市言情|古代言情|豪门恋爱|甜宠|虐恋|先婚后爱|青梅竹马|久别重逢|破镜重圆|校园爱情|言情|爱情/],
    ['kehuan', /ai科幻|科幻|星际|太空歌剧|未来世界|赛博朋克|机器人|人工智能|末日|科技/],
    ['xianxia', /古典仙侠|都市修仙|仙侠|修真|凡人流|仙帝流|长生流|苟道流|无敌流|飞升流|宗门流|灵气复苏|修仙|飞升|修炼/],
    ['wuxia', /传统武侠|武侠|江湖/],
    ['qihuan', /神话幻想|克苏鲁|魔法|奇幻/],
    ['xuanhuan', /东方玄幻|高武玄幻|异世大陆|诸天万界|洪荒流|黑暗玄幻|玄幻|成神|觉醒|进化/],
    ['dushi', /都市异能|都市重生|都市爽文|豪门|赘婿|神豪|职场|创业|娱乐圈|都市/],
    ['lishi', /历史架空|穿越历史|宫斗|宅斗|朝堂|帝王争霸|历史/],
    ['xuanyi', /悬疑|推理|侦探|谜案|真相/],
    ['lingyi', /灵异|鬼怪|诡异|恐怖/],
    ['youxi', /游戏|网游|电竞|副本/],
    ['junshi', /军事|军队|战争|特种兵/],
    ['tiyu', /体育|篮球|足球|运动员/],
    ['erciyuan', /二次元|动漫|轻小说/],
    ['tongren', /同人|原著角色/],
    ['xianshi', /现实|乡土|年代文/]
];

const CONTEXT_RULES = [
    ['kehuan', /机器人|人工智能|\bai\b|未来|星际|宇宙|机甲|赛博|科技|末世|算法|智能体|漂浮城市|气象核心|本地模型/],
    ['xianxia', /修仙|仙界|飞升|灵根|渡劫|宗门|炼气|筑基/],
    ['qihuan', /魔法|精灵|龙族|奇幻|克苏鲁/],
    ['xuanhuan', /玄幻|异界|斗气|武魂|血脉|系统流/],
    ['yanqing', /言情|爱情|恋爱|婚姻|甜宠|虐恋|豪门婚约/],
    ['dushi', /都市|公司|职场|商业|创业|总裁|校园|现代生活/],
    ['xuanyi', /悬疑|推理|侦探|案件|谜案|凶手|密室/],
    ['lingyi', /灵异|鬼|诡异|恐怖|超自然|阴间/],
    ['lishi', /历史|朝代|皇帝|王朝|古代|穿越历史/],
    ['wuxia', /武侠|江湖|门派|侠客|武林/],
    ['youxi', /游戏|网游|电竞|副本|玩家/],
    ['junshi', /军事|军队|战争|特种兵|战场/],
    ['tiyu', /篮球|足球|体育|运动员/],
    ['erciyuan', /二次元|动漫|轻小说/],
    ['tongren', /同人|原著角色/],
    ['xianshi', /现实|乡村|年代|家庭伦理/]
];

function matchCategory(value, rules) {
    const text = String(value || '').trim().toLowerCase();
    return rules.find(([, pattern]) => pattern.test(text))?.[0] || '';
}

function inferNovelCategory({ drawTheme = '', text = '' } = {}) {
    return matchCategory(drawTheme, DIRECT_THEME_RULES)
        || matchCategory(`${drawTheme}\n${text}`, CONTEXT_RULES)
        || 'xuanhuan';
}

module.exports = { inferNovelCategory };
