# Ronda a través del tiempo

Explora Ronda desde el 25 000 a. C. hasta 2026. El recorrido en Three.js dura 5 minutos y 3 segundos a velocidad normal. Puedes pararlo en cualquier fecha, elegir una de las 22 vistas o recorrer la ciudad a pie.

![Puente Nuevo y cauce del Guadalevín en la reconstrucción de 1793](docs/puente-1793.webp)

## Ejecutar

Se necesita una versión reciente de Node.js compatible con Vite 8 y un navegador con WebGL 2. El repositorio incluye los modelos y las imágenes que usa el sitio.

```sh
npm ci
npm run dev
```

Para probar la versión de producción, ejecuta los dos comandos siguientes y abre <http://127.0.0.1:5319/>. El directorio `dist/` contiene el sitio estático. Conserva los nombres y las rutas relativas de los archivos de datos.

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 5319
```

## Explorar la ciudad

- **Tiempo**. Pulsa el botón de reproducción o la barra espaciadora. Arrastra la línea de tiempo o pulsa las flechas izquierda y derecha. Puedes cambiar de cámara durante la reproducción.
- **Música**. El altavoz de la línea de tiempo permite silenciar la música sin parar el recorrido. Regula el volumen en Ajustes. El navegador recuerda el silencio y el último volumen audible si admite almacenamiento local. [Mezcla y pruebas de sonido](docs/music.md).
- **Vistas**. Prueba Puente Nuevo desde el río, los paseos de la Alameda, la plaza de toros y la plaza del Socorro. Algunas vistas aparecen a partir de la fecha que corresponde a cada lugar.
- **Órbita**. Arrastra para girar. Usa la rueda o dos dedos para acercarte. Con el ratón, usa el botón derecho para desplazar la vista y haz doble clic para ir a un punto.
- **Paseo y Vuelo**. En una pantalla táctil, usa el mando para avanzar y otro dedo para mirar. Con teclado, usa W, A, S y D para moverte y Mayús para acelerar. En Vuelo, Q y E cambian la altura. El paseo sigue el relieve y los tableros de los puentes. Los edificios no tienen un sistema completo de colisiones.
- **Cine**. La cámara recorre la ciudad. Los dispositivos con presupuesto gráfico reducido y los navegadores con reducción de movimiento empiezan en Órbita. Una vista inmóvil y en pausa deja de pedir fotogramas.
- **Ajustes**. Elige la luz, el nivel de detalle y la visibilidad de los nombres. El selector de idioma está junto al año. Un enlace como `?lang=en#year=1793` tiene prioridad sobre el idioma guardado. También se puede usar `?lang=es`.

![La ciudad, el Tajo y la Serranía en la vista de 2026](docs/ronda-2026.webp)

## Resolución y memoria

El modo **Auto** usa la densidad de la pantalla y limita el número total de píxeles. Baja el detalle si se acumulan fotogramas lentos y vuelve a subirlo si el movimiento se mantiene fluido. Una cadencia estable de 30 Hz no activa la reducción.

| Perfil inicial | Densidad máxima | Píxeles por fotograma | Sombra | Ancho del cielo | Fotos de detalle |
| --- | ---: | ---: | ---: | ---: | ---: |
| Escritorio | 2× | 8,29 M (4K) | 4096 | hasta 8192 | 3 de hasta 4096 px |
| Tableta con lado corto de al menos 700 px y sin aviso de poca memoria | 2× | 3,6 M | 1024 | 4096 | 3 de hasta 2048 px |
| Teléfono o memoria declarada de hasta 4 GB | 2× | 1,75 M | 1024 | 4096 | 3 de hasta 2048 px |
| Hasta 2 GB o límite gráfico inferior a 4096 px | 2× | 1 M | 1024 | 2048 | 1 de hasta 2048 px |

En una pantalla de escritorio de densidad 1, el nivel alto usa hasta 1,25 muestras por eje. En un teléfono de 390 × 844 con densidad 3, Auto empieza en 780 × 1688 y **Alto** permite hasta 975 × 2110. En una tableta de 1024 × 1366 con densidad 2, Auto empieza en 1642 × 2191 y Alto permite 2048 × 2732. El límite del navegador siempre tiene prioridad.

