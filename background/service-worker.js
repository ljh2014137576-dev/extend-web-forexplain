// 职责：后台服务工作线程 —— 处理快捷键触发查词、content 发来的查词/设置请求，并调用 DeepSeek API 返回结果。

'use strict';

// 默认设置（与 docs/SPEC.md 中的存储 key 保持一致）
const DEFAULT_SETTINGS = {
  deepseekApiKey: '',
  deepseekModel: 'deepseek-chat',
  maxContextChars: 30000,
  explainLanguage: '中文',
  customEndpoint: 'https://api.deepseek.com/chat/completions'
};

// 从 chrome.storage.local 读取设置，缺失项用默认值补齐
async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return Object.assign({}, DEFAULT_SETTINGS, stored);
}

// 将异常转换为对用户友好的中文错误信息
function toFriendlyError(err) {
  if (err && typeof err.message === 'string' && err.message) {
    return err.message;
  }
  return '查询失败，请稍后重试。';
}

// 组装请求体：deepseek-reasoner 不支持 temperature 等采样参数，按模型决定是否携带
function buildRequestBody(model, systemContent, userContent) {
  const body = {
    model: model,
    max_tokens: 1200,
    stream: false,
    messages: [
      { role: 'system', content: systemContent },
      { role: 'user', content: userContent }
    ]
  };
  if (model !== 'deepseek-reasoner') {
    body.temperature = 0.3;
  }
  return body;
}

// 调用 DeepSeek API，返回模型生成的 Markdown 文本；任何异常都抛出中文错误
async function callDeepSeek(settings, selection, pageText) {
  const model = settings.deepseekModel || DEFAULT_SETTINGS.deepseekModel;
  const explainLanguage = settings.explainLanguage || DEFAULT_SETTINGS.explainLanguage;
  const endpoint = settings.customEndpoint || DEFAULT_SETTINGS.customEndpoint;
  const apiKey = settings.deepseekApiKey;

  const systemContent = '你是一个类似 macOS 词典的释义助手。用户会给你「选中的词/术语」和它所在网页的完整文本。请结合网页上下文，用 ' + explainLanguage + ' 解释这个词的含义。';
  const userContent = '选中的词：' + selection +
    '\n\n网页上下文：\n' + pageText +
    '\n\n请用以下结构回答（Markdown）：\n' +
    '1. **释义**：简洁准确\n' +
    '2. **在本页语境中的含义**：结合上下文\n' +
    '3. **页面示例**：从上下文摘录一句用到该词的句子\n' +
    '4. **延伸**（可选）：常见用法或同义词';

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + apiKey
      },
      body: JSON.stringify(buildRequestBody(model, systemContent, userContent))
    });
  } catch (err) {
    throw new Error('无法连接 DeepSeek 服务，请检查网络或自定义接口地址。');
  }

  if (!response.ok) {
    let message = 'DeepSeek 服务返回错误（HTTP ' + response.status + '）';
    try {
      const data = await response.json();
      if (data && data.error && typeof data.error.message === 'string' && data.error.message) {
        message = 'DeepSeek 服务错误：' + data.error.message;
      }
    } catch (err) {
      // 响应体不是 JSON，保留通用错误信息
    }
    throw new Error(message);
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new Error('DeepSeek 返回了无法解析的数据，请稍后重试。');
  }

  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (typeof content !== 'string' || content.length === 0) {
    throw new Error('DeepSeek 返回内容格式异常，请稍后重试。');
  }
  return content;
}

// 处理 LOOKUP：读取设置、截断上下文、调用 API，并包装成统一响应
async function handleLookup(message) {
  const selection = typeof message.selection === 'string' ? message.selection : '';
  let pageText = typeof message.pageText === 'string' ? message.pageText : '';
  try {
    const settings = await getSettings();
    if (!settings.deepseekApiKey) {
      return { ok: false, error: '请先在插件设置中配置 DeepSeek API Key' };
    }
    // 防御性截断页面文本到 maxContextChars
    const max = Number(settings.maxContextChars);
    const limit = Number.isFinite(max) && max > 0 ? max : DEFAULT_SETTINGS.maxContextChars;
    if (pageText.length > limit) {
      pageText = pageText.slice(0, limit);
    }
    const raw = await callDeepSeek(settings, selection, pageText);
    return { ok: true, result: { term: selection, raw: raw } };
  } catch (err) {
    return { ok: false, error: toFriendlyError(err) };
  }
}

// 处理 GET_SETTINGS：返回设置摘要供 popup 展示
async function handleGetSettings() {
  const settings = await getSettings();
  return {
    ok: true,
    settings: {
      hasApiKey: !!settings.deepseekApiKey,
      model: settings.deepseekModel || DEFAULT_SETTINGS.deepseekModel,
      explainLanguage: settings.explainLanguage || DEFAULT_SETTINGS.explainLanguage
    }
  };
}

// 快捷键：向当前活动标签页的 content script 发送 TRIGGER_LOOKUP
chrome.commands.onCommand.addListener(function (command) {
  if (command !== 'lookup-selection') {
    return;
  }
  chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
    const tab = tabs && tabs[0];
    if (!tab || typeof tab.id !== 'number') {
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_LOOKUP' }, function () {
      // 页面无 content script 或监听失败时静默忽略
      void chrome.runtime.lastError;
    });
  });
});

// 消息处理：LOOKUP / GET_SETTINGS 均为异步，返回 true 并在回调中 sendResponse
chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (message && message.type === 'LOOKUP') {
    handleLookup(message).then(sendResponse);
    return true;
  }
  if (message && message.type === 'GET_SETTINGS') {
    handleGetSettings().then(sendResponse);
    return true;
  }
  return false;
});
