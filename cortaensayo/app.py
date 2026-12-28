#!/usr/bin/env python3
"""CortaEnsayo: local web app to split rehearsal videos into songs and improve audio."""

from __future__ import annotations

import argparse
import array
import json
import math
import mimetypes
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"
DATA_DIR = Path.home() / ".local" / "share" / "cortaensayo"
UPLOAD_DIR = DATA_DIR / "uploads"
DEFAULT_VIDEOS_DIR = Path.home() / "Vídeos"
if not DEFAULT_VIDEOS_DIR.exists():
    DEFAULT_VIDEOS_DIR = Path.home() / "Videos"
if not DEFAULT_VIDEOS_DIR.exists():
    DEFAULT_VIDEOS_DIR = Path.home()
DEFAULT_OUTPUT_ROOT = DEFAULT_VIDEOS_DIR / "Cortes"
AUDIO_RATE = 4000

AUDIO_EXTS = {".wav", ".flac", ".mp3", ".m4a", ".aac", ".aiff", ".aif", ".ogg", ".opus"}
VIDEOS: dict[str, dict] = {}
VIDEOS_LOCK = threading.Lock()
AUDIO_FILES: dict[str, dict] = {}
AUDIO_LOCK = threading.Lock()
PEAKS_CACHE: dict[tuple[str, int], list[float]] = {}
LOUDNESS_CACHE: dict[tuple[str, float, float], dict] = {}
AUDIO_CACHE: dict[str, array.array] = {}
THUMBS_DIR = DATA_DIR / "thumbs"
THUMB_LOCKS: dict[str, threading.Lock] = {}
JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()
CACHE_LOCK = threading.Lock()


def safe_filename(name: str, fallback: str = "archivo") -> str:
    name = (name or "").strip()
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    return (name or fallback)[:90]


def ffprobe_info(path: Path) -> dict:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    out = subprocess.check_output(cmd, stderr=subprocess.STDOUT, text=True, timeout=120)
    data = json.loads(out)
    streams = data.get("streams", [])
    video = None
    audio = None
    for s in streams:
        if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic"):
            if video is None:
                video = s
        elif s.get("codec_type") == "audio" and audio is None:
            audio = s
    if video is None:
        raise ValueError("El archivo no tiene ninguna pista de video.")
    duration = 0.0
    try:
        duration = float(data.get("format", {}).get("duration") or video.get("duration") or 0.0)
    except (TypeError, ValueError):
        duration = 0.0
    if duration <= 0:
        raise ValueError("No se pudo leer la duración del video.")
    fps = 0.0
    rate = video.get("avg_frame_rate") or video.get("r_frame_rate") or "0/1"
    try:
        if "/" in str(rate):
            num, den = str(rate).split("/", 1)
            den_f = float(den)
            if den_f:
                fps = float(num) / den_f
        else:
            fps = float(rate)
    except (TypeError, ValueError, ZeroDivisionError):
        fps = 0.0
    info = {
        "duration": round(duration, 3),
        "width": int(video.get("width") or 0),
        "height": int(video.get("height") or 0),
        "fps": round(fps, 2),
        "video_codec": video.get("codec_name") or "",
        "has_audio": audio is not None,
        "audio_codec": (audio or {}).get("codec_name") or "",
        "audio_channels": (audio or {}).get("channels"),
        "audio_sample_rate": (audio or {}).get("sample_rate"),
    }
    ext = path.suffix.lower()
    browser_ok = ext in {".mp4", ".m4v", ".mov", ".webm"} and info["video_codec"] in {
        "h264",
        "vp8",
        "vp9",
        "av1",
    }
    info["browser_playable"] = browser_ok
    return info


def register_video(path: Path, display_name: str | None = None) -> dict:
    path = path.expanduser()
    if not path.exists() or not path.is_file():
        raise ValueError("No existe ese archivo.")
    info = ffprobe_info(path)
    vid = uuid.uuid4().hex[:12]
    display = (display_name or path.name).strip() or path.name
    stem = safe_filename(Path(display).stem, "ensayo")
    video = {
        "id": vid,
        "name": display,
        "path": str(path),
        "stem": stem,
        "size_bytes": path.stat().st_size,
        "default_output_dir": str(DEFAULT_OUTPUT_ROOT / stem),
        **info,
    }
    with VIDEOS_LOCK:
        VIDEOS[vid] = video
    return video


def get_video(vid: str) -> dict | None:
    with VIDEOS_LOCK:
        video = VIDEOS.get(vid)
    if video and not Path(video["path"]).exists():
        return None
    return video


def probe_audio_info(path: Path) -> dict:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    out = subprocess.check_output(cmd, stderr=subprocess.STDOUT, text=True, timeout=120)
    data = json.loads(out)
    audio = None
    for stream in data.get("streams", []):
        if stream.get("codec_type") == "audio":
            audio = stream
            break
    if audio is None:
        raise ValueError("El archivo no tiene ninguna pista de audio.")
    duration = 0.0
    for candidate in (data.get("format", {}).get("duration"), audio.get("duration")):
        try:
            value = float(candidate)
        except (TypeError, ValueError):
            continue
        if value > 0:
            duration = value
            break
    if duration <= 0:
        raise ValueError("No se pudo leer la duración del audio.")
    return {
        "duration": round(duration, 2),
        "audio_codec": audio.get("codec_name") or "",
        "audio_channels": audio.get("channels"),
        "audio_sample_rate": audio.get("sample_rate"),
    }


