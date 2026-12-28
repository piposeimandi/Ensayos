# MezclaEnsayo

Aplicación local para separar un tema en 4 pistas (batería, bajo, guitarras/otros y voces),
balancear el volumen de cada una y exportar la mezcla. Pensada para los archivos que salen
de [CortaEnsayo](../cortaensayo): el MP4 de una canción o su WAV. No sube nada a internet.

## Uso

```bash
./mezclaensayo.sh
```

Se abre en `http://127.0.0.1:8766`. También hay un acceso directo en el menú de aplicaciones
(`MezclaEnsayo`) y en el escritorio.

1. Arrastrá el video o audio de la canción a la ventana, o hacé clic en **Elegir archivo…**.
   La app extrae el audio (44.1 kHz, estéreo) y empieza a separarlo en 4 pistas con Demucs
   (corre en un contenedor Podman, solo en tu máquina).
2. Mientras separa vas a ver el progreso. La primera vez descarga el modelo (unos 80 MB) y
   en CPU puede tardar unos minutos por canción; las siguientes veces reutiliza las pistas ya
   separadas del mismo archivo.
3. Cuando están listas, la línea de tiempo muestra las 4 ondas y la mesa de mezcla muestra
   cada pista con su volumen medido (LUFS), un fader de −24 a +12 dB, y botones **S** (solo)
   y **M** (silencio). El botón **Igualar niveles** empareja todas las pistas al nivel de la
   más suave, así la batería no tapa al resto.
4. Para efectos, toca **FX** en una tira (de pista o en la tira **Master**) y abrí el panel con
   pestañas **EQ**, **Compresor**, **Delay** y **Reverb** (el master tiene EQ, Compresor y
   **Salida** con la ganancia general y el limitador). Cada módulo tiene preajustes, un
   interruptor de módulo activo y reset. Los cambios se aplican en vivo sin cortar la
   reproducción. La cadena por pista es EQ → compresor → delay → reverb → fader; la master es
   EQ → compresor → ganancia → limitador (−1 dBFS).
5. Dale a **▶ Reproducir** para escuchar la mezcla en vivo (los 4 audios se reproducen
   sincronizados). Hacé clic en la onda para saltar a un punto.
6. En **Exportar mezcla** elegí los formatos (WAV 24 bits, MP3 320 kbps y, si el archivo de
   entrada es un video, MP4 con el video original y el audio nuevo), si querés normalizar la
   mezcla final y el volumen objetivo (−14 / −16 / −18 LUFS). La exportación reproduce
   exactamente la misma cadena de efectos y master (IRs idénticas en el navegador y FFmpeg).
   La salida por defecto es `~/Música/Mezclas/` y el nombre queda
   `<nombre> - mezcla.wav/.mp3/.mp4`.

## Requisitos

- Python 3 (solo biblioteca estándar) y FFmpeg/ffprobe en el host.
- Podman y la imagen del separador:
  ```bash
  bash separator/build.sh
  ```
  Si falta la imagen, la app lo avisa en pantalla con el comando para instalarla.
- `kdialog` o `zenity` para el selector de archivos/carpeta (opcional; el drag & drop y el
  selector del navegador funcionan igual).
- `xdg-open` para abrir la carpeta de salida.

## Estructura

- `app.py`: servidor HTTP local y procesamiento (separación con Demucs, mezcla y exportación
  con FFmpeg).
- `static/`: interfaz gráfica (HTML, CSS y JavaScript planos).
- `separator/Containerfile` y `separator/build.sh`: imagen Podman con Python 3.12, PyTorch CPU
  y Demucs 4.
- `mezclaensayo.sh`: lanzador.
- `mezclaensayo.desktop`: acceso directo para el menú de aplicaciones.
- `icon.svg`: ícono.
- `AGENTS.md`: resumen técnico y de traspaso para desarrolladores o agentes.

## Datos que quedan en disco

- `~/.local/share/mezclaensayo/uploads/`: archivos subidos desde el navegador.
- `~/.local/share/mezclaensayo/stems/<clave>/`: pistas separadas de cada archivo (caché).
- `~/.local/share/mezclaensayo/models/`: modelo `htdemucs` descargado por Demucs.
- `~/Música/Mezclas/`: salidas por defecto (configurable con **Cambiar**).

El estado de la sesión (qué archivo está abierto y los trabajos en curso) vive en memoria y
se pierde al reiniciar el servidor; las pistas y las salidas quedan en disco.
