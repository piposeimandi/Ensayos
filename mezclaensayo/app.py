#!/usr/bin/env python3
"""MezclaEnsayo: local web app to split a song into 4 stems and remix their levels."""

from __future__ import annotations

import argparse
import array
import hashlib
import json
import math
import mimetypes
import os
import re
import shutil
import subprocess
import sys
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
SEPARATOR_DIR = APP_DIR / "separator"
DATA_DIR = Path.home() / ".local" / "share" / "mezclaensayo"
UPLOAD_DIR = DATA_DIR / "uploads"
SESSIONS_DIR = DATA_DIR / "sessions"
STEMS_DIR = DATA_DIR / "stems"
MODELS_DIR = DATA_DIR / "models"

MUSIC_DIR = Path.home() / "Música"
if not MUSIC_DIR.exists():
    MUSIC_DIR = Path.home() / "Music"
if not MUSIC_DIR.exists():
    MUSIC_DIR = Path.home() / "Vídeos"
if not MUSIC_DIR.exists():
    MUSIC_DIR = Path.home()
DEFAULT_OUTPUT_ROOT = MUSIC_DIR / "Mezclas"

SEPARATOR_IMAGE = "localhost/mezclaensayo-demucs:local"
SEPARATOR_MODEL_OPTIONS = [
    {"id": "htdemucs", "name": "htdemucs (4 pistas base)", "desc": "Equilibrio velocidad/calidad."},
    {"id": "htdemucs_ft", "name": "htdemucs_ft (4 pistas fine-tuned)", "desc": "Mayor calidad. ~2x más lento que htdemucs."},
    {"id": "htdemucs_6s", "name": "htdemucs_6s (6 pistas + piano/guitarra)", "desc": "Más pistas, pero menor enfoque por pista. ~3x más lento."},
]
SEPARATOR_MODEL = "htdemucs_ft"  # Por defecto, mayor calidad 4-pistas
SEPARATOR_NAME = "Demucs (htdemucs_ft, 4 pistas fine-tuned)"

VIDEO_EXTS = {".mp4", ".mkv", ".mov", ".m4v", ".webm", ".avi", ".mts", ".mpg", ".mpeg", ".wmv"}
AUDIO_EXTS = {".wav", ".flac", ".mp3", ".m4a", ".aac", ".aiff", ".aif", ".ogg", ".opus", ".wma"}

STEMS = [
    ("drums", "Batería", "#ff9f43"),
    ("bass", "Bajo", "#7c9cff"),
    ("other", "Guitarras y otros", "#3ddc97"),
    ("vocals", "Voces", "#ff7eb6"),
]
STEM_KEYS = [s[0] for s in STEMS]
STEM_LABELS = {s[0]: s[1] for s in STEMS}

SESSIONS: dict[str, dict] = {}
SESSIONS_LOCK = threading.Lock()
JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()
PEAKS_CACHE: dict[tuple[str, int], dict] = {}
CACHE_LOCK = threading.Lock()


def safe_filename(name: str, fallback: str = "archivo") -> str:
    name = (name or "").strip()
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    return (name or fallback)[:90]


def run_native_dialog(args: list[str]) -> str:
    try:
        proc = subprocess.run(args, capture_output=True, text=True, timeout=600)
    except FileNotFoundError as exc:
        raise RuntimeError("No se encontró el diálogo nativo del sistema.") from exc
    if proc.returncode != 0:
        return ""
    out = proc.stdout.strip()
    return out.splitlines()[-1].strip() if out else ""


# ---------------------------------------------------------------- media probing


def ffprobe_source(path: Path) -> dict:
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
    if audio is None:
        raise ValueError("El archivo no tiene audio para separar en pistas.")
    duration = 0.0
    try:
        duration = float(data.get("format", {}).get("duration") or audio.get("duration") or 0.0)
    except (TypeError, ValueError):
        duration = 0.0
    if duration <= 0:
        raise ValueError("No se pudo leer la duración del audio.")
    if duration < 1.0:
        raise ValueError("El audio es demasiado corto (menos de 1 segundo).")
    fps = 0.0
    if video is not None:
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
    return {
        "duration": round(duration, 3),
        "has_video": video is not None,
        "video_width": int((video or {}).get("width") or 0),
        "video_height": int((video or {}).get("height") or 0),
        "fps": round(fps, 2),
        "video_codec": (video or {}).get("codec_name") or "",
        "audio_codec": audio.get("codec_name") or "",
        "audio_channels": audio.get("channels"),
        "audio_sample_rate": audio.get("sample_rate"),
    }


def source_cache_key(path: Path) -> str:
    """Cache by file content so re-uploading or copying the same song reuses its stems."""
    digest = hashlib.sha1()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()[:16]


def extract_wav(source_path: Path, out_wav: Path) -> None:
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        str(source_path),
        "-vn",
        "-map",
        "0:a:0",
        "-ac",
        "2",
        "-ar",
        "44100",
        "-c:a",
        "pcm_s16le",
        str(out_wav),
    ]
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=1800)
    if proc.returncode != 0:
        last = (proc.stderr or "").strip().splitlines()[-1:]
        raise RuntimeError(f"No se pudo extraer el audio: {last[0] if last else 'error de ffmpeg'}")


def cached_stems(cache_key: str) -> dict[str, str] | None:
    folder = STEMS_DIR / cache_key
    paths: dict[str, str] = {}
    for key in STEM_KEYS:
        p = folder / f"{key}.wav"
        if not p.is_file() or p.stat().st_size < 1000:
            return None
        paths[key] = str(p)
    return paths


def register_session(path: Path, display_name: str | None = None) -> dict:
    path = path.expanduser()
    if not path.exists() or not path.is_file():
        raise ValueError("No existe ese archivo.")
    info = ffprobe_source(path)
    sid = uuid.uuid4().hex[:12]
    display = (display_name or path.name).strip() or path.name
    stem_name = safe_filename(Path(display).stem, "mezcla")
    session_dir = SESSIONS_DIR / sid
    session_dir.mkdir(parents=True, exist_ok=True)
    audio_wav = session_dir / "source.wav"
    cache_key = source_cache_key(path)
    session = {
        "id": sid,
        "name": display,
        "source_path": str(path),
        "audio_path": str(audio_wav),
        "source_dir": str(session_dir),
        "cache_key": cache_key,
        "default_output_dir": str(DEFAULT_OUTPUT_ROOT / stem_name),
        "size_bytes": path.stat().st_size,
        "stems": {},
        "stem_loudness": {},
        "created_at": time.time(),
        **info,
    }
    cached = cached_stems(cache_key)
    if cached:
        session["stems"] = cached
    with SESSIONS_LOCK:
        SESSIONS[sid] = session
    return session