def register_audio(path: Path) -> dict:
    path = path.expanduser()
    if not path.exists() or not path.is_file():
        raise ValueError("No existe ese archivo de audio.")
    info = probe_audio_info(path)
    aid = uuid.uuid4().hex[:12]
    audio = {
        "id": aid,
        "name": path.name,
        "path": str(path),
        "size_bytes": path.stat().st_size,
        **info,
        "measured": None,
    }
    with AUDIO_LOCK:
        AUDIO_FILES[aid] = audio
    return audio


def get_audio_file(aid: str) -> dict | None:
    with AUDIO_LOCK:
        audio = AUDIO_FILES.get(aid)
    if audio and not Path(audio["path"]).exists():
        return None
    return audio


def public_audio(audio: dict) -> dict:
    return {k: v for k, v in audio.items() if k not in ("path", "measured")}


def analyze_audio(audio: dict, target: float = -14.0, tolerance: float = 1.0, max_peak: float = -1.0) -> dict:
    with AUDIO_LOCK:
        measured = audio.get("measured")
    if measured is None:
        try:
            measured = measure_loudness(audio["path"], 0.0, None)
        except Exception as exc:
            measured = {"lufs": None, "true_peak": None, "lra": None, "error": str(exc)}
        with AUDIO_LOCK:
            audio["measured"] = measured
    lufs = measured.get("lufs")
    true_peak = measured.get("true_peak")
    result = {
        "lufs": lufs,
        "true_peak": true_peak,
        "lra": measured.get("lra"),
        "target": target,
        "tolerance": tolerance,
        "max_peak": max_peak,
        "delta": None,
        "in_range": False,
        "status": "unknown",
        "verdict": "",
        "peak_warning": False,
    }
    if lufs is None:
        result["status"] = "silent"
        result["verdict"] = "El audio parece silencioso o no se pudo medir el volumen."
        return result
    delta = target - lufs
    result["delta"] = round(delta, 2)
    lufs_ok = abs(delta) <= tolerance
    peak_ok = true_peak is None or true_peak <= max_peak
    result["in_range"] = lufs_ok and peak_ok
    peak_text = ""
    if true_peak is not None:
        peak_text = f" · pico {true_peak:.1f} dBTP"
    if not lufs_ok:
        result["status"] = "low" if delta > 0 else "high"
        direction = "bajo" if delta > 0 else "fuerte"
        msg = (
            f"Quedó {abs(delta):.1f} dB {direction} respecto al objetivo "
            f"({target:g} LUFS ±{tolerance:g}){peak_text}."
        )
        if not peak_ok:
            result["peak_warning"] = True
            msg += f" Además el pico supera {max_peak:g} dBTP: puede saturar."
        result["verdict"] = msg
    elif not peak_ok:
        result["status"] = "peak"
        result["peak_warning"] = True
        result["verdict"] = (
            f"El volumen está bien ({lufs:.1f} LUFS) pero el pico es alto "
            f"({true_peak:.1f} dBTP; conviene que sea ≤ {max_peak:g} dBTP)."
        )
    else:
        result["status"] = "ok"
        result["verdict"] = f"Está en rango: {lufs:.1f} LUFS{peak_text} (objetivo {target:g} ±{tolerance:g} LUFS)."
    return result


def get_audio_samples(video: dict) -> array.array:
    key = video["id"]
    with CACHE_LOCK:
        cached = AUDIO_CACHE.get(key)
    if cached is not None:
        return cached
    cmd = [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        video["path"],
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(AUDIO_RATE),
        "-f",
        "s16le",
        "-",
    ]
    raw = subprocess.check_output(cmd, timeout=900)
    samples = array.array("h")
    samples.frombytes(raw)
    if sys.byteorder == "big":
        samples.byteswap()
    with CACHE_LOCK:
        AUDIO_CACHE[key] = samples
    return samples


def compute_peaks(samples: array.array, bins: int) -> list[float]:
    n = len(samples)
    if n == 0:
        return [0.0] * bins
    values: list[float] = []
    for i in range(bins):
        start = int(i * n / bins)
        end = max(start + 1, int((i + 1) * n / bins))
        chunk = samples[start:end]
        if not chunk:
            values.append(0.0)
            continue
        acc = 0
        for v in chunk:
            acc += v * v
        values.append(math.sqrt(acc / len(chunk)))
    ordered = sorted(values)
    ref = ordered[int(0.98 * (len(ordered) - 1))] if ordered else 1.0
    if ref <= 1:
        ref = 1.0
    return [round(min(1.0, v / ref), 3) for v in values]


def get_thumbnails(video: dict, count: int = 16) -> list[Path]:
    count = max(4, min(30, count))
    key = f"{video['id']}_{count}"
    folder = THUMBS_DIR / key
    with CACHE_LOCK:
        lock = THUMB_LOCKS.setdefault(key, threading.Lock())
    with lock:
        expected = [folder / f"thumb_{i + 1:02d}.jpg" for i in range(count)]
        if all(p.is_file() and p.stat().st_size > 0 for p in expected):
            return expected
        folder.mkdir(parents=True, exist_ok=True)
        duration = float(video["duration"])
        jobs = []
        for i, out_path in enumerate(expected):
            t = duration * (i + 0.5) / count
            cmd = [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-ss",
                f"{t:.3f}",
                "-i",
                video["path"],
                "-frames:v",
                "1",
                "-vf",
                "scale=320:-2",
                "-q:v",
                "5",
                str(out_path),
            ]
            jobs.append((cmd, out_path))

        def make_one(item):
            cmd, out_path = item
            try:
                subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90)
            except Exception:
                pass
            return out_path

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(make_one, jobs))
        return expected


