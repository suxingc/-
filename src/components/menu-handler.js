(function() {
    const menuItems = document.querySelectorAll('.menu-item');
    const contentArea = document.querySelector('.content-area');
    const activePageKey = 'ai-novel-writer-active-page';
    const scrollKey = page => `ai-novel-writer-scroll-${page}`;
    let scrollSaveTimer = null;
    let activePageEl = document.querySelector('.page.active');
    let activeMenuEl = document.querySelector('.menu-item.active');
    let pendingActivePage = activePageEl?.id?.replace(/^page-/, '') || 'home';
    const scrollPositions = new Map();
    const dirtyScrollPages = new Set();

    function currentPage() {
        return document.querySelector('.page.active')?.id?.replace(/^page-/, '') || 'home';
    }

    function flushViewSave() {
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = null;
        sessionStorage.setItem(activePageKey, pendingActivePage);
        dirtyScrollPages.forEach(page => sessionStorage.setItem(scrollKey(page), String(scrollPositions.get(page) || 0)));
        dirtyScrollPages.clear();
    }

    function scheduleViewSave(page = currentPage(), scrollTop = contentArea?.scrollTop || 0) {
        pendingActivePage = page;
        scrollPositions.set(page, scrollTop);
        dirtyScrollPages.add(page);
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = setTimeout(flushViewSave, 120);
    }

    function saveCurrentView() {
        scheduleViewSave(currentPage(), contentArea?.scrollTop || 0);
        flushViewSave();
    }

    function scheduleScrollSave() {
        scheduleViewSave(currentPage(), contentArea?.scrollTop || 0);
    }

    function restoreScroll(page) {
        if (!contentArea) return;
        const cached = scrollPositions.get(page);
        const target = Number(cached ?? sessionStorage.getItem(scrollKey(page)) ?? 0);
        window.requestAnimationFrame(() => {
            contentArea.scrollTop = Number.isFinite(target) ? target : 0;
        });
    }

    function activatePage(targetPage, ownerPage = targetPage) {
        if (!targetPage) return;
        // UI-PERF-001：只更新前后两个激活节点。禁止恢复为遍历全部菜单/页面，
        // 也不要在页面可见前同步写磁盘或 sessionStorage。
        const previousPage = currentPage();
        scrollPositions.set(previousPage, contentArea?.scrollTop || 0);
        dirtyScrollPages.add(previousPage);
        document.body.classList.toggle('workbench-mode', targetPage === 'workbench');
        document.body.classList.toggle('story-canvas-mode', targetPage === 'chapter-studio');

        const ownerItem = document.querySelector(`.menu-item[data-page="${ownerPage}"]`) || document.querySelector(`.menu-item[data-page="${targetPage}"]`);
        if (ownerItem !== activeMenuEl) {
            activeMenuEl?.classList.remove('active');
            ownerItem?.classList.add('active');
            activeMenuEl = ownerItem || null;
        }

        const targetPageEl = document.getElementById(`page-${targetPage}`);
        if (targetPageEl && targetPageEl !== activePageEl) {
            activePageEl?.classList.remove('active');
            targetPageEl.classList.add('active');
            if (!targetPageEl.hasAttribute('tabindex')) targetPageEl.setAttribute('tabindex', '-1');
            activePageEl = targetPageEl;
        }
        scheduleViewSave(targetPage, scrollPositions.get(targetPage) || 0);
        restoreScroll(targetPage);
    }

    function activateMenuItem(item) {
        if (!item) return;
        activatePage(item.getAttribute('data-page'));
    }

    window.navigateToPage = (targetPage, ownerPage) => {
        const toolPages = new Set(['originality', 'reader', 'voice', 'progress', 'consistency', 'bible', 'llm', 'about']);
        activatePage(targetPage, ownerPage || (toolPages.has(targetPage) ? 'tools' : targetPage));
    };

    menuItems.forEach(item => {
        item.setAttribute('role', 'button');
        item.addEventListener('click', () => activateMenuItem(item));
        item.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                activateMenuItem(item);
            }
        });
    });

    document.addEventListener('click', event => {
        const trigger = event.target.closest('[data-open-page]');
        if (trigger) window.navigateToPage(trigger.dataset.openPage, trigger.dataset.ownerPage);
    });

    contentArea?.addEventListener('scroll', scheduleScrollSave, { passive: true });
    window.addEventListener('beforeunload', saveCurrentView);

    const savedPage = sessionStorage.getItem(activePageKey);
    const savedItem = savedPage ? document.querySelector(`.menu-item[data-page="${savedPage}"]`) : null;
    if (savedItem) activateMenuItem(savedItem);
    else if (savedPage && document.getElementById(`page-${savedPage}`)) window.navigateToPage(savedPage);
    else activateMenuItem(document.querySelector('.menu-item.active') || menuItems[0]);
})();
