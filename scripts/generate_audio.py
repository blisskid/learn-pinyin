#!/usr/bin/env python3
"""Batch-generate Mandarin offline audio clips for learn-pinyin using local MLX Audio."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
from mlx_audio.audio_io import write as audio_write
from mlx_audio.utils import load_model


CJK_RE = re.compile(r"[\u4e00-\u9fffA-Za-z0-9]")


def trim_and_normalize(wav: np.ndarray, sr: int) -> np.ndarray:
    wav = np.asarray(wav, dtype=np.float32).reshape(-1)
    if wav.size == 0:
        return wav
    peak = float(np.max(np.abs(wav)))
    if peak < 1e-4:
        return wav
    # Trim leading/trailing silence below -42 dB relative to peak, keeping 80ms padding.
    thresh = max(1e-4, peak * 0.008)
    idx = np.where(np.abs(wav) > thresh)[0]
    if idx.size > 0:
        pad = int(sr * 0.08)
        start = max(0, int(idx[0]) - pad)
        end = min(wav.size, int(idx[-1]) + pad)
        wav = wav[start:end]
    # Gentle normalization to -1.5 dBFS peak (~0.84) for uniform playback loudness.
    peak = float(np.max(np.abs(wav)))
    if peak > 1e-4:
        wav = wav * (0.84 / peak)
    return wav.astype(np.float32)


def is_valid_audio(wav: np.ndarray, sr: int, text: str) -> tuple[bool, str]:
    dur = len(wav) / sr
    if dur < 0.4:
        return False, f"too short ({dur:.2f}s)"
    rms = float(np.sqrt(np.mean(wav * wav)))
    if rms < 0.005:
        return False, f"too quiet (rms={rms:.4f})"
    cjk_count = max(1, len(CJK_RE.findall(text)))
    min_dur = max(0.55, cjk_count * 0.13)
    max_dur = max(5.8, cjk_count * 0.72 + 2.4)
    if dur < min_dur:
        return False, f"shorter than expected ({dur:.2f}s < {min_dur:.2f}s)"
    if dur > max_dur:
        return False, f"longer than expected ({dur:.2f}s > {max_dur:.2f}s)"
    return True, f"{dur:.2f}s"


def wav_to_m4a(wav_path: str, m4a_path: str) -> None:
    subprocess.run(
        ["/usr/bin/afconvert", "-f", "m4af", "-d", "aac", "-b", "64000", wav_path, m4a_path],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--clips-js", required=True)
    parser.add_argument("--model", default="mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit")
    parser.add_argument("--voice", default="Serena")
    parser.add_argument("--lang", default="chinese")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    phrases: list[str] = json.loads(Path(args.manifest).read_text(encoding="utf-8"))
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    meta_path = out_dir / ".voice-meta.json"
    prev_meta = {}
    if meta_path.exists() and not args.force:
        try:
            prev_meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            prev_meta = {}

    same_config = (
        not args.force
        and prev_meta.get("model") == args.model
        and prev_meta.get("voice") == args.voice
        and prev_meta.get("lang") == args.lang
    )
    prev_files: dict[str, str] = prev_meta.get("files", {}) if same_config else {}

    t_start = time.time()
    print(f"Loading local MLX TTS model: {args.model} (voice={args.voice}) ...", flush=True)
    model = load_model(args.model)
    sr = model.sample_rate
    print(f"Model loaded in {time.time() - t_start:.1f}s (sr={sr} Hz). Total phrases: {len(phrases)}", flush=True)

    clips_map: dict[str, str] = {}
    new_files_meta: dict[str, str] = {}
    keep_names: set[str] = set()
    generated_count = 0
    reused_count = 0

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_wav = os.path.join(tmpdir, "clip.wav")

        for idx, text in enumerate(phrases):
            digest = hashlib.sha1(f"{args.model}|{args.voice}|{args.lang}|{text}".encode("utf-8")).hexdigest()[:12]
            filename = f"{idx}.m4a"
            rel_path = f"assets/audio/{filename}"
            target_path = out_dir / filename
            keep_names.add(filename)

            if prev_files.get(filename) == digest and target_path.exists() and target_path.stat().st_size > 1024:
                clips_map[text] = rel_path
                new_files_meta[filename] = digest
                reused_count += 1
                continue

            max_tokens = max(120, min(1400, len(text) * 20))
            best_wav = None
            best_reason = ""
            for attempt in range(4):
                temp = 0.42 if attempt == 0 else (0.35 if attempt == 1 else 0.55)
                chunks = list(
                    model.generate(
                        text=text,
                        voice=args.voice,
                        lang_code=args.lang,
                        temperature=temp,
                        top_p=0.9,
                        repetition_penalty=1.08,
                        max_tokens=max_tokens,
                    )
                )
                if not chunks:
                    best_reason = "no audio chunks"
                    continue
                raw = np.concatenate([np.asarray(c.audio, dtype=np.float32).reshape(-1) for c in chunks])
                wav = trim_and_normalize(raw, sr)
                ok, reason = is_valid_audio(wav, sr, text)
                best_wav = wav
                best_reason = reason
                if ok:
                    break
                print(f"  [retry {attempt+1}] #{idx} ({reason}): {text}", flush=True)

            if best_wav is None or best_wav.size == 0:
                raise RuntimeError(f"Failed to synthesize phrase #{idx}: {text}")

            audio_write(tmp_wav, best_wav, sr, format="wav")
            wav_to_m4a(tmp_wav, str(target_path))
            clips_map[text] = rel_path
            new_files_meta[filename] = digest
            generated_count += 1

            if (idx + 1) % 20 == 0 or idx + 1 == len(phrases):
                elapsed = time.time() - t_start
                print(f"Progress: {idx + 1}/{len(phrases)} (generated={generated_count}, reused={reused_count}, elapsed={elapsed:.1f}s) last={best_reason}", flush=True)

    # Remove stale .m4a files
    for p in out_dir.glob("*.m4a"):
        if p.name not in keep_names:
            p.unlink()

    meta_path.write_text(
        json.dumps({"model": args.model, "voice": args.voice, "lang": args.lang, "files": new_files_meta}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    lines = ["const localClips = {"]
    items = list(clips_map.items())
    for i, (text, rel) in enumerate(items):
        comma = "," if i < len(items) - 1 else ""
        lines.append(f" {json.dumps(text, ensure_ascii=False)}: {json.dumps(rel, ensure_ascii=False)}{comma}")
    lines.append("};")
    Path(args.clips_js).write_text("\n".join(lines) + "\n", encoding="utf-8")

    total_bytes = sum(p.stat().st_size for p in out_dir.glob("*.m4a"))
    print(f"Done! {len(items)} clips written ({total_bytes / 1e6:.2f} MB) in {time.time() - t_start:.1f}s.", flush=True)


if __name__ == "__main__":
    main()