def percentile(values: list[float], p: float) -> float:
    if not values:
        return -90.0
    ordered = sorted(values)
    idx = int(round(p * (len(ordered) - 1)))
    idx = min(len(ordered) - 1, max(0, idx))
    return ordered[idx]


def detect_cuts(video: dict, min_gap: float = 1.2, threshold_drop: float = 25.0) -> dict:
    samples = get_audio_samples(video)
    win = int(AUDIO_RATE * 0.1)
    dbs: list[float] = []
    for start in range(0, max(0, len(samples) - win + 1), win):
        chunk = samples[start : start + win]
        acc = 0
        for v in chunk:
            acc += v * v
        rms = math.sqrt(acc / win)
        dbs.append(20.0 * math.log10(max(rms, 1.0) / 32768.0))
    if not dbs:
        return {"cuts": [], "threshold_db": None}
    p90 = percentile(dbs, 0.90)
    floor = percentile(dbs, 0.05)
    threshold = min(p90 - 3.0, max(p90 - threshold_drop, floor + 6.0))
    min_run = max(1, int(round(min_gap / 0.1)))
    runs: list[tuple[float, float]] = []
    i = 0
    while i < len(dbs):
        if dbs[i] < threshold:
            j = i
            while j < len(dbs) and dbs[j] < threshold:
                j += 1
            if j - i >= min_run:
                runs.append((i * 0.1, j * 0.1))
            i = j
        else:
            i += 1
    duration = float(video["duration"])
    gaps: list[list[float]] = []
    for a, b in runs:
        a = 0.0 if a <= 0.6 else round(a, 2)
        b = duration if b >= duration - 0.6 else round(b, 2)
        if b - a < 0.3:
            continue
        if gaps and a - gaps[-1][1] < 1.0:
            gaps[-1][1] = max(gaps[-1][1], b)
        else:
            gaps.append([a, b])
    gaps = [g for g in gaps if (g[1] - g[0]) < duration * 0.9]
    cuts: list[float] = []
    for a, b in gaps:
        if a > 0.0:
            cuts.append(a)
        if b < duration:
            cuts.append(b)
    cuts = sorted(set(cuts))
    return {
        "cuts": cuts,
        "gaps": gaps,
        "threshold_db": round(threshold, 1),
    }


def parse_loudnorm(stderr: str) -> dict | None:
    matches = re.findall(r'\{\s*"input_i".*?\}', stderr, flags=re.S)
    if not matches:
        return None
    try:
        data = json.loads(matches[-1])
    except json.JSONDecodeError:
        return None

    def to_float(value):
        try:
            f = float(value)
        except (TypeError, ValueError):
            return None
        if not math.isfinite(f):
            return None
        return f

    return {
        "lufs": to_float(data.get("input_i")),
        "true_peak": to_float(data.get("input_tp")),
        "lra": to_float(data.get("input_lra")),
    }


def measure_loudness(path: str, start: float = 0.0, duration: float | None = None) -> dict:
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-nostats",
        "-ss",
        f"{start:.3f}",
    ]
    if duration is not None:
        cmd += ["-t", f"{duration:.3f}"]
    cmd += [
        "-i",
        path,
        "-vn",
        "-af",
        "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
        "-f",
        "null",
        "-",
    ]
    proc = subprocess.run(
        cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=900
    )
    parsed = parse_loudnorm(proc.stderr)
    if parsed is None:
        raise RuntimeError("No se pudo medir el volumen del audio.")
    return parsed


def video_loudness(video: dict) -> dict:
    key = (video["id"], 0.0, float(video["duration"]))
    with CACHE_LOCK:
        cached = LOUDNESS_CACHE.get(key)
    if cached is not None:
        return cached
    if not video.get("has_audio"):
        result = {"lufs": None, "true_peak": None, "has_audio": False}
    else:
        measured = measure_loudness(video["path"], 0.0, float(video["duration"]))
        result = {**measured, "has_audio": True}
    with CACHE_LOCK:
        LOUDNESS_CACHE[key] = result
    return result


def update_job(job_id: str, **fields) -> None:
    with JOBS_LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(fields)
            JOBS[job_id]["updated_at"] = time.time()


def parse_ffmpeg_time(value: str) -> float | None:
    value = value.strip()
    if not value or value == "N/A":
        return None
    if ":" in value:
        parts = value.split(":")
        try:
            sec = 0.0
            for p in parts:
                sec = sec * 60.0 + float(p)
            return sec
        except ValueError:
            return None
    try:
        return float(value)
    except ValueError:
        return None


