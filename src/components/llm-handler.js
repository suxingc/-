(function () {
    const LLMManager = require('../utils/llm-manager');
    const llmManager = new LLMManager();
    const providerSelect = document.getElementById('llm-provider');
    const configForm = document.getElementById('llm-config-form');
    const saveButton = document.getElementById('btn-save-llm');
    const testButton = document.getElementById('btn-test-llm');
    let currentProviderKey = '';

    const escapeHtml = value => String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');

    function showBusy(button, busy, text) {
        if (!button) return;
        if (busy) button.dataset.originalText = button.textContent;
        button.disabled = busy;
        button.textContent = busy ? text : (button.dataset.originalText || button.textContent);
    }

    function loadProviders() {
        providerSelect.innerHTML = '';
        llmManager.getProvidersList().forEach(provider => {
            const option = document.createElement('option');
            option.value = provider.key;
            option.textContent = provider.name;
            providerSelect.appendChild(option);
        });
        currentProviderKey = llmManager.config.currentProvider || providerSelect.value;
        providerSelect.value = currentProviderKey;
        renderProvider();
    }

    function renderProvider() {
        const provider = llmManager.config.providers[currentProviderKey];
        if (!provider) {
            configForm.innerHTML = '<p>请选择一个 API 服务。</p>';
            return;
        }

        const isOllama = provider.type === 'ollama';
        configForm.innerHTML = `
            <div class="api-only-banner">
                <strong>纯 API 模式</strong>
                <span>无需账号、无需扫码、无会员系统。API Key 仅保存在本机 userdata/config 目录。</span>
            </div>
            <div class="grid-2">
                ${isOllama ? '' : `
                <div class="form-group">
                    <label class="form-label">API Key</label>
                    <div class="api-key-row">
                        <input type="password" class="form-input" id="provider-apikey" value="${escapeHtml(provider.apiKey)}" placeholder="sk-...">
                        <button class="btn btn-secondary" type="button" id="btn-toggle-apikey">显示</button>
                    </div>
                </div>`}
                <div class="form-group">
                    <label class="form-label">Base URL</label>
                    <input type="text" class="form-input" id="provider-baseurl" value="${escapeHtml(provider.baseUrl)}" placeholder="${isOllama ? 'http://127.0.0.1:11434' : 'https://example.com/v1'}">
                </div>
                <div class="form-group">
                    <label class="form-label">模型名称</label>
                    <div class="model-row">
                        <input type="text" class="form-input" id="provider-model" list="provider-model-list" value="${escapeHtml(provider.model)}" placeholder="输入模型 ID">
                        <datalist id="provider-model-list"></datalist>
                        <button class="btn btn-secondary" type="button" id="btn-refresh-models">刷新模型</button>
                    </div>
                </div>
                <div class="form-group">
                    <label class="form-label">温度（0–2）</label>
                    <input type="number" class="form-input" id="provider-temperature" value="${Number(provider.temperature ?? 0.7)}" min="0" max="2" step="0.1">
                </div>
                <div class="form-group">
                    <label class="form-label">最大输出 Token</label>
                    <input type="number" class="form-input" id="provider-max-tokens" value="${Number(provider.maxTokens ?? 8192)}" min="16" max="200000" step="1">
                </div>
            </div>
            <p class="api-help">支持 DeepSeek、OpenAI、OpenRouter、Ollama、LM Studio、火山豆包、通义千问、智谱、百川、MiniMax 和自定义 OpenAI 兼容接口。本工具不会上传你的配置到任何账号服务器。</p>
        `;

        document.getElementById('btn-toggle-apikey')?.addEventListener('click', event => {
            const input = document.getElementById('provider-apikey');
            input.type = input.type === 'password' ? 'text' : 'password';
            event.currentTarget.textContent = input.type === 'password' ? '显示' : '隐藏';
        });
        document.getElementById('btn-refresh-models')?.addEventListener('click', refreshModels);
    }

    function readForm() {
        const provider = llmManager.config.providers[currentProviderKey];
        const baseUrl = document.getElementById('provider-baseurl')?.value.trim() || '';
        const model = document.getElementById('provider-model')?.value.trim() || '';
        if (!baseUrl) throw new Error('请填写 Base URL。');
        if (!model) throw new Error('请填写模型名称。');
        return {
            ...provider,
            enabled: true,
            apiKey: document.getElementById('provider-apikey')?.value.trim() || '',
            baseUrl,
            model,
            temperature: Number(document.getElementById('provider-temperature')?.value || 0.7),
            maxTokens: Number(document.getElementById('provider-max-tokens')?.value || 8192)
        };
    }

    async function refreshModels(event) {
        const button = event.currentTarget;
        showBusy(button, true, '读取中…');
        try {
            const provider = llmManager.config.providers[currentProviderKey];
            const baseUrl = document.getElementById('provider-baseurl').value.trim();
            const apiKey = document.getElementById('provider-apikey')?.value.trim() || '';
            const models = provider.type === 'ollama'
                ? await llmManager.getOllamaModels(baseUrl)
                : await llmManager.getOpenAIModels(baseUrl, apiKey);
            const list = document.getElementById('provider-model-list');
            list.innerHTML = models.map(model => `<option value="${escapeHtml(model)}"></option>`).join('');
            await Modal.alert(models.length ? `已读取 ${models.length} 个模型，可在模型框中选择。` : '接口没有返回模型列表，可手动输入模型 ID。', '模型列表');
        } catch (error) {
            await Modal.alert(error.message, '读取失败');
        } finally {
            showBusy(button, false);
        }
    }

    async function saveCurrent(showMessage = true) {
        const updates = readForm();
        llmManager.disableAllProviders(false);
        llmManager.config.currentProvider = currentProviderKey;
        llmManager.config.providers[currentProviderKey] = updates;
        llmManager.saveConfig();
        if (showMessage) await Modal.alert('API 配置已保存到本机。', '保存成功');
        return updates;
    }

    providerSelect.addEventListener('change', event => {
        currentProviderKey = event.target.value;
        renderProvider();
    });

    saveButton.addEventListener('click', async () => {
        try {
            await saveCurrent(true);
        } catch (error) {
            await Modal.alert(error.message, '保存失败');
        }
    });

    testButton.addEventListener('click', async () => {
        showBusy(testButton, true, '正在测试…');
        try {
            const provider = await saveCurrent(false);
            const result = await llmManager.testProvider(provider);
            await Modal.alert(`接口连接正常。\n\n模型回复：${result}`, '测试成功');
        } catch (error) {
            await Modal.alert(error.message, '测试失败');
        } finally {
            showBusy(testButton, false);
        }
    });

    loadProviders();
})();
