# Scheduler de agentes sobre Pi Durable

Panel local para repartir cupos entre solicitudes urgentes y trabajo de fondo, con un modelo simulado y persistencia en SQLite.

## Ejecutar

Con Node.js 24.12 o posterior y npm:

```sh
npm ci
npm start
```

Abrir la dirección que imprime el servidor. Por defecto escucha en `127.0.0.1:3000`. Se puede elegir el puerto con `PORT` y el directorio de las bases con `DATA_DIR` (por defecto, `./data`). Ejecutar una sola instancia por directorio. El modelo de prueba corre localmente sin credenciales.

## Observar la preempción

1. Ajustar el límite a **1**.
2. Lanzar un agente **de fondo**, con **2 pasos** y **5.000 ms por paso**.
3. Durante su primer paso, lanzar un agente **urgente** de **1 paso**.
4. Seguir ambos identificadores en el historial. Al guardar el primer paso, el agente de fondo cede el cupo. El urgente ejecuta su paso y termina. El de fondo recupera el cupo y empieza su segundo paso.

## Probar la recuperación

Elegir 8 cupos y lanzar 1.000 agentes de fondo de dos pasos con espera después del primero. Usar una duración corta para acelerar la carga. Al quedar todos en espera, deben verse ocho cupos disponibles. Reiniciar con el mismo directorio y despertar un identificador desde la página. Los otros 999 deben seguir esperando.

## Verificar

```sh
npm run check
npx playwright install chromium --only-shell
npm test
```

Las pruebas levantan procesos en puertos efímeros y usan directorios temporales. La prueba de recuperación mata y vuelve a iniciar el servidor entre la espera y la señal.

Para ensayar un temporizador, indicar el paso de espera y la duración en «Despertar tras (ms)». El scheduler conserva su hora de vencimiento en SQLite. Dejar la duración vacía permite despertar el agente manualmente desde «Ejecuciones».

Los lotes admiten de 1 a 1.000 agentes, de 1 a 100 pasos y hasta 64 cupos. La duración de cada paso se elige entre 1 ms y 60 s. El plazo opcional cuenta desde que se envía el lote e incluye el tiempo en cola.

## Persistencia y puntos seguros

El servidor mantiene dos bases en el mismo directorio. `queue.sqlite` registra el orden FIFO, las prioridades, los cupos, los plazos y el historial. `pi.sqlite` conserva las conversaciones, los resultados, las esperas y las señales de Pi Durable. Para recuperar una instalación se necesitan ambas bases.

Cada paso impar es una llamada al modelo local y cada paso par es una ronda de una herramienta simulada. El runtime comprueba que Pi haya guardado el punto seguro antes de devolver el cupo. Al arrancar, el scheduler reconcilia cada autorización pendiente contra Pi antes de admitir otro paso. Un permiso identificado por ejecución y paso evita duplicaciones. El simulador incluye una herramienta repetible y otra que Pi marca como interrumpida si el proceso cae durante su ejecución.

El panel consulta el historial una vez por segundo. Los identificadores y números de paso permiten comprobar el orden aunque varias acciones ocurran entre dos actualizaciones.
