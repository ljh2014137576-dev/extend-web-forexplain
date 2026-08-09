#!/usr/bin/env node
// 冒烟测试：在 Node 中模拟 chrome API + fetch，验证 background/service-worker.js 的核心逻辑
// 用法: node scripts/smoke-test.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert');

const root = path.resolve(__dirname, '..');
const swCode = fs.readFileSync(path.join(root, 'background', 'service-worker.js'), 'utf8');

let stored = { deepseekApiKey: 'sk-test-key', deepseekModel: 'deepseek-chat', maxContextChars: 30000, explainLanguage: '中文' };
let onMessageListener = null;
let sentMessages = [];
let fetchImpl = null;

const chrome = {
  runtime: {
    lastError: null,
    onMessage: { addListener(fn) { onMessageListener = fn; } },
  },
  commands: { onCommand: { addListener() {} } },
  storage: { local: {
    get(defaults, cb) { const merged = Object.assign({}, defaults, stored); if (cb) cb(merged); return Promise.resolve(merged); },
    set(obj, cb) { Object.assign(stored, obj); if (cb) cb(); return Promise.resolve(); }
  } },
  tabs: { query(_, cb) { cb([{ id: 1 }]); }, sendMessage(id, msg, cb) { sentMessages.push(msg); if (cb) cb(); } }
};

const ctx = vm.createContext({ chrome, fetch: (...a) => fetchImpl(...a), console });
vm.runInContext(swCode, ctx);

async function call(msg) {
  return new Promise((resolve) => {
    const keep = onMessageListener(msg, {}, resolve);
    if (keep !== true) resolve();
  });
}

(async () => {
  // 1. 有 key + 正常响应
  fetchImpl = async () => new Response(JSON.stringify({ choices: [{ message: { content: '**释义**：测试' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  let res = await call({ type: 'LOOKUP', selection: 'foo', pageText: 'ctx' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.result.term, 'foo');
  assert.strictEqual(res.result.raw, '**释义**：测试');
  console.log('PASS 1: LOOKUP 成功路径');

  // 2. 无 key → 友好错误
  stored.deepseekApiKey = '';
  res = await call({ type: 'LOOKUP', selection: 'foo', pageText: 'ctx' });
  assert.strictEqual(res.ok, false);
  assert.ok(res.error.includes('API Key'), '错误应提示配置 API Key，实际：' + res.error);
  console.log('PASS 2: 未配置 key 的短路');

  // 3. HTTP 401 → 友好错误
  stored.deepseekApiKey = 'sk-test-key';
  fetchImpl = async () => new Response(JSON.stringify({ error: { message: 'Authentication Fails' } }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  res = await call({ type: 'LOOKUP', selection: 'foo', pageText: 'ctx' });
  assert.strictEqual(res.ok, false);
  assert.ok(res.error.includes('Authentication'), '应透出 DeepSeek 错误信息，实际：' + res.error);
  console.log('PASS 3: HTTP 401 错误透出');

  // 4. GET_SETTINGS
  res = await call({ type: 'GET_SETTINGS' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.settings.hasApiKey, true);
  assert.strictEqual(res.settings.model, 'deepseek-chat');
  console.log('PASS 4: GET_SETTINGS');

  // 5. 网络异常 → 友好错误
  fetchImpl = async () => { throw new Error('network down'); };
  res = await call({ type: 'LOOKUP', selection: 'foo', pageText: 'ctx' });
  assert.strictEqual(res.ok, false);
  assert.ok(res.error.includes('网络') || res.error.includes('接口'), '网络错误应友好，实际：' + res.error);
  console.log('PASS 5: 网络异常友好提示');

  // 6. manifest 引用的文件都存在
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const refs = [manifest.background.service_worker];
  (manifest.content_scripts || []).forEach(c => { c.js.forEach(j => refs.push(j)); c.css.forEach(c2 => refs.push(c2)); });
  Object.values(manifest.icons || {}).forEach(i => refs.push(i));
  if (manifest.action && manifest.action.default_popup) refs.push(manifest.action.default_popup);
  if (manifest.options_ui) refs.push(manifest.options_ui.page);
  for (const r of refs) {
    assert.ok(fs.existsSync(path.join(root, r)), 'manifest 引用缺失: ' + r);
  }
  console.log('PASS 6: manifest 引用文件齐全');

  console.log('\n冒烟测试全部通过 ✓');
  process.exit(0);
})().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
