# CortaEnsayo — contexto para agentes

Documento de traspaso para cualquier agente que retome este proyecto. Resume qué es la app,
cómo está armada, cómo probarla y qué quedó pendiente. Contexto general de la suite (las dos
apps, lanzadores y flujo): `../AGENTS.md`.

## Qué es

Aplicación web **local** (corre en `127.0.0.1:8765`, no sale nada a internet) para:

1. Cargar un video de ensayo de banda.
2. Cortarlo en canciones sobre una línea de tiempo visual (miniaturas del video + forma de onda)
   con cortes arrastrables, nombres editables y tramos de **tiempo muerto** descartables.
3. Medir el volumen (LUFS) de cada canción y subirlo/igualarlo con limitador.
4. Exportar un **MP4 por canción** (y opcionalmente WAV original y/o MP3 normalizado).
5. Opcional: exportar el WAV de cada canción, editarlo afuera (Reaper, Audacity, etc.),
   reimportarlo, verificar que esté en rango y pegarlo de nuevo al video.

## Reglas del proyecto

- Sin dependencias de Python ni de Node: solo biblioteca estándar de Python 3 +
  `ffmpeg`/`ffprobe`. Frontend HTML/CSS/JS plano. Mantenerlo así salvo pedido explícito.
- La interfaz y los textos visibles están en español. El usuario escribe en español
  rioplatense; las respuestas al usuario van en ese tono.
- Todo el procesamiento pesado corre en hilos de fondo y el frontend consulta el estado de
  los trabajos (`/api/jobs/<id>`). Mantener ese patrón.
- No agregar telemetría, cuentas ni red externa.
- El estado de la app (videos, audios importados, trabajos) es **en memoria**: se pierde al
  reiniciar el servidor. Los archivos quedan en disco.

## Levantar / reinsiciar

```bash
cd /home/adrian/Proyectos/Ensayos/cortaensayo
./cortaensayo.sh                # abre navegador; si ya está corriendo solo abre la pestaña
# o sin abrir navegador:
python3 app.py --no-browser --port 8765
```

Reinicio limpio durante desarrollo (evitar `pkill -f app.py` porque puede matar el propio
shell si el patrón aparece en el comando):

```bash
for P in $(ss -ltnp 2>/dev/null | grep ':8765' | grep -oE 'pid=[0-9]+' | cut -d= -f2); do kill "$P"; done
cd /home/adrian/Proyectos/Ensayos/cortaensayo
nohup python3 app.py --no-browser --port 8765 >/tmp/opencode/cortaensayo.log 2>&1 & echo $! > /tmp/opencode/cortaensayo.pid
```

Accesos directos instalados: `~/Escritorio/CortaEnsayo.desktop` y
`~/.local/share/applications/cortaensayo.desktop`.

## Archivos

| Archivo | Rol |
| --- | --- |
| `app.py` (≈1540 líneas) | Servidor HTTP (`ThreadingHTTPServer`) + toda la lógica de FFmpeg |
| `static/index.html` (~203 líneas) | Estructura de la UI: pantalla de carga, tarjeta de video/barra, lista de canciones, audio, exportar, audio externo |
| `static/app.js` (~1810 líneas) | Estado, canvas de la línea de tiempo, cortes, detección, exportación, audio externo, mux |
| `static/style.css` (~1055 líneas) | Tema oscuro, estilos del canvas, lista, panel de audio externo, toasts |
| `cortaensayo.sh` | Lanzador (reutiliza el servidor si ya responde en 8765) |
| `cortaensayo.desktop` | Entrada de escritorio / menú de aplicaciones |
| `icon.svg` | Ícono (tijera + onda) |
| `README.md` | Guía de uso para el usuario (español) |
| `AGENTS.md` | Este documento |

Directorios de datos:

- `~/.local/share/cortaensayo/uploads/` — videos subidos por drag & drop / selector.
- `~/.local/share/cortaensayo/thumbs/` — caché de miniaturas JPEG.
- `~/Vídeos/Cortes/<nombre-del-video>/` — salida por defecto (configurable con “Cambiar”).

