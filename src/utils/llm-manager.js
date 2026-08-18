const fs = require('fs');
const path = require('path');
const axios = require('axios');

/**
 * 判断是否需要对“空 content”发起放大预算重试。
 * 部分 OpenAI-compatible 服务会在 finish_reason=stop 时也返回空 content，
 * 下游随后只能误报“未返回 JSON”。空响应本身不可用，因此统一重试一次。
 */
function shouldRetryEmptyContent(content, finishReason) {
    return !String(content || '').trim();
}

class LLMManager {
    constructor() {
        this.defaultConfigPath = path.join(__dirname, '..', 'config', 'llm-config.json');
        this.configPath = path.join(process.cwd(), 'userdata', 'config', 'llm-config.json');
        this.config = this.loadConfig();
    }

    loadConfig() {
        const defaults = JSON.parse(fs.readFileSync(this.defaultConfigPath, 'utf8'));
        let saved = {};
        try {
            if (fs.existsSync(this.configPath)) {
                saved = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
            }
        } catch (error) {
            console.warn('用户 API 配置损坏，已使用默认配置：', error.message);
        }

        const providers = {};
        for (const [key, value] of Object.entries(defaults.providers)) {
            providers[key] = { ...value, ...(saved.providers?.[key] || {}) };
        }
        for (const [key, value] of Object.entries(saved.providers || {})) {
            if (!providers[key]) providers[key] = value;
        }

        return {
            currentProvider: saved.currentProvider || defaults.currentProvider,
            providers
        };
    }

    saveConfig() {
        fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
        fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
        return true;
    }

    normalizeBaseUrl(baseUrl) {
        return String(baseUrl || '').trim().replace(/\/+$/, '');
    }

    getCurrentProvider() {
        return this.config.providers[this.config.currentProvider] || null;
    }

    getProvidersList() {
        return Object.entries(this.config.providers).map(([key, value]) => ({
            key,
            name: value.name,
            type: value.type,
            enabled: Boolean(value.enabled),
            model: value.model || ''
        }));
    }

    setCurrentProvider(providerKey) {
        if (!this.config.providers[providerKey]) return false;
        this.config.currentProvider = providerKey;
        this.disableAllProviders(false);
        this.config.providers[providerKey].enabled = true;
        return this.saveConfig();
    }

    updateProviderConfig(providerKey, updates) {
        if (!this.config.providers[providerKey]) return false;
        this.config.providers[providerKey] = {
            ...this.config.providers[providerKey],
            ...updates,
            baseUrl: this.normalizeBaseUrl(updates.baseUrl ?? this.config.providers[providerKey].baseUrl)
        };
        return this.saveConfig();
    }

    disableAllProviders(save = true) {
        Object.values(this.config.providers).forEach(provider => {
            provider.enabled = false;
        });
        return save ? this.saveConfig() : true;
    }

    buildHeaders(apiKey) {
        const headers = { 'Content-Type': 'application/json' };
        if (String(apiKey || '').trim()) {
            headers.Authorization = `Bearer ${String(apiKey).trim()}`;
        }
        return headers;
    }

    readableError(error, serviceName = 'API') {
        if (error.response) {
            const status = error.response.status;
            const detail = error.response.data?.error?.message || error.response.data?.message || error.response.data?.error;
            if (status === 401) return new Error('认证失败：请检查 API Key。');
            if (status === 403) return new Error('接口拒绝访问：请检查 API Key 权限或账户额度。');
            if (status === 404) return new Error('接口或模型不存在：请检查 Base URL 和模型名称。');
            if (status === 429) return new Error('请求过于频繁或额度不足，请稍后重试。');
            return new Error(`${serviceName} 请求失败（${status}）：${detail || '未知错误'}`);
        }
        if (['ECONNREFUSED', 'ENOTFOUND'].includes(error.code)) {
            return new Error(`无法连接到 ${serviceName}，请检查地址和网络。`);
        }
        if (['ECONNABORTED', 'ETIMEDOUT'].includes(error.code)) {
            return new Error(`${serviceName} 响应超时，请稍后重试。`);
        }
        return new Error(`${serviceName} 调用失败：${error.message}`);
    }

    async getOpenAIModels(customBaseUrl, apiKey = '') {
        const baseUrl = this.normalizeBaseUrl(customBaseUrl);
        if (!baseUrl) throw new Error('请先填写 Base URL。');
        try {
            const response = await axios.get(`${baseUrl}/models`, {
                headers: this.buildHeaders(apiKey),
                timeout: 20000
            });
            const models = Array.isArray(response.data?.data) ? response.data.data : [];
            return models.map(item => item.id).filter(Boolean).sort();
        } catch (error) {
            throw this.readableError(error, '模型列表接口');
        }
    }