def get_session(sid: str) -> dict | None:
    with SESSIONS_LOCK:
        return SESSIONS.get(sid)


# ---------------------------------------------------------------- loudness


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
    cmd = ["ffmpeg", "-hide_banner", "-nostats", "-ss", f"{start:.3f}"]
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
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=1800)
    parsed = parse_loudnorm(proc.stderr)
    if parsed is None:
        raise RuntimeError("No se pudo medir el volumen del audio.")
    return parsed


def measure_stems(session: dict) -> None:
    stems = session.get("stems") or {}
    loudness: dict[str, dict] = session.setdefault("stem_loudness", {})
    pending: list[str] = []
    for key in STEM_KEYS:
        if key not in stems:
            continue
        if key in loudness and loudness[key].get("lufs") is not None and loudness[key].get("_path") == stems[key]:
            continue
        pending.append(key)
    if not pending:
        return

    def measure(key: str):
        try:
            return key, measure_loudness(stems[key])
        except Exception:
            return key, None

    with ThreadPoolExecutor(max_workers=min(4, len(pending))) as pool:
        results = list(pool.map(measure, pending))
    for key, measured in results:
        if measured is None:
            loudness[key] = {"lufs": None, "true_peak": None, "lra": None, "_path": stems[key]}
            continue
        loudness[key] = {
            "lufs": None if measured["lufs"] is None else round(measured["lufs"], 1),
            "true_peak": None if measured["true_peak"] is None else round(measured["true_peak"], 1),
            "lra": measured.get("lra"),
            "_path": stems[key],
        }


# ---------------------------------------------------------------- jobs


def update_job(job_id: str, **fields) -> None:
    with JOBS_LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(fields)
            JOBS[job_id]["updated_at"] = time.time()


def job_public(job: dict) -> dict:
    return {k: v for k, v in job.items() if k not in ("updated_at", "log_tail")}


# ---------------------------------------------------------------- separator


def separator_ready() -> bool:
    if not shutil.which("podman"):
        return False
    try:
        proc = subprocess.run(
            ["podman", "image", "exists", SEPARATOR_IMAGE],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=20,
        )
        return proc.returncode == 0
    except Exception:
        return False


def separator_missing_message() -> str:
    if not shutil.which("podman"):
        return (
            "No se encontró Podman, necesario para correr el separador de pistas. "
            "Instalá Podman y luego ejecutá separator/build.sh."
        )
    build = SEPARATOR_DIR / "build.sh"
    return (
        "Todavía no está construida la imagen del separador de pistas. "
        f"Ejecutá una vez: bash \"{build}\""
    )


def separate_worker(job_id: str, session: dict) -> None:
    try:
        update_job(job_id, stage="Revisando si ya hay pistas separadas", percent=2.0)
        cached = cached_stems(session["cache_key"])
        if cached:
            session["stems"] = cached
            update_job(job_id, stage="Midiendo volumen de las pistas", percent=92.0)
            measure_stems(session)
            update_job(
                job_id,
                status="done",
                percent=100.0,
                stage="Listo",
                stems=[public_stem(session, key) for key in STEM_KEYS],
            )
            return

        if not separator_ready():
            raise RuntimeError(separator_missing_message())

        update_job(job_id, stage="Preparando la separación", percent=5.0)
        work_dir = Path(session["source_dir"]) / "sep"
        if work_dir.exists():
            shutil.rmtree(work_dir, ignore_errors=True)
        work_dir.mkdir(parents=True, exist_ok=True)
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        work_input = work_dir / "mezcla.wav"
        audio_wav = Path(session["audio_path"])
        if not audio_wav.is_file():
            update_job(job_id, stage="Extrayendo el audio", percent=6.0)
            extract_wav(Path(session["source_path"]), audio_wav)
        # Demucs decodes WAV directly; copy the 44.1 kHz stereo WAV as its input.
        shutil.copyfile(audio_wav, work_input)

        # Rootless Podman maps container root to the host user, so files written
        # into the bind mounts stay owned by the user running this app.
        cmd = [
            "podman",
            "run",
            "--rm",
            "-e",
            "HOME=/tmp",
            "-e",
            "TORCH_HOME=/models",
            "-e",
            "PYTHONUNBUFFERED=1",
            "-v",
            f"{work_dir}:/work:z",
            "-v",
            f"{MODELS_DIR}:/models:z",
            SEPARATOR_IMAGE,
            "python",
            "-u",
            "-m",
            "demucs",
            "-n",
            SEPARATOR_MODEL,
            "-d",
            "cpu",
            "--out",
            "/work/out",
            "/work/mezcla.wav",
        ]
        update_job(job_id, stage="Separando en batería, bajo, guitarras y voces (puede tardar unos minutos)", percent=8.0)

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
        )
        assert proc.stdout is not None
        buf = ""
        log_tail: list[str] = []
        last_percent = 8.0
        dec = __import__("codecs").getincrementaldecoder("utf-8")(errors="replace")
        while True:
            chunk = proc.stdout.read(1024)
            if not chunk:
                break
            buf += dec.decode(chunk)
            parts = re.split(r"[\r\n]+", buf)
            buf = parts.pop()
            for part in parts:
                line = part.strip()
                if not line:
                    continue
                log_tail.append(line[:300])
                if len(log_tail) > 25:
                    log_tail.pop(0)
                m = re.search(r"(\d{1,3})%", line)
                if m:
                    try:
                        pct = int(m.group(1))
                    except ValueError:
                        continue
                    new_percent = 8.0 + max(0, min(100, pct)) * 0.82
                    if new_percent > last_percent + 0.4:
                        last_percent = new_percent
                        update_job(job_id, percent=round(last_percent, 1))
        return_code = proc.wait()
        if return_code != 0:
            tail = " | ".join(log_tail[-5:])
            raise RuntimeError(
                "El separador falló. "
                + ("Detalle: " + tail[:500] if tail else f"Código de salida {return_code}.")
            )

        out_root = work_dir / "out" / SEPARATOR_MODEL / "mezcla"
        found: dict[str, Path] = {}
        for key in STEM_KEYS:
            candidate = out_root / f"{key}.wav"
            if not candidate.is_file():
                # Demucs names the folder after the input file; search as a fallback.
                matches = list((work_dir / "out").rglob(f"{key}.wav"))
                if matches:
                    candidate = matches[0]
            if not candidate.is_file() or candidate.stat().st_size < 1000:
                raise RuntimeError(f"El separador no generó la pista {key}.")
            found[key] = candidate

        cache_dir = STEMS_DIR / session["cache_key"]
        if cache_dir.exists():
            shutil.rmtree(cache_dir, ignore_errors=True)
        cache_dir.mkdir(parents=True, exist_ok=True)
        new_stems: dict[str, str] = {}
        for key in STEM_KEYS:
            dest = cache_dir / f"{key}.wav"
            shutil.move(str(found[key]), str(dest))
            new_stems[key] = str(dest)
        session["stems"] = new_stems

        update_job(job_id, stage="Midiendo volumen de las pistas", percent=92.0)
        measure_stems(session)
        shutil.rmtree(work_dir, ignore_errors=True)
        update_job(
            job_id,
            status="done",
            percent=100.0,
            stage="Listo",
            stems=[public_stem(session, key) for key in STEM_KEYS],
        )
    except Exception as exc:
        update_job(job_id, status="error", error=str(exc), stage="Error")
    finally:
        work_dir = Path(session["source_dir"]) / "sep"
        if work_dir.exists():
            shutil.rmtree(work_dir, ignore_errors=True)