## Modelo de estado (frontend, `state` en `static/app.js`)

- `cuts: number[]` — tiempos de corte (segundos), ordenados.
- `names: string[]` — un nombre por segmento (`cuts.length + 1`). Nombres automáticos:
  `Canción N`. `renumberAutoNames()` renumera solo los que siguen siendo automáticos/vacíos.
- `discards: boolean[]` — un booleano por segmento. Si es `true`, el tramo es **tiempo muerto**:
  no se exporta, no ocupa número de canción, se dibuja oscuro con rayas y “✕” en la barra y
  “Tiempo muerto · no se exporta” en la lista.
- `boundaries()` devuelve `[0, ...cuts, duration]`; `segmentCount() = boundaries().length - 1`.
- `getSegments()` devuelve **solo los tramos no descartados** con `{name, start, end}` ya
  renumerados de forma correlativa. Lo usan exportación, mux y el selector de canción.
- `state.importedAudio` / `state.audioCheck` — audio externo importado y su medición.
- `state.outputDir`, `state.muxTarget`, `state.jobId`, `state.muxJobId`, etc.

Operaciones sobre cortes:

- **Agregar corte**: `addCutAtPlayhead()` — usa `player.currentTime`; exige estar a más de 1 s
  de los extremos y a más de 1 s de otro corte. Inserta el corte, hereda el flag `discard`
  del segmento que se parte y renumera.
- **Quitar corte / Unir**: `removeBoundary(cutIndex)` — fusiona dos segmentos; si ambos eran
  descartados el resultado sigue descartado; conserva el nombre no automático si había uno.
- **Arrastrar corte**: punteros sobre el canvas (`nearestBoundary`, `finishBoundaryDrag`), con
  mínimo de separación; selección con clic y borrado con `Supr`/botón “Quitar corte”.
- **Descartar / Incluir**: `setDiscard(index, bool)`.
- Al descartar, el tramo no se exporta y la numeración de las canciones se recalcula.

## Flujo de detección automática

`POST /api/video/<id>/detect` con `{min_gap, threshold_drop}` (la UI mapea sensibilidad:
`sensible` 0.7 s / 20 dB, `normal` 1.2 s / 25 dB, `estricta` 2.0 s / 32 dB).

`detect_cuts()` en `app.py`:

1. Decodifica el audio a 4000 Hz (`get_audio_samples`) y calcula RMS en ventanas de 0.1 s.
2. Umbral = `min(p90 - 3, max(p90 - threshold_drop, floor + 6))`.
3. Agrupa corridas por debajo del umbral de al menos `min_gap` segundos.
4. Convierte cada pausa en un `gap [a, b]` (ajusta a 0 / duración si está a ≤ 0.6 s del borde,
   une pausas a menos de 1 s, descarta pausas de ≥ 90 % del video).
5. Devuelve `{cuts: [a..., b...], gaps: [[a,b],...], threshold_db}`. Los `cuts` son los bordes
   de cada pausa; la UI marca como descartado todo segmento cuyo punto medio cae dentro de un
   `gap`. Resultado: las canciones salen ya recortadas sin los silencios.

## Audio y exportación

- **Medición**: `measure_loudness(path, start, duration)` corre `ffmpeg -af loudnorm=...:print_format=json`
  y parsea `input_i` (LUFS), `input_tp` (dBTP), `input_lra`. Caché `LOUDNESS_CACHE` / `video["loudness"]`.
- **Mejora**: `audio_cfg = {enhance, mode: "boost"|"equalize", target: -14|-16|-18}`.
  Ganancia = `target - lufs_actual`, tope +24 dB (`boost` nunca baja; `equalize` permite hasta −12 dB).
  Filtro: `volume={g}dB,alimiter=limit=0.891:attack=5:release=50:level=disabled` (el `level=disabled`
  es importante: evita que el limitador re-normalice la ganancia).
- **MP4**: `libx264 -preset veryfast -crf 21 -pix_fmt yuv420p`, audio AAC 192 kbps 48 kHz 2 ch,
  `-movflags +faststart`, progreso con `-progress pipe:1`. Nombre: `NN - <nombre>.mp4`.
