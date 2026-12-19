'use strict';

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const ttsPort = Number(process.env.PINYIN_TTS_PORT || 8000);
const model = process.env.PINYIN_TTS_MODEL || 'mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit';
const serverOnly = process.argv.includes('--server-only');
const passthroughArgs = process.argv.slice(2).filter((a) => a !== '--server-only');

function findMlxPython() {
  const candidates = [
    process.env.LOCAL_LLM_MLX_PYTHON,
    path.resolve(rootDir, '../../ai/local-llm/.venv-mlx/bin/python'),
    path.resolve(rootDir, '../local-llm/.venv-mlx/bin/python')
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'python3';
}

async function isTtsAlive() {
  try {
    const res = await fetch(`http://127.0.0.1:${ttsPort}/v1/models`, { signal: AbortSignal.timeout(1000) });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForTts(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isTtsAlive()) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function prewarmModel() {
  try {
    console.log(`正在预热本地语音模型: ${model} ...`);
    const url = `http://127.0.0.1:${ttsPort}/v1/models?model_name=${encodeURIComponent(model)}`;
    const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(60000) });
    if (res.ok) {
      console.log('本地语音模型预热完成，已就绪。');
    } else {
      console.warn(`模型预热返回 HTTP ${res.status}，将在首次请求时按需加载。`);
    }
  } catch (err) {
    console.warn(`模型预热跳过 (${err.message})，将在首次请求时按需加载。`);
  }
}

const children = [];
function cleanup(code = 0) {
  for (const child of children) {
    if (child && !child.killed) {
      try { child.kill('SIGTERM'); } catch {}
    }
  }
  process.exit(code);
}
process.on('SIGINT', () => cleanup(0));
process.on('SIGTERM', () => cleanup(0));

async function main() {
  let ttsAlive = await isTtsAlive();
  if (ttsAlive) {
    console.log(`检测到本地语音服务已在 http://127.0.0.1:${ttsPort} 运行。`);
  } else {
    const pyBin = findMlxPython();
    const ttsScript = path.join(__dirname, 'tts_server.py');
    console.log(`正在启动本地 MLX 语音服务: ${pyBin} scripts/tts_server.py --port ${ttsPort}`);
    const ttsProc = spawn(pyBin, [ttsScript, '--host', '127.0.0.1', '--port', String(ttsPort)], {
      stdio: serverOnly ? 'inherit' : ['ignore', 'pipe', 'pipe']
    });
    children.push(ttsProc);
    if (!serverOnly) {
      ttsProc.stdout?.on('data', (d) => process.stdout.write(d));
      ttsProc.stderr?.on('data', (d) => {
        const text = d.toString();
        if (/ERROR|Traceback|Exception/i.test(text)) process.stderr.write(`[mlx-tts] ${text}`);
      });
    }
    ttsProc.on('error', (err) => {
      console.error(`无法启动本地 MLX 语音服务 (${pyBin}): ${err.message}`);
      console.error('请确认 local-llm/.venv-mlx 已安装 mlx-audio，或设置 LOCAL_LLM_MLX_PYTHON 环境变量。');
      if (serverOnly) cleanup(1);
    });
    ttsProc.on('exit', (code) => {
      if (serverOnly) cleanup(code ?? 0);
    });
    ttsAlive = await waitForTts(30000);
    if (!ttsAlive) {
      console.warn('本地 MLX 语音服务启动较慢，游戏将自动回退到离线高质量范读并在就绪后切回本地模型。');
    }
  }

  if (ttsAlive) {
    await prewarmModel();
  }

  if (serverOnly) {
    console.log(`本地 MLX 语音服务已就绪: http://127.0.0.1:${ttsPort}`);
    return;
  }

  const gameProc = spawn(process.execPath, [path.join(rootDir, 'server.js'), '--local-voice', ...passthroughArgs], {
    stdio: 'inherit',
    env: process.env
  });
  children.push(gameProc);
  gameProc.on('exit', (code) => cleanup(code ?? 0));
}

main().catch((err) => {
  console.error(err);
  cleanup(1);
});