# ---------------------------------------------------------------- peaks


def compute_peaks(path: str, bins: int = 600) -> list[float]:
    rate = 2000
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        path,
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(rate),
        "-f",
        "s16le",
        "-",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600)
    if proc.returncode != 0:
        raise RuntimeError("No se pudo analizar la forma de onda.")
    samples = array.array("h")
    samples.frombytes(proc.stdout[: len(proc.stdout) - (len(proc.stdout) % 2)])
    if sys.byteorder == "big":
        samples.byteswap()
    if not samples:
        return [0.0] * bins
    per = max(1, math.ceil(len(samples) / bins))
    rms_values: list[float] = []
    for i in range(bins):
        chunk = samples[i * per : (i + 1) * per]
        if not chunk:
            rms_values.append(0.0)
            continue
        acc = 0
        for v in chunk:
            acc += v * v
        rms_values.append(math.sqrt(acc / len(chunk)))
    peak = max(rms_values) or 1.0
    return [round(min(1.0, v / peak), 3) for v in rms_values]


def session_peaks(session: dict, bins: int) -> dict:
    bins = max(40, min(2000, bins))
    key = (session["cache_key"], bins)
    with CACHE_LOCK:
        cached = PEAKS_CACHE.get(key)
    if cached is not None:
        return cached
    stems = session.get("stems") or {}
    if len(stems) < len(STEM_KEYS):
        raise ValueError("Las pistas todavía no están separadas.")
    result = {
        "bins": bins,
        "duration": session["duration"],
        "stems": {k: compute_peaks(stems[k], bins) for k in STEM_KEYS},
    }
    with CACHE_LOCK:
        PEAKS_CACHE[key] = result
    return result


# ---------------------------------------------------------------- mixing / export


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


def visible_gains(gains: dict, muted: dict, solo: dict) -> dict[str, float | None]:
    """Return per-stem gain in dB, or None for stems that are not audible."""
    any_solo = any(bool(solo.get(k)) for k in STEM_KEYS)
    result: dict[str, float | None] = {}
    for key in STEM_KEYS:
        if muted.get(key):
            result[key] = None
            continue
        if any_solo and not solo.get(key):
            result[key] = None
            continue
        try:
            g = float(gains.get(key, 0.0))
        except (TypeError, ValueError):
            g = 0.0
        result[key] = max(-60.0, min(12.0, g))
    return result


# ---------------------------------------------------------------- effects


def _num(value, lo: float, hi: float, default: float) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(v):
        return default
    return max(lo, min(hi, v))


def normalize_eq(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}

    def band(name: str, flo: float, fhi: float, fdef: float, q_lo=None, q_hi=None, q_def=None):
        src = raw.get(name)
        src = src if isinstance(src, dict) else {}
        out = {
            "freq": _num(src.get("freq"), flo, fhi, fdef),
            "gain": _num(src.get("gain"), -15.0, 15.0, 0.0),
        }
        if q_lo is not None:
            out["q"] = _num(src.get("q"), q_lo, q_hi, q_def)
        return out

    return {
        "enabled": bool(raw.get("enabled", False)),
        "hp": _num(raw.get("hp"), 20.0, 400.0, 20.0),
        "low": band("low", 30.0, 400.0, 100.0),
        "mid1": band("mid1", 150.0, 2000.0, 500.0, 0.4, 4.0, 1.0),
        "mid2": band("mid2", 800.0, 8000.0, 2500.0, 0.4, 4.0, 1.0),
        "high": band("high", 3000.0, 16000.0, 8000.0),
    }


