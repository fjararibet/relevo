# Costo de pausar y retomar en Pi Durable

Medido el 2026-12-05 con `@earendil-works/pi-durable@1.8.0`, SQLite y un modelo simulado (faux), en una Mac con Node 22.
Mide solo el overhead del runtime durable: no hay red ni tokens. Datos completos en `resultados.csv`; script en `bench.mjs`.

- **Pausar:** desde que el hook `beforeTool` decide dormir hasta que la pausa está guardada.
- **Retomar:** desde `harness.signal()` hasta que la herramienta vuelve a ejecutarse.
- **Reabrir:** abrir el harness con N agentes pausados y llamar a `resume()`.

## Resultados

| Historial antes de pausar | Agentes | Pausar p50 / p95 | Retomar p50 / p95 | Reabrir | Disco por agente |
|---|---|---|---|---|---|
| 0 rondas | 100 | 0,5 / 1,1 ms | 1,0 / 2,1 ms | 8 ms | 4 KB |
| 10 rondas | 100 | 1,0 / 1,3 ms | 1,0 / 2,2 ms | 4 ms | 22 KB |
| 40 rondas | 100 | 0,4 / 1,3 ms | 1,0 / 2,3 ms | 12 ms | 76 KB |
| 0 rondas | 1.000 | 1,0 / 1,6 ms | 2,2 / 3,7 ms | 16 ms | 5 KB |
| 10 rondas | 1.000 | 1,2 / 2,1 ms | 2,2 / 4,1 ms | 58 ms | 23 KB |

- Retomar y terminar la siguiente respuesta del modelo: 4 a 6 ms.
- RAM con el proceso abierto: ~120 a ~190 KB por agente pausado. En loica midieron ~32 KB; la diferencia no está explicada.

## Conclusiones para el scheduler

1. **Pausar no afecta la espera de los urgentes.** Pausar y retomar suman ~3 ms; el urgente espera segundos a que termine un paso (~5 s con 8 cupos).
2. **El costo real de pausar son tokens**: como máximo un 1,5% por caché vencido, según la simulación. Cortar una llamada al modelo a la mitad obliga a reenviarla completa, por eso solo se pausa al terminar un paso.
3. **Un proceso aguanta ~300 pausas y retomas por segundo.** Pi Durable permite un solo proceso por base de datos; la simulación tuvo ~110 pausas en 2 horas.
4. **El disco crece ~1,8 KB por ronda.** Resultados de 32 KB ocuparon lo mismo que de 4 KB; parece que Pi recorta los resultados largos de las herramientas (sin confirmar).

## Lo que no mide

- Un modelo real: falta medir latencia de API y `cache_read_input_tokens` al retomar.
- La comunicación HTTP entre el scheduler en Go y el proceso de Pi Durable que propone `REQUISITOS.md`, probablemente ~1 ms por mensaje en local.
