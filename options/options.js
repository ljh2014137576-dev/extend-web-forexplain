/* options.js —— 设置页逻辑：读写 chrome.storage.local、回填表单、测试 DeepSeek 连接 */
(() => {
  'use strict';

  // 存储 key 与默认值（与 manifest / 背景页约定一致）
  const DEFAULTS = {
    deepseekApiKey: '',
    deepseekModel: 'deepseek-chat',
    explainLanguage: '中文',
    maxContextChars: 30000,
    customEndpoint: 'https://api.deepseek.com/chat/completions',
    showFloatingButton: true,
    customShortcut: ''
  };

  // 主键命名键集合（与 content 脚本的归一化规则保持一致）
  const NAMED_KEYS = ['Space', 'Enter', 'Tab', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
  // 修饰键（规范串中的固定顺序：Ctrl、Alt、Shift、Meta）
  const MODIFIER_KEYS = ['Ctrl', 'Alt', 'Shift', 'Meta'];
  const MODIFIER_ORDER = { Ctrl: 0, Alt: 1, Shift: 2, Meta: 3 };
  // 纯修饰键按下时 event.key 的值（此时应继续等待主键）
  const MODIFIER_EVENT_KEYS = ['Control', 'Alt', 'Shift', 'Meta'];
  // F1-F24 正则
  const FUNCTION_KEY_RE = /^F([1-9]|1[0-9]|2[0-4])$/;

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
    els.showButton = document.getElementById('wdfx-show-button');
    els.shortcut = document.getElementById('wdfx-shortcut');
    els.shortcutClear = document.getElementById('wdfx-shortcut-clear');
    els.shortcutError = document.getElementById('wdfx-shortcut-error');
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
      // 放大镜图标开关：未配置时默认显示
      els.showButton.checked = items.showFloatingButton !== false;
      // 自定义快捷键：空字符串 = 未设置（使用浏览器快捷键 Alt+D）
      els.shortcut.value = items.customShortcut || '';
      if (els.shortcut.value && !isValidShortcutString(els.shortcut.value)) {
        showShortcutError();
      }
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
    // 自定义快捷键捕获：聚焦后监听 keydown，实时拼成规范串
    els.shortcut.addEventListener('keydown', onShortcutKeydown);
    // 清除快捷键：置空（关闭自定义快捷键）
    els.shortcutClear.addEventListener('click', () => {
      els.shortcut.value = '';
      hideShortcutError();
    });
    // 保存
    els.form.addEventListener('submit', (event) => {
      event.preventDefault();
      saveSettings();
    });
    // 测试连接
    els.test.addEventListener('click', testConnection);
  }

  // 快捷键捕获：阻止默认行为，把组合键拼成规范串实时显示；无效组合只提示不写入
  function onShortcutKeydown(event) {
    event.preventDefault();
    const shortcut = buildShortcut(event);
    if (!shortcut) return; // 纯修饰键或无法识别的键：继续等待主键
    if (!isValidShortcutString(shortcut)) {
      showShortcutError();
      return; // 无效值不写入输入框，因此不会被保存
    }
    hideShortcutError();
    els.shortcut.value = shortcut;
  }

  // 归一化主键：优先用命名键（含 Space，event.key === ' '）；单个可打印字符用大写；纯修饰键/无法识别键返回 null
  function normalizeMainKey(event) {
    const key = event.key;
    if (MODIFIER_EVENT_KEYS.indexOf(key) !== -1) return null;
    if (key === 'CapsLock' || key === 'NumLock' || key === 'ScrollLock' || key === 'Unidentified' || key === 'Dead' || key === 'Process') return null;
    // '+' 是分隔符，无法无歧义表达，忽略
    if (key === '+') return null;
    if (FUNCTION_KEY_RE.test(key)) return key; // F1-F24
    if (key === ' ') return 'Space'; // 空格键：event.key 为 ' '，规范名是 Space
    if (NAMED_KEYS.indexOf(key) !== -1) return key; // 其余命名键（Enter/Tab/Arrow…，event.key 即规范名）
    if (key.length === 1) return key.toUpperCase(); // 字母/数字/标点
    return null;
  }

  // 把 keydown 事件拼成规范快捷键串（修饰键顺序 Ctrl、Alt、Shift、Meta，+ 连接，最后是主键）
  function buildShortcut(event) {
    const main = normalizeMainKey(event);
    if (!main) return null;
    const parts = [];
    if (event.ctrlKey) parts.push('Ctrl');
    if (event.altKey) parts.push('Alt');
    if (event.shiftKey) parts.push('Shift');
    if (event.metaKey) parts.push('Meta');
    parts.push(main);
    return parts.join('+');
  }

  // 校验规范串：空字符串合法（关闭）；非空须修饰键按固定顺序且不重复、主键合法，
  // 且至少含一个修饰键或主键为 F1-F24
  function isValidShortcutString(value) {
    const s = (value || '').trim();
    if (!s) return true; // 空字符串 = 关闭自定义快捷键
    const parts = s.split('+');
    if (parts.length < 1 || parts.length > 5) return false;
    let mods = [];
    let main = parts[0];
    if (parts.length > 1) {
      mods = parts.slice(0, -1);
      main = parts[parts.length - 1];
    }
    const seen = [];
    for (let i = 0; i < mods.length; i++) {
      const mod = mods[i];
      if (MODIFIER_KEYS.indexOf(mod) === -1 || seen.indexOf(mod) !== -1) return false;
      if (i > 0 && MODIFIER_ORDER[mod] <= MODIFIER_ORDER[mods[i - 1]]) return false;
      seen.push(mod);
    }
    const isFunctionKey = FUNCTION_KEY_RE.test(main);
    const isNamed = NAMED_KEYS.indexOf(main) !== -1;
    const isSingleChar = main.length === 1;
    if (!isFunctionKey && !isNamed && !isSingleChar) return false;
    // 校验规则：至少一个修饰键，或主键是 F1-F24
    if (mods.length === 0 && !isFunctionKey) return false;
    return true;
  }

  function showShortcutError() { els.shortcutError.hidden = false; }
  function hideShortcutError() { els.shortcutError.hidden = true; }

  // 收集当前表单值（含基本校验与范围钳制）
  function collectForm() {
    const apiKey = els.apiKey.value.trim();
    const model = els.model.value;
    const language = els.language.value.trim() || DEFAULTS.explainLanguage;
    const endpoint = els.endpoint.value.trim();
    let maxContextChars = Number(els.context.value);
    if (!Number.isFinite(maxContextChars) || maxContextChars < 1000) maxContextChars = 1000;
    if (maxContextChars > 80000) maxContextChars = 80000;
    return {
      apiKey: apiKey,
      model: model,
      language: language,
      maxContextChars: maxContextChars,
      endpoint: endpoint,
      showFloatingButton: els.showButton.checked,
      customShortcut: els.shortcut.value.trim()
    };
  }

  // 保存设置到 chrome.storage.local
  function saveSettings() {
    const values = collectForm();
    if (!values.endpoint) {
      showMessage('请填写接口地址。', 'error');
      return;
    }
    // 自定义快捷键无效时不保存该值（并给出内联提示）
    if (!isValidShortcutString(values.customShortcut)) {
      showShortcutError();
      showMessage('快捷键无效：请重新设置或点击「清除」关闭自定义快捷键。', 'error');
      return;
    }
    chrome.storage.local.set({
      deepseekApiKey: values.apiKey,
      deepseekModel: values.model,
      explainLanguage: values.language,
      maxContextChars: values.maxContextChars,
      customEndpoint: values.endpoint,
      showFloatingButton: values.showFloatingButton,
      customShortcut: values.customShortcut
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