def normalize_comp(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    return {
        "enabled": bool(raw.get("enabled", False)),
        "threshold": _num(raw.get("threshold"), -60.0, 0.0, -18.0),
        "ratio": _num(raw.get("ratio"), 1.0, 20.0, 3.0),
        "attack": _num(raw.get("attack"), 0.1, 100.0, 10.0),
        "release": _num(raw.get("release"), 20.0, 1000.0, 120.0),
        "knee": _num(raw.get("knee"), 1.0, 8.0, 6.0),
        "makeup": _num(raw.get("makeup"), 0.0, 24.0, 0.0),
    }


def normalize_delay(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    return {
        "enabled": bool(raw.get("enabled", False)),
        "time": _num(raw.get("time"), 60.0, 1000.0, 320.0),
        "feedback": _num(raw.get("feedback"), 0.0, 0.8, 0.35),
        "mix": _num(raw.get("mix"), 0.0, 1.0, 0.25),
        "pingpong": bool(raw.get("pingpong", True)),
    }


def normalize_reverb(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    return {
        "enabled": bool(raw.get("enabled", False)),
        "size": _num(raw.get("size"), 0.2, 5.0, 1.8),
        "predelay": _num(raw.get("predelay"), 0.0, 120.0, 20.0),
        "damping": _num(raw.get("damping"), 0.0, 1.0, 0.5),
        "mix": _num(raw.get("mix"), 0.0, 1.0, 0.22),
        "width": _num(raw.get("width"), 0.0, 1.0, 1.0),
    }


def normalize_effects(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    stems_raw = raw.get("stems") if isinstance(raw.get("stems"), dict) else {}
    master_raw = raw.get("master") if isinstance(raw.get("master"), dict) else {}
    stems: dict[str, dict] = {}
    for key in STEM_KEYS:
        src = stems_raw.get(key)
        src = src if isinstance(src, dict) else {}
        stems[key] = {
            "eq": normalize_eq(src.get("eq")),
            "comp": normalize_comp(src.get("comp")),
            "delay": normalize_delay(src.get("delay")),
            "reverb": normalize_reverb(src.get("reverb")),
        }
    master = {
        "eq": normalize_eq(master_raw.get("eq")),
        "comp": normalize_comp(master_raw.get("comp")),
        "gain": _num(master_raw.get("gain"), -12.0, 12.0, 0.0),
    }
    return {"stems": stems, "master": master}


IR_SR = 44100


def write_wav_pcm16(path: Path, channels: list[list[float]], sr: int = IR_SR) -> None:
    import struct
    import wave

    n = len(channels[0])
    with wave.open(str(path), "wb") as w:
        w.setnchannels(len(channels))
        w.setsampwidth(2)
        w.setframerate(sr)
        buf = bytearray()
        if len(channels) == 1:
            c0 = channels[0]
            for i in range(n):
                v = max(-32767, min(32767, int(round(c0[i] * 32767))))
                buf += struct.pack("<h", v)
        else:
            c0, c1 = channels[0], channels[1]
            for i in range(n):
                v0 = max(-32767, min(32767, int(round(c0[i] * 32767))))
                v1 = max(-32767, min(32767, int(round(c1[i] * 32767))))
                buf += struct.pack("<hh", v0, v1)
        w.writeframes(bytes(buf))


def build_reverb_ir(params: dict, sr: int = IR_SR) -> list[list[float]]:
    """Deterministic decaying noise impulse response, unit energy across channels.

    Mirrors buildReverbBuffer() in static/app.js so live preview and export share
    the same reverb.
    """
    size = _num(params.get("size"), 0.2, 5.0, 1.8)
    predelay = _num(params.get("predelay"), 0.0, 120.0, 20.0)
    damping = _num(params.get("damping"), 0.0, 1.0, 0.5)
    width = _num(params.get("width"), 0.0, 1.0, 1.0)
    pre = int(round(predelay / 1000.0 * sr))
    n = max(1, int(round(size * sr)))
    cutoff = 12000.0 * (1500.0 / 12000.0) ** damping
    alpha = 1.0 - math.exp(-2.0 * math.pi * cutoff / sr)
    state = 0x9E3779B9

    def rand() -> float:
        nonlocal state
        state = (1664525 * state + 1013904223) & 0xFFFFFFFF
        return state / 2147483648.0 - 1.0

    total = pre + n
    left = [0.0] * total
    right = [0.0] * total
    lp_l = 0.0
    lp_r = 0.0
    energy = 0.0
    decay = 6.907755278982137 / n
    for i in range(n):
        a = rand()
        b = rand()
        mid = 0.5 * (a + b)
        side = 0.5 * (a - b)
        xl = mid + width * side
        xr = mid - width * side
        lp_l += alpha * (xl - lp_l)
        lp_r += alpha * (xr - lp_r)
        env = math.exp(-decay * i)
        vl = lp_l * env
        vr = lp_r * env
        left[pre + i] = vl
        right[pre + i] = vr
        energy += vl * vl + vr * vr
    norm = 1.0 / math.sqrt(energy) if energy > 1e-12 else 0.0
    return [[v * norm for v in left], [v * norm for v in right]]


def build_delay_ir(params: dict, sr: int = IR_SR) -> list[list[float]]:
    """Echo train impulse response (stereo ping-pong or dual-mono)."""
    time = _num(params.get("time"), 60.0, 1000.0, 320.0)
    feedback = _num(params.get("feedback"), 0.0, 0.8, 0.35)
    d = max(1, int(round(time / 1000.0 * sr)))
    taps: list[tuple[int, float]] = []
    amp = 1.0
    while len(taps) < 24:
        taps.append(((len(taps) + 1) * d, amp))
        amp *= feedback
        if amp < 0.002 or feedback <= 0.0:
            break
    length = taps[-1][0] + 1
    if params.get("pingpong"):
        left = [0.0] * length
        right = [0.0] * length
        for idx, (t, a) in enumerate(taps):
            if idx % 2 == 0:
                left[t] = a
            else:
                right[t] = a
        return [left, right]
    mono = [0.0] * length
    for t, a in taps:
        mono[t] = a
    return [mono]


def chromium_auto_makeup_db(threshold_db: float, knee_db: float, ratio: float) -> float:
    """Makeup gain Web Audio's DynamicsCompressorNode applies automatically.

    Mirrors Chromium's DynamicsCompressor (linear_post_gain = (1 / Saturate(1, k)) ** 0.6)
    so the FFmpeg export starts from the same level as the live preview.
    """

    def lin(db: float) -> float:
        return 10.0 ** (db / 20.0)

    def to_db(x: float) -> float:
        return 20.0 * math.log10(max(x, 1e-12))

    lt = lin(threshold_db)

    def knee_curve(x: float, k: float) -> float:
        if x < lt:
            return x
        return lt + (1.0 - math.exp(-k * (x - lt))) / k

    db_x = threshold_db + knee_db
    x = lin(db_x)
    x2 = 1.0
    db_x2 = 0.0
    if not (x < lt):
        x2 = x * 1.001
        db_x2 = to_db(x2)
    min_k, max_k, k = 0.1, 10000.0, 5.0
    slope = 1.0
    for _ in range(15):
        if not (x < lt):
            slope = (to_db(knee_curve(x2, k)) - to_db(knee_curve(x, k))) / (db_x2 - db_x)
        if slope < 1.0 / ratio:
            max_k = k
        else:
            min_k = k
        k = math.sqrt(min_k * max_k)
    kt = lin(threshold_db + knee_db)
    db_yk = to_db(knee_curve(kt, k))
    if 1.0 < kt:
        sat = knee_curve(1.0, k)
    else:
        sat = lin(db_yk + (1.0 / ratio) * (0.0 - (threshold_db + knee_db)))
    return to_db((1.0 / sat) ** 0.6)


class FilterGraph:
    """Builds the FFmpeg filter_complex that mirrors the live Web Audio graph."""

    def __init__(self, chain: list[tuple[str, float]], effects: dict, stems: dict[str, str],
                 tmp_dir: Path, duration: float):
        self.chain = chain
        self.effects = effects
        self.stems = stems
        self.tmp_dir = tmp_dir
        self.duration = duration
        self.parts: list[str] = []
        self.extra_inputs: list[str] = []
        self.counter = 0
        self.ir_counter = 0
        self.stem_count = len(chain)
        self.tag = uuid.uuid4().hex[:8]

    def label(self, prefix: str) -> str:
        self.counter += 1
        return f"{prefix}{self.counter}"

    def add_ir(self, channels: list[list[float]]) -> int:
        self.ir_counter += 1
        path = self.tmp_dir / f"ir-{self.tag}-{self.ir_counter}.wav"
        write_wav_pcm16(path, channels)
        self.extra_inputs.append(str(path))
        return self.stem_count + len(self.extra_inputs) - 1

    def ffmpeg_input_args(self) -> list[str]:
        args: list[str] = []
        for key, _gain in self.chain:
            args += ["-i", self.stems[key]]
        for path in self.extra_inputs:
            args += ["-i", path]
        return args

    def _eq_chain(self, cur: str, eq: dict, out: str) -> None:
        filters = [
            f"highpass=f={eq['hp']:.2f}",
            f"lowshelf=f={eq['low']['freq']:.2f}:t=q:w=0.707:g={eq['low']['gain']:.2f}",
            f"equalizer=f={eq['mid1']['freq']:.2f}:t=q:w={eq['mid1']['q']:.3f}:g={eq['mid1']['gain']:.2f}",
            f"equalizer=f={eq['mid2']['freq']:.2f}:t=q:w={eq['mid2']['q']:.3f}:g={eq['mid2']['gain']:.2f}",
            f"highshelf=f={eq['high']['freq']:.2f}:t=q:w=0.707:g={eq['high']['gain']:.2f}",
        ]
        self.parts.append(f"[{cur}]{','.join(filters)}[{out}]")

    def _comp_chain(self, cur: str, comp: dict, out: str) -> None:
        thr = max(0.000976563, min(1.0, 10.0 ** (comp["threshold"] / 20.0)))
        auto_db = chromium_auto_makeup_db(comp["threshold"], comp["knee"], comp["ratio"])
        total_makeup = auto_db + comp["makeup"]
        filters = (
            f"acompressor=threshold={thr:.6f}:ratio={comp['ratio']:.3f}"
            f":attack={comp['attack']:.3f}:release={comp['release']:.3f}"
            f":knee={comp['knee']:.3f}:makeup=1:detection=peak:link=average"
        )
        if abs(total_makeup) > 0.001:
            filters += f",volume={total_makeup:.3f}dB"
        self.parts.append(f"[{cur}]{filters}[{out}]")

    def _delay_block(self, cur: str, delay: dict, out: str) -> None:
        dry_in = self.label("dld")
        wet_in = self.label("dlw")
        self.parts.append(f"[{cur}]asplit=2[{dry_in}][{wet_in}]")
        dry_mix = self.label("dldm")
        self.parts.append(f"[{dry_in}]volume={1.0 - delay['mix']:.4f}[{dry_mix}]")
        ir_stream = self.add_ir(build_delay_ir(delay))
        pingpong = delay["pingpong"]
        if pingpong:
            mono_in = self.label("dlm")
            self.parts.append(
                f"[{wet_in}]pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1[{mono_in}]"
            )
            afir_in = mono_in
            irfmt = ""
        else:
            afir_in = wet_in
            irfmt = ":irfmt=mono"
        conv = self.label("dlc")
        self.parts.append(
            f"[{afir_in}][{ir_stream}:a:0]afir=irnorm=-1{irfmt}:maxir=60[{conv}]"
        )
        wet_mix = self.label("dlwm")
        self.parts.append(f"[{conv}]volume={delay['mix']:.4f}[{wet_mix}]")
        self.parts.append(
            f"[{dry_mix}][{wet_mix}]amix=inputs=2:normalize=0:duration=longest[{out}]"
        )

    def _reverb_block(self, cur: str, rev: dict, out: str) -> None:
        dry_in = self.label("rvd")
        wet_in = self.label("rvw")
        self.parts.append(f"[{cur}]asplit=2[{dry_in}][{wet_in}]")
        dry_mix = self.label("rvdm")
        self.parts.append(f"[{dry_in}]volume={1.0 - rev['mix']:.4f}[{dry_mix}]")
        ir_stream = self.add_ir(build_reverb_ir(rev))
        conv = self.label("rvc")
        self.parts.append(
            f"[{wet_in}][{ir_stream}:a:0]afir=irnorm=-1:maxir=60[{conv}]"
        )
        wet_mix = self.label("rvwm")
        self.parts.append(f"[{conv}]volume={rev['mix']:.4f}[{wet_mix}]")
        self.parts.append(
            f"[{dry_mix}][{wet_mix}]amix=inputs=2:normalize=0:duration=longest[{out}]"
        )

    def _build_stem(self, idx: int, key: str, gain_db: float) -> str:
        fx = self.effects["stems"][key]
        cur = self.label("st")
        self.parts.append(
            f"[{idx}:a:0]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[{cur}]"
        )
        if fx["eq"]["enabled"]:
            nxt = self.label("eq")
            self._eq_chain(cur, fx["eq"], nxt)
            cur = nxt
        if fx["comp"]["enabled"]:
            nxt = self.label("cp")
            self._comp_chain(cur, fx["comp"], nxt)
            cur = nxt
        if fx["delay"]["enabled"]:
            nxt = self.label("dl")
            self._delay_block(cur, fx["delay"], nxt)
            cur = nxt
        if fx["reverb"]["enabled"]:
            nxt = self.label("rv")
            self._reverb_block(cur, fx["reverb"], nxt)
            cur = nxt
        out = self.label("sf")
        self.parts.append(f"[{cur}]volume={gain_db:.2f}dB[{out}]")
        return out

    def build(self, *, measure: bool = False, normalize_gain_db: float = 0.0) -> str:
        labels = [self._build_stem(i, key, gain) for i, (key, gain) in enumerate(self.chain)]
        if len(labels) == 1:
            self.parts.append(f"[{labels[0]}]anull[mix]")
        else:
            streams = "".join(f"[{lbl}]" for lbl in labels)
            self.parts.append(
                f"{streams}amix=inputs={len(labels)}:normalize=0:duration=longest[mix]"
            )
        cur = "mix"
        master = self.effects["master"]
        if master["eq"]["enabled"]:
            nxt = self.label("meq")
            self._eq_chain(cur, master["eq"], nxt)
            cur = nxt
        if master["comp"]["enabled"]:
            nxt = self.label("mcp")
            self._comp_chain(cur, master["comp"], nxt)
            cur = nxt
        if abs(master["gain"]) > 0.001:
            nxt = self.label("mg")
            self.parts.append(f"[{cur}]volume={master['gain']:.2f}dB[{nxt}]")
            cur = nxt
        if self.duration > 0:
            nxt = self.label("trim")
            self.parts.append(f"[{cur}]atrim=0:{self.duration:.3f}[{nxt}]")
            cur = nxt
        if measure:
            self.parts.append(
                f"[{cur}]loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json[out]"
            )
        else:
            filters = []
            if abs(normalize_gain_db) > 0.001:
                filters.append(f"volume={normalize_gain_db:.2f}dB")
            filters.append("alimiter=limit=0.891:attack=5:release=50:level=disabled")
            self.parts.append(f"[{cur}]{','.join(filters)}[out]")
        return ";".join(self.parts)


def run_ffmpeg_progress(cmd: list[str], total_duration: float, on_progress) -> None:
    import tempfile

    with tempfile.TemporaryFile("w+b") as err_file:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=err_file, text=True, bufsize=1)
        assert proc.stdout is not None
        for line in proc.stdout:
            line = line.strip()
            if line.startswith("out_time=") or line.startswith("out_time_us="):
                raw = line.split("=", 1)[1]
                if line.startswith("out_time_us="):
                    try:
                        t = float(raw) / 1_000_000.0
                    except ValueError:
                        continue
                else:
                    t = parse_ffmpeg_time(raw)
                if t is not None:
                    on_progress(max(0.0, min(total_duration, t)))
        code = proc.wait()
        if code != 0:
            err_file.seek(0)
            err = err_file.read().decode("utf-8", errors="replace").strip()
            last = err.splitlines()[-1] if err else f"código {code}"
            raise RuntimeError(f"FFmpeg falló: {last}")


def export_worker(job_id: str, session: dict, request: dict, out_dir: Path) -> None:
    import tempfile

    tmp_dir: Path | None = None
    try:
        stems = session.get("stems") or {}
        if len(stems) < len(STEM_KEYS):
            raise RuntimeError("Las pistas todavía no están separadas.")
        gains = request.get("gains") or {}
        muted = request.get("muted") or {}
        solo = request.get("solo") or {}
        formats = [f for f in (request.get("formats") or []) if f in ("wav", "mp3", "mp4")]
        if "mp4" in formats and not session.get("has_video"):
            formats = [f for f in formats if f != "mp4"]
        if not formats:
            raise ValueError("Elegí al menos un formato para exportar.")
        normalize = bool(request.get("normalize", True))
        try:
            target = float(request.get("target", -14))
        except (TypeError, ValueError):
            target = -14.0
        target = max(-30.0, min(-5.0, target))

        visible = visible_gains(gains, muted, solo)
        chain = [(k, g) for k, g in visible.items() if g is not None and k in stems]
        if not chain:
            raise RuntimeError("No hay ninguna pista audible para mezclar.")

        out_dir.mkdir(parents=True, exist_ok=True)
        probe = out_dir / f".mezcla-test-{uuid.uuid4().hex[:6]}"
        probe.write_bytes(b"ok")
        probe.unlink()

        effects = normalize_effects(request.get("effects"))
        base = safe_filename(Path(session["name"]).stem, "mezcla")
        out_base = f"{base} - mezcla"
        duration = float(session["duration"])
        outputs: list[dict] = []

        tmp_dir = Path(tempfile.mkdtemp(prefix="mezcla-", dir=str(SESSIONS_DIR) if SESSIONS_DIR.exists() else None))
        mix_wav = tmp_dir / "mix.wav"

        update_job(job_id, stage="Midiendo la mezcla", percent=4.0)
        lufs_before = None
        master_gain = 0.0
        if normalize:
            measure_graph = FilterGraph(chain, effects, stems, tmp_dir, duration)
            measure_filter = measure_graph.build(measure=True)
            cmd = [
                "ffmpeg", "-hide_banner", "-nostats",
                *measure_graph.ffmpeg_input_args(),
                "-filter_complex", measure_filter, "-map", "[out]", "-f", "null", "-",
            ]
            proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=1800)
            parsed = parse_loudnorm(proc.stderr)
            if parsed is not None and parsed.get("lufs") is not None:
                lufs_before = round(parsed["lufs"], 1)
                master_gain = max(-12.0, min(24.0, target - parsed["lufs"]))

        render_graph = FilterGraph(chain, effects, stems, tmp_dir, duration)
        render_filter = render_graph.build(normalize_gain_db=master_gain if normalize else 0.0)
        update_job(job_id, stage="Renderizando la mezcla", percent=15.0)
        render_cmd = [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            *render_graph.ffmpeg_input_args(),
            "-filter_complex",
            render_filter,
            "-map",
            "[out]",
            "-c:a",
            "pcm_s24le",
            "-ar",
            "44100",
            "-ac",
            "2",
            "-progress",
            "pipe:1",
            "-nostats",
            str(mix_wav),
        ]

        def on_render(elapsed: float) -> None:
            pct = 15.0 + (elapsed / max(0.1, duration)) * 55.0
            update_job(job_id, percent=round(min(70.0, pct), 1))

        run_ffmpeg_progress(render_cmd, duration, on_render)
        if not mix_wav.is_file() or mix_wav.stat().st_size < 1000:
            raise RuntimeError("No se pudo generar la mezcla.")

        step = 30.0 / max(1, len(formats))
        for idx, fmt in enumerate(formats):
            update_job(job_id, stage=f"Generando {fmt.upper()}", percent=round(70.0 + idx * step, 1))
            if fmt == "wav":
                dest = out_dir / f"{out_base}.wav"
                shutil.copyfile(mix_wav, dest)
            elif fmt == "mp3":
                dest = out_dir / f"{out_base}.mp3"
                cmd = [
                    "ffmpeg",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-i",
                    str(mix_wav),
                    "-c:a",
                    "libmp3lame",
                    "-b:a",
                    "320k",
                    "-ar",
                    "44100",
                    "-ac",
                    "2",
                    str(dest),
                ]
                proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=1800)
                if proc.returncode != 0:
                    raise RuntimeError("No se pudo generar el MP3.")
            elif fmt == "mp4":
                dest = out_dir / f"{out_base}.mp4"
                cmd = [
                    "ffmpeg",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-i",
                    session["source_path"],
                    "-i",
                    str(mix_wav),
                    "-map",
                    "0:v:0",
                    "-map",
                    "1:a:0",
                    "-c:v",
                    "copy",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                    "-ar",
                    "48000",
                    "-ac",
                    "2",
                    "-shortest",
                    "-movflags",
                    "+faststart",
                    str(dest),
                ]
                proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=3600)
                if proc.returncode != 0:
                    last = (proc.stderr or "").strip().splitlines()[-1:]
                    raise RuntimeError(
                        "No se pudo generar el MP4" + (f": {last[0]}" if last else ".")
                    )
            else:
                continue
            outputs.append(
                {
                    "format": fmt,
                    "file": dest.name,
                    "path": str(dest),
                    "size_bytes": dest.stat().st_size,
                }
            )

        update_job(
            job_id,
            status="done",
            percent=100.0,
            stage="Listo",
            outputs=outputs,
            output_dir=str(out_dir),
            master_gain_db=round(master_gain, 2),
            mix_lufs_before=lufs_before,
            target=target if normalize else None,
        )
    except Exception as exc:
        update_job(job_id, status="error", error=str(exc), stage="Error")
    finally:
        if tmp_dir is not None and tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)


