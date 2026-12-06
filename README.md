# Relevo

**Lo urgente pasa primero. Lo de fondo sigue después, sin perder nada.**

Relevo es un scheduler para agentes de IA sobre [Pi Durable](https://github.com/earendil-works/pi/tree/main/packages/durable). Con el servidor lleno de agentes, Relevo atiende lo urgente en segundos sin agrandar la máquina, sin matar agentes y sin esperar a que terminen.

Si necesitas el equipo para una videollamada, puedes reducir desde el panel cuántos agentes trabajan a la vez y volver a darles más capacidad cuando termines.

![Flota de Relevo con ejecuciones activas, en cola y esperando señal](docs/producto/imagenes/flota-ciruela.png)

## El problema

Una máquina, una GPU o una cuenta de API solo aguanta cierta cantidad de agentes a la vez. Cada agente ocupa su cupo hasta terminar, y hoy un agente puede trabajar horas. Cuando llega algo urgente, quedan tres salidas malas:

- **Agrandar la máquina**, y pagar capacidad que pasa casi todo el día ociosa.
- **Matar agentes**, y perder lo que llevaban.
- **Esperar**, mientras lo urgente queda detrás del trabajo de fondo.

Las colas durables, como Temporal, Inngest o Hatchet, ordenan lo que está esperando, pero no sacan a un agente que ya está corriendo.

## Cómo lo resuelve Relevo

Relevo hace un **relevo**: cuando llega algo urgente y no quedan cupos, un agente de fondo termina el paso en curso, Pi Durable guarda su progreso y el agente cede el cupo. Lo urgente pasa. Después, el agente de fondo vuelve a su lugar en la cola y sigue en el paso siguiente.

- **Cede solo en puntos seguros.** Nunca corta una llamada al modelo ni una herramienta a medias.
- **Prioridad simple.** Un número de 0 a 100: el menor pasa primero.
- **Políticas editables en vivo.** Nueve recetas, como FIFO, round-robin o reparto ponderado, o una política propia.
- **Las esperas no ocupan cupo.** Con 1.000 agentes esperando una señal, los 8 cupos quedan libres.
- **Sobrevive a reinicios.** Cada agente sigue desde su último punto seguro, con su prioridad y su lugar en la cola.
- **Se adapta a la máquina.** Con objetivos de CPU y de memoria, Relevo baja o sube los cupos según la carga real del equipo.
- **Modelos reales.** Se conectan 41 proveedores, con API key o con la sesión de una suscripción, donde el proveedor lo permite. Un límite de uso es una espera, no un fallo.

En nuestra simulación con 8 cupos, **la espera p95 de lo urgente bajó de 178 s a 6 s**, y el trabajo de fondo completó prácticamente lo mismo: 53,3 tareas por hora en lugar de 53,4.

## Instalación

Requiere Node.js 22.19 o posterior.

```sh
npx relevo-ai
```

Abre la dirección que imprime el servidor, por defecto `http://127.0.0.1:3000`. No hace falta configurar credenciales: un modelo de prueba corre localmente.

Para instalarlo y lanzarlo después con `relevo-ai`:

```sh
npm install -g relevo-ai
```

Para usarlo desde la terminal de [Pi](https://github.com/earendil-works/pi), instala también el panel:

```sh
pi install npm:relevo-pi
```

## Primeros pasos

### 1. Ver un relevo en un minuto

```sh
SAMPLE_FLEET=1 DATA_DIR=./relevo-ejemplo npx relevo-ai
```

En la flota, elige la vista **Matriz** y pulsa **Trabajo entrante**. Unas migraciones de prioridad 90 llenan los cupos y entra una solicitud nueva. Asígnale una prioridad menor que 90: la matriz muestra qué migración cedió su cupo, qué guardó y en qué paso retomó.

Los otros dos casos muestran el resto:

- **Rotar agentes**: seis tareas de la misma prioridad se turnan los cupos.
- **Preparar reunión**: fijas un objetivo de CPU y de RAM, y Relevo libera la máquina sin cortar a nadie.

### 2. Conectar un modelo real

En **Configuración → Proveedores**, conecta OpenAI, Anthropic, Google, OpenRouter o cualquiera de los otros proveedores. Desde la flota, **Lanzar ejecución** ofrece solo los modelos que tu cuenta puede usar.

### 3. Darle turno a tus agentes de Pi

Con el servidor corriendo, abre Pi y escribe:

| Comando | Qué hace |
| --- | --- |
| `/relevo` | Ajusta los cupos y los objetivos de CPU y memoria. |
| `/priority 10` | Le da prioridad 10 al chat actual: pasa antes que el trabajo de fondo. |
| `/relevo threads` | Muestra quién trabaja, quién espera y quién está pausado. |
| `/demo` | Lanza diez agentes en bucle para ver a Relevo regulando la carga. |

Cada sesión de Pi pide un cupo antes de cada turno y lo devuelve al terminar.

### 4. Conectar tu aplicación

Tu aplicación envía su agente y una prioridad por HTTP, y compite por los mismos cupos que el resto:

```sh
curl -X POST http://127.0.0.1:3000/api/runs \
  -H 'Content-Type: application/json' \
  -d '{"input": "Resume la factura F-8472", "priority": 10,
       "agent": {"model": {"provider": "sim", "modelId": "echo"},
                 "instructions": "Cita la evidencia", "tools": [], "skills": []}}'
```

`sim/echo` es el modelo de prueba; cámbialo por cualquier modelo que hayas conectado.

La [referencia HTTP](docs/chapters/api.md) describe el contrato completo.

## Más información

- [Guía de operación](docs/producto/OPERACION.md): variables de entorno, acceso por red, herramientas de los agentes, políticas y recuperación.
- [Qué hace hoy el producto](docs/producto/PRODUCTO.md) y [qué falta](docs/producto/BACKLOG.md).
- [Documentación](docs/chapters/index.md): guía de inicio, referencia HTTP y políticas de scheduling.

Relevo nació en Hack Infra Futuro 2026, Track 05 (Infraestructura y Dev Tools). Licencia MIT.
