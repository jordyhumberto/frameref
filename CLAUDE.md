# FrameRef

## De qué trata

Aplicación web **local y personal** para una persona que está aprendiendo animación y necesita
sacar referencias de video. Se organiza en carpetas temáticas (Caminatas, Saltos, Acting…);
en cada carpeta se suben videos, y cada video se estudia **frame a frame**.

Se usa solo en el equipo del usuario (escucha en 127.0.0.1). No hay cuentas, nube ni despliegue.

## Objetivo principal

Usar las referencias para **posar y animar modelos 3D**. El usuario tiene modelos humanoides **sin huesos** y
quiere: (1) ponerles esqueleto [hecho], (2) detectar la pose de una imagen de referencia y aplicarla al modelo [hecho],
(3) hacer lo mismo con una secuencia de video para obtener la animación [hecho]. Quiere que la IA de apoyo sea Claude
usando **su suscripción de Claude Code** (vía `claude -p` desde el servidor, sin `ANTHROPIC_API_KEY` en el proceso
hijo), con la opción de activar una API key de pago. Es para uso personal: no distribuirlo con login de claude.ai.
No quiere depender de manejar Blender a mano: Blender es solo el motor que corre por detrás.

## Qué hace hoy

- Carpetas: crear, renombrar, eliminar. Videos: subir, renombrar, eliminar, mover entre carpetas.
- Ordenar videos: mi orden (arrastrando), recientes, antiguos, nombre.
- Al subir un video el usuario elige **fps, resolución (100/75/50/25 %), calidad JPG y tramo inicio/fin**;
  se puede **re-extraer** con otros ajustes.
- Reproductor frame a frame: barra para arrastrar, ←/→, saltos de 10, reproducción en bucle a los
  fps que se quiera, papel cebolla (frame anterior), marcas de frames clave, espejo.
- Zoom (hasta 16×) y desplazamiento sobre el frame; se conserva al cambiar de frame. Los frames viven dentro
  de `#layer`, que recibe el `transform`; el % mostrado es el real sobre los píxeles del frame.
- Descargar: el frame actual (JPG), los marcados (.zip) o todos (.zip), o el frame con el dibujo encima.
- Dibujo sobre el frame: lápiz, línea, elipse, borrador, color y grosor, deshacer (Ctrl+Z), ocultar. Los trazos son
  vectoriales con coordenadas y grosor normalizados (fracción del ancho/alto del frame) para no depender de la
  resolución; se guardan en `library/<carpeta>/<id>/drawings.json` vía `GET/PUT .../drawings` y se borran al
  re-extraer. El `<canvas id="draw">` vive dentro de `#layer`, así que sigue al zoom y al espejo (la x se invierte).

- Notas: una por frame (`frameNotes` en `meta.json`, `{ "<frame>": "texto" }`) y una general (`note`), con guardado
  automático por `PATCH` del clip. Los frames con nota se marcan con puntos en `#noteDots`. Re-extraer borra
  `frameNotes` (y no `note`).

- Comparar: ruta `#/compare/<carpetaIzq>/<clipIzq>/<carpetaDer>/<clipDer>` (`showCompare`). Dos visores con selector de
  carpeta/video, sincronización por diferencia de frames (`moveBoth`), zoom vinculado y modo superpuesto (el visor R
  se encima sobre el L en la misma celda de la rejilla con `opacity`). No incluye dibujo ni notas: esos viven en el
  reproductor. Nada de esta vista se guarda en disco.

- Hoja de contactos: ruta `#/f/<carpeta>/<clip>/sheet` (`showSheet`). Cuadrícula con filtros (todos / marcados /
  con nota), "1 de cada N" y columnas; las miniaturas son los propios JPG con `loading="lazy"`. La descarga dibuja
  todo en un canvas (casilla 480 px, reducida hasta que alto ≤ 15000 px y área ≤ 120 Mpx). Cada casilla enlaza a
  `#/f/<carpeta>/<clip>/frame/<n>` (n es 1-based), que abre el reproductor en ese frame.

- Modelos 3D (`#/models`, `#/models/<id>`, en `public/models.js`): subir `.glb`/`.fbx`/`.obj` o crear un maniquí de
  prueba; el usuario ajusta 21 articulaciones sobre una vista de frente y otra de perfil (con simetría) y Blender crea
  19 huesos (`hips`, `spine`, `chest`, `neck`, `head`, y por lado `shoulder`, `upper_arm`, `forearm`, `hand`, `thigh`,
  `shin`, `foot` con sufijo `.L`/`.R`), calcula los pesos, renderiza una pose de prueba y exporta GLB, FBX y .blend.

- Posar modelo (botón en el reproductor, `public/pose.js`): MediaPipe Pose detecta a la persona del frame **en el
  navegador** (opcionalmente dentro de un recuadro que dibuja el usuario) y envía los 33 puntos 3D a
  `POST /api/models/:id/pose`; `blender/pose.py` orienta los huesos, apoya el modelo en el suelo y exporta
  `posed.glb/.fbx/.blend` (la pose va como animación de 1 fotograma). Solo se guarda la última pose por modelo.
  Probado con 16 frames reales: detectó 14 sin ayuda y 1 más con recuadro (el otro tenía la cabeza fuera de cuadro).