# ---------------------------------------------------------------- public shapes


def public_stem(session: dict, key: str) -> dict:
    stems = session.get("stems") or {}
    loud = (session.get("stem_loudness") or {}).get(key) or {}
    ready = key in stems
    return {
        "key": key,
        "label": STEM_LABELS[key],
        "ready": ready,
        "lufs": loud.get("lufs") if ready else None,
        "true_peak": loud.get("true_peak") if ready else None,
        "url": f"/api/session/{session['id']}/audio/{key}" if ready else None,
    }


def public_session(session: dict) -> dict:
    stems = [public_stem(session, key) for key in STEM_KEYS]
    return {
        "id": session["id"],
        "name": session["name"],
        "duration": session["duration"],
        "size_bytes": session["size_bytes"],
        "has_video": session["has_video"],
        "has_audio": True,
        "video_width": session["video_width"],
        "video_height": session["video_height"],
        "fps": session["fps"],
        "video_codec": session["video_codec"],
        "audio_codec": session["audio_codec"],
        "audio_channels": session["audio_channels"],
        "audio_sample_rate": session["audio_sample_rate"],
        "default_output_dir": session["default_output_dir"],
        "stems_ready": all(s["ready"] for s in stems),
        "stems": stems,
        "separator_ready": separator_ready(),
    }