- **WAV original** (`export_wav: true`): `pcm_s24le` 48 kHz, audio **sin procesar** del tramo.
  Nombre: `NN - <nombre>.wav`.
- **MP3 normalizado** (`export_mp3: true`): `libmp3lame 192k` 44.1 kHz estéreo, con el mismo
  filtro de normalización aunque `enhance` esté apagado. Nombre: `NN - <nombre>.mp3`.
- **Reimportar audio mejorado**:
  - `POST /api/pick-audio` — diálogo nativo (kdialog/zenity), registra el archivo en `AUDIO_FILES`,
    devuelve `{audio: {id, name, duration, audio_codec, ...}}`. Extensiones: WAV, FLAC, MP3, M4A,
    AAC, AIFF, OGG, OPUS.
  - `POST /api/check-audio {audio_id, target}` — mide y devuelve
    `{audio, check: {lufs, true_peak, delta, in_range, status: "ok"|"low"|"high"|"peak", verdict, ...}}`.
    En rango = `|lufs − target| ≤ 1.0` LU y `true_peak ≤ −1.0` dBTP.
  - `POST /api/mux-audio {video_id, audio_id, segment:{name,start,end,index}, output_dir}` — re-corta
    el video del tramo con libx264 y le pega el audio importado (`apad` + `-shortest`): si el audio
    es más corto completa con silencio, si es más largo recorta al final del video. Salida:
    `NN - <nombre> (audio mejorado).mp4`. La UI avisa si la duración difiere en más de 1.5 s.

## API HTTP

GET:

- `/` y `/static/*` — UI.
- `/api/video/<id>` — metadata pública del video (incluye `default_output_dir`, sin `path`).
- `/api/video/<id>/file` — sirve el video con soporte de `Range` / `Accept-Ranges` (streaming).
- `/api/video/<id>/thumbs?count=16` — lista URLs de miniaturas.
- `/api/video/<id>/thumb/<count>/<i>.jpg` — miniatura JPEG.
- `/api/video/<id>/peaks?bins=` — forma de onda (picos normalizados, caché `PEAKS_CACHE`).
- `/api/video/<id>/loudness` — sonoridad global del video.
- `/api/jobs/<id>` — estado de un trabajo (`status: running|done|error`, `percent`, `outputs`, `error`).

POST:

- `/api/upload` — cuerpo binario, header `X-Filename`; guarda en uploads y registra.
- `/api/open-path {path}` — registra un video ya existente en disco.
- `/api/pick-video` — diálogo nativo de video.
- `/api/choose-folder {start}` — diálogo nativo de carpeta.
- `/api/pick-audio` — diálogo nativo de audio.
- `/api/video/<id>/detect {min_gap, threshold_drop}` — ver arriba.
- `/api/export {video_id, segments:[{name,start,end}], audio:{enhance,mode,target}, export_wav, export_mp3, output_dir}` — crea un trabajo `export`.
- `/api/check-audio`, `/api/mux-audio` — ver arriba.
- `/api/open-folder {path}` — abre la carpeta con `xdg-open`.

Todos los errores se devuelven como JSON con `error` y código HTTP 400/404/500.

## Frontend: piezas clave

- Canvas `#waveform`: pinta 16 miniaturas en la franja superior y la onda de audio abajo, con
  marcas de tiempo, línea de reproducción, fondos por segmento, sección descartada rayada y
  líneas naranjas de corte. Click = seek; arrastrar línea = mover corte.
- Lista `#songList`: renderizada por `renderSongList()` con inputs `.song-name`, tiempos,
  botones ▶, **Descartar/Incluir** y **Unir**. `#segmentCount` muestra “N canciones · M descartados”.
- Tarjeta **Exportar**: toggle de mejora, modo, objetivo, `#exportWavToggle` (dentro de la
  tarjeta de audio externo), `#exportMp3Toggle`, carpeta de salida, progreso y resultado.
