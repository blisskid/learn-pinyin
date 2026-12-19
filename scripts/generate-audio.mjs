'use strict';

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function findPython() {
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

function collectPhrases() {
  const source = fs.readFileSync(path.join(rootDir, 'lessons.js'), 'utf8');
  const ctx = {};
  vm.runInNewContext(`${source}\nthis.__data = { lessons, referenceSounds, stories, prompts };`, ctx);
  const { lessons, referenceSounds, stories, prompts } = ctx.__data;

  const seen = new Set();
  const ordered = [];
  const add = (text) => {
    if (typeof text === 'string' && text.trim() && !seen.has(text)) {
      seen.add(text);
      ordered.push(text);
    }
  };

  Object.values(prompts).forEach(add);
  stories.forEach((story) => {
    add(story.title);
    story.pages.forEach((page) => add(page[1]));
  });
  lessons.forEach((lesson) => {
    add(lesson.hint);
    lesson.words.forEach((w) => {
      const [ch, ini, fin, sent] = w;
      const finRef = referenceSounds[fin];
      add(sent);
      add(sent + prompts.initial);
      add(`${ch}。${prompts.final}`);
      add(`声母${referenceSounds[ini]}${finRef ? `，韵母${finRef}` : ''}，拼起来读，${ch}。`);
    });
  });

  return ordered;
}

const phrases = collectPhrases();
const manifestPath = path.join(os.tmpdir(), `learn-pinyin-phrases-${process.pid}.json`);
fs.writeFileSync(manifestPath, JSON.stringify(phrases, null, 2), 'utf8');

const pyBin = findPython();
const pyScript = path.join(__dirname, 'generate_audio.py');
const model = process.env.PINYIN_TTS_MODEL || 'mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit';
const voice = process.env.PINYIN_TTS_VOICE || 'Serena';
const lang = process.env.PINYIN_TTS_LANG || 'chinese';

const args = [
  pyScript,
  '--manifest', manifestPath,
  '--out-dir', path.join(rootDir, 'assets', 'audio'),
  '--clips-js', path.join(rootDir, 'clips.js'),
  '--model', model,
  '--voice', voice,
  '--lang', lang,
  ...process.argv.slice(2)
];

console.log(`正在使用本地 MLX 模型生成 ${phrases.length} 条离线范读音频...`);
const result = spawnSync(pyBin, args, { stdio: 'inherit' });
try { fs.unlinkSync(manifestPath); } catch {}
process.exit(result.status ?? 1);
