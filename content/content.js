/* content.js - 网页词典助手内容脚本：监听选区显示悬浮按钮，点击或快捷键触发释义并渲染 popover */
(function () {
  'use strict';

  const DEBOUNCE_MS = 200;               // selectionchange / mouseup 防抖时间（毫秒）
  const DEFAULT_MAX_CONTEXT = 30000;     // 默认最大上下文长度

  let debounceTimer = null;
  let floatingBtn = null;

  /* ---------- 选区与悬浮按钮 ---------- */

  // 当前是否有非空选区，有则返回 Selection 对象，否则返回 null
  function getValidSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const text = String(sel).trim();
    return text ? sel : null;
  }

  // 获取（懒创建）悬浮按钮：纯 CSS 小词典图标（放大镜）
  function getFloatingButton() {
    if (floatingBtn && floatingBtn.isConnected) return floatingBtn;
    floatingBtn = document.createElement('button');
    floatingBtn.type = 'button';
    floatingBtn.id = 'wdfx-btn';
    floatingBtn.className = 'wdfx-btn';
    floatingBtn.title = '解释选中内容';
    floatingBtn.setAttribute('aria-label', '解释选中内容');
    const icon = document.createElement('span');
    icon.className = 'wdfx-btn-icon';
    floatingBtn.appendChild(icon);
    // 阻止 mousedown 默认行为，避免点击按钮时清空页面选区
    floatingBtn.addEventListener('mousedown', function (e) { e.preventDefault(); });
    floatingBtn.addEventListener('click', lookupSelection);
    document.body.appendChild(floatingBtn);
    return floatingBtn;
  }

  // 防抖：连续 selectionchange / mouseup 时只做一次更新
  function scheduleButtonUpdate() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(updateFloatingButton, DEBOUNCE_MS);
  }

  // 更新悬浮按钮：非空选区时显示在选区末尾（右下角）附近，选区为空时隐藏
  function updateFloatingButton() {
    const btn = getFloatingButton();
    const sel = getValidSelection();
    if (!sel) {
      btn.style.display = 'none';
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const size = btn.offsetWidth || 28;
    let left = rect.right + 6;
    let top = rect.bottom + 6;
    // 右侧/下方空间不足时翻转到左侧/上方，并始终收拢在视口内
    if (left + size > window.innerWidth - 4) left = rect.left - size - 6;
    if (top + size > window.innerHeight - 4) top = rect.top - size - 6;
    left = Math.max(4, Math.min(left, window.innerWidth - size - 4));
    top = Math.max(4, Math.min(top, window.innerHeight - size - 4));
    btn.style.left = left + 'px';
    btn.style.top = top + 'px';
    btn.style.display = 'flex';
  }

  /* ---------- 上下文截取（优先保留选中词所在段落） ---------- */

  // 规范化空白文本
  function normalizeText(t) {
    return (t || '').replace(/\s+/g, ' ').trim();
  }

  // 向上查找最近的块级"段落"容器（精确匹配标签名）
  function closestParagraph(el) {
    if (!el) return null;
    const tags = 'P,DIV,LI,H1,H2,H3,H4,H5,H6,BLOCKQUOTE,SECTION,ARTICLE,TD,PRE,DD,DT,TR'.split(',');
    let node = el;
    while (node && node !== document.body) {
      if (tags.indexOf(node.tagName) !== -1) return node;
      node = node.parentElement;
    }
    return el;
  }

  // 元素是否可见（跳过隐藏文本）
  function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    return true;
  }

  // 构建发送给后台的页面上下文：
  // 全文不超过上限时直接返回；超过时优先保留选中词所在段落（放最前），其余按文档顺序拼接直到上限
  function buildContextText(selection, maxLen) {
    const fullText = ((document.body && document.body.innerText) || '').trim();
    if (fullText.length <= maxLen) return fullText;

    // 1) 首段：选区起点所在元素（尽量向上取最近的块级段落）
    const range = selection.getRangeAt(0);
    let startEl = range.startContainer;
    if (startEl.nodeType === Node.TEXT_NODE) startEl = startEl.parentElement;
    const para = closestParagraph(startEl) || startEl || document.body;
    const firstPara = normalizeText(para.textContent);
    const budget = Math.max(0, maxLen - firstPara.length - 2);

    // 2) 其余：按文档顺序遍历文本节点（跳过首段与脚本/样式等），拼接到上限即停止
    const parts = [];
    let len = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || para.contains(parent)) return NodeFilter.FILTER_REJECT;
        const tag = parent.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE' || tag === 'NOSCRIPT') return NodeFilter.FILTER_REJECT;
        if (!isVisible(parent)) return NodeFilter.FILTER_REJECT;
        const text = normalizeText(node.nodeValue);
        if (!text) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node;
    while ((node = walker.nextNode()) && len < budget) {
      const text = normalizeText(node.nodeValue);
      parts.push(text);
      len += text.length + 1;
    }
    const restText = parts.join(' ');
    return firstPara + '\n\n' + restText.slice(0, Math.max(0, budget));
  }

  /* ---------- storage 读取与后台通信 ---------- */

  // 读取 maxContextChars（带默认值兜底）
  function getMaxContextChars() {
    return new Promise(function (resolve) {
      chrome.storage.local.get({ maxContextChars: DEFAULT_MAX_CONTEXT }, function (items) {
        if (chrome.runtime.lastError) { resolve(DEFAULT_MAX_CONTEXT); return; }
        const v = Number(items.maxContextChars);
        resolve(Number.isFinite(v) && v > 0 ? v : DEFAULT_MAX_CONTEXT);
      });
    });
  }

  // 发送 LOOKUP 消息给后台，统一封装错误
  function sendLookup(selection, pageText) {
    return new Promise(function (resolve) {
      chrome.runtime.sendMessage({ type: 'LOOKUP', selection: selection, pageText: pageText }, function (response) {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: '无法连接后台服务：' + chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { ok: false, error: '后台服务无响应，请重试' });
      });
    });
  }

  /* ---------- 简易 Markdown 渲染 ---------- */

  // 先转义 HTML，防止模型返回内容注入页面
  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // 简易 Markdown：先转义 HTML，再处理 **加粗**、- 列表项与空行分段
  function renderMarkdown(md) {
    const text = escapeHtml(md || '').replace(/\r\n?/g, '\n').trim();
    const blocks = text.split(/\n{2,}/).map(function (b) { return b.trim(); }).filter(Boolean);
    return blocks.map(function (block) {
      const lines = block.split('\n');
      const isList = lines.length > 0 && lines.every(function (l) { return /^[ \t]*[-*][ \t]/.test(l); });
      if (isList) {
        const items = lines.map(function (l) { return l.replace(/^[ \t]*[-*][ \t]+/, '').trim(); });
        return '<ul>' + items.map(function (i) {
          return '<li>' + i.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>') + '</li>';
        }).join('') + '</ul>';
      }
      const html = block
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\n/g, '<br>');
      return '<p>' + html + '</p>';
    }).join('');
  }

  /* ---------- popover 渲染与定位 ---------- */

  // 移除旧 popover：同一时刻只保留一个
  function removeExistingPopover() {
    const old = document.getElementById('wdfx-popover');
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }

  // 定位：默认显示在选区矩形右下角附近，视口边缘自动翻转/收拢，绝不超出视口
  function positionPopover(pop, anchorRect) {
    const hasRect = anchorRect && (anchorRect.width || anchorRect.height);
    const rect = hasRect ? anchorRect : {
      left: window.innerWidth / 2, right: window.innerWidth / 2,
      top: window.innerHeight / 2, bottom: window.innerHeight / 2,
      width: 0, height: 0
    };
    const margin = 8;
    const width = pop.offsetWidth;
    const height = pop.offsetHeight;
    let left = rect.right + 6;
    let top = rect.bottom + 6;
    if (left + width > window.innerWidth - margin) left = rect.left - width - 6;
    if (top + height > window.innerHeight - margin) top = rect.top - height - 6;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    top = Math.max(margin, Math.min(top, window.innerHeight - height - margin));
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  // 创建 popover：先填充内容再测量尺寸定位（避免定位偏移），随后显示
  function createPopover(anchorRect, className, buildContent) {
    removeExistingPopover();
    const pop = document.createElement('div');
    pop.id = 'wdfx-popover';
    pop.className = 'wdfx-popover ' + className;
    pop.style.visibility = 'hidden';
    document.body.appendChild(pop);
    // popover 内 mousedown：阻止冒泡（避免触发"点击外部关闭"）并阻止默认行为（防止清空页面选区）
    pop.addEventListener('mousedown', function (e) {
      e.stopPropagation();
      e.preventDefault();
    });
    if (typeof buildContent === 'function') buildContent(pop);
    positionPopover(pop, anchorRect);
    pop.style.visibility = 'visible';
    return pop;
  }

  // loading 状态
  function showLoading(anchorRect) {
    createPopover(anchorRect, 'wdfx-loading', function (pop) {
      const spinner = document.createElement('span');
      spinner.className = 'wdfx-spinner';
      const label = document.createElement('span');
      label.className = 'wdfx-loading-text';
      label.textContent = '正在结合上下文解释…';
      pop.appendChild(spinner);
      pop.appendChild(label);
    });
  }

  // success 状态：渲染模型返回的 raw Markdown
  function showSuccess(raw, anchorRect) {
    createPopover(anchorRect, 'wdfx-success', function (pop) {
      const content = document.createElement('div');
      content.className = 'wdfx-result';
      content.innerHTML = renderMarkdown(raw);
      pop.appendChild(content);
    });
  }

  // error 状态：显示错误；包含 "API Key" 时额外给出"去设置 API Key"按钮
  function showError(error, anchorRect) {
    createPopover(anchorRect, 'wdfx-error', function (pop) {
      const msg = document.createElement('div');
      msg.className = 'wdfx-error-text';
      msg.textContent = error || '释义失败，请稍后重试';
      pop.appendChild(msg);
      if (error && error.indexOf('API Key') !== -1) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wdfx-settings-btn';
        btn.textContent = '去设置 API Key';
        btn.addEventListener('click', function () {
          if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
        });
        pop.appendChild(btn);
      }
    });
  }

  /* ---------- 释义主流程 ---------- */

  // 与点击悬浮按钮相同的释义流程：无有效选区时忽略
  async function lookupSelection() {
    const sel = getValidSelection();
    if (!sel) return;
    const selectionText = String(sel).trim();
    const anchorRect = sel.getRangeAt(0).getBoundingClientRect();

    const maxLen = await getMaxContextChars();
    const pageText = buildContextText(sel, maxLen);

    showLoading(anchorRect);
    const res = await sendLookup(selectionText, pageText);
    if (res && res.ok && res.result) {
      showSuccess(res.result.raw, anchorRect);
    } else {
      showError(res && res.error ? res.error : '释义失败，请稍后重试', anchorRect);
    }
  }

  /* ---------- 关闭：点击 popover 外部 / Esc ---------- */

  document.addEventListener('mousedown', function (e) {
    const pop = document.getElementById('wdfx-popover');
    if (pop && !pop.contains(e.target)) removeExistingPopover();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key === 'Esc') removeExistingPopover();
  });

  /* ---------- 消息监听：快捷键（Alt+D）触发释义 ---------- */

  chrome.runtime.onMessage.addListener(function (message) {
    if (message && message.type === 'TRIGGER_LOOKUP') {
      lookupSelection(); // 无选区时内部自动忽略
    }
  });

  /* ---------- 初始化：事件绑定 ---------- */

  document.addEventListener('selectionchange', scheduleButtonUpdate);
  document.addEventListener('mouseup', scheduleButtonUpdate);
  // 滚动/缩放后按钮可能不再贴合选区，防抖重算
  document.addEventListener('scroll', scheduleButtonUpdate, true);
  window.addEventListener('resize', scheduleButtonUpdate);

  // 初始隐藏按钮（等用户产生选区后再显示）
  if (document.body) getFloatingButton().style.display = 'none';
})();
