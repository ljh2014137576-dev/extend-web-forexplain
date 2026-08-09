/* options.js —— 设置页逻辑：读写 chrome.storage.local、回填表单、测试 DeepSeek 连接 */
(() => {
  'use strict';

  // 存储 key 与默认值（与 manifest / 背景页约定一致）
  const DEFAULTS = {
    deepseekApiKey: '',
    deepseekModel: 'deepseek-chat',
    explainLanguage: '中文',
    maxContextChars: 30000,
    customEndpoint: 'https://api.deepseek.com/chat/completions'
  };

  const els = {};
  let messageTimer = null;

  // 页面加载完成后：缓存元素、回填表单、绑定事件
  document.addEventListener('DOMContentLoaded', () => {
    els.form = document.getElementById('wdfx-form');
    els.apiKey = document.getElementById('wdfx-api-key');
    els.toggleKey = document.getElementById('wdfx-toggle-key');
    els.model = document.getElementById('wdfx-model');
    els.language = document.getElementById('wdfx-language');
    els.context = document.getElementById('wdfx-context');
    els.endpoint = document.getElementById('wdfx-endpoint');
    els.test = document.getElementById('wdfx-test');
    els.save = document.getElementById('wdfx-save');
    els.message = document.getElementById('wdfx-message');

    loadSettings();
    bindEvents();
  });

  // 从 chrome.storage.local 读取设置并回填表单
  function loadSettings() {
    chrome.storage.local.get(DEFAULTS, (items) => {
      if (chrome.runtime.lastError) {
        showMessage('读取设置失败：' + chrome.runtime.lastError.message, 'error');
        return;
      }
      els.apiKey.value = items.deepseekApiKey || '';
      els.model.value = items.deepseekModel || DEFAULTS.deepseekModel;
      els.language.value = items.explainLanguage || DEFAULTS.explainLanguage;
      const ctx = Number(items.maxContextChars);
      els.context.value = Number.isFinite(ctx) ? ctx : DEFAULTS.maxContextChars;
      els.endpoint.value = items.customEndpoint || DEFAULTS.customEndpoint;
    });
  }

  // 绑定交互事件
  function bindEvents() {
    // API Key 显示 / 隐藏切换
    els.toggleKey.addEventListener('click', () => {
      const isPassword = els.apiKey.type === 'password';
      els.apiKey.type = isPassword ? 'text' : 'password';
      els.toggleKey.textContent = isPassword ? '隐藏' : '显示';
    });
    // 保存
    els.form.addEventListener('submit', (event) => {
      event.preventDefault();
      saveSettings();
    });
    // 测试连接
    els.test.addEventListener('click', testConnection);
  }

  // 收集当前表单值（含基本校验与范围钳制）
  function collectForm() {
    const apiKey = els.apiKey.value.trim();
    const model = els.model.value;
    const language = els.language.value.trim() || DEFAULTS.explainLanguage;
    const endpoint = els.endpoint.value.trim();
    let maxContextChars = Number(els.context.value);
    if (!Number.isFinite(maxContextChars) || maxContextChars < 1000) maxContextChars = 1000;
    if (maxContextChars > 80000) maxContextChars = 80000;
    return { apiKey, model, language, maxContextChars, endpoint };
  }

  // 保存设置到 chrome.storage.local
  function saveSettings() {
    const values = collectForm();
    if (!values.endpoint) {
      showMessage('请填写接口地址。', 'error');
      return;
    }
    chrome.storage.local.set({
      deepseekApiKey: values.apiKey,
      deepseekModel: values.model,
      explainLanguage: values.language,
      maxContextChars: values.maxContextChars,
      customEndpoint: values.endpoint
    }, () => {
      if (chrome.runtime.lastError) {
        showMessage('保存失败：' + chrome.runtime.lastError.message, 'error');
        return;
      }
      showMessage('已保存', 'success');
    });
  }

  // 测试连接：用当前填写的 key + 接口地址发送最小请求（max_tokens 5，messages 只有 hi）
  function testConnection() {
    const { apiKey, model, endpoint } = collectForm();
    if (!apiKey) {
      showMessage('请先填写 API Key 再测试连接。', 'error');
      return;
    }
    if (!endpoint) {
      showMessage('请填写接口地址。', 'error');
      return;
    }

    const startedAt = Date.now();
    setLoading(els.test, true, '测试中…');
    showMessage('', '');

    fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey
      },
      body: JSON.stringify({
        model: model,
        max_tokens: 5,
        messages: [{ role: 'user', content: 'hi' }]
      })
    })
      .then(async (response) => {
        let data = null;
        try { data = await response.json(); } catch (err) { data = null; }
        if (!response.ok) {
          const detail = (data && data.error && (data.error.message || data.error.type)) || response.statusText;
          throw new Error('接口返回错误（HTTP ' + response.status + '）：' + detail);
        }
        return data;
      })
      .then((data) => {
        const actualModel = (data && data.model) || model;
        showMessage('连接成功（模型 ' + actualModel + '）', 'success');
      })
      .catch((err) => {
        showMessage(toFriendlyError(err), 'error');
      })
      .finally(() => {
        // 保证加载态至少显示一小段，避免闪烁
        const elapsed = Date.now() - startedAt;
        setTimeout(() => setLoading(els.test, false), Math.max(0, 400 - elapsed));
      });
  }

  // 把异常转成对用户友好的中文提示
  function toFriendlyError(err) {
    if (!navigator.onLine) return '网络不可用，请检查网络连接后重试。';
    const text = String((err && err.message) || err);
    if (/failed to fetch|networkerror|load failed|fetch/i.test(text)) {
      return '无法连接到接口：请检查接口地址是否正确、域名是否在扩展的 host_permissions 中，以及网络是否可用。';
    }
    return text || '连接失败，请稍后重试。';
  }

  // 按钮加载态
  function setLoading(btn, loading, loadingText) {
    if (loading) {
      btn.dataset.originalText = btn.textContent;
      btn.textContent = loadingText;
      btn.disabled = true;
    } else {
      btn.textContent = btn.dataset.originalText || btn.textContent;
      btn.disabled = false;
    }
  }

  // 显示提示消息（成功提示 2.5s 后自动清除）
  function showMessage(text, type) {
    els.message.textContent = text;
    els.message.className = 'wdfx-message' + (type ? ' wdfx-message-' + type : '');
    if (messageTimer) { clearTimeout(messageTimer); messageTimer = null; }
    if (type === 'success') {
      messageTimer = setTimeout(() => {
        els.message.textContent = '';
        els.message.className = 'wdfx-message';
      }, 2500);
    }
  }
})();
