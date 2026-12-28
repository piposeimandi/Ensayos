# MezclaEnsayo — contexto para agentes

Documento de traspaso para cualquier agente que retome este proyecto. Resume qué es la app,
cómo está armada, cómo probarla y qué tener en cuenta. Contexto general de la suite (las dos
apps, lanzadores y flujo): `../AGENTS.md`.

## Qué es

Aplicación web **local** (corre en `127.0.0.1:8766`, no sale nada a internet) para:

1. Cargar una canción o video (típicamente lo que exporta CortaEnsayo).
2. Separar el audio en 4 pistas con Demucs (`htdemucs`): batería, bajo, guitarras/otros y voces.
3. Escuchar la mezcla en vivo con sliders de volumen por pista, solo/silencio e
   **Igualar niveles** (empareja todo al LUFS de la pista más suave).
4. Escuchar en vivo con efectos por pista (EQ → compresor → delay → reverb, después el fader)
   y cadena master (EQ → compresor bus → ganancia → limitador −1 dBFS), todo replicado en la exportación.
5. Exportar la mezcla final como WAV 24 bits, MP3 320 kbps y/o MP4 con el video original
   (audio AAC 192 kbps), con normalización opcional a −14/−16/−18 LUFS y limitador.

Es una app aparte de CortaEnsayo (`/home/adrian/Proyectos/Ensayos/cortaensayo`), con el mismo estilo
visual y la misma arquitectura (Python estándar + FFmpeg, frontend HTML/CSS/JS plano).

## Reglas del proyecto

- Sin dependencias de Python ni de Node en el host: solo biblioteca estándar de Python 3 +
  `ffmpeg`/`ffprobe`. La separación con Demucs queda aislada en un contenedor Podman.
- Frontend HTML/CSS/JS plano, sin build. La interfaz y los textos visibles están en español.
- El procesamiento pesado (separación, exportación) corre en hilos de fondo y el frontend
  consulta `/api/jobs/<id>`. Mantener ese patrón.
- No agregar telemetría, cuentas ni red externa (solo la descarga inicial del modelo de
  Demucs a través del contenedor, cacheada en `~/.local/share/mezclaensayo/models`).
- El estado de las sesiones vive en memoria (`SESSIONS`, `JOBS`); las pistas separadas se
  cachean en disco por hash del contenido del archivo.

## Levantar / reinsiciar

```bash
cd /home/adrian/Proyectos/Ensayos/mezclaensayo
./mezclaensayo.sh                # abre navegador; si ya está corriendo solo abre la pestaña
# o sin abrir navegador:
python3 app.py --no-browser --port 8766
```

Reinicio limpio durante desarrollo (evitar `pkill -f app.py` porque puede matar el propio
shell si el patrón aparece en el comando):

```bash
for P in $(ss -ltnp 2>/dev/null | grep ':8766' | grep -oE 'pid=[0-9]+' | cut -d= -f2); do kill "$P"; done
cd /home/adrian/Proyectos/Ensayos/mezclaensayo
nohup python3 app.py --no-browser --port 8766 >/tmp/opencode/mezclaensayo.log 2>&1 & echo $! > /tmp/opencode/mezclaensayo.pid
```

Accesos directos instalados: `~/Escritorio/MezclaEnsayo.desktop` y
`~/.local/share/applications/mezclaensayo.desktop`.

Imagen del separador (ya construida, `localhost/mezclaensayo-demucs:local`):

```bash
bash separator/build.sh
```

`app.py` al arrancar borra `~/.local/share/mezclaensayo/sessions/` (temporales de mezcla) y
busca puerto libre desde `--port` (8766) hacia arriba.

## Efectos y master (arquitectura)

Cada pista puede llevar EQ → compresor → delay → reverb antes de su fader; después de la
mezcla va la cadena master EQ → compresor → ganancia → limitador (−1 dBFS siempre). Vista
previa en Web Audio (nodos biquad/DynamicsCompressorNode/Delay/Convolver) y exportación con
FFmpeg replicando la misma cadena; los parámetros cambian en vivo sin cortar la reproducción.

Modelo de efectos (payload `/api/export` campo `effects`):

