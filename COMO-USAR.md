# Cómo usar la hoja de ruta

Motor de sitio estático para mostrar el avance de cualquier proyecto en tarjetas por hito, con sus fases. Hay dos papeles, configurables en `datos/proyecto.json`:

- **Quien reporta** (`reporta`) registra los detalles de lo hecho: estado, criterios que reporta, nota, rama, commit, dictamen y pruebas. Cuando una fase está lista, la deja `por_verificar` (lista para verificar). No puede marcarla como hecha ni subir capturas.
- **Quien verifica** (`validador`) prueba la fase de principio a fin, agrega la captura de evidencia y solo esa persona la marca como hecha, con firma Ed25519. Si no pasa, la rechaza con motivo y la fase vuelve a en curso.

Carpetas:
- La raíz es el motor limpio, con datos vacíos y sin llaves.
- `ejemplo-generico/datos/` es un proyecto de ejemplo distinto («Portal de proveedores»). Para verlo: copia esos archivos sobre `datos/` y ejecuta `node herramientas/construir.mjs`.

## Cómo se muestra

- Cada hito es una tarjeta con título, estado, barra, porcentaje de hecho y cuántas fases van hechas.
- Hito activo: alguna fase en curso, en revisión, lista para verificar o bloqueada. Sale abierto con sus fases. Los demás (pendientes o hechos) salen retraídos y se abren con un toque o con el teclado. Funciona sin JavaScript.
- No hay índice de hitos ni fases. «Bloqueado» solo aparece si hay algo bloqueado. «Qué espera de…» sale retraído. Los cambios al plan y la bitácora quedan al final, retraídos.
- Cada fase dice si está hecha o no hecha, y una línea con lo que reporta quien reporta, por ejemplo «Equipo reporta 2 de 3 criterios; falta que Revisora la verifique». El detalle se abre al tocarla.
- En una fase hecha se ve la miniatura de cada captura con su descripción; carga diferida y se amplía al tocarla.

## Cómo se calcula el avance

- **Hecho** = fases marcadas como hechas por quien verifica / total de fases. Igual por hito y en el total; lo cancelado no cuenta.
- Una fase está hecha solo si su última verificación firmada dice «validada», trae al menos una captura y el resumen de la prueba de principio a fin, y ni el avance ni la definición cambiaron después.
- Se redondea hacia abajo; solo llega a 100 % si todas las fases están hechas.
- Lo reportado se muestra con palabras, sin porcentaje.

## 1. Iniciar un proyecto

Copia esta carpeta con otro nombre y, dentro de ella:

```bash
node herramientas/iniciar.mjs --nombre "Mi proyecto" --validador "Quien verifica" --reporta "Quien reporta" --responsable "Quién decide" --clave-privada /ruta/fuera/del/proyecto/validador_ed25519.pem --forzar
```

La clave privada queda fuera del proyecto con permisos 600. La pública queda en `datos/validador_ed25519.pub`. Si la borraste, `validar-fase.mjs` la vuelve a crear al firmar.

Después ajusta en `datos/proyecto.json` la descripción, los roles, la zona horaria, las horas para el aviso de desactualizado, «Qué espera de…» y los términos prohibidos.

Crea el plan:

```bash
node herramientas/plan.mjs hito-agregar --nombre "Primer hito" --objetivo "Qué queda funcionando" --quien "Quién lo pidió" --motivo "Plan inicial"
node herramientas/plan.mjs fase-agregar --hito H1 --nombre "Primera fase" --logro "Qué se logra" --responsable "Equipo" --criterio "Criterio verificable" --criterio "Otro criterio" --quien "Quién lo pidió" --motivo "Plan inicial"
```

## 2. Publicar en Render

Crea un sitio estático desde el repositorio:
- Build command: `node herramientas/construir.mjs`
- Publish directory: `public`

Si los datos tienen un error, la construcción termina con error y Render conserva la versión anterior. `public/` se genera y no se guarda en git. Guarda `datos/capturas/` en git junto con `datos/validaciones.json`.

## 3. Registrar detalles (quien reporta)

```bash
node herramientas/avance.mjs --fase H1-F1 --estado en_curso --nota "Qué se está haciendo"
node herramientas/avance.mjs --fase H1-F1 --estado en_auditoria --rama "rama" --commit "id" --pruebas "resultado"
node herramientas/avance.mjs --fase H1-F1 --cumplido H1-F1-C1
node herramientas/avance.mjs --fase H1-F1 --estado por_verificar --dictamen "id del dictamen"
node herramientas/avance.mjs --fase H1-F1 --estado bloqueada --bloqueo "Qué la detiene"
node herramientas/construir.mjs
```

