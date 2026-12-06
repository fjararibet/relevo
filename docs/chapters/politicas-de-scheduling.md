# Políticas de scheduling

Las políticas se aplican al autorizar el primer paso de una ejecución y al llegar a cada punto seguro. Un turno ponderado equivale a autorizar un paso. Los pasos en curso mantienen su cupo hasta terminar o entrar en espera durable.

## Rotación por pasos

`quantum` limita cuántos pasos seguidos recibe una ejecución cuando hay otra lista de la misma clase y con el mismo orden de preferencia. Al alcanzar el límite, la ejecución pasa al final de su cola. Si es la única candidata, continúa. Con un cupo, tres agentes listos y quantum 1, el orden es A1, B1, C1, A2, B2, C2. Con quantum 2, A puede empezar sus dos primeros pasos seguidos. El valor 0 desactiva la rotación. Una readmisión empieza un turno nuevo.

## Reparto ponderado entre prioridades

`mode: "strict"` da preferencia a las urgentes. En modo `weighted`, si ambas clases pueden recibir el cupo, el scheduler concede `urgentWeight` pasos urgentes y después `backgroundWeight` de fondo por ciclo. Con pesos 4 y 1, el quinto paso corresponde al fondo. Con varios cupos se cuentan las autorizaciones en su orden global, incluso cuando una ejecución conserva su cupo para otro paso.

Cuando solo una clase es elegible, recibe el cupo y el ciclo conserva su posición. SQLite guarda el cursor junto con la autorización del paso. Cambiar de modo o de pesos inicia un ciclo nuevo. Los pesos miden pasos. La fracción de tiempo depende de la duración de cada uno.

## Reserva para urgentes

`reserved` es la cantidad de cupos exclusivos para urgentes. Con 8 cupos y reserva 1 pueden correr hasta 7 ejecuciones de fondo. Las urgentes pueden ocupar cualquiera de los 8. Una reserva disponible permanece libre si solo hay fondo en cola.

Al aumentar la reserva o reducir el límite global, los pasos de fondo ya autorizados pueden terminar. Si la reserva iguala o supera el límite, el fondo permanece en cola hasta que haya capacidad compartida. El contador «Disponibles» incluye los cupos exclusivos que están libres.

## Orden por vencimiento

`order: "deadline"` selecciona dentro de la clase el plazo absoluto más próximo. Los trabajos sin plazo van al final. Ante el mismo vencimiento, se usa el orden de cola y se aplica la rotación configurada. Un trabajo que llega con vencimiento anterior puede desplazar al actual en el siguiente punto seguro. La cancelación al vencer sigue vigente, incluso durante la espera en cola. `fifo` mantiene el orden de llegada para elegir entre trabajos encolados.

## Configuración y combinación

En el panel, usar **Política de scheduling** y **Aplicar política**. El núcleo expone `scheduler.setPolicy(policy)`. La API acepta la configuración completa mediante `POST /api/policy` y la devuelve en `GET /api/state`, campo `policy`. Las bases existentes adoptan los valores siguientes al abrirse. Los cambios se conservan tras reiniciar.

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

El panel y HTTP admiten quantum de 0 a 100, reserva de 0 a 64 y pesos de 1 a 1.000. Primero se comprueba la capacidad global y reservada, luego se elige la clase y finalmente se resuelve el orden dentro de ella. Por ejemplo, si todos los cupos libres están reservados, un turno ponderado de fondo espera hasta la próxima oportunidad compartida.

## Comparar dos configuraciones

Con el scheduler inactivo y al menos un cupo compartido, abrir **Comparar políticas con la misma carga**. El botón lanza seis agentes de fondo de cuatro pasos. Tras encolar ese lote, el navegador espera 200 ms y envía dos urgentes con plazo de 60 s y otros dos con plazo de 30 s. Los urgentes tienen un paso y la duración configurada es de 450 ms por paso. Cada prueba ejecuta trabajo real del modelo de demostración con los cupos del panel.

Al terminar se añade una fila con la configuración y tres mediciones del historial de esa tanda.

- **Espera urgente p95** desde la entrada en cola hasta la primera autorización de cada urgente, usando el rango más próximo por exceso. Con cuatro observaciones coincide con el máximo.
- **Máxima espera de fondo** entre entrar o volver a la cola y obtener el siguiente cupo.
- **Pasos de fondo en 3 s** confirmados durante los tres primeros segundos desde que entra el primer agente del escenario.

Aplicar otra política y repetir en la misma pestaña para comparar filas. La carga y sus intervalos solicitados son fijos. Los tiempos observados incluyen la latencia del navegador, el servidor y Pi Durable. La comparación se interrumpe si detecta otros trabajos o cambios de configuración durante la tanda.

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

`GET /api/state` incluye `resources` con los objetivos, el techo configurado, el límite efectivo, la CPU suavizada, la memoria disponible en MiB y el indicador `memoryPaused`. Una medición desactivada o aún pendiente aparece como `null`. La prioridad, el caché y las reservas siguen decidiendo a quién dar los cupos efectivos.