Las tres fotos de detalle disponen de un máximo de 64 MiB en móvil y 256 MiB en escritorio. El perfil más pequeño reserva 21,33 MiB. El cálculo incluye la descarga en curso y los niveles de reducción de cada textura. Las vistas previas, los materiales, el cielo, la geometría y los búferes de dibujo consumen memoria adicional. **Ligero** libera las fotos de detalle. Después de recuperar el contexto WebGL, la aplicación vuelve a Ligero. Si el navegador no lo recupera, el botón **Recargar** permite intentarlo de nuevo.

En móviles la escena se dibuja directamente en la pantalla. En escritorio, si el navegador admite búferes de coma flotante, se calcula la oclusión ambiental a media resolución. En el nivel alto se usa multimuestreo de hasta 4× si la imagen tiene como máximo 2,6 millones de píxeles.

[Mediciones, comparación con la versión anterior y pruebas reproducibles](docs/performance/README.md)

Para guardar una imagen de 2880 × 1800 sin controles, inicia la vista previa en el puerto 5319 y ejecuta el primer comando. El segundo guarda todas las vistas disponibles en 2026. La captura espera a que se descarguen las fotos de detalle de cada vista.

```sh
export SCENE_URL=http://127.0.0.1:5319
VIEW=puente DPR=2 CLEAN=1 node tools/shot.mjs /tmp/puente.png 1793
CLEAN=1 bash tools/views.sh /tmp/ronda 2026
```

## Qué se conoce y qué se ha reconstruido

- **Terreno**. Los 4 × 4 km centrales parten del MDT05 del IGN. En el Tajo se ajustaron 19 984 muestras de una cuadrícula de 2,5 m a partir de franjas de altitud del MDT02, ortofotos y trazados de OpenStreetMap. El cauce, los pasos bajo los arcos, la cascada, las terrazas y las pendientes más abruptas son aproximaciones. La malla no equivale a un levantamiento de 2,5 m. El fondo de 32 × 32 km usa el MDT25. [Modelo del puente, el río y el Tajo](docs/puente-nuevo-detail.md).
- **Edificios**. La forma de las parcelas y el número de plantas proceden del Catastro. En los barrios antiguos, el año del Catastro puede corresponder a una reforma. Las fechas anteriores a 1900, los acabados, los balcones y las cubiertas son estimaciones. El contador de 2026 suma 16 039 piezas genéricas. Una parcela puede tener varias piezas. Se excluyen las piezas que se han sustituido por modelos específicos, como los monumentos y el Parador.
- **Plaza de España**. El antiguo Ayuntamiento y el mercado aparecen a partir de 1956, la primera referencia aérea local usada para este conjunto. Esta fecha indica cuándo se incorporan al modelo y puede diferir del año de construcción. El mercado desaparece en 1974 y el ala del Parador aparece en 1994. Se ha reconstruido la terraza del jardín porque el modelo de terreno situaba la piscina unos 60 m por debajo de su posición en el borde del Tajo.
- **Paisaje**. La vegetación prehistórica es ilustrativa. La transición a campos de cultivo, los árboles inferidos de ortofotos y el cielo fotográfico representan una interpretación. La fotografía del entorno de la Serranía es moderna en todas las épocas.
- **Fotografías**. Antes de 1935 se usa un paisaje rural derivado de una ortofoto con la ciudad enmascarada. La transición a las siguientes imágenes es gradual. Se usan el Vuelo Americano de 1956–57, el Interministerial de 1973–86, la ortofoto de 2004 y el mosaico moderno. El año de la barra es el de la escena. Puede diferir del año de vuelo de la imagen de fondo.
- **Detalle reciente**. Desde 2022 se muestran los elementos urbanos cartografiados, los balcones próximos y las cubiertas con fotografía aérea. Desde 2025, once zonas disponen de imágenes de mayo de 2025 a 15 cm por píxel. Cada recorte cubre 307,2 × 307,2 m. El exportador comprueba fecha y resolución en el centro de cada zona. La imagen general y las zonas contiguas pueden ser anteriores.
- **Monumentos**. La plaza de toros se inauguró en 1785. La portada de 1788 mira hacia el puente hasta su traslado en 1923. En el Socorro se distinguen la iglesia anterior a 1936, el periodo sin iglesia y la reconstrucción de 1950–56. La posición de los edificios desaparecidos, las alturas, las etapas de construcción y los detalles ornamentales son aproximados.
- **Plaza del Socorro**. Las posiciones de la fuente y los ocho bancos de piedra proceden de OpenStreetMap. El dibujo del pavimento y las terrazas se han aproximado a partir de la ortofoto de mayo de 2025. El mobiliario forma parte de la capa moderna. La fecha de inicio de esta capa no indica el año de instalación.

