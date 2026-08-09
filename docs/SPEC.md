# 实现规格（模块契约）

本项目是零依赖、无构建的 Manifest V3 浏览器扩展。所有 JS 均为 classic script（不使用 import/export）。

## 目录结构

```text
manifest.json
background/service-worker.js
content/content.js
content/content.css
options/options.html / options.css / options.js
popup/popup.html / popup.css / popup.js
icons/icon16.png icon48.png icon128.png
README.md / LOGS.md / docs/SPEC.md
```

## manifest.json（Agent A 负责）

- manifest_version: 3
- name: 网页词典助手（Web Dictionary），version: 0.1.0
- permissions: [`storage`]
- host_permissions: [`https://api.deepseek.com/*`]
- background.service_worker: `background/service-worker.js`（classic script）
- content_scripts: matches `<all_urls>`，js `content/content.js`，css `content/content.css`，run_at document_idle，all_frames false
- action.default_popup: `popup/popup.html`，default_icon 用 icons
- options_ui: page `options/options.html`，open_in_tab: false
- commands: `lookup-selection`，suggested_key 默认 `Alt+D`（mac 也是 Alt+D），description 解释选中的词
- icons: 16/48/128

## 存储 key（chrome.storage.local）

| key | 类型 | 默认 |
|---|---|---|
| deepseekApiKey | string | '' |
| deepseekModel | string | 'deepseek-chat' |
| maxContextChars | number | 30000 |
| explainLanguage | string | '中文' |
| customEndpoint | string | 'https://api.deepseek.com/chat/completions' |
| showFloatingButton | boolean | true |
| customShortcut | string | ''（空 = 关闭，使用浏览器快捷键 Alt+D） |

## 消息协议（content ↔ background）

- content → background：`{ type: 'LOOKUP', selection: string, pageText: string }`
- background sendResponse：
  - 成功 `{ ok: true, result: { term, raw } }`（term=选中词，raw=模型返回的 Markdown 文本）
  - 失败 `{ ok: false, error: string }`
- content → background：`{ type: 'GET_SETTINGS' }` → `{ ok: true, settings: { hasApiKey, model, explainLanguage } }`
- background → content：`{ type: 'TRIGGER_LOOKUP' }`（快捷键触发时，background 向当前活动 tab 的 content 发送，content 收到后执行 LOOKUP 流程）

## DeepSeek 调用（background/service-worker.js）

```js
fetch(customEndpoint, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
  body: JSON.stringify({
    model, temperature: 0.3, max_tokens: 1200, stream: false,
    messages: [
      { role: 'system', content: '你是一个类似 macOS 词典的释义助手。用户会给你「选中的词/术语」和它所在网页的完整文本。请结合网页上下文，用 ' + explainLanguage + ' 解释这个词的含义。' },
      { role: 'user', content: '选中的词：' + selection + '\n\n网页上下文：\n' + pageText + '\n\n请用以下结构回答（Markdown）：\n1. **释义**：简洁准确\n2. **在本页语境中的含义**：结合上下文\n3. **页面示例**：从上下文摘录一句用到该词的句子\n4. **延伸**（可选）：常见用法或同义词' }
    ]
  })
})
```

- 解析 `choices[0].message.content`
- 网络/HTTP/解析异常都要转成 `{ ok: false, error }`，错误信息中文、对用户友好

## content（Agent B 负责）

- 事件：`selectionchange` + `mouseup`（防抖 ~200ms），检测非空选区
- 在选区末尾附近显示悬浮按钮（id 前缀 `wdfx-`，小词典图标样式）
- 点击按钮 → 取全文：`document.body.innerText`，trim；若超过 maxContextChars：
  - 优先保留选中词所在段落（找到选区起点所在元素/段落文本，放最前）
  - 其余部分截断到上限
- `chrome.runtime.sendMessage({ type: 'LOOKUP', selection, pageText })`，回调渲染
- 监听 `chrome.runtime.onMessage` 的 `TRIGGER_LOOKUP`：执行与点击按钮相同的流程（获取当前选区，若无选区则不动作）
- 渲染 popover（id 前缀 `wdfx-`）：
  - 定位在选区附近（getBoundingClientRect，视口内自动翻转/收拢），position fixed，z-index 2147483647
  - macOS 词典风格：白底、border-radius 12px、柔和阴影、宽度 ≤ 380px、最大高度 ≤ 420px、overflow auto、字号 13px、行高 1.5
  - 状态：loading（"正在结合上下文解释…"）、success（渲染 raw 的简易 Markdown：**加粗**、- 列表、空行分段）、error（显示错误；若未配置 key，显示「去设置 API Key」按钮 → `chrome.runtime.openOptionsPage()`）
