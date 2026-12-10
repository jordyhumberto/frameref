# FrameRef

Aplicación web local para **aprender animación a partir de videos de referencia**: estudia un video
frame a frame y pasa el movimiento a un personaje 3D.

## Qué puedes hacer

- **Biblioteca de referencias:** carpetas de videos con reproductor frame a frame, papel cebolla, zoom,
  dibujo y notas sobre cada frame, comparación lado a lado y hoja de contactos.
- **Ponerle huesos** a un personaje humanoide que no los tiene.
- **Posar el personaje** copiando la pose de la persona en un frame.
- **Animar el personaje** con un tramo de video, y descargarlo en GLB, FBX o Blender.
- **Revisar la pose con Claude** (opcional): compara la foto con el modelo y corrige los errores.
  [Cómo conectar tu cuenta](#conectar-tu-propia-cuenta-de-claude).

Todo funciona en tu equipo, sin cuentas ni nube. La única excepción es la revisión con Claude, y solo
cuando pulsas su botón.

## Requisitos

- [Node.js](https://nodejs.org) 18 o superior (no hace falta instalar paquetes).
- Chrome, Edge o Firefox.
- Solo para los modelos 3D: [Blender](https://www.blender.org) (probado con la versión 5.3).
- Solo para detectar poses: el detector MediaPipe, que se instala una vez con `node instalar-detector.js`.

## Cómo iniciarla

```
git clone https://github.com/jordyhumberto/frameref.git
cd frameref
node instalar-detector.js
```

Después, doble clic en `iniciar.bat`, o en una terminal:

```
node server.js
```

y abre <http://localhost:5173>. Solo escucha en tu equipo (127.0.0.1).

## Conectar tu propia cuenta de Claude

Solo hace falta para el botón **✨ Revisar con Claude**; todo lo demás funciona sin cuenta.

Este repositorio **no incluye ninguna cuenta ni clave**. La app ejecuta el programa Claude Code instalado en
tu computadora, y cada persona usa lo suyo.

### Paso 1: instalar Claude Code

En Windows, abre PowerShell y ejecuta:

```powershell
irm https://claude.ai/install.ps1 | iex
```

Para macOS, Linux u otras formas de instalarlo, mira la
[guía oficial](https://code.claude.com/docs/en/setup). Cierra la terminal, abre una nueva y comprueba:

```powershell
claude --version
```

### Paso 2: conectar tu cuenta

Elige **una** de las dos opciones.

#### Opción A: clave de API (recomendada si descargaste este proyecto)

Se paga por uso, aparte de cualquier suscripción.

1. Entra en <https://platform.claude.com>, crea tu cuenta y añade saldo.
2. En **API Keys**, crea una clave y cópiala.
3. Guárdala en tu equipo (cambia `tu-clave` por la tuya):

   ```powershell
   setx FRAMEREF_API_KEY "tu-clave"
   ```

4. Cierra la terminal y la app, y vuelve a abrir la app.
5. Al revisar una pose, elige **API de pago** en el selector que aparece junto al botón.

No escribas la clave dentro de los archivos del proyecto ni la subas a git.

#### Opción B: tu suscripción de Claude (uso personal)

1. En una terminal, escribe:

   ```powershell
   claude
   ```

2. Dentro, escribe `/login`, elige tu cuenta de Claude y autoriza en el navegador.
3. Sal con `/exit` y abre la app. No hay que configurar nada más.

> **Importante:** esta opción es solo para tu uso personal, en tu equipo y con tu cuenta. Anthropic no permite
> que aplicaciones de terceros ofrezcan el acceso con la suscripción de claude.ai sin su autorización. Si vas a
> distribuir la app o usarla para dar un servicio a otras personas, usa la opción A.

### Paso 3: probar

Abre un video, pulsa **🧍 Posar modelo**, luego **Aplicar pose** y por último **✨ Revisar con Claude**.

| Problema | Solución |
|---|---|
| "No encontré Claude Code" | Repite el paso 1 y reinicia la app. Si está instalado en otro sitio, define `CLAUDE_PATH`. |
| "Claude Code no tiene sesión iniciada" | Opción B: ejecuta `claude` y `/login`. Opción A: comprueba que elegiste **API de pago**. |
| "La clave de API no es válida" | Crea una clave nueva y repite el `setx` de la opción A. |
| No aparece el selector **API de pago** | La app no ve tu clave: cierra la ventana de la app y la terminal, y ábrelas de nuevo. |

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

## Modelos 3D: ponerle huesos a un personaje

Necesita [Blender](https://www.blender.org) instalado (no hace falta abrirlo).

1. Entra en **🦴 Modelos 3D** y sube un `.glb`, `.fbx` u `.obj` (o pulsa *Crear maniquí de prueba*).
   El personaje debe estar de pie, con los brazos y las piernas separados del cuerpo (pose T o A).
2. Arrastra los puntos hasta cada articulación, de frente y de perfil. Si no mira de frente, usa *Girar 90°*.
3. Pulsa **Crear huesos**. Revisa la pose de prueba y, si algo se deforma mal, mueve los puntos y repite.
4. Descarga el resultado en **GLB**, **FBX** o **.blend**.

Los modelos se guardan en la carpeta `models/`. Si Blender no se encuentra, define la variable de entorno
`BLENDER_PATH` con la ruta de `blender.exe`.

## Posar un modelo con un frame de referencia

La primera vez, descarga el detector de poses (unos 46 MB; luego funciona sin internet):

```
node instalar-detector.js
```

1. Abre un video, ve al frame que te interesa y pulsa **🧍 Posar modelo**.
2. Comprueba que el esqueleto dibujado coincide con la persona. Si no la encuentra o está lejos,
   arrastra un recuadro a su alrededor.
3. Elige un modelo con huesos y pulsa **Aplicar pose**.
4. Descarga el modelo ya posado en GLB, FBX o .blend.

La profundidad se estima a partir de una sola imagen, así que conviene revisar la vista *Desde un lado*.
Funciona mejor con el cuerpo entero a la vista; no sirve para personajes que no sean humanos.

## Revisar la pose con Claude

Antes, [conecta tu cuenta](#conectar-tu-propia-cuenta-de-claude).

Después de aplicar una pose, pulsa **✨ Revisar con Claude**. Claude compara la foto, el esqueleto detectado y el
modelo visto desde dos ángulos; si algo no coincide (un brazo hacia otro lado, piernas intercambiadas), lo corrige
y te explica qué cambió. Con **Deshacer corrección** vuelves a la pose anterior. Suele tardar entre 5 y 30 segundos.

Al revisar se envían a Anthropic un recorte del frame y las imágenes del modelo. Por defecto se usa el modelo
`sonnet`; se puede cambiar con la variable `FRAMEREF_CLAUDE_MODEL`.

## Animar un modelo con un tramo de video

1. En el reproductor, ve al frame donde empieza el movimiento y pulsa **🎬 Animar**.
2. Elige hasta qué frame (hasta 300) y el modelo. Si hay varias personas, dibuja un recuadro sobre la que quieras.
   - **En el sitio:** el modelo no avanza; ideal para ciclos de caminata o carrera.
   - **Con desplazamiento:** avanza y salta como en el video. Solo funciona bien si la cámara no se mueve.
3. Pulsa **Crear animación**. Verás el video y el modelo reproduciéndose juntos.
4. Descarga la animación en GLB, FBX o .blend.

Elige tramos continuos (sin cortes de cámara) y con la persona entera a la vista. Si el movimiento se ve
brusco, vuelve a extraer el video con más fps; si tiembla, sube el *Suavizado*.

## Tiempos aproximados

Medido en un portátil con RTX 4050: crear los huesos tarda unos segundos, y animar un tramo de 24 frames
unos 6 segundos. Los tramos más largos tardan en proporción (300 frames, alrededor de un minuto).

## Dónde se guardan los datos

Los videos quedan en la carpeta `library/`:

```
library/<carpeta>/<id del clip>/
  video.mp4       video original
  meta.json       nombre, ajustes de extracción, marcas
  frames/00001.jpg …
```

Los modelos 3D, con sus huesos, poses y animaciones, quedan en `models/<id>/`.

Para hacer una copia de seguridad, copia las carpetas `library/` y `models/`. Ninguna de las dos se sube a git.

## Formatos

Los frames los extrae el navegador, así que el video debe poder reproducirse en él:
**MP4 (H.264)** y **WebM** funcionan siempre. Los `.mov` en ProRes o algunos HEVC no;
conviértelos antes a MP4 (por ejemplo con HandBrake).
