# extend-web-forexplain

类 macOS「词典」的浏览器插件（Manifest V3，零依赖、无需构建）。

选中网页中的任意词/名词，点击弹出的悬浮按钮或按快捷键，插件会把「选中的词 + 整个页面文本」发给 DeepSeek AI，结合上下文在页面内弹出词典样式的释义气泡。

## 功能

- 选中词后自动显示悬浮释义按钮（macOS 词典风格，可在设置中关闭）
- 快捷键触发释义：浏览器级 `Alt+D`（可在 `chrome://extensions/shortcuts` 修改），或设置页自定义网页内快捷键
- 把整页文本作为上下文发送给 DeepSeek，结合上下文解释词义
- 自定义 DeepSeek API Key / 模型 / 解释语言 / 上下文长度
- 设置页独立标签页打开，包含「显示放大镜图标」开关与快捷键自定义
- 释义气泡样式仿 macOS 词典：白底、圆角、柔和阴影

## 安装（开发者模式）

1. 打开 `chrome://extensions`（Edge 为 `edge://extensions`）
2. 打开右上角「开发者模式」
3. 点击「加载已解压的扩展程序」，选择本仓库根目录（或用 `dist/extend-web-forexplain.crx` 拖入安装）
4. 点击插件图标 →「打开设置」→ 填入 DeepSeek API Key（在 https://platform.deepseek.com 获取）

## 使用

1. 在任意网页选中一个词/名词
2. 点击选中文本旁的悬浮按钮，或按 `Alt+D` / 自定义快捷键
3. 等待 1–3 秒，气泡内出现结合上下文的释义

## 设置说明

- **API Key**：只保存在浏览器本地（chrome.storage.local），不上传第三方服务器
- **放大镜图标**：关闭后选中文字不再显示悬浮按钮，快捷键仍可触发释义
- **自定义快捷键**：在设置页点击输入框后按下组合键（至少含一个修饰键，如 `Ctrl+Shift+K`）；清空后使用浏览器级 `Alt+D`
- **浏览器级快捷键**：默认 `Alt+D`，可在 `chrome://extensions/shortcuts` 中修改

## 隐私说明

- 触发释义时，选中的词和当前页面文本会发送给 DeepSeek API（即请求内容会交给 DeepSeek 处理）
- 页面文本长度可在设置中限制（默认 30000 字符，超出时优先保留选中词所在段落）

## 项目结构

```text
├── manifest.json                 # MV3 清单（options_ui.open_in_tab: true）
├── background/service-worker.js  # 快捷键命令、DeepSeek API 调用
├── content/content.js            # 选中检测、悬浮按钮、自定义快捷键、释义气泡
├── content/content.css           # 气泡样式
├── options/                      # 独立设置页（API Key / 放大镜开关 / 快捷键）
├── popup/                        # 插件弹窗
├── icons/                        # 插件图标
├── dist/extend-web-forexplain.crx  # 打包产物
├── docs/SPEC.md                  # 实现规格（模块间契约）
└── LOGS.md                       # 工作日志（每次修改都记录）
```

## 开发约定

- 纯 JS（classic script，无 import/export），零第三方依赖，无需构建
- 每次修改都会更新 `LOGS.md` 并提交推送到 GitHub
- 重新打包：`chrome --pack-extension="G:\extend-forexplain" --pack-extension-key="G:\extend-web-forexplain.pem"`