- Tarjeta **Audio** → sección *Editar el audio afuera*: `#pickAudioBtn`, `#audioCheckBox`
  (verde en rango / roja fuera de rango), `#muxSongSelect`, `#muxMatchNote`, `#muxBtn`,
  progreso y resultado del mux.
- Diálogos nativos: `kdialog` si está, si no `zenity`; se ejecutan con `run_native_dialog`.

## Cómo probar

Videos sintéticos de prueba (se pueden regenerar con ffmpeg):

- `/tmp/opencode/test_ensayo.mp4` — 24 s, tonos en 0–6 s, 9–15 s, 18–24 s (pausas de 3 s).
- `/tmp/opencode/lead_trail.mp4` — 8 s con 2 s de silencio al inicio y al final.
- `/home/adrian/temp/` — copia accesible para `browser_drop` de Playwright (solo acepta rutas
  bajo `/home/adrian`).

Chequeos rápidos:

```bash
cd /home/adrian/Proyectos/Ensayos/cortaensayo
python3 -m py_compile app.py && node --check static/app.js

# API: subir/registrar y detectar
VID=$(curl -sS -X POST http://127.0.0.1:8765/api/open-path -H 'Content-Type: application/json' \
  -d '{"path":"/tmp/opencode/test_ensayo.mp4"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['video']['id'])")
curl -sS -X POST "http://127.0.0.1:8765/api/video/$VID/detect" -H 'Content-Type: application/json' \
  -d '{"min_gap":1.2,"threshold_drop":25}'
# => {"cuts":[6.0,9.0,15.0,18.0],"gaps":[[6.0,9.0],[15.0,18.0]],...}
```

UI con Playwright (MCP): `browser_run_code_unsafe` con código async de página. Para probar el
flujo de audio externo sin diálogo nativo, interceptar `**/api/pick-audio` con `page.route` y
devolver un audio registrado previamente; alternativamente levantar un servidor de prueba en
otro puerto que importe `app` y precargue `app.AUDIO_FILES[...] = app.register_audio(Path(...))`.
Los archivos de prueba y salidas temporales se limpian al terminar (`/tmp/opencode/cortes_*`,
`~/Vídeos/Cortes/<prueba>`, `~/.local/share/cortaensayo/{uploads,thumbs}`).

## Limitaciones conocidas / gotchas

- `VIDEOS`, `AUDIO_FILES` y `JOBS` viven en memoria y no se persisten entre reinicios.
- Los selectores de archivo necesitan `kdialog` o `zenity` en el host; el drag & drop y
  `/api/upload` funcionan sin diálogo.
- `addCutAtPlayhead` no permite cortes a menos de 1 s del inicio/fin ni a menos de 1 s entre sí.
- La detección asume pausas claras (silencio o mucho más bajo que el p90); con ruido de fondo
  fuerte conviene ajustar sensibilidad o cortar a mano.
- Exportar con `enhance` apagado deja el audio del MP4 sin tocar; el MP3 opcional siempre
  normaliza.
- El mux con audio importado re-codifica el video del tramo (libx264 CRF 21); no copia streams.
- Los MP3 se generan a 44.1 kHz (no 48 kHz).
- El servidor escucha solo en `127.0.0.1`.

## Próximo paso pendiente

El pedido de separar el audio en 4 stems (batería, bajo, guitarras/otros y voces) para
nivelar el volumen de cada pista se resolvió como app aparte en la carpeta hermana
`../mezclaensayo` (MezclaEnsayo, puerto 8766). Ahí está todo el detalle: recibe los MP4/WAV
que exporta CortaEnsayo, separa con Demucs en un contenedor Podman y exporta la mezcla
nivelada. CortaEnsayo no tiene módulo de stems ni reproductor multipista.

## Historial breve

- Se creó la app con corte visual, detección, nombres, volumen y exportación MP4.
- Se agregó exportación de WAV original, reimportación con chequeo de LUFS/pico y mux al video.
- Se agregó exportación opcional de MP3 normalizado por canción.
- Se agregó “tiempo muerto”: descarte manual de tramos y detección automática que recorta las
  pausas.
- Se agregó este documento de traspaso. Luego: sin cambios funcionales por ahora.
