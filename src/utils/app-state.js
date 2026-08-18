/**
 * 全局应用状态管理
 * 用于在不同页面间共享状态（如分类选择）
 */

const fs = require('fs');
const path = require('path');

class AppState {
    constructor() {
        this.state = {
            selectedCategory: '', // 当前选择的小说分类
            selectedNovel: ''     // 当前选择的小说名称
        };
        this.listeners = [];
        this.pendingNotifications = new Map();
        this.notificationScheduled = false;
        this.deliveryQueue = [];
        this.deliveryScheduled = false;
        this.initialized = false;
    }

    /**
     * 初始化应用状态
     * 自动加载第一个项目（如果存在）
     */
    initialize() {
        if (this.initialized) {
            return;
        }

        try {
            const projectsDir = path.join(process.cwd(), 'userdata', 'projects');
            
            // 检查 userdata/projects 目录是否存在
            if (fs.existsSync(projectsDir)) {
                const allItems = fs.readdirSync(projectsDir);
                
                const projects = allItems.filter(item => {
                    const itemPath = path.join(projectsDir, item);
                    return fs.statSync(itemPath).isDirectory();
                });

                const savedNovel = this.readStoredValue('ai-novel-writer-selected-novel');

                // 优先恢复刷新前选择的项目，否则自动选择第一个
                if (projects.length > 0) {
                    this.state.selectedNovel = projects.includes(savedNovel) ? savedNovel : projects[0];
                }
            }
            this.state.selectedCategory = this.readStoredValue('ai-novel-writer-selected-category');
        } catch (error) {
            console.error('[AppState] 初始化失败:', error);
        }

        this.initialized = true;
    }

    /**
     * 设置选中的分类
     */
    setCategory(categoryId) {
        if (this.state.selectedCategory !== categoryId) {
            this.state.selectedCategory = categoryId;
            this.writeStoredValue('ai-novel-writer-selected-category', categoryId);
            this.notify('category', categoryId);
        }
    }

    /**
     * 获取选中的分类
     */
    getCategory() {
        return this.state.selectedCategory;
    }

    /**
     * 设置选中的小说
     */
    setNovel(novelName) {
        if (this.state.selectedNovel !== novelName) {
            this.state.selectedNovel = novelName;
            this.writeStoredValue('ai-novel-writer-selected-novel', novelName);
            this.notify('novel', novelName);
        }
    }

    /**
     * 获取选中的小说
     */
    getNovel() {
        return this.state.selectedNovel;
    }

    /**
     * 订阅状态变化
     */
    subscribe(callback) {
        this.listeners.push(callback);
        return () => {
            this.listeners = this.listeners.filter(cb => cb !== callback);
        };
    }

    /**
     * 通知所有监听者
     */
    notify(type, value) {
        this.pendingNotifications.set(type, value);
        if (this.notificationScheduled) return;
        this.notificationScheduled = true;

        const schedule = typeof globalThis.requestAnimationFrame === 'function'
            ? globalThis.requestAnimationFrame.bind(globalThis)
            : callback => setTimeout(callback, 0);
        schedule(() => {
            this.notificationScheduled = false;
            const notifications = [...this.pendingNotifications.entries()];
            this.pendingNotifications.clear();
            notifications.forEach(([pendingType, pendingValue]) => {
                this.listeners.slice().forEach(callback => {
                    this.deliveryQueue.push({ callback, type: pendingType, value: pendingValue });
                });
            });
            this.scheduleNextDelivery();
        });
    }

    scheduleNextDelivery() {
        if (this.deliveryScheduled || !this.deliveryQueue.length) return;
        this.deliveryScheduled = true;
        const run = () => {
            this.deliveryScheduled = false;
            const delivery = this.deliveryQueue.shift();
            if (delivery) {
                try {
                    delivery.callback(delivery.type, delivery.value);
                } catch (error) {
                    console.error('状态通知错误:', error);
                }
            }
            this.scheduleNextDelivery();
        };
        if (globalThis.scheduler?.postTask) {
            globalThis.scheduler.postTask(run, { priority: 'background' }).catch(run);
        } else {
            setTimeout(run, 0);
        }
    }

    readStoredValue(key) {
        try { return globalThis.localStorage?.getItem(key) || ''; } catch (_) { return ''; }
    }

    writeStoredValue(key, value) {
        try {
            if (value) globalThis.localStorage?.setItem(key, String(value));
            else globalThis.localStorage?.removeItem(key);
        } catch (_) {}
    }
}

// 导出单例
module.exports = new AppState();

