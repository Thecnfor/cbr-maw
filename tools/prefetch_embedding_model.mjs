#!/usr/bin/env node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'data/models/bge-small-zh-v1.5');
const BASE_URL = 'https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/main';

const FILES = {
  'onnx/model.onnx': '69a0b846f4f116b5e6aabf9546ea6754d02264f3211a13a1bd69b31b8040749a',
  'tokenizer.json': '48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26',
  'config.json': 'd4193ead3a810fd694fa8a31d7fc72fbaebc0668b603e398734bf2f6538ff42f',
  'special_tokens_map.json': 'b6d346be366a7d1d48332dbc9fdf3bf8960b5d879522b7799ddba59e76237ee3',
  'tokenizer_config.json': 'e6f3b96db926a37d4039995fbf5ad17de158dfb8f6343d607e4dbaad18d75f5a',
  'model.onnx': '69a0b846f4f116b5e6aabf9546ea6754d02264f3211a13a1bd69b31b8040749a',
};

function sha256File(file) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

function validFile(file, expected) {
  try {
    return fs.statSync(file).isFile() && sha256File(file) === expected;
  } catch {
    return false;
  }
}

async function download(relative, expected) {
  const destination = path.join(OUT_DIR, relative);
  if (validFile(destination, expected)) return;

  if (fs.existsSync(destination)) {
    throw new Error(`模型文件校验失败，拒绝覆盖：${destination}`);
  }

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.download-${process.pid}`;
  try {
    const response = await fetch(`${BASE_URL}/${relative}`, { redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) {
      throw new Error(`下载哈希不匹配：${relative}，期望 ${expected}，实际 ${actual}`);
    }
    fs.writeFileSync(temporary, bytes);
    fs.renameSync(temporary, destination);
    console.log(`模型文件已下载：${relative}（${(bytes.length / 1024 / 1024).toFixed(1)} MB）`);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

const manifest = {
  model: 'Xenova/bge-small-zh-v1.5',
  files: FILES,
};
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

for (const [relative, expected] of Object.entries(FILES)) {
  if (relative === 'model.onnx') continue;
  await download(relative, expected);
}

const onnxFile = path.join(OUT_DIR, 'onnx/model.onnx');
const rootModel = path.join(OUT_DIR, 'model.onnx');
if (fs.lstatSync(rootModel, { throwIfNoEntry: false })?.isSymbolicLink()) {
  fs.unlinkSync(rootModel);
}
if (!validFile(rootModel, FILES['model.onnx'])) {
  if (fs.existsSync(rootModel)) {
    throw new Error(`根目录模型文件校验失败，拒绝覆盖：${rootModel}`);
  }
  fs.copyFileSync(onnxFile, rootModel);
}
if (!validFile(rootModel, FILES['model.onnx'])) {
  throw new Error(`根目录模型文件复制后校验失败：${rootModel}`);
}
console.log(`离线嵌入模型已就绪：${OUT_DIR}`);