def run_ffmpeg_with_progress(cmd: list[str], segment_duration: float, on_progress) -> None:
    with tempfile.TemporaryFile("w+b") as err_file:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=err_file,
            text=True,
            bufsize=1,
        )
        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.strip()
            if line.startswith("out_time="):
                t = parse_ffmpeg_time(line.split("=", 1)[1])
                if t is not None:
                    on_progress(min(segment_duration, max(0.0, t)))
            elif line.startswith("out_time_us="):
                try:
                    t = float(line.split("=", 1)[1]) / 1_000_000.0
                except ValueError:
                    continue
                on_progress(min(segment_duration, max(0.0, t)))
        return_code = proc.wait()
        if return_code != 0:
            err_file.seek(0)
            err_text = err_file.read().decode("utf-8", errors="replace").strip()
            last_line = err_text.splitlines()[-1] if err_text else "error desconocido"
            raise RuntimeError(f"FFmpeg falló: {last_line}")


def build_export_cmd(
    video: dict,
    start: float,
    duration: float,
    out_path: Path,
    audio_filter: str | None,
) -> list[str]:
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        f"{start:.3f}",
        "-t",
        f"{duration:.3f}",
        "-i",
        video["path"],
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
    ]
    if video.get("has_audio"):
        if audio_filter:
            cmd += ["-af", audio_filter]
        cmd += ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
    else:
        cmd += ["-an"]
    cmd += [
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        "-nostats",
        str(out_path),
    ]
    return cmd


def export_worker(
    job_id: str,
    video: dict,
    segments: list[dict],
    audio_cfg: dict,
    out_dir: Path,
    export_wav: bool = False,
    export_mp3: bool = False,
) -> None:
    try:
        out_dir.mkdir(parents=True, exist_ok=True)
        test_file = out_dir / f".cortaensayo-test-{uuid.uuid4().hex[:6]}"
        test_file.write_bytes(b"ok")
        test_file.unlink()
    except OSError as exc:
        update_job(job_id, status="error", error=f"No se puede escribir en la carpeta de salida: {exc}")
        return

    total_duration = sum(max(0.0, float(s["end"]) - float(s["start"])) for s in segments)
    if total_duration <= 0:
        update_job(job_id, status="error", error="Las canciones no tienen duración.")
        return

    outputs: list[dict] = []
    done_duration = 0.0
    enhance = bool(audio_cfg.get("enhance", True))
    mode = audio_cfg.get("mode", "boost")
    try:
        target = float(audio_cfg.get("target", -14))
    except (TypeError, ValueError):
        target = -14.0

    try:
        for idx, seg in enumerate(segments):
            name = (seg.get("name") or "").strip() or f"Canción {idx + 1}"
            start = float(seg["start"])
            end = float(seg["end"])
            duration = end - start
            if duration <= 0.2:
                raise RuntimeError(f'La canción "{name}" es demasiado corta.')
            update_job(job_id, current=idx, current_name=name)

            gain_db = 0.0
            lufs_before = None
            audio_filter = None
            mp3_filter = None
            if (enhance or export_mp3) and video.get("has_audio"):
                try:
                    measured = measure_loudness(video["path"], start, duration)
                    lufs_before = measured.get("lufs")
                except Exception:
                    lufs_before = None
                if lufs_before is not None:
                    raw_gain = target - lufs_before
                    if enhance:
                        if mode == "equalize":
                            gain_db = max(-12.0, min(24.0, raw_gain))
                        else:
                            gain_db = max(0.0, min(24.0, raw_gain))
                        if abs(gain_db) >= 0.3:
                            audio_filter = (
                                f"volume={gain_db:.2f}dB,"
                                "alimiter=limit=0.891:attack=5:release=50:level=disabled"
                            )
                        else:
                            gain_db = 0.0
                    if export_mp3:
                        mp3_gain = max(-12.0, min(24.0, raw_gain))
                        if abs(mp3_gain) >= 0.3:
                            mp3_filter = (
                                f"volume={mp3_gain:.2f}dB,"
                                "alimiter=limit=0.891:attack=5:release=50:level=disabled"
                            )

            out_name = f"{idx + 1:02d} - {safe_filename(name, f'Cancion {idx + 1}')}.mp4"
            out_path = out_dir / out_name
            cmd = build_export_cmd(video, start, duration, out_path, audio_filter)

            def on_progress(elapsed: float, _done: float = done_duration) -> None:
                pct = min(99.5, ((_done + elapsed) / total_duration) * 100.0)
                update_job(job_id, percent=round(pct, 1))

            run_ffmpeg_with_progress(cmd, duration, on_progress)
            wav_name = None
            wav_path = None
            if export_wav and video.get("has_audio"):
                wav_name = f"{idx + 1:02d} - {safe_filename(name, f'Cancion {idx + 1}')}.wav"
                wav_path = out_dir / wav_name
                wav_cmd = [
                    "ffmpeg",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-ss",
                    f"{start:.3f}",
                    "-t",
                    f"{duration:.3f}",
                    "-i",
                    video["path"],
                    "-vn",
                    "-map",
                    "0:a:0",
                    "-c:a",
                    "pcm_s24le",
                    "-ar",
                    "48000",
                    str(wav_path),
                ]
                proc = subprocess.run(
                    wav_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=600
                )
                if proc.returncode != 0:
                    wav_path.unlink(missing_ok=True)
                    raise RuntimeError("No se pudo exportar el audio WAV de una canción.")
            mp3_name = None
            mp3_path = None
            if export_mp3 and video.get("has_audio"):
                mp3_name = f"{idx + 1:02d} - {safe_filename(name, f'Cancion {idx + 1}')}.mp3"
                mp3_path = out_dir / mp3_name
                mp3_cmd = [
                    "ffmpeg",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-ss",
                    f"{start:.3f}",
                    "-t",
                    f"{duration:.3f}",
                    "-i",
                    video["path"],
                    "-vn",
                    "-map",
                    "0:a:0",
                ]
                if mp3_filter:
                    mp3_cmd += ["-af", mp3_filter]
                mp3_cmd += [
                    "-c:a",
                    "libmp3lame",
                    "-b:a",
                    "192k",
                    "-ar",
                    "44100",
                    "-ac",
                    "2",
                    str(mp3_path),
                ]
                proc = subprocess.run(
                    mp3_cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=600
                )
                if proc.returncode != 0:
                    mp3_path.unlink(missing_ok=True)
                    raise RuntimeError("No se pudo exportar el MP3 de una canción.")
            done_duration += duration
            outputs.append(
                {
                    "index": idx + 1,
                    "name": name,
                    "file": out_name,
                    "path": str(out_path),
                    "start": round(start, 2),
                    "end": round(end, 2),
                    "duration": round(duration, 2),
                    "gain_db": round(gain_db, 2),
                    "lufs_before": None if lufs_before is None else round(lufs_before, 1),
                    "wav_file": wav_name,
                    "wav_path": None if wav_path is None else str(wav_path),
                    "mp3_file": mp3_name,
                    "mp3_path": None if mp3_path is None else str(mp3_path),
                }
            )
            update_job(
                job_id,
                percent=round((done_duration / total_duration) * 100.0, 1),
                outputs=list(outputs),
            )
        update_job(job_id, status="done", percent=100.0, outputs=list(outputs), finished_at=time.time())
    except Exception as exc:
        update_job(job_id, status="error", error=str(exc), outputs=list(outputs), finished_at=time.time())