# ---------------------------------------------------------------- HTTP handler


class Handler(BaseHTTPRequestHandler):
    server_version = "MezclaEnsayo/1.0"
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

    def serve_media_stream(self, path: Path) -> None:
        if not path.is_file():
            self.send_error(404)
            return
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
        ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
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

    # ---------- GET

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        try:
            if path in ("/", "/index.html"):
                self.serve_static(STATIC_DIR / "index.html")
                return
            if path.startswith("/static/"):
                rel = unquote(path[len("/static/") :])
                self.serve_static(STATIC_DIR / rel)
                return
            if path == "/api/status":
                self.send_json(
                    {
                        "app": "MezclaEnsayo",
                        "separator_ready": separator_ready(),
                        "separator_name": SEPARATOR_NAME,
                        "message": "" if separator_ready() else separator_missing_message(),
                    }
                )
                return
            m = re.match(r"^/api/session/([a-f0-9]+)$", path)
            if m:
                session = get_session(m.group(1))
                if not session:
                    self.send_error_json("Sesión no encontrada.", 404)
                    return
                self.send_json({"session": public_session(session)})
                return
            m = re.match(r"^/api/session/([a-f0-9]+)/audio/(drums|bass|other|vocals)$", path)
            if m:
                session = get_session(m.group(1))
                if not session:
                    self.send_error_json("Sesión no encontrada.", 404)
                    return
                stem_path = (session.get("stems") or {}).get(m.group(2))
                if not stem_path or not Path(stem_path).is_file():
                    self.send_error_json("Esa pista todavía no está separada.", 404)
                    return
                self.serve_media_stream(Path(stem_path))
                return
            m = re.match(r"^/api/session/([a-f0-9]+)/peaks$", path)
            if m:
                session = get_session(m.group(1))
                if not session:
                    self.send_error_json("Sesión no encontrada.", 404)
                    return
                try:
                    bins = int((qs.get("bins") or ["600"])[0])
                except ValueError:
                    bins = 600
                try:
                    result = session_peaks(session, bins)
                except ValueError as exc:
                    self.send_error_json(str(exc), 409)
                    return
                self.send_json(result)
                return
            m = re.match(r"^/api/jobs/([a-f0-9]+)$", path)
            if m:
                with JOBS_LOCK:
                    job = JOBS.get(m.group(1))
                    job = job_public(job) if job else None
                if not job:
                    self.send_error_json("Trabajo no encontrado.", 404)
                    return
                self.send_json(job)
                return
            self.send_error(404)
        except Exception as exc:
            self.send_error_json(str(exc), 500)

    # ---------- POST

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path == "/api/pick-source":
                self.handle_pick_source()
                return
            if path == "/api/choose-folder":
                self.handle_choose_folder()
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
            m = re.match(r"^/api/session/([a-f0-9]+)/separate$", path)
            if m:
                self.handle_separate(m.group(1))
                return
            self.send_error(404)
        except ValueError as exc:
            self.send_error_json(str(exc), 400)
        except Exception as exc:
            self.send_error_json(str(exc), 500)

    # ---------- handlers

    def handle_pick_source(self) -> None:
        start_dir = MUSIC_DIR
        filters = "Audio y video (*.mp4 *.mkv *.mov *.m4v *.webm *.avi *.wav *.flac *.mp3 *.m4a *.ogg *.opus)"
        if shutil.which("kdialog"):
            chosen = run_native_dialog(
                [
                    "kdialog",
                    "--title",
                    "Elegí el audio o video para mezclar",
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
                    "--title=Elegí el audio o video para mezclar",
                    f"--filename={start_dir}/",
                    "--file-filter=Audio y video | *.mp4 *.mkv *.mov *.m4v *.webm *.avi *.wav *.flac *.mp3 *.m4a *.ogg *.opus",
                ]
            )
        else:
            raise RuntimeError("No se encontró un selector de archivos del sistema. Arrastrá el archivo a la ventana.")
        if not chosen:
            self.send_json({"cancelled": True})
            return
        session = register_session(Path(chosen))
        self.send_json({"session": public_session(session)})

    def handle_choose_folder(self) -> None:
        body = self.read_json_body()
        start_dir = Path(body.get("start") or MUSIC_DIR).expanduser()
        if not start_dir.exists():
            start_dir = MUSIC_DIR
        if shutil.which("kdialog"):
            chosen = run_native_dialog(
                ["kdialog", "--title", "Elegí la carpeta para guardar la mezcla", "--getexistingdirectory", str(start_dir)]
            )
        elif shutil.which("zenity"):
            chosen = run_native_dialog(
                [
                    "zenity",
                    "--file-selection",
                    "--directory",
                    "--title=Elegí la carpeta para guardar la mezcla",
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
        raw_name = unquote(self.headers.get("X-Filename", "audio.wav"))
        filename = safe_filename(Path(raw_name).name, "audio.wav")
        if "." not in filename:
            filename += ".wav"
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
            session = register_session(target, display_name=filename)
        except Exception:
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            raise
        self.send_json({"session": public_session(session)})

    def handle_open_path(self) -> None:
        body = self.read_json_body()
        raw_path = str(body.get("path") or "").strip()
        if not raw_path:
            raise ValueError("Falta la ruta del archivo.")
        session = register_session(Path(raw_path))
        self.send_json({"session": public_session(session)})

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

    def handle_separate(self, sid: str) -> None:
        session = get_session(sid)
        if not session:
            self.send_error_json("Sesión no encontrada.", 404)
            return
        cached = cached_stems(session["cache_key"])
        if cached:
            session["stems"] = cached
            measure_stems(session)
            self.send_json({"ready": True, "session": public_session(session)})
            return
        if not separator_ready():
            self.send_error_json(separator_missing_message(), 503)
            return
        job_id = uuid.uuid4().hex[:12]
        job = {
            "id": job_id,
            "kind": "separate",
            "status": "running",
            "percent": 0.0,
            "stage": "Preparando la separación",
            "error": None,
            "session_id": sid,
            "started_at": time.time(),
            "updated_at": time.time(),
        }
        with JOBS_LOCK:
            for existing in JOBS.values():
                if (
                    existing.get("kind") == "separate"
                    and existing.get("session_id") == sid
                    and existing.get("status") == "running"
                ):
                    self.send_json({"ready": False, "job_id": existing["id"]})
                    return
            JOBS[job_id] = job
        threading.Thread(target=separate_worker, args=(job_id, session), daemon=True).start()
        self.send_json({"ready": False, "job_id": job_id})

    def handle_export(self) -> None:
        body = self.read_json_body()
        session = get_session(str(body.get("session_id") or ""))
        if not session:
            self.send_error_json("Sesión no encontrada.", 404)
            return
        if len(session.get("stems") or {}) < len(STEM_KEYS):
            raise ValueError("Las pistas todavía no están separadas.")
        gains = body.get("gains") or {}
        muted = body.get("muted") or {}
        solo = body.get("solo") or {}
        visible = visible_gains(gains, muted, solo)
        if not any(v is not None for v in visible.values()):
            raise ValueError("No hay ninguna pista audible: sacá algún mute o solo.")
        formats = body.get("formats") or []
        if not isinstance(formats, list):
            formats = []
        formats = [f for f in formats if f in ("wav", "mp3", "mp4")]
        if "mp4" in formats and not session.get("has_video"):
            formats = [f for f in formats if f != "mp4"]
        if not formats:
            raise ValueError("Elegí al menos un formato para exportar (WAV, MP3 o MP4).")
        body["effects"] = normalize_effects(body.get("effects"))
        out_raw = str(body.get("output_dir") or session["default_output_dir"]).strip()
        out_dir = Path(out_raw).expanduser()
        job_id = uuid.uuid4().hex[:12]
        job = {
            "id": job_id,
            "kind": "export",
            "status": "running",
            "percent": 0.0,
            "stage": "Preparando la mezcla",
            "error": None,
            "outputs": [],
            "output_dir": str(out_dir),
            "session_id": session["id"],
            "started_at": time.time(),
            "updated_at": time.time(),
        }
        with JOBS_LOCK:
            JOBS[job_id] = job
        threading.Thread(target=export_worker, args=(job_id, session, body, out_dir), daemon=True).start()
        self.send_json({"job_id": job_id, "output_dir": str(out_dir)})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    parser = argparse.ArgumentParser(description="MezclaEnsayo")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    # Sessions are in-memory; stale working folders from previous runs can be removed.
    if SESSIONS_DIR.exists():
        shutil.rmtree(SESSIONS_DIR, ignore_errors=True)
    SESSIONS_DIR.mkdir(parents=True, exist_ok=True)
    MODELS_DIR.mkdir(parents=True, exist_ok=True)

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
    print(f"MezclaEnsayo disponible en {url}", flush=True)
    if not separator_ready():
        print("Aviso: falta construir la imagen del separador (bash separator/build.sh).", flush=True)
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nCerrando MezclaEnsayo...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
