# FrameRef

Biblioteca local de referencias de video para estudiar animación frame a frame.

## Requisitos

- [Node.js](https://nodejs.org) 18 o superior (no hace falta instalar paquetes).
- Chrome, Edge o Firefox.

## Cómo iniciarla

Doble clic en `iniciar.bat`, o en una terminal:

```
node server.js
```

y abre <http://localhost:5173>. Solo escucha en tu equipo (127.0.0.1).

## Uso

1. Crea una carpeta en la barra lateral (por ejemplo *Caminatas*, *Saltos*, *Acting*).
2. Pulsa **Subir video** o arrastra un video a la carpeta.
3. Elige **fps**, **resolución**, **calidad JPG** y, si quieres, un **inicio/fin** para recortar.
4. Se extraen los frames y se abre el reproductor.

Atajos del reproductor:

| Tecla | Acción |
|---|---|
| ← / → | Frame anterior / siguiente |
| Shift + ← / → | Saltar 10 frames |
| Espacio | Reproducir / pausar |
| Inicio / Fin | Primer / último frame |
| O | Papel cebolla (muestra el frame anterior) |
| K | Marcar el frame como clave |
| [ / ] | Ir a la marca anterior / siguiente |
| M | Espejo horizontal |
| D | Descargar el frame actual (JPG) |
| Rueda del mouse | Zoom hacia el cursor |
| Arrastrar (con zoom) | Mover la imagen |
| Doble clic | Alternar ajustado / 100 % |
| + / - | Acercar / alejar |
| 0 / 1 | Ajustar a la pantalla / tamaño real (100 %) |

**Dibujar sobre el frame** (botón *✏ Dibujar* o tecla `P`): lápiz, línea, elipse y borrador, con
colores y grosor a elegir. Los dibujos se guardan por frame (en `drawings.json`), se pueden ocultar con `H`,
deshacer con `Ctrl+Z` y descargar junto al frame con *⬇ Frame con dibujo*. Con el papel cebolla activo se ve
tenue el dibujo del frame anterior. Mientras dibujas, la rueda sigue haciendo zoom y el clic central mueve la imagen.
Si re-extraes los frames de un video, sus dibujos se borran (los números de frame cambian).

**Notas** (botón *📝 Notas* o tecla `N`): una nota para cada frame (por ejemplo "aquí el peso cae sobre el
talón") y una nota general del video. Se guardan solas. Los frames con nota llevan un punto azul bajo la barra
de tiempo y el botón se subraya cuando el frame actual tiene nota. Al re-extraer se borran las notas por frame
(los números cambian) pero se conserva la nota general.

**Comparar** (botón *Comparar* en el reproductor): dos visores, cada uno con su carpeta, video, barra y zoom.
Sirve para poner tu referencia junto a tu animación, o dos poses del mismo video (elige el mismo video a los dos lados).
- *Sincronizar* (`S`): los dos avanzan a la vez **conservando la diferencia de frames** que tenían. Pon cada
  video en la misma pose, activa la sincronización y avanza.
- *Vincular zoom*: el zoom y el desplazamiento se copian de un visor al otro.
- *Superpuesto* (`V`): el video de la derecha, semitransparente, encima del de la izquierda.
- Las flechas mueven el visor activo (el último que tocaste, con borde naranja).

**Hoja de contactos** (botón *Hoja de contactos* en el reproductor): todos los frames de un video en una
cuadrícula para ver el movimiento completo de un vistazo. Puedes mostrar todos, solo los marcados o solo los que
tienen nota, tomar *1 de cada N* frames, cambiar las columnas y mostrar u ocultar números y dibujos. Los frames
marcados llevan un rombo naranja y los que tienen nota un punto azul. Un clic en un frame lo abre en el reproductor.
*⬇ Descargar hoja* guarda toda la cuadrícula como una sola imagen JPG (con números, marcas y dibujos si están
activados). Si son demasiados frames, la imagen se reduce sola para no pasar el límite del navegador.

El zoom se mantiene al cambiar de frame, para comparar la misma zona (una mano, un pie) de un frame a otro.

Descargas: **⬇ Descargar frame** baja el frame que estás viendo; **⬇ Marcados (.zip)** baja
solo los frames marcados con K; **⬇ Todos (.zip)** baja todos los frames del video.

### Organizar

- **Carpetas:** crear, renombrar y eliminar.
- **Videos:** renombrar, eliminar y **mover a otra carpeta** (menú *Mover a…* en el reproductor,
  o arrastrando la tarjeta sobre una carpeta de la barra lateral).
- **Ordenar** los videos de una carpeta: *Mi orden*, *Más recientes*, *Más antiguos* o *Nombre (A-Z)*.
  Si arrastras las tarjetas se guarda tu orden manual.

Puedes **re-extraer** un video con otros ajustes cuando quieras; el original se conserva.

## Dónde se guardan los datos

Todo queda en la carpeta `library/`:

```
library/<carpeta>/<id del clip>/
  video.mp4       video original
  meta.json       nombre, ajustes de extracción, marcas
  frames/00001.jpg …
```

Para hacer una copia de seguridad, copia la carpeta `library/`.

## Formatos

Los frames los extrae el navegador, así que el video debe poder reproducirse en él:
**MP4 (H.264)** y **WebM** funcionan siempre. Los `.mov` en ProRes o algunos HEVC no;
conviértelos antes a MP4 (por ejemplo con HandBrake).
