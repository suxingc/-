// LLM 空 content 重试兜底回归测试
// 覆盖：推理类模型（DeepSeek v4-flash 等）reasoning_content 耗尽预算
// 导致 content 为空、finish_reason=length 时，自动放大预算重试一次
const assert = require('assert');
const axios = require('axios');
const LLMManager = require('../src/utils/llm-manager');
const { shouldRetryEmptyContent } = LLMManager;

const testQueue = [];
function test(name, fn) {
    testQueue.push({ name, fn });
}

console.log('llm-retry tests');

test('shouldRetryEmptyContent: 空 content + length 截断 → 重试', () => {
    assert.strictEqual(shouldRetryEmptyContent('', 'length'), true);
    assert.strictEqual(shouldRetryEmptyContent('   ', 'length'), true);
    assert.strictEqual(shouldRetryEmptyContent(null, 'length'), true);
});

test('shouldRetryEmptyContent: 任意空 content 都重试，避免下游误报 JSON 缺失', () => {
    assert.strictEqual(shouldRetryEmptyContent('正文内容', 'length'), false);
    assert.strictEqual(shouldRetryEmptyContent('', 'stop'), true);
    assert.strictEqual(shouldRetryEmptyContent('', undefined), true);
});

test('callOpenAI: content 为空且截断时放大预算重试一次', async () => {
    const originalPost = axios.post;
    const calls = [];
    axios.post = async (url, body) => {
        calls.push({ url, max_tokens: body.max_tokens });
        if (calls.length === 1) {
            return { data: { choices: [{ message: { content: '' }, finish_reason: 'length' }] } };
        }
        return { data: { choices: [{ message: { content: '重试后成功返回的大概剧情' }, finish_reason: 'stop' }] } };
    };

    try {
        const manager = new LLMManager();
        const provider = {
            name: 'DeepSeek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: 'deepseek-v4-flash',
            apiKey: 'test-key',
            temperature: 0.7,
            maxTokens: 8192
        };
        const content = await manager.callOpenAI([{ role: 'user', content: 'hi' }], provider, { maxTokens: 1800 });
        assert.strictEqual(content, '重试后成功返回的大概剧情');
        assert.strictEqual(calls.length, 2, '应调用两次');
        assert.strictEqual(calls[0].max_tokens, 1800, '首次使用原预算');
        assert.strictEqual(calls[1].max_tokens, 8192, '重试预算为 max(8192, 原预算*2)');
    } finally {
        axios.post = originalPost;
    }
});

test('callOpenAI: 首次即有内容则不重试', async () => {
    const originalPost = axios.post;
    let calls = 0;
    axios.post = async () => {
        calls += 1;
        return { data: { choices: [{ message: { content: '正常内容' }, finish_reason: 'stop' }] } };
    };
    try {
        const manager = new LLMManager();
        const provider = { name: 'T', baseUrl: 'http://x/v1', model: 'm', apiKey: 'k' };
        const content = await manager.callOpenAI([{ role: 'user', content: 'hi' }], provider, { maxTokens: 1800 });
        assert.strictEqual(content, '正常内容');
        assert.strictEqual(calls, 1, '不应重试');
    } finally {
        axios.post = originalPost;
    }
});

test('callOpenAI: 将停止信号传给网络请求', async () => {
    const originalPost = axios.post;
    const controller = new AbortController();
    let receivedSignal = null;
    axios.post = async (_url, _body, config) => {
        receivedSignal = config.signal;
        return { data: { choices: [{ message: { content: '正常内容' }, finish_reason: 'stop' }] } };
    };
    try {
        const manager = new LLMManager();
        const provider = { name: 'T', baseUrl: 'http://x/v1', model: 'm', apiKey: 'k' };
        await manager.callOpenAI([{ role: 'user', content: 'hi' }], provider, { signal: controller.signal });
        assert.strictEqual(receivedSignal, controller.signal, 'Axios 请求必须接收 AbortSignal');
    } finally {
        axios.post = originalPost;
    }
});

test('callOpenAI: JSON 任务请求服务端结构化输出', async () => {
    const originalPost = axios.post;
    let requestBody = null;
    axios.post = async (_url, body) => {
        requestBody = body;
        return { data: { choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] } };
    };
    try {
        const manager = new LLMManager();
        const provider = { name: 'T', baseUrl: 'http://x/v1', model: 'm', apiKey: 'k' };
        await manager.callOpenAI([{ role: 'user', content: '返回 JSON' }], provider, { jsonMode: true });
        assert.deepStrictEqual(requestBody.response_format, { type: 'json_object' });
    } finally {
        axios.post = originalPost;
    }
});

test('callOpenAI: 重试后仍为空时在接口层报告真实原因', async () => {
    const originalPost = axios.post;
    axios.post = async () => ({ data: { choices: [{ message: { content: '' }, finish_reason: 'stop' }] } });
    try {
        const manager = new LLMManager();
        const provider = { name: 'T', baseUrl: 'http://x/v1', model: 'm', apiKey: 'k' };
        await assert.rejects(
            manager.callOpenAI([{ role: 'user', content: '返回 JSON' }], provider, { jsonMode: true }),
            /模型连续两次返回空内容/
        );
    } finally {
        axios.post = originalPost;
    }
});

(async () => {
    for (const t of testQueue) {
        try {
            await t.fn();
            console.log(`  ✓ ${t.name}`);
        } catch (e) {
            console.error(`  ✗ ${t.name}: ${e.message}`);
            process.exitCode = 1;
        }
    }
    if (!process.exitCode) console.log('all llm-retry tests passed');
})();
