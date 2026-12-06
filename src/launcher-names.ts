// Tareas ficticias para los lotes locales. Los agentes con modelo conservan su instrucción.
const background = [
  'Actualizar dependencias', 'Indexar documentación', 'Revisar cobertura de pruebas',
  'Migrar el cliente del SDK', 'Validar contratos de API', 'Analizar consultas lentas',
  'Revisar cambios de esquema', 'Optimizar la compilación',
];
const urgent = [
  'Investigar errores 503 en pagos', 'Validar el hotfix de autenticación',
  'Diagnosticar cobros duplicados', 'Revisar la caída del webhook de pedidos',
  'Verificar la reversión del despliegue', 'Investigar la cola de envíos bloqueada',
  'Diagnosticar rechazos de sesión', 'Validar la recuperación del checkout',
];

export function launcherName(priority: number, serial: number, instruction?: string): string {
  const ref = ' · #' + serial;
  const tasks = priority === 0 ? urgent : background;
  const task = instruction?.trim().split(/\r?\n/, 1)[0] || tasks[(serial - 1) % tasks.length];
  return task.slice(0, 120 - ref.length).trimEnd() + ref;
}
