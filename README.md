# Ensayos

Suite local para trabajar los ensayos de banda. Son dos apps independientes que comparten
estilo visual, filosofía (Python estándar + FFmpeg, interfaz web local, nada se sube a
internet) y flujo de trabajo: primero cortás el ensayo en canciones, después separás cada
canción en pistas y nivelás el volumen.

| App | Carpeta | Puerto | Para qué |
| --- | --- | --- | --- |
| **CortaEnsayo** | [`cortaensayo/`](cortaensayo/) | 8765 | Cortar un video de ensayo en canciones, mejorar el volumen y exportar MP4/WAV/MP3. |
| **MezclaEnsayo** | [`mezclaensayo/`](mezclaensayo/) | 8766 | Separar una canción en 4 pistas (batería, bajo, guitarras/otros, voces), balancear, aplicar efectos (EQ, compresor, delay, reverb) y master, y exportar la mezcla. |

## Uso

Cada app se levanta con su lanzador (también están los accesos directos en el escritorio y
en el menú de aplicaciones):

```bash
./cortaensayo/cortaensayo.sh     # http://127.0.0.1:8765
./mezclaensayo/mezclaensayo.sh   # http://127.0.0.1:8766
```

Flujo típico: en CortaEnsayo cargás el video del ensayo, detectás las canciones y exportás
cada una (MP4 o WAV). Después abrís MezclaEnsayo con el archivo de una canción, esperás la
separación, balanceás los faders y, si querés, agregás EQ, compresor, delay o reverb por
pista con el botón **FX**, y ajustás el master (EQ, compresor, ganancia y limitador). Todo
se escucha en vivo mientras editás y la exportación aplica exactamente la misma cadena.

Cada carpeta tiene su propio `README.md` (uso) y `AGENTS.md` (detalle técnico y de traspaso).
El traspaso general de la suite para agentes está en [`AGENTS.md`](AGENTS.md).

## Requisitos

- Python 3 (solo biblioteca estándar) y FFmpeg/ffprobe.
- `kdialog` o `zenity` (opcional, para los diálogos nativos de archivo/carpeta).
- `xdg-open` para abrir carpetas de salida.
- Podman solo para MezclaEnsayo (`bash mezclaensayo/separator/build.sh` construye la imagen
  con Demucs).

## Datos y salidas

- Estado de las apps: en memoria (se pierde al reiniciar); los archivos quedan en disco.
- `~/.local/share/cortaensayo/` y `~/.local/share/mezclaensayo/`: cachés y subidas.
- `~/Vídeos/Cortes/` y `~/Música/Mezclas/`: salidas por defecto.
