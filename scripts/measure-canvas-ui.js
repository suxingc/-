const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const profile = path.join(root, 'diagnostics', `canvas-perf-profile-${process.pid}`);
const screenshot = path.join(root, 'diagnostics', 'story-canvas-runtime.png');
const port = 9337;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function targetInfo() {
    for (let attempt = 0; attempt < 120; attempt += 1) {
        try {
            const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json());
            const target = targets.find(item => item.type === 'page' && item.url.includes('index.html'));
            if (target) return target;
        } catch (_) { /* Electron is still starting */ }
        await delay(50);
    }
    throw new Error('未找到章节创作台调试页面');
}

async function run() {
    fs.rmSync(profile, { recursive: true, force: true });
    const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`], {
        cwd: root,
        stdio: 'ignore',
        windowsHide: true
    });
    let socket;
    try {
        const target = await targetInfo();
        socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            socket.addEventListener('open', resolve, { once: true });
            socket.addEventListener('error', reject, { once: true });
        });
        let nextId = 0;
        const pending = new Map();
        socket.addEventListener('message', event => {
            const message = JSON.parse(event.data);
            const request = pending.get(message.id);
            if (!request) return;
            pending.delete(message.id);
            if (message.error) request.reject(new Error(message.error.message));
            else request.resolve(message.result);
        });
        const command = (method, params = {}) => new Promise((resolve, reject) => {
            const id = ++nextId;
            pending.set(id, { resolve, reject });
            socket.send(JSON.stringify({ id, method, params }));
        });
        const evaluate = async expression => {
            const response = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
            return response.result.value;
        };

        await command('Runtime.enable');
        for (let attempt = 0; attempt < 100; attempt += 1) {
            if (await evaluate("typeof window.navigateToPage === 'function'")) break;
            await delay(25);
        }
        await evaluate("window.navigateToPage('chapter-studio'); true");
        await evaluate(`(async () => {
            const fs = require('fs');
            const path = require('path');
            const project = '性能测试项目';
            await fs.promises.mkdir(path.join(process.cwd(), 'userdata', 'projects', project), { recursive: true });
            document.dispatchEvent(new Event('projects-updated'));
            await new Promise(resolve => setTimeout(resolve, 120));
            const select = document.getElementById('canvas-project');
            select.value = project;
            select.dispatchEvent(new Event('change'));
            return true;
        })()`);
        for (let attempt = 0; attempt < 100; attempt += 1) {
            if (await evaluate("document.querySelectorAll('[data-module-id]').length > 0")) break;
            await delay(20);
        }
        const addLatency = await evaluate(`new Promise(resolve => {
            const button = document.getElementById('btn-canvas-add-module');
            const before = document.querySelectorAll('[data-module-id]').length;
            const handlerSamples = [];
            const paintSamples = [];
            const run = () => {
                const started = performance.now();
                button.click();
                handlerSamples.push(performance.now() - started);
                requestAnimationFrame(() => {
                    paintSamples.push(performance.now() - started);
                    if (handlerSamples.length < 20) run();
                    else {
                        const sorted = [...handlerSamples].sort((a,b) => a-b);
                        resolve({
                            averageHandlerMs: handlerSamples.reduce((a,b) => a+b, 0) / handlerSamples.length,
                            p95HandlerMs: sorted[Math.floor(sorted.length * .95) - 1],
                            maxHandlerMs: Math.max(...handlerSamples),
                            averagePaintMs: paintSamples.reduce((a,b) => a+b, 0) / paintSamples.length,
                            before,
                            after: document.querySelectorAll('[data-module-id]').length
                        });
                    }
                });
            };
            run();
        })`);
        const tabLatency = await evaluate(`(() => {
            const tabs = [...document.querySelectorAll('[data-canvas-tab]')];
            const samples = [];
            for (let i = 0; i < 100; i += 1) {
                const started = performance.now();
                tabs[i % tabs.length].click();
                samples.push(performance.now() - started);
            }
            return { averageMs: samples.reduce((a,b) => a+b, 0) / samples.length, maxMs: Math.max(...samples) };
        })()`);
        const scrollLatency = await evaluate(`new Promise(resolve => {
            const scroller = document.querySelector('.content-area');
            const frameGaps = [];
            const longTasks = [];
            const observer = typeof PerformanceObserver === 'function' ? new PerformanceObserver(list => {
                for (const entry of list.getEntries()) longTasks.push(entry.duration);
            }) : null;
            try { observer?.observe({ type: 'longtask' }); } catch (_) {}
            scroller.scrollTop = 0;
            let previous = performance.now();
            let frame = 0;
            const step = now => {
                if (frame) frameGaps.push(now - previous);
                previous = now;
                scroller.scrollTop += 48;
                frame += 1;
                if (frame < 90) requestAnimationFrame(step);
                else {
                    observer?.disconnect();
                    const sorted = [...frameGaps].sort((a,b) => a-b);
                    resolve({
                        averageFrameMs: frameGaps.reduce((a,b) => a+b, 0) / frameGaps.length,
                        p95FrameMs: sorted[Math.floor(sorted.length * .95) - 1],
                        maxFrameMs: Math.max(...frameGaps),
                        longTaskCount: longTasks.length,
                        maxLongTaskMs: longTasks.length ? Math.max(...longTasks) : 0,
                        nestedVerticalScrollers: [...document.querySelectorAll('#page-chapter-studio *')].filter(node => {
                            const style = getComputedStyle(node);
                            return /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight;
                        }).length,
                        maxPairEdgeDeltaPx: Math.max(0, ...[...document.querySelectorAll('.module-pair-row')].map(row => {
                            const left = row.querySelector('.pair-author').getBoundingClientRect();
                            const right = row.querySelector('.pair-ai').getBoundingClientRect();
                            return Math.max(Math.abs(left.top - right.top), Math.abs(left.bottom - right.bottom));
                        }))
                    });
                }
            };
            requestAnimationFrame(step);
        })`);
        const menuLatency = await evaluate(`(async () => {
            const items = [...document.querySelectorAll('.menu-item.primary-menu-item')];
            const sample = button => new Promise(resolve => {
                const target = button.dataset.page;
                const started = performance.now();
                button.click();
                const handlerMs = performance.now() - started;
                requestAnimationFrame(() => resolve({ target, handlerMs, visualMs: performance.now() - started, active: document.getElementById('page-' + target)?.classList.contains('active') }));
            });
            const cold = [];
            const hot = [];
            for (let index = 0; index < items.length; index += 1) {
                await new Promise(resolve => setTimeout(resolve, 1600));
                cold.push(await sample(items[index]));
                hot.push(await sample(items[(index + 1) % items.length]));
            }
            return { cold, hot };
        })()`);
        await evaluate("document.querySelector('[data-canvas-tab=\"chapter\"]').click(); true");
        const shot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        fs.writeFileSync(screenshot, Buffer.from(shot.data, 'base64'));
        process.stdout.write(JSON.stringify({ addLatency, tabLatency, scrollLatency, menuLatency, screenshot }, null, 2));
    } finally {
        if (socket?.readyState === WebSocket.OPEN) socket.close();
        spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        await delay(300);
        for (let attempt = 0; attempt < 10; attempt += 1) {
            try { fs.rmSync(profile, { recursive: true, force: true }); break; }
            catch (_) { await delay(150); }
        }
    }
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