- Animar modelo (botón *Animar* del reproductor, `public/anim.js`): detecta la pose en cada frame de un tramo (2–300),
  siguiendo a la persona con un recuadro alrededor de la detección anterior, y llama a `POST /api/models/:id/animate`.
  `blender/animate.py` interpola los frames sin detección, suaviza (gaussiano), y en modo "en el sitio" apoya cada
  frame en el suelo; en modo "con desplazamiento" usa la posición 2D de la cadera (solo sirve con cámara quieta).
  Exporta `anim.glb/.fbx/.blend` y renderiza `anim_preview/`. La lógica de posar es común: `blender/posing.py`.
  Probado: 21 frames de carrera, todos detectados; GLB y FBX coinciden con el .blend.

- Revisar con Claude (en el diálogo de posar): `claude-review.js` ejecuta `claude -p` (stream-json, sin herramientas,
  con `--json-schema`) y le envía 4 imágenes más la dirección de cada segmento; Claude devuelve direcciones nuevas o
  intercambio de lados, se aplican sobre los 33 puntos y se re-ejecuta `pose.py`. Endpoint `POST /api/models/:id/review`.
  Se eliminan las variables `ANTHROPIC_*`/`CLAUDE*` del proceso hijo para usar la suscripción; la API de pago solo si
  existe `FRAMEREF_API_KEY` (o `ANTHROPIC_API_KEY`) y el usuario la elige (ese modo no se ha probado).
  Probado: en una pose estropeada a propósito corrigió el muslo (55°→9°) y el brazo (137°→33°); una pose buena no la tocó.

## Arquitectura

- `server.js`: servidor Node sin dependencias. API REST bajo `/api`, sirve `public/` y `library/`
  (con soporte de Range para el video). Valida nombres de carpeta/clip para evitar salirse de `library/`.
- `public/app.js`: SPA en JS puro (módulo ES) con rutas por hash (`#/f/<carpeta>/<clip>`).
  **La extracción de frames ocurre en el navegador**: un `<video>` oculto + `<canvas>` hace seek por
  frame, genera un JPG y lo sube con `PUT` al servidor. No se usa ffmpeg.
- `models-api.js`: API `/api/models`; ejecuta Blender en segundo plano (uno a la vez). Lo busca en Steam o en
  `Program Files\Blender Foundation`; se puede forzar con la variable `BLENDER_PATH`. Probado con Blender 5.3.1.
- `blender/`: scripts de Python. `prepare.py` (une mallas, pies en z=0, frente hacia -Y, renders y propuesta de
  articulaciones), `rig.py` (esqueleto y pesos; si el cálculo automático falla usa una copia remallada, y en último
  caso el hueso más cercano), `mannequin.py`, `common.py`. Avisan con `FRAMEREF_OK` / `FRAMEREF_ERROR:`.
- Datos de modelos en `models/<id>/` (en `.gitignore`). Las coordenadas de articulaciones son de Blender (Z arriba).
- `instalar-detector.js`: descarga MediaPipe (`@mediapipe/tasks-vision` 1.3.0 y el modelo `heavy`, ~46 MB) a
  `public/vendor/` (en `.gitignore`). Es la única dependencia externa.
- `public/style.css`, `public/index.html`: interfaz oscura; el diálogo de extracción vive en `index.html`.
- Datos en `library/<carpeta>/<id>/` → `video.<ext>`, `meta.json` (título, ajustes, marcas, orden),
  `frames/00001.jpg…`. La carpeta `library/` está en `.gitignore` (son archivos personales).
- Preferencia de orden por carpeta en `localStorage` del navegador.

## Decisiones y límites conocidos

- Sin dependencias ni build: se inicia con `iniciar.bat` o `node server.js` (puerto 5173).
- Solo funcionan videos que el navegador pueda reproducir (MP4 H.264, WebM). ProRes/HEVC no.
- Velocidad de extracción medida con un MP4 real (960×720, 24 fps): ~27 frames/s, sin frames repetidos.
  Los WebM grabados por el navegador sí van lentos (~2 frames/s) por no tener índice de salto.
  ffmpeg en el servidor queda como alternativa solo si aparece un video problemático (.mov, HEVC).
- El ZIP de descarga se genera en el navegador, sin compresión (los JPG ya están comprimidos).
- El espejo no se guarda; los fps de reproducción y las marcas sí.
- La lógica de zoom/desplazamiento está duplicada: `showPlayer` la tiene inline (acoplada al dibujo) y la vista de
  comparar usa `createZoomView`. Si se toca una, revisar la otra; unificarlas es una limpieza pendiente.

## Convenciones

- Interfaz y textos en español. Código sin dependencias externas; mantenerlo así salvo que haya una razón fuerte.
- Para probar: arrancar con la configuración `frameref` de `.claude/launch.json` y limpiar los datos de prueba
  (borrar las carpetas creadas) al terminar.

## Ideas pendientes

Siguiente paso del objetivo principal: poder corregir a mano una pose o un frame de la animación, y revisar con
Claude los frames de una animación (hoy solo poses sueltas). También: pies que no resbalen, y ciclos en bucle.

Otras ideas. En este orden: cuadrícula/guías sobre el frame, importar
carpetas de imágenes, buscar videos por nombre, guardar el espejo.
