# Hoja de ruta: LinePipes — Mod de Minecraft (Forge 1.20.1)

Sitio estático que muestra el avance del mod LinePipes por hitos y fases. dev_mine (openbot-pm_vm) registra el avance y mine (PM de LinePipes) verifica cada fase de principio a fin y la marca como hecha con firma Ed25519 y capturas de evidencia.

## Uso

```bash
node herramientas/construir.mjs      # valida los datos y genera public/
node --test pruebas/*.test.mjs       # pruebas
node herramientas/plan.mjs --ayuda   # cambios al plan
node herramientas/avance.mjs --ayuda # actualizar avance
```

La guía completa está en `COMO-USAR.md`.

## Publicación (Render, sitio estático)

- Build: `node herramientas/construir.mjs`
- Publish: `public`
- Si los datos tienen un error, la construcción falla y Render conserva la versión anterior.
- `public/` se genera y no se guarda en git. `datos/capturas/` sí se guarda junto con `datos/validaciones.json`.

## Archivos

- `datos/proyecto.json`: nombre, descripción, roles, zona horaria y términos prohibidos.
- `datos/ruta.json`: hitos, fases y criterios.
- `datos/avance.json`: avance reportado por dev_mine (openbot-pm_vm).
- `datos/validaciones.json`: validaciones firmadas por mine (PM de LinePipes).
- `datos/capturas/`: capturas de evidencia de las fases verificadas.
- `datos/cambios.json`: historial de cambios al plan.
- `datos/validador_ed25519.pub`: clave pública del validador. La privada no está en el repositorio.