def mux_worker(
    job_id: str,
    video: dict,
    segment: dict,
    audio: dict,
    out_dir: Path,
) -> None:
    try:
        out_dir.mkdir(parents=True, exist_ok=True)
        test_file = out_dir / f".cortaensayo-test-{uuid.uuid4().hex[:6]}"
        test_file.write_bytes(b"ok")
        test_file.unlink()
    except OSError as exc:
        update_job(job_id, status="error", error=f"No se puede escribir en la carpeta de salida: {exc}")
        return

    idx = int(segment.get("index") or 1)
    name = (segment.get("name") or "").strip() or f"Canción {idx}"
    start = float(segment["start"])
    end = float(segment["end"])
    duration = end - start
    if duration <= 0.2:
        update_job(job_id, status="error", error=f'La canción "{name}" es demasiado corta.')
        return

    safe = safe_filename(name, f"Cancion {idx}")
    out_name = f"{idx:02d} - {safe} (audio mejorado).mp4"
    out_path = out_dir / out_name
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        f"{start:.3f}",
        "-t",
        f"{duration:.3f}",
        "-i",
        video["path"],
        "-i",
        audio["path"],
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-af",
        "apad",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "48000",
        "-shortest",
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        "-nostats",
        str(out_path),
    ]

    def on_progress(elapsed: float) -> None:
        pct = min(99.5, (elapsed / duration) * 100.0)
        update_job(job_id, percent=round(pct, 1))

    try:
        run_ffmpeg_with_progress(cmd, duration, on_progress)
        output = {
            "index": idx,
            "name": name,
            "file": out_name,
            "path": str(out_path),
            "start": round(start, 2),
            "end": round(end, 2),
            "duration": round(duration, 2),
            "source_audio": audio["name"],
        }
        update_job(
            job_id,
            status="done",
            percent=100.0,
            outputs=[output],
            output_dir=str(out_dir),
            finished_at=time.time(),
        )
    except Exception as exc:
        try:
            out_path.unlink(missing_ok=True)
        except OSError:
            pass
        update_job(job_id, status="error", error=str(exc), outputs=[], finished_at=time.time())


def run_native_dialog(args: list[str]) -> str:
    try:
        proc = subprocess.run(args, capture_output=True, text=True, timeout=600)
    except FileNotFoundError as exc:
        raise RuntimeError("No se encontró el diálogo nativo del sistema.") from exc
    if proc.returncode != 0:
        return ""
    out = proc.stdout.strip()
    return out.splitlines()[-1].strip() if out else ""