```json
{"stems": {"drums": {"eq": {...}, "comp": {...}, "delay": {...}, "reverb": {...}}},
 "master": {"eq": {...}, "comp": {...}, "gain": 0}}
```

- `eq`: `enabled`, `hp` (20–400 Hz; 20 ≈ off), `low {freq 30–400, gain ±15}`,
  `mid1 {freq 150–2000, gain ±15, q 0.4–4}`, `mid2 {freq 800–8000, gain ±15, q 0.4–4}`,
  `high {freq 3000–16000, gain ±15}`. FFmpeg `highpass`/`lowshelf`/`equalizer=t=q`×2/`highshelf`;
  Web Audio biquads del mismo tipo.
- `comp`: `enabled`, `threshold −60..0`, `ratio 1..20`, `attack 0.1–100 ms`,
  `release 20–1000 ms`, `knee 1–8 dB`, `makeup 0–24 dB` extra. FFmpeg `acompressor`
  (`detection=peak:link=average:makeup=1`) + `volume=<auto+extra>dB`; Web Audio
  `DynamicsCompressorNode` + GainNode de makeup. **El navegador aplica makeup automático**
  (`chromium_auto_makeup_db` replica la fórmula de Chromium `(1/Saturate(1,k))^0.6`), así la
  exportación suma `auto + extra` para nivelar con la vista previa.
- `delay`: `enabled`, `time 60–1000 ms`, `feedback 0–0.8`, `mix 0–1`, `pingpong bool`.
  Export: IR de taps con `afir` (`irnorm=-1`, mono ≤24 taps no ping-pong; estéreo alternando L/R
  con entrada mono-sum en ping-pong), seco `volume=(1−mix)` + húmedo `volume=mix` recombinados
  con `amix=inputs=2:normalize=0:duration=longest`.
- `reverb`: `enabled`, `size 0.2–5 s` (cola −60 dB), `predelay 0–120 ms`, `damping 0–1`,
  `mix 0–1`, `width 0–1` (M/S). IR generada determinísticamente (LCG → one-pole lowpass →
  exp decay → unit-energy normalizada) idéntica en JS (`ConvolverNode normalize=false`) y
  Python (WAV PCM16 para `afir` con `irnorm=-1`).
- `master`: `eq`/`comp` igual que pista (bus glue) + `gain ±12 dB` antes del limitador.
  Export: EQ → comp → `volume=<normalize_gain>` → `atrim` (cola cortada al final del tema) →
  `alimiter` (si normalize) → out. La medición LUFS previa (pass `measure=True`) corre la
  misma cadena con `loudnorm=print_format=json` al final.

Gotchas FFmpeg verificadas: `afir` no tiene paso seco (`dry` = pre-ganancia, `wet` = post-ganancia),
usa `irnorm=-1` con IR normalizada a energía unitaria (default normaliza/atenúa), `maxir=60`,
IR mono con `irfmt=mono` aplica a ambos canales; `acompressor` threshold/makeup son lineales
(`10^(dB/20)`), knee 1–8, attack/release ms; `alimiter limit=0.891` = −1 dBFS.

## Archivos

| Archivo | Rol |
| --- | --- |
| `app.py` | Servidor HTTP (`ThreadingHTTPServer`), separación, mezcla, exportación y API |
| `static/index.html` | Estructura de la UI: pantalla de carga, workspace, mesa de mezcla, exportación |
| `static/app.js` | Estado, polling de separación/exportación, reproducción sincronizada con Web Audio, canvas de 4 ondas, faders |
| `static/style.css` | Tema oscuro y estilos |
| `separator/Containerfile` | Imagen Podman: `python:3.12-slim` + ffmpeg + torch/torchaudio CPU 2.5.1 + demucs 4.0.1 |
| `separator/build.sh` | Construye `localhost/mezclaensayo-demucs:local` |
| `mezclaensayo.sh` | Lanzador (reutiliza el servidor si ya responde en 8766) |
| `mezclaensayo.desktop` | Entrada de escritorio / menú de aplicaciones |
| `icon.svg` | Ícono (4 faders de colores) |
| `README.md` | Guía de uso para el usuario (español) |
| `AGENTS.md` | Este documento |

Directorios de datos:

- `~/.local/share/mezclaensayo/uploads/`: archivos subidos por el navegador.
- `~/.local/share/mezclaensayo/sessions/`: temporales de exportación (se borran al arrancar).
- `~/.local/share/mezclaensayo/stems/<clave>/{drums,bass,other,vocals}.wav`: caché de pistas.
  La clave es `sha1(contenido del archivo)[:16]` (así re-subir o copiar la misma canción
  reutiliza las pistas).
- `~/.local/share/mezclaensayo/models/`: `TORCH_HOME` del contenedor (modelo `htdemucs`).
- `~/Música/Mezclas/` (o `~/Music/Mezclas`): salida por defecto, `DEFAULT_OUTPUT_ROOT`.

## Backend (`app.py`)

- `ffprobe_source(path)` detecta duración, si tiene video, resolución, códec de audio,
  frecuencia, canales, etc. Si no hay audio válido se rechaza.
- `register_session(path, display_name)` calcula la clave de caché (sha1 del contenido),
  busca pistas ya separadas (`cached_stems`) y crea la sesión en `SESSIONS`. La extracción a
  WAV estéreo 44.1 kHz se hace recién al separar (`extract_wav` en `separate_worker`), así
  abrir un archivo con pistas cacheadas es instantáneo. Las pistas se sirven por HTTP con Range.
- `extract_wav(source, out)` extrae el audio a WAV estéreo 44.1 kHz 16 bits para Demucs.
- `separate_worker(job, session)` corre:
  ```
  podman run --rm -e HOME=/tmp -e TORCH_HOME=/models \
    -v <stems_dir>:/work/out:z -v <models_dir>:/models:z -v <tmp_wav_dir>:/work/in:z \
    localhost/mezclaensayo-demucs:local \
    python -u -m demucs -n htdemucs -d cpu --out /work/out /work/in/mezcla.wav
  ```
  Sin `--user` a propósito: en Podman rootless el root del contenedor mapea al usuario del
  host y los archivos escritos en los bind mounts quedan del usuario. Con `--user uid:gid` el
  proceso no puede escribir `/models/hub` (falla al descargar el modelo).
  Busca `htdemucs/mezcla/{drums,bass,other,vocals}.wav` (fallback `rglob`), los mueve a la
  carpeta de caché y mide LUFS/pico de cada pista en paralelo (`measure_stems`).
- `measure_loudness(path)` usa `ffmpeg -af loudnorm=...:print_format=json` y parsea
  `input_i` (LUFS) e `input_tp` (dBTP).
- `compute_peaks(path, bins)`/`session_peaks` calculan la forma de onda normalizada por pista
  (caché `PEAKS_CACHE`).
- `visible_gains(gains, muted, solo)` decide qué pistas suenan: silenciadas fuera; si hay
  algún solo, solo suenan las solistas; ganancia limitada a [−60, +12] dB.
- `export_worker`:
  1. Mide la mezcla (con `amix=inputs=N:normalize=0` y los `volume` de cada pista) con
     `loudnorm=I=-16...` para obtener LUFS inicial.
  2. Ganancia maestra = `target − lufs_inicial` limitada a [−12, +24] dB (solo si `normalize`).
  3. Renderiza a WAV interno 24 bits 44.1 kHz con la cadena de ganancias + limitador final
     `alimiter=limit=0.891:attack=5:release=50:level=disabled` (el limitador se aplica
     siempre, esté o no la normalización).
  4. Deriva WAV (copia), MP3 (`libmp3lame 320k 44.1k`) y MP4 (`-c:v copy -c:a aac -b:a 192k
     -ar 48000 -shortest -movflags +faststart`).
  Nombres: `<base> - mezcla.wav/.mp3/.mp4` en `output_dir`.
- `public_session` expone `id`, `name`, `duration`, `has_video`, `video_width/height`,
  `audio_codec/sample_rate/channels`, `stems_ready`, `separator_ready`, `stems` (con `key`,
  `label`, `color`, `url`, `ready`, `lufs`, `true_peak`), `default_output_dir`.

## API HTTP

GET:

- `/` y `/static/*` — UI.
- `/api/status` — `{app, separator_ready, separator_name, message}`.
- `/api/session/<id>` — sesión pública.
- `/api/session/<id>/audio/<stem>` — WAV de la pista con soporte de `Range`.
- `/api/session/<id>/peaks?bins=800` — `{bins, duration, stems: {drums:[...], bass:[...], other:[...], vocals:[...]}}`.
- `/api/jobs/<id>` — `{id, kind, status: running|done|error, percent, stage, error, ...}`.

POST:

- `/api/pick-source` — diálogo nativo (video/audio); registra el archivo y devuelve `{session}`.
- `/api/choose-folder {start}` — diálogo nativo de carpeta; devuelve `{path}`.
- `/api/upload` — cuerpo binario, header `X-Filename` (URL-encoded); guarda en uploads,
  registra sesión y devuelve `{session}`.
- `/api/open-path {path}` — registra un archivo existente del disco.
- `/api/open-folder {path}` — abre la carpeta con `xdg-open`.
- `/api/session/<id>/separate` — si ya hay pistas en caché, mide lo que falte y devuelve
  `{ready: true, session}`; si no, crea un trabajo `separate` y devuelve
  `{ready: false, job_id}` (idempotente: si ya hay una separación corriendo para esa sesión,
  devuelve el mismo `job_id`). 503 si falta la imagen del separador.
- `/api/export` — cuerpo:
  ```json
  {
    "session_id": "...",
    "gains": {"drums": 0, "bass": 0, "other": 0, "vocals": 0},
    "muted": {"drums": false, "bass": false, "other": false, "vocals": false},
    "solo": {"drums": false, "bass": false, "other": false, "vocals": false},
    "normalize": true,
    "target": -14,
    "formats": ["wav", "mp3", "mp4"],
    "output_dir": "/ruta/de/salida"
  }
  ```
  Devuelve `{job_id, output_dir}`. Errores 400 si no hay pistas listas, si no queda ninguna
  audible o si no se eligió ningún formato.
  Al terminar el trabajo: `outputs: [{format, file, path, size_bytes}]`, `mix_lufs_before`,
  `master_gain_db`, `target`, `output_dir`.

Todos los errores se devuelven como JSON `{"error": "..."}` con código 400/404/503/500.

## Frontend (`static/app.js`)

Estado (`state`): `session`, `stems` (por clave: `{audio, source, gain}`), `audioCtx`,
`gains` (dB por pista, 0..), `muted`, `solo`, `playing`, `stemsLoaded`, `peaks`,
`currentTime`, `waveLayer` (canvas fuera de pantalla con las 4 ondas), `exporting`,
`exportJobId`, `outputDir`, `lastExportDir`.

- **Reproducción**: 4 elementos `<audio>` (uno por WAV de pista) conectados a `GainNode` de
  Web Audio (fallback a `audio.volume` si no hay AudioContext). `startPlayback` busca el
  tiempo actual en los 4, reproduce todos y un `setInterval` cada 700 ms corrige
  desfasajes > 0,09 s. `GainNode.gain` se actualiza con `setTargetAtTime` (transición suave).
  La pista `drums` oficia de reloj maestro.
- **Canvas `#stemsCanvas`**: 264 px de alto, 4 carriles (un color por pista: batería
  `#ff9f43`, bajo `#7c9cff`, otros `#3ddc97`, voces `#ff7eb6`), regla de tiempo arriba,
  etiqueta de pista y LUFS por carril, línea de reproducción. Clic/arrastre = seek.
- **Mesa de mezcla** (`#mixerStrips`): una tira por pista con LUFS, botones S/M, fader
  −24..+12 dB paso 0,5, valor en dB, botón `0 dB` (doble clic en el fader también resetea).
  `autoLevel()` resta el LUFS de cada pista al LUFS de la pista más suave (redondeado a
  0,5 dB) y lo aplica como ganancia (solo atenúa; la normalización final sube la mezcla).
- **Separación**: al abrir sesión, si hay pistas y todos los LUFS están medidos → `loadStems()`;
  si no, `POST /separate` y polling cada 600 ms.
- **Exportación**: arma `formats` desde los checkboxes (MP4 oculto si no hay video), polling
  cada 500 ms, muestra lista de salidas y nota de normalización. `lastExportDir` se usa en
  **Abrir carpeta**.
