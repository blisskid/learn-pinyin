'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { serveSpeech, getVoiceConfig, localTts, model, voice, port: ttsPort } = require('./speech');

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.m4a': 'audio/mp4'
};
const portArg = process.argv.indexOf('--port');
const port = Number(process.env.PORT || (portArg >= 0 && process.argv[portArg + 1]) || 5173);

http.createServer((req, res) => {
  let name;
  try { name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { res.writeHead(400).end(); return; }

  if (name === '/api/voice-config' && req.method === 'GET') {
    getVoiceConfig()
      .then((config) => res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(config)))
      .catch(() => res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ localTts, ready: false, model, voice })));
    return;
  }

  if (name === '/api/speech') {
    serveSpeech(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502).end();
    });
    return;
  }

  const relative = name === '/' ? 'index.html' : name.slice(1);
  if (!/^(?:index\.html|(?:app|lessons|clips)\.js|style\.css|assets\/[\w/-]+\.(?:webp|m4a))$/.test(relative)) {
    res.writeHead(404).end();
    return;
  }

  fs.readFile(path.join(__dirname, relative), (err, data) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(relative)], 'Content-Length': data.length }).end(data);
  });
}).listen(port, '127.0.0.1', () => {
  console.log(`拼音星球 http://localhost:${port}`);
  if (localTts) {
    console.log(`本地 AI 语音已开启 -> http://127.0.0.1:${ttsPort} (${model}, voice=${voice})`);
  }
});
