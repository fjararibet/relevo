# Políticas de scheduling

Las políticas se aplican al autorizar el primer paso de una ejecución y al llegar a cada punto seguro. Entre las ejecuciones listas, la de menor prioridad numérica recibe el siguiente cupo. Los pasos en curso mantienen su cupo hasta terminar o entrar en espera durable.

## Rotación por pasos

`quantum` limita cuántos pasos seguidos recibe una ejecución cuando hay otra lista de la misma prioridad y con el mismo orden de preferencia. Al alcanzar el límite, la ejecución pasa al final de su cola. Si es la única candidata, continúa. Con un cupo, tres agentes listos y quantum 1, el orden es A1, B1, C1, A2, B2, C2. Con quantum 2, A puede empezar sus dos primeros pasos seguidos. El valor 0 desactiva la rotación. Una readmisión empieza un turno nuevo.

## Orden por vencimiento

`order: "deadline"` selecciona entre ejecuciones de igual prioridad el plazo absoluto más próximo. Los trabajos sin plazo van al final. Ante el mismo vencimiento, se usa el orden de cola y se aplica la rotación configurada. Un trabajo que llega con vencimiento anterior puede desplazar al actual en el siguiente punto seguro. La cancelación al vencer sigue vigente, incluso durante la espera en cola. `fifo` mantiene el orden de llegada para elegir entre trabajos encolados.

## Configuración y combinación

El núcleo expone `scheduler.setPolicy(policy)`. La API acepta la configuración completa mediante `POST /api/policy` y la devuelve en `GET /api/state`, campo `policy`. Las bases existentes adoptan los valores siguientes al abrirse. Los cambios se conservan tras reiniciar.

```json
{
  "mode": "strict",
  "quantum": 0,
  "urgentWeight": 4,
  "backgroundWeight": 1,
  "reserved": 0,
  "order": "fifo"
}
```

Para las ejecuciones enviadas a `/api/runs`, la prioridad numérica decide primero. `order` resuelve empates y `quantum` regula la rotación entre ejecuciones igualmente elegibles. Por HTTP, `quantum` admite de 0 a 100. El contrato de política completa también exige `mode` (`strict` o `weighted`), `reserved` (0 a 64) y ambos pesos (1 a 1.000). Puedes conservar sus valores por defecto para la cola de aplicación.

## Reanudar antes de perder el caché

Con `order: "cache"`, entre ejecuciones de aplicación listas con igual prioridad numérica, se elige primero aquella cuyo prefijo reutilizable vence antes. El runner puede devolver `{ state: "ready", cacheExpiresAt }` o incluir el mismo campo en `waiting`. El valor es una estimación en milisegundos Unix para la próxima llamada. El scheduler la guarda con el checkpoint. El runner debe omitirla si cambió el prefijo, si desconoce el vencimiento o si el siguiente turno no puede aprovecharlo.

Los vencimientos pasados y las estimaciones ausentes tienen el mismo trato. Los empates siguen el orden de cola y la rotación configurada. Una espera durable solo compite al despertar. Esta política puede retrasar trabajos fríos de igual prioridad bajo carga sostenida. El scheduler no envía pings de keep-alive.

## Objetivos de CPU y memoria de la máquina

`POST /api/resources` y `scheduler.setResourceTargets(config)` reemplazan los objetivos globales. Ejemplo:

```json
{ "maxSlots": 8, "targetCpuPercent": 70, "minAvailableMemoryMiB": 2048 }
```

`maxSlots` actualiza el mismo techo que `setLimit`; omitirlo conserva el techo actual. Los objetivos son opcionales e independientes. Omitir uno lo desactiva. Enviar `{}` desactiva ambos. SQLite conserva la configuración al reiniciar. Por defecto rige solo el techo de cupos.

Con control de CPU, se empieza con un cupo o con los ya ocupados. Cada dos segundos se calcula el uso agregado de todos los núcleos a partir de sus contadores de tiempo. Se suaviza cada lectura con la anterior. Por encima del objetivo se reduce un cupo por muestra, hasta cero. Con trabajo en cola y uso por debajo del 95 % del objetivo se recupera un cupo por muestra, hasta el techo. Desde cero se puede volver a uno en cuanto el uso cae al objetivo.

Si la memoria disponible baja del mínimo, se suspenden los permisos nuevos en la siguiente muestra, incluidos los de continuación. Los pasos en curso conservan su cupo hasta un punto seguro. Para reanudar se exige un margen adicional del 10 % del mínimo. Se usa MemAvailable de Linux cuando está disponible y la estimación de memoria libre del sistema en otras plataformas. Son objetivos de admisión: un paso activo puede consumir más memoria entre muestras.

`GET /api/state` incluye `resources` con los objetivos, el techo configurado, el límite efectivo, la CPU suavizada, la memoria disponible en MiB y el indicador `memoryPaused`. Una medición desactivada o aún pendiente aparece como `null`. La política de scheduling decide qué ejecuciones reciben los cupos efectivos.