- **Barra espaciadora**: play/pausa si el foco no está en un control.

## Cómo probar

```bash
cd /home/adrian/Proyectos/Ensayos/mezclaensayo
python3 -m py_compile app.py && node --check static/app.js
```

Prueba rápida de API (con el servidor levantado en 8766):

```bash
python3 - <<'PY'
import json, urllib.request, time
B = "http://127.0.0.1:8766"
def post(p, d=None):
    r = urllib.request.Request(B+p, data=json.dumps(d or {}).encode(), headers={"Content-Type":"application/json"}, method="POST")
    return json.load(urllib.request.urlopen(r, timeout=600))
def get(p):
    return json.load(urllib.request.urlopen(B+p, timeout=60))
s = post("/api/open-path", {"path": "/tmp/opencode/mezcla_test_video.mp4"})["session"]
r = post(f"/api/session/{s['id']}/separate")
job = r.get("job_id")
while job:
    j = get(f"/api/jobs/{job}")
    if j["status"] != "running": break
    time.sleep(0.5)
print(get(f"/api/session/{s['id']}")["session"]["stems"])
e = post("/api/export", {"session_id": s["id"], "gains": {"drums": -6}, "muted": {}, "solo": {},
    "normalize": True, "target": -14, "formats": ["wav","mp3","mp4"], "output_dir": "/tmp/opencode/mezcla_out"})
while True:
    j = get(f"/api/jobs/{e['job_id']}")
    if j["status"] != "running": break
    time.sleep(0.4)
print(j)
PY
```

- `~/Música` tiene MP3s de prueba; para generar un video sintético de 20 s:
  ```bash
  ffmpeg -f lavfi -i "color=c=0x243b55:s=320x180:r=25:d=20" -i audio.wav \
    -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -b:a 160k -shortest salida.mp4
  ```
- La separación de 20 s en CPU tarda ~20-30 s; la primera vez suma la descarga del modelo
  (~81 MB). Las siguientes sesiones sobre el mismo archivo son instantáneas (caché).
- UI con Playwright (MCP): `browser_run_code_unsafe`. Los archivos para drop deben estar
  bajo `/home/adrian`. El dominio `127.0.0.1:8766` sirve la app.
- Validar salidas: `ffprobe` y medir LUFS con
  `ffmpeg -i salida -vn -af loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json -f null -`.
- Limpiar artefactos de prueba: `/tmp/opencode/mezcla_*`, `~/.local/share/mezclaensayo/uploads`,
  entradas de prueba en `~/.local/share/mezclaensayo/stems`.

## Limitaciones conocidas / gotchas

- `SESSIONS` y `JOBS` viven en memoria; reiniciar el servidor pierde el estado (las pistas
  cacheadas quedan en disco y se reutilizan si el contenido del archivo es el mismo).
- La separación es CPU-only (`-d cpu`, `torch` CPU); no usa GPU.
- `htdemucs` separa 4 pistas; "guitarras y otros" incluye guitarras, teclados, vientos, etc.
- El contenedor necesita escribir en los bind mounts; no volver a agregar `--user uid:gid`
  (falla la descarga del modelo como se explica arriba).
- Los stems se sirven como WAV 44.1 kHz desde la caché; la vista previa depende de que el
  navegador permita reproducir los 4 audios (requiere interacción del usuario; el primer clic
  en Reproducir reanuda el `AudioContext`).
- `normalize` aplica también el limitador; sin normalizar igual se aplica el limitador a
  −1 dBFS para evitar clipping.
- El MP4 reutiliza el video original (`-c:v copy`) y recodifica el audio a AAC 192 kbps 48 kHz.
- El MP4 solo se ofrece si la fuente tiene video; si se pide igual se ignora.
- La app escucha solo en `127.0.0.1`.

## Relación con CortaEnsayo

CortaEnsayo (`../cortaensayo`, puerto 8765) corta un ensayo en canciones y exporta MP4/WAV/MP3.
MezclaEnsayo recibe esos archivos para separar y balancear las 4 pistas. No comparten código
ni estado; solo la convención de estilo visual y de carpetas de salida.
