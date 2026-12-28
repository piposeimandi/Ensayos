# Ensayos — contexto para agentes

Documento de traspaso de la suite. Resume qué es, cómo está organizada, cómo levantar y
probar cada app, y qué tener en cuenta antes de tocar código. Cada app tiene además su
propio `AGENTS.md` con el detalle técnico interno.

## Qué es

Suite **local** de dos aplicaciones web para trabajar ensayos de banda. Ninguna sube nada a
internet. Comparten estilo visual, arquitectura (Python estándar + FFmpeg, frontend
HTML/CSS/JS plano) y flujo de trabajo: primero se corta el ensayo en canciones y después se
balancea cada canción separándola en pistas.

| App | Carpeta | Puerto | Rol |
| --- | --- | --- | --- |
| **CortaEnsayo** | `cortaensayo/` | 8765 | Cortar un video de ensayo en canciones (cortes, tiempo muerto, LUFS, MP4/WAV/MP3). |
| **MezclaEnsayo** | `mezclaensayo/` | 8766 | Separar una canción en 4 pistas con Demucs (Podman), nivelar y exportar la mezcla. |

Son procesos y estados independientes: cada una tiene su `app.py`, su frontend y sus datos.
No comparten código; la integración es por archivos (CortaEnsayo exporta MP4/WAV y
MezclaEnsayo los recibe).

## Estructura

```
Ensayos/
├── AGENTS.md          # Este documento
├── README.md          # Presentación para el usuario
├── .gitignore         # __pycache__, *.pyc, etc.
├── cortaensayo/
│   ├── AGENTS.md      # Detalle técnico de CortaEnsayo
│   ├── README.md
│   ├── app.py
│   ├── static/{index.html,app.js,style.css}
│   ├── cortaensayo.sh
│   ├── cortaensayo.desktop
│   └── icon.svg
└── mezclaensayo/
    ├── AGENTS.md      # Detalle técnico de MezclaEnsayo
    ├── README.md
    ├── app.py
    ├── static/{index.html,app.js,style.css}
    ├── separator/{Containerfile,build.sh}
    ├── mezclaensayo.sh
    ├── mezclaensayo.desktop
    └── icon.svg
```

## Reglas del proyecto

- **Todo local**: sin telemetría, cuentas ni red externa (solo la descarga inicial del modelo
  de Demucs dentro del contenedor, cacheada en `~/.local/share/mezclaensayo/models`).
- **Cero dependencias en el host**: Python 3 solo con biblioteca estándar + `ffmpeg`/`ffprobe`.
  Frontend HTML/CSS/JS plano sin build. No agregar pip/npm salvo pedido explícito.
- **Interfaz en español**; las respuestas al usuario van en español rioplatense.
- **Efectos por pista y master (MezclaEnsayo)**: EQ → compresor → delay → reverb por pista
  (antes del fader) y master EQ → compresor → ganancia → limitador (−1 dBFS). Vista previa en
  Web Audio y exportación con FFmpeg replicando la misma cadena (IRs idénticas en JS/Python,
  makeup automático del navegador replicado en `chromium_auto_makeup_db`). Detalle completo
  y gotchas (`afir`, normalización de IRs, colas cortadas): `mezclaensayo/AGENTS.md`.
- **Trabajos en segundo plano**: separación/exportación corren en hilos y el frontend consulta
  `/api/jobs/<id>`. Mantener ese patrón.
- **Estado en memoria**: sesiones, videos, trabajos y mediciones viven en memoria y se pierden
  al reiniciar el servidor; los archivos y cachés quedan en disco.
- **Selectores nativos**: `kdialog`/`zenity` si están; si no, drag & drop / selector del
  navegador.
- **Commits**: conventional commits, sin `Co-Authored-By` ni atribución de IA.

## Levantar / reiniciar

```bash
cd /home/adrian/Proyectos/Ensayos

# App web (abre el navegador; si ya está corriendo solo abre la pestaña)
./cortaensayo/cortaensayo.sh      # http://127.0.0.1:8765
./mezclaensayo/mezclaensayo.sh    # http://127.0.0.1:8766

# Sin abrir navegador (para desarrollo/pruebas)
nohup python3 cortaensayo/app.py --no-browser --port 8765 >/tmp/opencode/cortaensayo.log 2>&1 &
nohup python3 mezclaensayo/app.py --no-browser --port 8766 >/tmp/opencode/mezclaensayo.log 2>&1 &
```

