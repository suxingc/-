const assert = require('assert');
const AppState = require('../src/utils/app-state');

(async () => {
    let calls = 0;
    let lastValue = null;
    const unsubscribe = AppState.subscribe((type, value) => {
        if (type === 'projectListUpdated') {
            calls += 1;
            lastValue = value;
        }
    });

    AppState.notify('projectListUpdated', '第一次');
    AppState.notify('projectListUpdated', '第二次');
    assert.strictEqual(calls, 0, '全局刷新监听器不应阻塞当前按钮点击');

    await new Promise(resolve => setTimeout(resolve, 30));
    assert.strictEqual(calls, 1, '同一帧内的重复刷新应合并为一次');
    assert.strictEqual(lastValue, '第二次');
    unsubscribe();

    const order = [];
    const stopFirst = AppState.subscribe(() => {
        order.push('first');
        setTimeout(() => order.push('input-had-a-chance'), 0);
    });
    const stopSecond = AppState.subscribe(() => order.push('second'));
    AppState.notify('novel', '大项目');
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepStrictEqual(order.slice(0, 3), ['first', 'input-had-a-chance', 'second'], '全局监听器必须分批让出主线程，不能一次堵住所有点击');
    stopFirst();
    stopSecond();
    console.log('app state performance tests passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