Estados: `pendiente`, `en_curso`, `en_auditoria` (en revisión), `por_verificar` (lista para verificar), `bloqueada`. El estado «terminada» ya no existe: `avance.mjs` lo rechaza y la construcción falla si aparece en `datos/avance.json`.

## 4. Cambiar el plan

```bash
node herramientas/plan.mjs listar
node herramientas/plan.mjs hito-editar --id H1 --nombre "Nuevo nombre" --quien "..." --motivo "..."
node herramientas/plan.mjs fase-editar --id H1-F1 --logro "Nuevo objetivo" --quien "..." --motivo "..."
node herramientas/plan.mjs criterio-agregar --fase H1-F1 --texto "Nuevo criterio" --quien "..." --motivo "..."
node herramientas/plan.mjs criterio-editar --id H1-F1-C1 --texto "Texto corregido" --quien "..." --motivo "..."
node herramientas/plan.mjs mover --id H1-F2 --posicion 1 --quien "..." --motivo "..."
node herramientas/plan.mjs cancelar --id H1-F2 --quien "..." --motivo "..."
node herramientas/plan.mjs reabrir --id H1-F2 --quien "..." --motivo "..."
```

- Los ids nunca se reutilizan ni se renumeran; el orden visible es el campo `orden`.
- Nada se borra: se cancela con motivo. Lo cancelado sale del total y se puede consultar en «Cancelados».
- Cada cambio queda en `datos/cambios.json` con fecha, quién lo pidió, antes/después y motivo, y aparece en «Cambios al plan».
- Cambiar nombre, objetivo, responsable, dependencias o criterios de una fase hecha hace que deje de contar hasta verificarla otra vez. Cambiar solo el orden no la afecta.

## 5. Verificar (quien verifica)

Solo quien verifica, con su clave privada:

```bash
node herramientas/validar-fase.mjs --fase H1-F1 --resultado validada \
  --captura ruta/captura.png --captura-descripcion "Qué muestra la captura" \
  --probado "Qué se probó de principio a fin" --resultado-prueba "Qué resultado dio" \
  --commit-probado "id del commit probado" --clave /ruta/fuera/del/proyecto/validador_ed25519.pem
node herramientas/validar-fase.mjs --fase H1-F1 --resultado rechazada --motivo "Qué falta" --clave /ruta/fuera/del/proyecto/validador_ed25519.pem
node herramientas/construir.mjs
```

- Para marcar hecha hacen falta al menos una captura con descripción y el resumen de la prueba (qué se probó, resultado, commit probado y fecha). Para varias capturas, repite `--captura` y `--captura-descripcion` en el mismo orden.
- Las capturas deben ser PNG, JPEG o WebP reales, de hasta 3 MB y hasta 8000 píxeles por lado. Se les quitan los metadatos y se guardan en `datos/capturas/` con nombre por fase (`H1-F1-1.png`).
- Al rechazar, el motivo es obligatorio y la captura es opcional. La página muestra la fase otra vez en curso, con el motivo.
- La firma cubre el avance de la fase, su definición (nombre, objetivo, responsable, dependencias y criterios), el resumen de la prueba y el sha256, la descripción, la fecha y el commit de cada captura. Si cualquiera cambia después, la fase deja de contar o la construcción falla. Una firma alterada, una captura cambiada o faltante, o una ruta fuera de `datos/capturas/` hacen fallar la construcción.

### Qué debe mostrar una captura

- Solo datos de prueba: nada de empresas o clientes reales, RFC, correos, accesos, direcciones internas ni secretos.
- El resultado de lo que promete la fase, con la pantalla real funcionando.
- En fases sin pantalla (dictámenes, respaldo, configuración), una captura legible del resultado de la prueba o de la revisión, sin datos sensibles.
- No uses imágenes generadas ni armadas como evidencia.

## Parches menores

Las correcciones, los errores y los ajustes se registran como parches menores en `datos/parches.json`. Quien verifica firma cada parche con:

```
node herramientas/validar-parche.mjs --datos borrador.json --clave /ruta/fuera/del/proyecto/validador_ed25519.pem
```

El formato del borrador está al inicio de `herramientas/validar-parche.mjs`. La firma Ed25519 cubre todo el parche, incluidas sus capturas. Los parches aparecen en su propia sección; el conteo de avance solo incluye las fases de los hitos. Si se altera un parche o una de sus capturas, la construcción falla.

## Pruebas

```bash
node --test pruebas/*.test.mjs
```