class Handler(BaseHTTPRequestHandler):
    server_version = "CortaEnsayo/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # keep terminal clean
        pass

    def send_json(self, data: dict, status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, message: str, status: int = 400) -> None:
        self.send_json({"error": message}, status=status)

    def read_json_body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            return json.loads(raw.decode("utf-8") or "{}")
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("Pedido inválido.")

    def serve_static(self, path: Path) -> None:
        try:
            resolved = path.resolve()
            resolved.relative_to(STATIC_DIR.resolve())
        except (ValueError, OSError):
            self.send_error(404)
            return
        if not resolved.is_file():
            self.send_error(404)
            return
        ctype = mimetypes.guess_type(resolved.name)[0] or "application/octet-stream"
        if resolved.suffix == ".js":
            ctype = "text/javascript; charset=utf-8"
        elif resolved.suffix == ".css":
            ctype = "text/css; charset=utf-8"
        elif resolved.suffix == ".html":
            ctype = "text/html; charset=utf-8"
        body = resolved.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def serve_video_stream(self, video: dict) -> None:
        path = Path(video["path"])
        size = path.stat().st_size
        start = 0
        end = size - 1
        status = 200
        range_header = self.headers.get("Range")
        if range_header:
            m = re.match(r"bytes=(\d*)-(\d*)", range_header.strip())
            if m:
                g1, g2 = m.group(1), m.group(2)
                if g1:
                    start = int(g1)
                    if g2:
                        end = int(g2)
                elif g2:
                    suffix = int(g2)
                    start = max(0, size - suffix)
                end = min(end, size - 1)
                if start > end or start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                status = 206
        length = end - start + 1
        ctype = mimetypes.guess_type(path.name)[0] or "video/mp4"
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            with open(path, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(1024 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        if path in ("/", "/index.html"):
            self.serve_static(STATIC_DIR / "index.html")
            return
        if path.startswith("/static/"):
            rel = unquote(path[len("/static/") :])
            self.serve_static(STATIC_DIR / rel)
            return

        m = re.match(r"^/api/video/([a-f0-9]+)/file$", path)
        if m:
            video = get_video(m.group(1))
            if not video:
                self.send_error_json("Video no encontrado.", 404)
                return
            self.serve_video_stream(video)
            return

        m = re.match(r"^/api/video/([a-f0-9]+)/thumbs$", path)
        if m:
            video = get_video(m.group(1))
            if not video:
                self.send_error_json("Video no encontrado.", 404)
                return
            try:
                count = int((qs.get("count") or ["16"])[0])
            except ValueError:
                count = 16
            count = max(4, min(30, count))
            try:
                files = get_thumbnails(video, count)
            except Exception as exc:
                self.send_error_json(f"No se pudieron generar las vistas previas: {exc}", 500)
                return
            thumbs = [
                f"/api/video/{video['id']}/thumb/{count}/{i + 1}.jpg"
                for i in range(len(files))
                if files[i].is_file() and files[i].stat().st_size > 0
            ]
            self.send_json({"thumbs": thumbs, "count": len(thumbs)})
            return

        m = re.match(r"^/api/video/([a-f0-9]+)/thumb/(\d+)/(\d+)\.jpg$", path)
        if m:
            video = get_video(m.group(1))
            if not video:
                self.send_error_json("Video no encontrado.", 404)
                return
            count = max(4, min(30, int(m.group(2))))
            index = int(m.group(3))
            folder = THUMBS_DIR / f"{video['id']}_{count}"
            img_path = folder / f"thumb_{index:02d}.jpg"
            if not img_path.is_file():
                self.send_error(404)
                return
            body = img_path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "public, max-age=3600")
            self.end_headers()
            self.wfile.write(body)
            return

        m = re.match(r"^/api/video/([a-f0-9]+)/peaks$", path)
        if m:
            video = get_video(m.group(1))
            if not video:
                self.send_error_json("Video no encontrado.", 404)
                return
            if not video.get("has_audio"):
                self.send_json({"peaks": [], "has_audio": False})
                return
            try:
                bins = int((qs.get("bins") or ["1400"])[0])
            except ValueError:
                bins = 1400
            bins = max(200, min(4000, bins))
            key = (video["id"], bins)
            with CACHE_LOCK:
                cached = PEAKS_CACHE.get(key)
            if cached is None:
                try:
                    samples = get_audio_samples(video)
                    cached = compute_peaks(samples, bins)
                except Exception as exc:
                    self.send_error_json(f"No se pudo analizar el audio: {exc}", 500)
                    return
                with CACHE_LOCK:
                    PEAKS_CACHE[key] = cached
            self.send_json({"peaks": cached, "has_audio": True})
            return

        m = re.match(r"^/api/video/([a-f0-9]+)/loudness$", path)
        if m:
            video = get_video(m.group(1))
            if not video:
                self.send_error_json("Video no encontrado.", 404)
                return
            try:
                self.send_json(video_loudness(video))
            except Exception as exc:
                self.send_error_json(str(exc), 500)
            return

        m = re.match(r"^/api/video/([a-f0-9]+)$", path)
        if m:
            video = get_video(m.group(1))
            if not video:
                self.send_error_json("Video no encontrado.", 404)
                return
            self.send_json({"video": public_video(video)})
            return

        m = re.match(r"^/api/jobs/([a-f0-9]+)$", path)
        if m:
            with JOBS_LOCK:
                job = JOBS.get(m.group(1))
                if job:
                    job = {k: v for k, v in job.items() if k != "updated_at"}
                    job["outputs"] = list(job.get("outputs", []))
            if not job:
                self.send_error_json("Trabajo no encontrado.", 404)
                return
            self.send_json(job)
            return

        self.send_error(404)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            if path == "/api/pick-video":
                self.handle_pick_video()
                return
            if path == "/api/choose-folder":
                self.handle_choose_folder()
                return
            if path == "/api/pick-audio":
                self.handle_pick_audio()
                return
            if path == "/api/check-audio":
                self.handle_check_audio()
                return
            if path == "/api/mux-audio":
                self.handle_mux_audio()
                return
            if path == "/api/upload":
                self.handle_upload()
                return
            if path == "/api/open-path":
                self.handle_open_path()
                return
            if path == "/api/open-folder":
                self.handle_open_folder()
                return
            if path == "/api/export":
                self.handle_export()
                return

            m = re.match(r"^/api/video/([a-f0-9]+)/detect$", path)
            if m:
                self.handle_detect(m.group(1))
                return

            self.send_error(404)
        except ValueError as exc:
            self.send_error_json(str(exc), 400)
        except Exception as exc:
            self.send_error_json(str(exc), 500)

    def handle_pick_video(self) -> None:
        start_dir = DEFAULT_VIDEOS_DIR
        if shutil.which("kdialog"):
            chosen = run_native_dialog(
                [
                    "kdialog",
                    "--title",
                    "Elegí el video del ensayo",
                    "--getopenfilename",
                    str(start_dir),
                    "Videos (*.mp4 *.mkv *.mov *.m4v *.webm *.avi)",
                ]
            )
        elif shutil.which("zenity"):
            chosen = run_native_dialog(
                [
                    "zenity",
                    "--file-selection",
                    "--title=Elegí el video del ensayo",
                    f"--filename={start_dir}/",
                    "--file-filter=Videos | *.mp4 *.mkv *.mov *.m4v *.webm *.avi",
                ]
            )
        else:
            raise RuntimeError(
                "No se encontró un selector de archivos del sistema. Arrastrá el video a la ventana."
            )
        if not chosen:
            self.send_json({"cancelled": True})
            return
        video = register_video(Path(chosen))
        self.send_json({"video": public_video(video)})

    def handle_pick_audio(self) -> None:
        start_dir = DEFAULT_OUTPUT_ROOT if DEFAULT_OUTPUT_ROOT.exists() else DEFAULT_VIDEOS_DIR
        filters = "Audio (*.wav *.flac *.mp3 *.m4a *.aac *.aiff *.aif *.ogg *.opus)"
        if shutil.which("kdialog"):
            chosen = run_native_dialog(
                [
                    "kdialog",
                    "--title",
                    "Elegí el audio mejorado",
                    "--getopenfilename",
                    str(start_dir),
                    filters,
                ]
            )
        elif shutil.which("zenity"):
            chosen = run_native_dialog(
                [
                    "zenity",
                    "--file-selection",
                    "--title=Elegí el audio mejorado",
                    f"--filename={start_dir}/",
                    "--file-filter=Audio | *.wav *.flac *.mp3 *.m4a *.aac *.aiff *.aif *.ogg *.opus",
                ]
            )
        else:
            raise RuntimeError(
                "No se encontró un selector de archivos del sistema."
            )
        if not chosen:
            self.send_json({"cancelled": True})
            return
        audio = register_audio(Path(chosen))
        self.send_json({"audio": public_audio(audio)})

    def handle_check_audio(self) -> None:
        body = self.read_json_body()
        audio = get_audio_file(str(body.get("audio_id") or ""))
        if not audio:
            self.send_error_json("Audio no encontrado.", 404)
            return
        try:
            target = float(body.get("target", -14))
        except (TypeError, ValueError):
            target = -14.0
        target = max(-30.0, min(-5.0, target))
        check = analyze_audio(audio, target)
        self.send_json({"audio": public_audio(audio), "check": check})

    def handle_mux_audio(self) -> None:
        body = self.read_json_body()
        video = get_video(str(body.get("video_id") or ""))
        if not video:
            self.send_error_json("Video no encontrado.", 404)
            return
        audio = get_audio_file(str(body.get("audio_id") or ""))
        if not audio:
            raise ValueError("Elegí primero un audio mejorado válido.")
        seg_in = body.get("segment") or {}
        total = float(video["duration"])
        try:
            start = max(0.0, min(total, float(seg_in.get("start"))))
            end = max(0.0, min(total, float(seg_in.get("end"))))
            index = max(1, int(seg_in.get("index") or 1))
        except (TypeError, ValueError):
            raise ValueError("Tramo de canción inválido.")
        if end - start < 0.3:
            raise ValueError("La canción quedó demasiado corta.")
        segment = {
            "name": str(seg_in.get("name") or f"Canción {index}"),
            "start": start,
            "end": end,
            "index": index,
        }
        out_raw = str(body.get("output_dir") or video["default_output_dir"]).strip()
        out_dir = Path(out_raw).expanduser()
        job_id = uuid.uuid4().hex[:12]
        job = {
            "id": job_id,
            "kind": "mux",
            "status": "running",
            "percent": 0.0,
            "current": 0,
            "current_name": segment["name"],
            "total": 1,
            "outputs": [],
            "error": None,
            "output_dir": str(out_dir),
            "video_id": video["id"],
            "started_at": time.time(),
        }
        with JOBS_LOCK:
            JOBS[job_id] = job
        thread = threading.Thread(
            target=mux_worker,
            args=(job_id, video, segment, audio, out_dir),
            daemon=True,
        )
        thread.start()
        self.send_json({"job_id": job_id, "total": 1, "output_dir": str(out_dir)})

    def handle_choose_folder(self) -> None:
        body = self.read_json_body()
        start_dir = Path(body.get("start") or DEFAULT_VIDEOS_DIR).expanduser()
        if not start_dir.exists():
            start_dir = DEFAULT_VIDEOS_DIR
        if shutil.which("kdialog"):
            chosen = run_native_dialog(
                [
                    "kdialog",
                    "--title",
                    "Elegí la carpeta para guardar las canciones",
                    "--getexistingdirectory",
                    str(start_dir),
                ]
            )
        elif shutil.which("zenity"):
            chosen = run_native_dialog(
                [
                    "zenity",
                    "--file-selection",
                    "--directory",
                    "--title=Elegí la carpeta para guardar las canciones",
                    f"--filename={start_dir}/",
                ]
            )
        else:
            raise RuntimeError("No se encontró un selector de carpetas del sistema.")
        if not chosen:
            self.send_json({"cancelled": True})
            return
        self.send_json({"path": chosen})

    def handle_upload(self) -> None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0:
            raise ValueError("El archivo está vacío.")
        raw_name = unquote(self.headers.get("X-Filename", "video.mp4"))
        filename = safe_filename(Path(raw_name).name, "video.mp4")
        if "." not in filename:
            filename += ".mp4"
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        target = UPLOAD_DIR / filename
        if target.exists():
            target = UPLOAD_DIR / f"{target.stem}-{uuid.uuid4().hex[:6]}{target.suffix}"
        tmp = target.with_name(target.name + ".part")
        remaining = length
        try:
            with open(tmp, "wb") as f:
                while remaining > 0:
                    chunk = self.rfile.read(min(1024 * 1024, remaining))
                    if not chunk:
                        break
                    f.write(chunk)
                    remaining -= len(chunk)
            if remaining != 0:
                raise ValueError("La subida se interrumpió.")
            tmp.rename(target)
            video = register_video(target, display_name=filename)
        except Exception:
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            raise
        self.send_json({"video": public_video(video)})

    def handle_open_path(self) -> None:
        body = self.read_json_body()
        raw_path = str(body.get("path") or "").strip()
        if not raw_path:
            raise ValueError("Falta la ruta del video.")
        video = register_video(Path(raw_path))
        self.send_json({"video": public_video(video)})

    def handle_open_folder(self) -> None:
        body = self.read_json_body()
        path = Path(str(body.get("path") or "")).expanduser()
        if not path.exists():
            raise ValueError("La carpeta todavía no existe.")
        opener = shutil.which("xdg-open")
        if not opener:
            raise RuntimeError("No se encontró xdg-open.")
        subprocess.Popen([opener, str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.send_json({"ok": True})

    def handle_detect(self, vid: str) -> None:
        video = get_video(vid)
        if not video:
            self.send_error_json("Video no encontrado.", 404)
            return
        if not video.get("has_audio"):
            self.send_json({"cuts": [], "threshold_db": None, "has_audio": False})
            return
        body = self.read_json_body()
        try:
            min_gap = float(body.get("min_gap", 1.2))
        except (TypeError, ValueError):
            min_gap = 1.2
        try:
            threshold_drop = float(body.get("threshold_drop", 25.0))
        except (TypeError, ValueError):
            threshold_drop = 25.0
        min_gap = max(0.3, min(10.0, min_gap))
        threshold_drop = max(5.0, min(50.0, threshold_drop))
        result = detect_cuts(video, min_gap=min_gap, threshold_drop=threshold_drop)
        self.send_json(result)

    def handle_export(self) -> None:
        body = self.read_json_body()
        video = get_video(str(body.get("video_id") or ""))
        if not video:
            self.send_error_json("Video no encontrado.", 404)
            return
        segments_in = body.get("segments") or []
        if not isinstance(segments_in, list) or not segments_in:
            raise ValueError("No hay canciones para exportar.")
        duration = float(video["duration"])
        segments: list[dict] = []
        for i, seg in enumerate(segments_in):
            try:
                start = float(seg.get("start"))
                end = float(seg.get("end"))
            except (TypeError, ValueError):
                raise ValueError(f"Tiempo inválido en la canción {i + 1}.")
            start = max(0.0, min(duration, start))
            end = max(0.0, min(duration, end))
            if end - start < 0.3:
                raise ValueError(f'La canción {i + 1} quedó demasiado corta.')
            segments.append({"name": str(seg.get("name") or f"Canción {i + 1}"), "start": start, "end": end})
        audio_cfg = body.get("audio") or {}
        export_wav = bool(body.get("export_wav"))
        export_mp3 = bool(body.get("export_mp3"))
        out_raw = str(body.get("output_dir") or video["default_output_dir"]).strip()
        out_dir = Path(out_raw).expanduser()
        job_id = uuid.uuid4().hex[:12]
        job = {
            "id": job_id,
            "status": "running",
            "percent": 0.0,
            "current": 0,
            "current_name": segments[0]["name"],
            "total": len(segments),
            "outputs": [],
            "error": None,
            "output_dir": str(out_dir),
            "video_id": video["id"],
            "started_at": time.time(),
        }
        with JOBS_LOCK:
            JOBS[job_id] = job
        thread = threading.Thread(
            target=export_worker,
            args=(job_id, video, segments, audio_cfg, out_dir, export_wav, export_mp3),
            daemon=True,
        )
        thread.start()
        self.send_json({"job_id": job_id, "total": len(segments), "output_dir": str(out_dir)})


def public_video(video: dict) -> dict:
    return {k: v for k, v in video.items() if k != "path"}


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    parser = argparse.ArgumentParser(description="CortaEnsayo")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    server = None
    port = args.port
    last_error: Exception | None = None
    for candidate in range(args.port, args.port + 20):
        try:
            server = Server(("127.0.0.1", candidate), Handler)
            port = candidate
            break
        except OSError as exc:
            last_error = exc
            continue
    if server is None:
        raise SystemExit(f"No se encontró un puerto libre: {last_error}")
    url = f"http://127.0.0.1:{port}"
    print(f"CortaEnsayo disponible en {url}", flush=True)
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nCerrando CortaEnsayo...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
