# Herramientas de los agentes

Un agente trabaja con herramientas: lee archivos, ejecuta comandos o llama a otros servicios. El scheduler no interpreta ninguna. Solo hace que cada llamada espere su permiso, igual que cada llamada al modelo.

Sin configurar nada, los agentes tienen una sola herramienta, `anotar`, que deja un avance en la conversación. Quien instala el scheduler decide qué más se abre.

## Habilitar herramientas

Crea `herramientas.json` en `DATA_DIR`, o indica otra ruta con la variable `TOOLS_CONFIG`, y reinicia el servicio:

```json
{
  "tools": ["read", "write", "edit", "bash"],
  "mcpServers": {
    "archivos": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/datos"]},
    "tickets": {"url": "https://mcp.ejemplo.cl/mcp", "headers": {"Authorization": "Bearer …"}}
  }
}
```

| Campo | Contenido |
| --- | --- |
| `tools` | Herramientas de Pi Durable: `read` lee archivos, `write` los escribe, `edit` los modifica y `bash` ejecuta comandos. |
| `mcpServers` | Servidores MCP, con el formato que usan otros clientes. Un servidor local lleva `command`, `args`, `env` y `cwd`. Uno remoto lleva `url` y `headers`. Ambos admiten `timeoutMs` por llamada; por defecto, 5 minutos. |

Cada herramienta de un servidor MCP se ofrece como `mcp__<servidor>__<herramienta>`. Los caracteres del nombre que un modelo no admite se cambian por `_`. Si un servidor no responde al arrancar, el servicio parte sin sus herramientas y lo informa en `GET /api/tools`.

Un archivo con un campo desconocido o un valor inválido detiene el arranque, con el motivo.

## Elegirlas en cada ejecución

`GET /api/tools` lista lo disponible:

```json
{
  "tools": [
    {"name": "anotar", "description": "Registra un avance intermedio del trabajo.", "source": "scheduler"},
    {"name": "bash", "description": "Execute a bash command in the current working directory. …", "source": "pi"},
    {"name": "mcp__tickets__buscar", "description": "Busca tickets.", "source": "mcp:tickets"}
  ],
  "servers": [{"name": "tickets", "connected": true, "tools": 1}],
  "workspaces": "/ruta/a/data/workspaces",
  "config": "/ruta/a/data/herramientas.json"
}
```

Una aplicación nombra las que quiere en `agent.tools` de `POST /api/runs`. El agente solo recibe esas. Con `[]` no recibe ninguna. Un nombre que no está disponible devuelve 400.

En `POST /api/batches`, un lote con modelo real recibe todas las disponibles, o las de su campo `tools` si lo trae.

## Cómo se reparten los turnos

Cada llamada a una herramienta es un paso y necesita su propio permiso. Si el modelo pide varias en una misma respuesta, corren de a una. Entre una y otra hay un punto seguro, donde la ejecución puede ceder su cupo a otra más urgente.

Una herramienta en curso no se interrumpe para ceder: la ejecución cede cuando la llamada termina. Un comando largo retrasa la cesión todo lo que dure.

## Dónde trabajan

Cada ejecución que recibe herramientas del instalador parte en una carpeta propia, `DATA_DIR/workspaces/<id>`. Las rutas relativas de `read`, `write`, `edit` y `bash` se resuelven ahí. La carpeta queda después de terminar y se borra junto con la ejecución, cuando vence la [retención](api.md#retención).

Esa carpeta es un punto de partida, no una jaula:

- `bash` corre con el usuario del servicio y puede leer o cambiar cualquier archivo que ese usuario alcance, incluida la carpeta `DATA_DIR` con las credenciales de los proveedores.
- Los comandos no heredan las variables de entorno del servicio. Reciben solo `PATH`, `HOME`, el idioma y otras básicas. Los servidores MCP locales reciben las mismas, más su `env`.

Habilita `bash` solo si confías en quienes pueden enviar ejecuciones y en las instrucciones que reciben los agentes. Con herramientas habilitadas, el servicio se niega a escuchar en la red sin `ACCESS_TOKEN`.

## Cancelaciones y caídas

- Al vencer un plazo o cancelar, el comando en curso se detiene.
- Si el proceso del servicio muere a mitad de una llamada, Pi Durable no la repite, salvo las de solo lectura. El modelo recibe un aviso de que la llamada se interrumpió y pudo ejecutarse en parte. Un comando ya lanzado puede seguir corriendo hasta terminar.
