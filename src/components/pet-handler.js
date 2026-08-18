// 系统精灵 AI 宠物：动态小狐仙，点击互动、拖拽、状态联动、AI 回应
(function () {
    const pet = document.getElementById('system-pet');
    const avatar = document.getElementById('pet-avatar');
    const bubble = document.getElementById('pet-bubble');
    if (!pet || !avatar || !bubble) return;

    const POS_KEY = 'system-pet-pos';
    const HIDDEN_KEY = 'system-pet-hidden';
    const EMOJI_KEY = 'system-pet-emoji';
    const PET_EMOJIS = ['🦊', '🐱', '🐰', '🐼', '🐥', '🐶', '🐹', '🐸'];
    const STATE_BADGES = { idle: '', working: '⚡', happy: '😊', sleep: '💤' };
    let state = 'idle';
    let bubbleTimer = null;
    let aiBusy = false;

    const emojiEl = document.getElementById('pet-emoji');
    const badgeEl = document.getElementById('pet-state-badge');

    const IDLE_LINES = [
        '今天也要加油写小说呀！✍️',
        '大纲写好了吗？写好正文会更顺哦~',
        '卡文的时候，可以试试让 AI 提炼本章设定～',
        '记得保存正文！数据无价！💾',
        '素材库可以批量上传小说，试试看？',
        '写完章节记得点「保存到章节档案」，故事线就不会乱啦！',
        '小狐仙随时待命，点我说话～'
    ];
    const WORK_LINES = [
        'AI 正在努力生成中，稍等一下下~',
        '正在召唤大模型，马上就好！',
        '加油加油，快完成了！'
    ];
    const HAPPY_LINES = [
        '太棒了！又完成一章！🎉',
        '干得漂亮！继续保持！',
        '这章写得很精彩嘛！'
    ];
    const SLEEP_LINES = [
        '呼……呼……（偷偷瞄你一眼）',
        '小狐仙打个盹，有事点我哦~'
    ];
    const CLICK_LINES = [
        '喵呜~ 我在呢！',
        '摸头可以，但别摸坏我呀！',
        '想聊什么？关于小说的一切我都懂一点点~',
        '要不要去「融合创作」试试新灵感？',
        '故事圣经里的人物档案更新了吗？',
        '写作的时候，冲突不一定要每章都加哦~'
    ];

    function randomLine(list) { return list[Math.floor(Math.random() * list.length)]; }

    function say(text, duration = 4200) {
        bubble.textContent = text;
        bubble.classList.add('show');
        clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(() => bubble.classList.remove('show'), duration);
    }

    function setState(next) {
        const states = ['idle', 'working', 'happy', 'sleep'];
        states.forEach(s => avatar.classList.remove(`pet-${s}`));
        avatar.classList.add(`pet-${next}`);
        state = next;
        if (badgeEl) badgeEl.textContent = STATE_BADGES[next] || '';
    }

    // 切换宠物形象
    function cycleEmoji() {
        const current = emojiEl?.textContent || PET_EMOJIS[0];
        const index = PET_EMOJIS.indexOf(current);
        const next = PET_EMOJIS[(index + 1) % PET_EMOJIS.length];
        if (emojiEl) emojiEl.textContent = next;
        localStorage.setItem(EMOJI_KEY, next);
        say(`换好啦，现在是 ${next} 陪我写小说！`, 2800);
    }

    // 恢复位置
    function restorePos() {
        try {
            const pos = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
            if (pos) {
                pet.style.left = pos.left || 'auto';
                pet.style.top = pos.top || 'auto';
                pet.style.right = pos.right || 'auto';
                pet.style.bottom = pos.bottom || 'auto';
            }
        } catch (_) { /* ignore */ }
    }

    // 拖拽 + 边缘吸附
    let drag = null;
    let petMoved = false;
    pet.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        const rect = pet.getBoundingClientRect();
        drag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top, sx: e.clientX, sy: e.clientY };
        petMoved = false;
        pet.classList.add('dragging');
        pet.setPointerCapture(e.pointerId);
    });
    pet.addEventListener('pointermove', e => {
        if (!drag) return;
        if (Math.abs(e.clientX - drag.sx) > 5 || Math.abs(e.clientY - drag.sy) > 5) petMoved = true;
        e.preventDefault();
        pet.style.left = `${Math.max(0, e.clientX - drag.dx)}px`;
        pet.style.top = `${Math.max(0, e.clientY - drag.dy)}px`;
        pet.style.right = 'auto';
        pet.style.bottom = 'auto';
    });

    // 边缘吸附：松手后吸到最近的屏幕边缘（左/右），带平滑过渡
    function snapToEdge() {
        const rect = pet.getBoundingClientRect();
        const vw = window.innerWidth;
        const SNAP_GAP = 12; // 距边缘的间隙
        const centerX = rect.left + rect.width / 2;
        // 在左半边 → 吸左边，右半边 → 吸右边
        pet.style.left = (centerX < vw / 2) ? `${SNAP_GAP}px` : 'auto';
        pet.style.right = (centerX < vw / 2) ? 'auto' : `${SNAP_GAP}px`;
        pet.style.top = `${Math.min(Math.max(rect.top, 60), window.innerHeight - rect.height - 60)}px`;
        pet.style.bottom = 'auto';
    }

    pet.addEventListener('pointerup', () => {
        if (!drag) return;
        if (petMoved) {
            snapToEdge(); // 先吸附（触发 CSS transition 平滑滑过去）
            localStorage.setItem(POS_KEY, JSON.stringify({ left: pet.style.left, top: pet.style.top, right: pet.style.right, bottom: pet.style.bottom }));
        }
        drag = null;
        pet.classList.remove('dragging');
    });

    // 单击：随机话语 + 状态小变化（拖动后不触发）
    pet.addEventListener('click', () => {
        if (petMoved) return;
        say(randomLine(CLICK_LINES), 3600);
        setState(Math.random() < 0.3 ? 'happy' : 'idle');
        setTimeout(() => setState('idle'), 2600);
    });

    // 双击：AI 回应（调用当前配置的大模型，简短说一句）
    pet.addEventListener('dblclick', async () => {
        if (aiBusy) return;
        aiBusy = true;
        setState('working');
        say('让我想想怎么说……', 2000);
        try {
            const LLMManager = require('../utils/llm-manager');
            const llm = new LLMManager();
            const AppState = require('../utils/app-state');
            const project = AppState.getNovel?.() || '';
            const reply = await llm.callLLM([
                { role: 'system', content: '你是小说写作软件里的系统精灵小狐仙，用一句话鼓励或提醒正在写小说的作者，语气俏皮可爱，不要超过40字。' },
                { role: 'user', content: `当前项目：${project || '未选择'}。请说一句鼓励或小提示。` }
            ], { maxTokens: 120 });
            say(reply || randomLine(IDLE_LINES), 5000);
            setState('happy');
        } catch (_) {
            say(randomLine(IDLE_LINES), 4200);
            setState('idle');
        } finally {
            aiBusy = false;
            setTimeout(() => setState('idle'), 3200);
        }
    });

    // 右键：菜单（换形象 / 隐藏 / 回右下角）
    pet.addEventListener('contextmenu', e => {
        e.preventDefault();
        const action = window.prompt(
            '系统精灵菜单（输入数字后回车）：\n\n1. 换一个形象（可爱动物轮流换）\n2. 隐藏小狐仙（右下角出现 🐾 可恢复）\n3. 回到右下角默认位置\n\n直接点确定/输入其他 = 取消',
            '1'
        );
        if (action === '1') cycleEmoji();
        else if (action === '2') {
            localStorage.setItem(HIDDEN_KEY, '1');
            pet.style.display = 'none';
            showRecoverDot();
        } else if (action === '3') {
            localStorage.removeItem(POS_KEY);
            pet.style.left = '';
            pet.style.top = '';
            pet.style.right = '24px';
            pet.style.bottom = '20px';
            say('我回来啦！', 2500);
        }
    });

    // 隐藏后的恢复小圆点
    function showRecoverDot() {
        const dot = document.getElementById('pet-recover-dot');
        if (dot) { dot.style.display = 'flex'; return; }
        const el = document.createElement('div');
        el.id = 'pet-recover-dot';
        el.textContent = '🐾';
        el.style.cssText = 'position:fixed;right:24px;bottom:20px;z-index:9998;width:44px;height:44px;display:flex;align-items:center;justify-content:center;font-size:22px;background:rgba(255,255,255,.9);border:1px solid #f3d9b0;border-radius:50%;box-shadow:0 4px 12px rgba(0,0,0,.15);cursor:pointer;transition:transform .2s;';
        el.title = '找回系统精灵';
        el.addEventListener('click', () => {
            localStorage.removeItem(HIDDEN_KEY);
            el.remove();
            pet.style.display = '';
            say('想我了吗？我一直在哦！', 3000);
        });
        document.body.appendChild(el);
    }

    // 系统联动：AppState 事件
    try {
        const AppState = require('../utils/app-state');
        AppState.subscribe((type, value) => {
            if (type === 'chapterUpdated') {
                say(randomLine(HAPPY_LINES), 3800);
                setState('happy');
                setTimeout(() => setState('idle'), 3000);
            } else if (type === 'novel' && value) {
                say(`切换到《${value}》啦，小狐仙待命！`, 3200);
            } else if (type === 'libraryUpdated') {
                say('素材库更新了，快去解析看看吧！', 3200);
            }
        });
    } catch (_) { /* ignore */ }

    // 生成按钮联动：点击生成类按钮 → 工作状态
    document.addEventListener('click', e => {
        const btn = e.target.closest('button');
        if (!btn) return;
        const id = btn.id || '';
        if (/generate|outline|plot|ip-generate|analyze|parse|fusion|rewrite|continue|check|speak|extract/i.test(id)) {
            window.requestAnimationFrame(() => {
                setState('working');
                say(randomLine(WORK_LINES), 2600);
                setTimeout(() => setState('idle'), 4000);
            });
        }
    });

    // 空闲唠叨（每 90-150 秒一次，不打扰）
    let idleTimer = null;
    function scheduleIdle() {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            if (!document.hidden && !aiBusy) {
                setState(Math.random() < 0.25 ? 'sleep' : 'idle');
                say(Math.random() < 0.25 ? randomLine(SLEEP_LINES) : randomLine(IDLE_LINES), 3500);
                setTimeout(() => setState('idle'), 2600);
            }
            scheduleIdle();
        }, 90000 + Math.random() * 60000);
    }

    // 初始化
    const savedEmoji = localStorage.getItem(EMOJI_KEY);
    if (savedEmoji && PET_EMOJIS.includes(savedEmoji) && emojiEl) emojiEl.textContent = savedEmoji;
    if (localStorage.getItem(HIDDEN_KEY)) {
        pet.style.display = 'none';
        showRecoverDot();
    } else {
        restorePos();
        scheduleIdle();
        setTimeout(() => {
            say('喵~ 我是你的系统精灵！双击可以找我聊天，右键可以换形象/移动/隐藏我哦', 5200);
        }, 1200);
    }
})();
