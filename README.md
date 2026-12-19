# 拼音星球 · learn-pinyin

给小朋友玩的中文拼音拼读小游戏，包含 **24 关（48 个汉字 / 48 颗星星）**、有声绘本故事、跟读录音练习（回声山谷）与本地 AI 语音支持。

## 快速开始

### 1. 默认离线模式（推荐，即开即用）

```bash
npm start
# 打开 http://localhost:5173
```

所有 24 关、提示语和 3 本有声绘本均已使用本地 MLX 神经语音模型（`Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit` · `Serena`）预先生成高音质 `.m4a` 范读音频，无需联网或常驻模型进程即可零延迟播放。

### 2. 本地模型实时语音模式（接入 `local-llm`）

一键启动（自动检测或拉起基于 `../../ai/local-llm/.venv-mlx` 的本地 MLX 语音服务 `scripts/tts_server.py` 并预热模型）：

```bash
npm run dev:voice
```

页面右上角会出现「AI 实时语音」切换按钮，可随时在 **本地模型实时合成** 与 **极速离线 AI 范读** 之间切换；若本地模型服务未启动或超时，会自动平滑回退到离线范读与系统语音。

支持通过环境变量自定义模型、音色和端口：

```bash
# 例如切换音色为 Vivian，或切换到 1.7B 模型
PINYIN_TTS_VOICE=Vivian npm run dev:voice
PINYIN_TTS_MODEL=mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit PINYIN_TTS_PORT=8000 npm run dev:voice
```

如希望单独启动 MLX Audio 服务：

```bash
npm run voice:server
```

### 3. 修改关卡后重新生成离线音频

修改 `lessons.js` 后，可直接调用本地 MLX 模型增量生成（或加 `-- --force` 全部重生成）离线音频和 `clips.js`：

```bash
npm run audio:generate
# 全部重新生成：
npm run audio:generate -- --force
```

## 关卡体系（共 24 关）

- **第 1–6 关**：基础声母与单韵母/声调入门（完整保留旧进度兼容）
- **第 7–13 关**：`n/d`、`g/k`、`h/f`、`j/q`、复韵母 `ai/ei/ou/iu` 与 `ü`
- **第 14–20 关**：前后鼻音 `in/ing`、`an/ang`、`en/eng`，翘舌音与平舌音 `zh/ch/sh/r`、`z/c/s`
- **第 21–24 关**：单韵母 `o`、复韵母 `ie`/`ui` 与后鼻音 `ong` 收官挑战
