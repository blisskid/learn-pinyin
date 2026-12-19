#!/usr/bin/env python3
"""Lightweight OpenAI-compatible local TTS server powered by local-llm's mlx-audio.

Avoids mlx_audio.server's optional `webrtcvad` dependency (only needed for STT VAD),
runs directly inside `local-llm/.venv-mlx/bin/python`, and applies audio trimming
and normalization for clean, consistent Mandarin speech.
"""

import argparse
import asyncio
import io
import re
import threading
import time
from typing import Any, Optional

import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel

from mlx_audio.audio_io import write as audio_write
from mlx_audio.utils import load_model


CJK_RE = re.compile(r"[\u4e00-\u9fffA-Za-z0-9]")

app = FastAPI(title="learn-pinyin local MLX TTS")
_models: dict[str, Any] = {}
_model_lock = threading.Lock()
_infer_lock = threading.Lock()


class SpeechRequest(BaseModel):
    model: str
    input: str
    voice: Optional[str] = "Serena"
    lang_code: Optional[str] = "chinese"
    instruct: Optional[str] = None
    speed: Optional[float] = 1.0
    temperature: Optional[float] = 0.42
    top_p: Optional[float] = 0.9
    repetition_penalty: Optional[float] = 1.08
    max_tokens: Optional[int] = None
    response_format: Optional[str] = "wav"


def get_model(model_name: str):
    with _model_lock:
        if model_name not in _models:
            t0 = time.time()
            print(f"[tts] Loading {model_name} ...", flush=True)
            _models[model_name] = load_model(model_name)
            print(f"[tts] Loaded {model_name} in {time.time() - t0:.2f}s", flush=True)
        return _models[model_name]


def trim_and_normalize(wav: np.ndarray, sr: int) -> np.ndarray:
    wav = np.asarray(wav, dtype=np.float32).reshape(-1)
    if wav.size == 0:
        return wav
    peak = float(np.max(np.abs(wav)))
    if peak < 1e-4:
        return wav
    thresh = max(1e-4, peak * 0.008)
    idx = np.where(np.abs(wav) > thresh)[0]
    if idx.size > 0:
        pad = int(sr * 0.08)
        start = max(0, int(idx[0]) - pad)
        end = min(wav.size, int(idx[-1]) + pad)
        wav = wav[start:end]
    peak = float(np.max(np.abs(wav)))
    if peak > 1e-4:
        wav = wav * (0.84 / peak)
    return wav.astype(np.float32)


def synthesize_sync(req: SpeechRequest) -> bytes:
    model = get_model(req.model)
    sr = getattr(model, "sample_rate", 24000)
    text = req.input.strip()
    is_kokoro = "kokoro" in req.model.lower()

    with _infer_lock:
        kwargs: dict[str, Any] = {
            "text": text,
            "voice": req.voice or ("zf_xiaoxiao" if is_kokoro else "Serena"),
            "lang_code": req.lang_code or ("z" if is_kokoro else "chinese"),
        }
        if is_kokoro:
            kwargs["speed"] = req.speed or 0.9
        else:
            kwargs["temperature"] = req.temperature if req.temperature is not None else 0.42
            kwargs["top_p"] = req.top_p if req.top_p is not None else 0.9
            kwargs["repetition_penalty"] = req.repetition_penalty if req.repetition_penalty is not None else 1.08
            kwargs["max_tokens"] = req.max_tokens or max(120, min(1400, len(text) * 20))
            if req.instruct:
                kwargs["instruct"] = req.instruct

        cjk_count = max(1, len(CJK_RE.findall(text)))
        max_dur = max(6.0, cjk_count * 0.75 + 2.5)
        wav = None

        for attempt in range(2):
            if attempt > 0 and not is_kokoro:
                kwargs["temperature"] = 0.35
            chunks = list(model.generate(**kwargs))
            if not chunks:
                continue
            raw = np.concatenate([np.asarray(c.audio, dtype=np.float32).reshape(-1) for c in chunks])
            candidate = trim_and_normalize(raw, sr)
            wav = candidate
            if len(candidate) / sr <= max_dur:
                break

        if wav is None or wav.size == 0:
            raise RuntimeError("No audio generated")

        buf = io.BytesIO()
        audio_write(buf, wav, sr, format="wav")
        return buf.getvalue()


@app.get("/v1/models")
async def list_models():
    return {
        "object": "list",
        "data": [{"id": m, "object": "model"} for m in _models.keys()],
    }


@app.post("/v1/models")
async def preload_model(model_name: str = Query(...)):
    try:
        await asyncio.to_thread(get_model, model_name)
        return {"status": "success", "model": model_name}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/v1/audio/speech")
async def speech(req: SpeechRequest):
    if not req.input or not req.input.strip():
        raise HTTPException(status_code=400, detail="Empty input")
    try:
        wav_bytes = await asyncio.to_thread(synthesize_sync, req)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return Response(content=wav_bytes, media_type="audio/wav")


def main() -> None:
    parser = argparse.ArgumentParser(description="Local MLX TTS server for learn-pinyin")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--preload", default="")
    args = parser.parse_args()

    if args.preload:
        get_model(args.preload)

    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