## Datos y reproducción

Las coordenadas de origen están en ETRS89 / UTM 30N (EPSG:25830). El origen local es 306617 E, 4068323 N. La escena usa metros, con X hacia el este, Z hacia el sur e Y respecto a 600 m sobre el nivel del mar.

Los exportadores usan [uv](https://docs.astral.sh/uv/). Se ejecutan desde la raíz con `uv run scripts/nombre.py`. Solo hacen falta para regenerar datos. Las descargas se guardan en `raw/`. Los servicios de cartografía cambian con el tiempo. Comprueba las fechas de los vuelos antes de sustituir los archivos incluidos.

| Script | Resultado |
| --- | --- |
| `fetch_raster.py`, `fetch_hires.py`, `export_terrain.py` | MDT05, ortofotos generales y recorte del centro |
| `process_buildings.py`, `grid_view.py` | Piezas del Catastro y referencia para los barrios de `zones.json` |
| `make_landscape.py` | Paisaje rural, máscara urbana, árboles y fotos WebP |
| `fetch_tajo.py`, `fetch_railway.py`, `fetch_northeast.py` | Cauce, vías y detalle de los sectores |
| `fetch_modern.py`, `fetch_alameda.py` | Elementos de OpenStreetMap y cinco paseos de la Alameda |
| `export_gorge.py` | Correcciones dispersas de altitud en `gorge.bin` |
| `export_scenery.py terrain` | Máscara de ciudad, oclusión y humedad de ribera. Regenerar después del relieve o del cauce |
| `export_scenery.py sierra sky rock bark` | Horizonte, cielo, roca del Tajo y corteza |
| `export_pbr.py`, `export_scenery.py materials` | Materiales y versiones ligeras, incluida la fotografía del puente |
| `export_mobile_textures.py` | Vistas previas y recortes de detalle de 600 m |
| `export_closeups.py` | Once recortes PNOA definidos en [closeups.json](src/closeups.json) |

Al compilar, Vite comprime sin pérdida las alturas, las correcciones del Tajo y los árboles. Comprueba que los datos restaurados coinciden con los originales. Si el navegador no puede descomprimir un archivo, utiliza su versión original.

## Fuentes y licencias

- [Instituto Geográfico Nacional](https://pnoa.ign.es/) y [CNIG](https://centrodedescargas.cnig.es/) · MDT05, MDT02, MDT25 y ortofotos PNOA. © Instituto Geográfico Nacional, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Se han recortado y reproyectado las imágenes y se han ajustado el color y el relieve.
- [Dirección General del Catastro](https://www.catastro.hacienda.gob.es/webinspire/index.html) · Edificios INSPIRE. © [Colaboradores de OpenStreetMap](https://www.openstreetmap.org/copyright) · Trazados y elementos urbanos, ODbL.
- [Archivo de la Real Maestranza](https://www.rmcr.org/2020/04/17/portada-de-la-plaza-de-toros-de-la-real-maestranza-de-ronda/) · Fechas y orientación de la portada. [Iglesia del Socorro](https://es.wikipedia.org/wiki/Iglesia_del_Socorro_(Ronda)) · Historia y disposición de las dos iglesias. [Parador de Ronda](https://es.wikipedia.org/wiki/Parador_de_Ronda) · Transformación de la plaza y del antiguo mercado. Las fichas de cada época incluyen las demás fuentes.
- [Puente y roca del Tajo](public/textures/photo/README.md) · Fotografías de Joe Mabel, CC BY-SA 3.0, y Tesla Delacroix, CC BY-SA 4.0. Se han adaptado al modelo. La fotografía del puente se reutiliza en las dos caras. Las licencias de las imágenes de la galería figuran en sus fichas.
- [Poly Haven](https://polyhaven.com/) · Materiales y [cielo](public/textures/sky/README.md), CC0. Corteza de plátano de Dimitrios Savva. Cielo de Greg Zaal y Jarod Guest. Fuentes locales [Inter](public/fonts/inter-OFL.txt) y [Cormorant Garamond](public/fonts/cormorantgaramond-OFL.txt), SIL OFL 1.1.