- 关闭：点击 popover 外区域 / Esc
- popover 内的 mousedown 要 stopPropagation，防止选区被清空
- 样式全部写在 content.css；不污染页面（全部 wdfx- 前缀、!important 仅必要时）

## options（Agent C 负责）

- options.html 表单：
  - API Key（password，可切换显示/隐藏）
  - 模型 select：deepseek-chat / deepseek-reasoner
  - 解释语言 text（默认 中文）
  - 最大上下文长度 number（默认 30000）
  - 自定义接口地址 text（默认 https://api.deepseek.com/chat/completions，高级）
  - 「测试连接」按钮：用最小请求（max_tokens 5，messages 只有 "hi"）验证 key，显示成功/失败
  - 「保存」按钮：写入 chrome.storage.local，提示成功
  - 隐私说明段落
- options.js 读写 chrome.storage.local；加载时回填表单
- popup.html/js/css（Agent C 负责）：小弹窗 — 显示「已配置/未配置 API Key」「当前模型」，按钮「打开设置」（chrome.runtime.openOptionsPage()），快捷键提示 Alt+D
- popup 可向 background 发 GET_SETTINGS 获取状态（背景页也要处理该消息）

## 图标（主 agent 生成，无需子 agent）

蓝色圆角方块 + 白色书本图形，16/48/128。

## 代码规范

- 纯 JS classic script，ES2020 兼容，不引入第三方依赖，无构建步骤
- 注释中文，每个模块顶部一行职责说明
- 所有样式类/ID 使用 `wdfx-` 前缀
- 错误信息对用户友好（中文）


## v0.2.0 设置页增强契约

### options_ui
- manifest 中 `options_ui.open_in_tab: true`：设置页在独立标签页打开。

### 新增存储 key
| key | 类型 | 默认 | 说明 |
|---|---|---|---|
| showFloatingButton | boolean | true | 是否在选中文字右下角显示悬浮放大镜按钮 |
| customShortcut | string | '' | 自定义网页内快捷键，如 "Alt+Shift+K"；空字符串表示关闭（此时依赖浏览器快捷键，默认 Alt+D） |

### 自定义快捷键规范（content 与 options 必须一致）
- 规范格式：修饰键按固定顺序 `Ctrl`、`Alt`、`Shift`、`Meta`，用 `+` 连接，最后是主键。例：`Ctrl+Shift+K`、`Alt+Shift+F5`。
- 主键归一化：`event.key` 为单个可打印字符时用大写（字母/数字/标点）；否则使用命名键：F1-F24、Space、Enter、Tab、Backspace、Delete、Home、End、PageUp、PageDown、ArrowUp、ArrowDown、ArrowLeft、ArrowRight。
- 校验：必须至少包含一个修饰键（Ctrl/Alt/Shift/Meta），或主键是 F1-F24；否则视为无效并提示。
- content 匹配：document 捕获阶段监听 keydown；把 `event.ctrlKey/altKey/shiftKey/metaKey` 和归一化后的 `event.key` 拼成规范串，与存储值全等才触发；触发时若存在有效选区则 `e.preventDefault()` 并执行释义，无选区则忽略。
- 当 `customShortcut` 为空时，content 不注册自定义快捷键，仅依赖浏览器级命令（manifest commands 的 Alt+D）。

### content 行为（v0.2.0）
- 读取 `showFloatingButton`：为 false 时不再创建/显示悬浮按钮（隐藏已有），释义仍可通过快捷键触发。
- 监听 `chrome.storage.onChanged` 实时刷新这两个设置（无需刷新页面）。
- 原有 TRIGGER_LOOKUP（浏览器快捷键）与 LOOKUP 流程不变。

### options 页面（v0.2.0）
- 新增「显示放大镜图标」checkbox，绑定 `showFloatingButton`。
- 新增「自定义快捷键」捕获输入框：点击聚焦后按组合键实时显示规范串；提供「清除」按钮（置空）；下方提示：浏览器级快捷键可在 chrome://extensions/shortcuts 修改。
- 保存/加载包含新字段；其余原有字段与测试连接逻辑不变。
