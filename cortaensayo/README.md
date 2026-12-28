# CortaEnsayo

Aplicación local para cortar videos de ensayos en canciones y mejorar el volumen del audio,
todo desde una interfaz gráfica en el navegador. No sube nada a internet.

## Uso

```bash
./cortaensayo.sh
```

Se abre en `http://127.0.0.1:8765`. También hay un acceso directo en el menú de aplicaciones
(`CortaEnsayo`).

1. Arrastrá el video del ensayo a la ventana o hacé clic en **Elegir video…**.
2. En la barra de vista previa vas a ver las miniaturas del video y la onda de audio.
3. Usá **✨ Detectar canciones** para buscar pausas o agregá cortes con **＋ Corte en el cursor**.
   La detección marca los silencios como **tiempo muerto**: crea dos cortes alrededor de cada
   pausa y deja ese tramo descartado, así las canciones salen ya recortadas.
4. Arrastrá las líneas naranjas para mover un corte. Seleccionala y usá **Quitar corte**, `Supr`,
   o **Unir** en la lista para juntarla con la siguiente. Cada tramo se puede **Descartar**
   (no se exporta, queda gris en la barra y en la lista) o **Incluir** de nuevo con el botón
   correspondiente. Para aislar un tiempo muerto a mano: agregá un corte al inicio y otro al
   final, y descartá el tramo del medio.
5. Escribí el nombre de cada canción en la lista de la derecha.
6. Ajustá el volumen: modo "subir solo si está bajo" o "igualar todas al mismo nivel",
   con objetivo −14 / −16 / −18 LUFS y limitador para evitar saturación.
7. Hacé clic en **Exportar canciones**. Se genera un MP4 por canción en
   `~/Vídeos/Cortes/<nombre-del-video>/`.

## Editar el audio afuera y volver a importarlo

En la tarjeta **Audio**, dentro de *Editar el audio afuera*:

1. Marcá **Exportar también un WAV por canción** y exportá como siempre. Por cada canción
   se genera el MP4 y un WAV con el audio original sin procesar (48 kHz, 24 bits).
   Si además querés solo el audio listo para escuchar o compartir, marcá en la tarjeta
   **Exportar** la opción **Exportar también un MP3 por canción (audio normalizado)**:
   genera un MP3 192 kbps por canción, con el volumen normalizado al objetivo elegido.
2. Editá ese WAV en tu programa de audio (Reaper, Audacity, etc.), por ejemplo para
   aplicar EQ, compresión o normalizar el volumen.
3. En CortaEnsayo hacé clic en **Importar audio mejorado…** y elegí el WAV/FLAC/MP3/M4A.
   La app mide los LUFS integrados y el pico real y te dice si quedó en rango respecto al
   volumen objetivo elegido (±1 LU con pico ≤ −1 dBTP). Si está fuera de rango te avisa
   cuánto le falta o sobra, y te deja pegarlo igual si querés.
4. Elegí en qué canción va, revisá el aviso si la duración no coincide y hacé clic en
   **Pegar al video y exportar MP4**. Se genera
   `NN - Canción (audio mejorado).mp4` con el video de ese tramo y el audio importado
   (si el audio es más corto se completa con silencio; si es más largo se recorta al final
   del video).

## Requisitos

- Python 3
- FFmpeg y ffprobe (incluye `libx264` y `aac`)
- `kdialog` o `zenity` para el selector de archivos (opcional, también se puede arrastrar y soltar)
- `xdg-open` para abrir la carpeta de salida

## Estructura

- `app.py`: servidor local y procesamiento con FFmpeg.
- `static/`: interfaz gráfica (HTML, CSS y JavaScript).
- `cortaensayo.sh`: lanzador.
- `cortaensayo.desktop`: acceso directo para el menú de aplicaciones.
- `AGENTS.md`: resumen técnico y de traspaso para desarrolladores o agentes que retomen el proyecto.
