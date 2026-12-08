# ytm - likes de YouTube Music por CLI

CLI de Playwright que abre tu Chrome real (con tu sesion de Google guardada) y gestiona los likes de YouTube Music. Funciona con cualquier cuenta de Google.

## Instalacion

```bash
cd ytm-cli
npm install        # solo la primera vez
npm link           # instala el comando global `ytm`
```

Requisitos: Node.js 18+ y Google Chrome instalado.

## Uso rapido

```bash
# 1. Inicia sesion UNA vez por cuenta
ytm login --profile=~/.ytm/micuenta

# 2. Que cuenta hay activa y si la sesion sigue viva
ytm whoami

# 3. Estado de una lista (o de tu "Me gusta" con LM)
ytm status "https://music.youtube.com/playlist?list=PLxxxx"

# 4. Dar like a lo que falta
ytm like PLxxxx
```

Cada cuenta vive en su propio perfil (`--profile`), asi que puedes alternar cuentas sin volver a hacer login.

## Comandos

| Comando | Que hace |
|---|---|
| `login` | Abre Chrome en el login de Google y espera a detectar la sesion. |
| `whoami` | Muestra la cuenta con sesion activa en el perfil. |
| `status` | Solo lectura: que tiene like y que falta. Alias: `verify`. |
| `like` | Da like a lo que falta. Pase rapido por defecto y repaso por pagina de lo que YouTube revierta. |
| `relike` | Repone el like de todas (renueva su fecha; sirve para reordenar). |
| `unlike` | Quita likes. |

## Opciones

| Opcion | Descripcion |
|---|---|
| `--page` | Fuerza cancion a cancion (lento, maxima persistencia) |
| `--row` | Fuerza solo el pase rapido (sin repaso posterior) |
| `--order=playlist` | Con `relike`: procesa del final al principio para que "Me gusta" quede en el mismo orden que la playlist |
| `--match=<regex>` | Filtra por titulo o artista |
| `--from=N` / `--limit=N` | Tramo de piezas (piezas unicas: las repetidas cuentan una vez) |
| `--dry-run` | No pulsa nada, solo informa |
| `--profile=<dir>` | Perfil por cuenta (def: `.profile`) |
| `--pause-min` / `--pause-max` | Pausa entre acciones en ms (def 700-1600) |
| `--report=<base>` | Reporte `.json` + `.csv` (se escribe en la carpeta actual) |
| `--headless` | Sin ventana (recomendado para `status`) |

## Ejemplos

```bash
ytm status LM --headless --limit=50
ytm like PLxxxx
ytm like PLxxxx --match="Daft Punk" --dry-run
ytm like PLxxx --from=100 --limit=50
ytm unlike PLxxxx
ytm relike PLxxxx --order=playlist
ytm like ids.txt            # fichero con IDs o URLs, una por linea
```

## Estructura del repositorio

```
ytm-cli/
├── ytm.js                el CLI (autocontenido)
├── package.json
├── README.md
├── dev/                  scripts del desarrollo original (no necesarios para usar el CLI)
│   ├── output/           jsons, csvs y logs generados por los runs
│   └── screenshots/     capturas de depuracion
└── raspberry/           scripts ajenos al CLI (rescate de una SD de Raspberry Pi)
```

## Notas

- `like` a veces no persiste desde la fila de la lista: YouTube lo muestra en verde pero al recargar no esta. Por eso el comando hace un repaso automatico por pagina de lo que se le haya resistido. Con `--row` te saltas el repaso; con `--page` lo haces todo lento y seguro.
- El orden de "Me gusta" va por fecha del like (lo mas reciente arriba). `relike --order=playlist` repone el like del final de la playlist al principio, asi que "Me gusta" queda en el mismo orden que la playlist.
- Hay piezas retiradas del catalogo que no tienen boton de like: se reportan como `no-button`.
- Para desinstalar: `npm uninstall -g ytm-cli` y borrar la carpeta.

## Troubleshooting

- `command not found: ytm` -> ejecuta `npm link` en la carpeta del proyecto y comprueba que el bin de npm este en tu PATH.
- `ERROR: no hay sesion guardada` -> la sesion caduco o el perfil es nuevo: `ytm login --profile=...`.
- La primera apertura tras el login puede no ver la sesion (Chrome aun esta volcando las cookies a disco). Vuelve a lanzar el comando.
- Si Google muestra "este navegador no es seguro" al iniciar sesion, reintentalo o usa otro metodo de verificacion.
