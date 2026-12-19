'use strict';

// Keep the model and the upstream address under the game server's control.
const DEFAULT_MODEL = 'mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit';
const model = process.env.PINYIN_TTS_MODEL || DEFAULT_MODEL;
const isKokoro = /kokoro/i.test(model);
const voice = process.env.PINYIN_TTS_VOICE || (isKokoro ? 'zf_xiaoxiao' : 'Serena');
const langCode = process.env.PINYIN_TTS_LANG || (isKokoro ? 'z' : 'chinese');
const speed = Number(process.env.PINYIN_TTS_SPEED || (isKokoro ? 0.9 : 1.0));
const instruct = process.env.PINYIN_TTS_INSTRUCT || '';
const localTts = Boolean(process.env.PINYIN_TTS_MODEL) || process.argv.includes('--local-voice');
const port = Number(process.env.PINYIN_TTS_PORT || 8000);
if (localTts && (!Number.isInteger(port) || port < 1 || port > 65535)) {
  throw new Error('PINYIN_TTS_PORT 必须是有效的端口号');
}

const baseUrl = `http://127.0.0.1:${port}`;
const endpoint = `${baseUrl}/v1/audio/speech`;
const cache = new Map();
const pending = new Map();
const cacheLimit = 32 * 1024 * 1024;
let cacheBytes = 0;

function buildPayload(text) {
  const body = {
    model,
    input: text,
    voice,
    lang_code: langCode,
    response_format: 'wav'
  };
  if (isKokoro) {
    body.speed = Number.isFinite(speed) && speed > 0 ? speed : 0.9;
  } else {
    // Calibrated sampling for clear, calm Mandarin pronunciation without runaway tails.
    body.temperature = 0.45;
    body.top_p = 0.9;
    body.repetition_penalty = 1.08;
    body.max_tokens = Math.max(120, Math.min(1400, Math.ceil(text.length * 20)));
    if (instruct) body.instruct = instruct;
  }
  return body;
}

async function checkVoiceReady() {
  if (!localTts) return false;
  try {
    const res = await fetch(`${baseUrl}/v1/models`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(1200)
    });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

async function getVoiceConfig() {
  const ready = await checkVoiceReady();
  return { localTts, ready, model, voice, port };
}

async function synthesize(text) {
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildPayload(text)),
    signal: AbortSignal.timeout(45000)
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('audio/')) {
    await response.body?.cancel();
    throw new Error('本地模型没有返回音频');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > cacheLimit) throw new Error('音频过大');
    chunks.push(chunk);
  }
  const wav = Buffer.concat(chunks);
  if (wav.length <= 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('本地模型返回了无效的 WAV');
  }
  while (cacheBytes + wav.length > cacheLimit && cache.size > 0) {
    const oldest = cache.keys().next().value;
    cacheBytes -= cache.get(oldest).length;
    cache.delete(oldest);
  }
  cache.set(text, wav);
  cacheBytes += wav.length;
  return wav;
}

async function serveSpeech(req, res) {
  if (req.method !== 'POST') return res.writeHead(405, { Allow: 'POST' }).end();
  if (!localTts) return res.writeHead(503).end();
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return res.writeHead(415).end();
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) return res.writeHead(413).end();
    chunks.push(chunk);
  }
  let text;
  try { text = JSON.parse(Buffer.concat(chunks).toString()).text; }
  catch { return res.writeHead(400).end(); }
  if (typeof text !== 'string' || !text.trim() || text.length > 240) return res.writeHead(400).end();
  const key = text.trim();

  let wav = cache.get(key);
  if (!wav) {
    if (!pending.has(key)) {
      if (pending.size >= 3) return res.writeHead(503).end();
      pending.set(key, synthesize(key).finally(() => pending.delete(key)));
    }
    wav = await pending.get(key);
  }
  res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' }).end(wav);
}

module.exports = { serveSpeech, getVoiceConfig, localTts, model, voice, port };