Reinicio limpio (evitar `pkill -f app.py`: puede matar el propio shell si el patrón aparece
en el comando). Matar por puerto:

```bash
for PORT in 8765 8766; do
  for P in $(ss -ltnp 2>/dev/null | grep ":$PORT" | grep -oE 'pid=[0-9]+' | cut -d= -f2); do
    kill "$P" 2>/dev/null || true
  done
done
```

Los lanzadores `*.sh` resuelven las rutas relativas a su propio archivo y reutilizan el
servidor si ya responde en su puerto.

## Accesos directos y lanzadores

Hay que mantener sincronizados **cuatro** lugares por app si se mueve una carpeta o cambia
un lanzador/ícono:

- `cortaensayo/cortaensayo.desktop` y `mezclaensayo/mezclaensayo.desktop` (plantillas dentro
  del proyecto, con rutas absolutas).
- `~/Escritorio/CortaEnsayo.desktop` y `~/Escritorio/MezclaEnsayo.desktop` (ejecutables).
- `~/.local/share/applications/cortaensayo.desktop` y
  `~/.local/share/applications/mezclaensayo.desktop` (menú de aplicaciones; después de editar
  correr `update-desktop-database ~/.local/share/applications`).

Validar con `desktop-file-validate` y verificar que `Exec=` apunte al `*.sh` existente y
`Icon=` al `icon.svg` de la carpeta actual. Si se mueve el repo, actualizar también las rutas
en `AGENTS.md`/`README.md` de ambas apps y en este documento.

## Datos, cachés y salidas

- `~/.local/share/cortaensayo/`: `uploads/` y `thumbs/` (caché de miniaturas).
- `~/.local/share/mezclaensayo/`: `uploads/`, `sessions/` (temporales, se borran al arrancar),
  `stems/<sha1-contenido>/` (pistas separadas) y `models/` (modelo `htdemucs`).
- Salidas por defecto: `~/Vídeos/Cortes/<video>/` (CortaEnsayo) y
  `~/Música/Mezclas/<tema>/` (MezclaEnsayo), configurables desde la UI.
- MezclaEnsayo usa la imagen Podman `localhost/mezclaensayo-demucs:local`; se construye con
  `bash mezclaensayo/separator/build.sh` (ver `mezclaensayo/AGENTS.md`).

## Flujo entre apps

1. CortaEnsayo: cargar video del ensayo → detectar/ajustar cortes y tiempos muertos →
   exportar MP4 (y opcionalmente WAV/MP3) a `~/Vídeos/Cortes/<video>/`.
2. MezclaEnsayo: abrir el MP4 o WAV de una canción → separar en 4 pistas → nivelar faders
   (o **Igualar niveles**) → exportar WAV/MP3/MP4 a `~/Música/Mezclas/<tema>/`.

No hay llamadas HTTP entre apps ni base de datos compartida.

## Verificación rápida

```bash
cd /home/adrian/Proyectos/Ensayos
python3 -m py_compile cortaensayo/app.py mezclaensayo/app.py
node --check cortaensayo/static/app.js
node --check mezclaensayo/static/app.js

curl -sS -o /dev/null -w "CortaEnsayo %{http_code}\n" http://127.0.0.1:8765/
curl -sS http://127.0.0.1:8766/api/status
```

- Pruebas de API y UI (Playwright MCP): ver `cortaensayo/AGENTS.md` y
  `mezclaensayo/AGENTS.md`.
- Al terminar, limpiar artefactos de prueba (`/tmp/opencode/...`, salidas en
  `~/Vídeos/Cortes/<prueba>` y `~/Música/Mezclas/<prueba>`, `uploads/` y cachés de prueba).

## Git

El repo todavía no está inicializado; la raíz pensada para git es esta carpeta (`Ensayos/`),
con `.gitignore` listo para `__pycache__/` y `*.pyc`. No hay directorios de datos ni
artefactos dentro del repo.

## Documentación por app

- `cortaensayo/AGENTS.md`: API HTTP, modelo de estado, detección de cortes, audio/LUFS,
  exportación, reimportación/mux y gotchas.
- `mezclaensayo/AGENTS.md`: API HTTP, separación con Demucs/Podman, caché por hash de
  contenido, mezcla/exportación, frontend multipista y gotchas.