    async getOllamaModels(customBaseUrl) {
        const baseUrl = this.normalizeBaseUrl(customBaseUrl || 'http://127.0.0.1:11434');
        try {
            const response = await axios.get(`${baseUrl}/api/tags`, { timeout: 10000 });
            return (response.data?.models || []).map(item => item.name).filter(Boolean).sort();
        } catch (error) {
            throw this.readableError(error, 'Ollama');
        }
    }

    async testProvider(provider) {
        const content = await (provider.type === 'ollama'
            ? this.callOllama([{ role: 'user', content: '只回复：连接成功' }], provider, { maxTokens: 16 })
            : this.callOpenAI([{ role: 'user', content: '只回复：连接成功' }], provider, { maxTokens: 16 }));
        return content || '连接成功';
    }

    async callLLM(messages, options = {}) {
        const provider = this.getCurrentProvider();
        if (!provider || !provider.enabled) {
            throw new Error('请先在“AI 服务”页面配置并启用一个接口。');
        }
        return provider.type === 'ollama'
            ? this.callOllama(messages, provider, options)
            : this.callOpenAI(messages, provider, options);
    }

    async callOpenAI(messages, provider, options = {}) {
        const baseUrl = this.normalizeBaseUrl(provider.baseUrl);
        if (!baseUrl) throw new Error('Base URL 未配置。');
        if (!String(provider.model || '').trim()) throw new Error('模型名称未配置。');

        const maxTokens = options.maxTokens ?? provider.maxTokens ?? 8192;
        const buildRequest = (tokenBudget) => ({
            model: provider.model.trim(),
            messages,
            temperature: options.temperature ?? provider.temperature ?? 0.7,
            max_tokens: tokenBudget,
            stream: false,
            ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {})
        });
        const headers = this.buildHeaders(provider.apiKey);

        try {
            let response = await axios.post(`${baseUrl}/chat/completions`, buildRequest(maxTokens), {
                headers,
                timeout: 600000,
                signal: options.signal,
                maxContentLength: Infinity,
                maxBodyLength: Infinity
            });
            let content = response.data?.choices?.[0]?.message?.content;
            const finishReason = response.data?.choices?.[0]?.finish_reason;
            // 推理类模型兜底：content 为空且因预算截断时，放大预算重试一次
            if (shouldRetryEmptyContent(content, finishReason)) {
                const retryBudget = Math.max(8192, maxTokens * 2);
                response = await axios.post(`${baseUrl}/chat/completions`, buildRequest(retryBudget), {
                    headers,
                    timeout: 600000,
                    signal: options.signal,
                    maxContentLength: Infinity,
                    maxBodyLength: Infinity
                });
                content = response.data?.choices?.[0]?.message?.content;
            }
            if (typeof content !== 'string') throw new Error('接口返回的数据格式不正确。');
            if (!content.trim()) throw new Error('模型连续两次返回空内容，请更换模型或提高输出 Token 上限后重试。');
            return content.trim();
        } catch (error) {
            if (!error.response && !error.code && error.message.includes('数据格式')) throw error;
            throw this.readableError(error, provider.name || 'API');
        }
    }

    async callOllama(messages, provider, options = {}) {
        const baseUrl = this.normalizeBaseUrl(provider.baseUrl || 'http://127.0.0.1:11434');
        if (!String(provider.model || '').trim()) throw new Error('请选择 Ollama 模型。');
        try {
            const response = await axios.post(`${baseUrl}/api/chat`, {
                model: provider.model.trim(),
                messages,
                stream: false,
                options: {
                    temperature: options.temperature ?? provider.temperature ?? 0.7,
                    num_predict: options.maxTokens ?? provider.maxTokens ?? 8192
                }
            }, { timeout: 600000, signal: options.signal, maxContentLength: Infinity, maxBodyLength: Infinity });
            const content = response.data?.message?.content;
            if (typeof content !== 'string') throw new Error('Ollama 返回的数据格式不正确。');
            return content.trim();
        } catch (error) {
            if (!error.response && !error.code && error.message.includes('数据格式')) throw error;
            throw this.readableError(error, 'Ollama');
        }
    }
}

module.exports = LLMManager;
module.exports.shouldRetryEmptyContent = shouldRetryEmptyContent;
