#!/usr/bin/env node
// 语法检查工具：对仓库内所有 classic JS 文件做语法检查（无构建步骤）
// 用法: node scripts/check.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build']);

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

const files = walk(root, []);
let failed = 0;
for (const f of files) {
  const code = fs.readFileSync(f, 'utf8');
  try {
    new vm.Script(code, { filename: f });
    console.log('OK   ' + path.relative(root, f));
  } catch (err) {
    failed++;
    console.log('FAIL ' + path.relative(root, f) + ' -> ' + err.message);
  }
}
// manifest JSON 校验
try {
  JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  console.log('OK   manifest.json (JSON 合法)');
} catch (err) {
  failed++;
  console.log('FAIL manifest.json -> ' + err.message);
}
console.log(failed === 0 ? '\n全部通过 ✓' : '\n' + failed + ' 个文件失败 ✗');
process.exit(failed === 0 ? 0 : 1);
