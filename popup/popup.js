/* popup.js —— 弹窗逻辑：向 background 查询状态、打开设置页 */
(() => {
  'use strict';

  // 页面加载完成后查询状态并绑定按钮
  document.addEventListener('DOMContentLoaded', () => {
    const apiStatusEl = document.getElementById('wdfx-api-status');
    const modelEl = document.getElementById('wdfx-model');

    // 按 SPEC 约定向 background 发送 GET_SETTINGS
    chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }, (response) => {
      // background 无监听器或响应异常时，降级为直接读 storage
      if (chrome.runtime.lastError || !response || !response.ok || !response.settings) {
        readFromStorage(apiStatusEl, modelEl);
        return;
      }
      render(apiStatusEl, modelEl, response.settings);
    });

    // 打开设置页
    document.getElementById('wdfx-open-options').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  });

  // 降级方案：直接从 chrome.storage.local 读取
  function readFromStorage(apiStatusEl, modelEl) {
    chrome.storage.local.get({ deepseekApiKey: '', deepseekModel: 'deepseek-chat' }, (items) => {
      if (chrome.runtime.lastError) return;
      render(apiStatusEl, modelEl, {
        hasApiKey: Boolean(items.deepseekApiKey),
        model: items.deepseekModel
      });
    });
  }

  // 渲染 API Key 与当前模型状态
  function render(apiStatusEl, modelEl, settings) {
    const hasKey = Boolean(settings && settings.hasApiKey);
    apiStatusEl.textContent = hasKey ? '已配置 API Key' : '未配置 API Key';
    apiStatusEl.className = 'wdfx-value' + (hasKey ? ' wdfx-ok' : ' wdfx-missing');
    modelEl.textContent = (settings && settings.model) || 'deepseek-chat';
  }
})();
