// Synthetic business records. The local example tool reads these records only.
export const samples = [
 {id:'FAC-8472',title:'Conciliar factura FAC-8472 con la orden de compra',source:'Compras',evidence:{proveedor:'Andina Insumos',orden:'OC-218',ordenCLP:85000,facturaCLP:97000},waiting:true,urgent:true},
 {id:'INC-431',title:'Investigar errores 503 en pagos · INC-431',source:'Observabilidad',evidence:{servicio:'checkout',solicitudes:1200,errores503:36,ventana:'10:00–10:05',region:'Santiago'},waiting:false,urgent:true},
 {id:'PR-218',title:'Revisar migración de índices · PR-218',source:'Integración continua',evidence:{repositorio:'catalogo',rama:'feature/indice-sku',pruebasOK:47,pruebasFallidas:1,fallo:'sku duplicado en carga incremental'},waiting:true,urgent:false},
 {id:'ENV-092',title:'Verificar entrega pendiente · ENV-092',source:'Despachos',evidence:{bultosEsperados:18,bultosRecibidos:17,centro:'Renca',guia:'GD-1108'},waiting:false,urgent:false},
 {id:'CIE-116',title:'Revisar depósitos del cierre · CIE-116',source:'Tesorería',evidence:{extractoCLP:3140000,libroCLP:3140000,abonos:18},waiting:false,urgent:false},
 {id:'SOP-704',title:'Resolver cobro duplicado · SOP-704',source:'Soporte',evidence:{pedido:'T-9008',intentos:2,capturas:1,montoCLP:24990},waiting:false,urgent:true},
 {id:'QA-302',title:'Validar regresión de búsqueda · QA-302',source:'Calidad',evidence:{casos:32,aprobados:32,version:'2.8.1'},waiting:false,urgent:false},
 {id:'INV-055',title:'Cuadrar stock del SKU 114 · INV-055',source:'Inventario',evidence:{bodega:'Quilicura',sku:'114',sistema:220,conteo:216},waiting:true,urgent:false}
];
export function conclusion(id:string){const demo=demoConclusion(id);if(demo)return demo;const r=samples.find(x=>x.id===id)!;const d=r.evidence;
 switch(id){case 'FAC-8472':return 'La factura supera la orden en $'+(d.facturaCLP!-d.ordenCLP!).toLocaleString('es-CL')+'. Derivar a Compras antes del pago.';
 case 'INC-431':return 'La tasa de error fue '+(100*d.errores503!/d.solicitudes!)+' %. Revisar la disponibilidad de checkout en Santiago.';
 case 'PR-218':return 'Bloquear el merge hasta corregir el caso de SKU duplicado.';
 case 'ENV-092':return 'Falta '+(d.bultosEsperados!-d.bultosRecibidos!)+' bulto. Solicitar recepción de la guía '+d.guia+'.';
 case 'CIE-116':return 'Los 18 abonos cuadran. Diferencia: $0.';
 case 'SOP-704':return 'Hay dos intentos, pero solo una captura de $24.990. No corresponde devolver un segundo cobro.';
 case 'QA-302':return 'Los 32 casos pasaron en la versión 2.8.1.';
 default:return 'El conteo físico tiene '+(d.sistema!-d.conteo!)+' unidades menos. Solicitar reconteo.'}}

// ─── Sala de demo ────────────────────────────────────────────────────────────
// Casos de `public/presentar.html`: nueve facturas ficticias, revisadas en lotes de tres. No forman parte de la flota.
const invoices = [
  ['F-8470', 42000, 42000], ['F-8471', 60000, 60000], ['F-8472', 85000, 97000],
  ['F-8473', 32000, 32000], ['F-8474', 120000, 120000], ['F-8475', 53000, 51000],
  ['F-8476', 48000, 48000], ['F-8477', 29000, 29000], ['F-8478', 34000, 34000],
].map(([folio, ordenCLP, facturaCLP]) => ({ folio: String(folio), ordenCLP: Number(ordenCLP), facturaCLP: Number(facturaCLP) }))
const lotSize = 3
const clp = (amount: number) => '$' + Math.abs(amount).toLocaleString('es-CL')

/** `lookups`: referencias que el agente simulado consulta, en orden, antes de anotar su conclusión. */
export const sdkPackages = ['client','worker','api','events','models','adapter','webhooks','queue','store','gateway','auth','config','metrics','logger','cache','serializer','schema','ui','router','sync','cli','jobs','fixtures','contracts']
export const sdkScopes = Array.from({length:64}, (_,i)=>['checkout','billing','payments','orders'][i] ?? 'service-'+(i+1))
export const sdkTitle = (scope:string) => 'Migrar '+scope+' al SDK v4'
const suites=sdkScopes.map(scope=>({id:'SDK-'+scope,title:sdkTitle(scope),lookups:sdkPackages.map(pkg=>'pkg:'+scope+'-'+pkg)}))

// La demostración termina tras retomar un lote pequeño. La migración completa conserva sus 24 paquetes.
export const relayPackages = sdkPackages.slice(0,4)
const relaySuites=sdkScopes.map(scope=>({id:'RELAY-'+scope,title:sdkTitle(scope)+' · lote corto',lookups:relayPackages.map(pkg=>'pkg:'+scope+'-'+pkg)}))

// Fixture local con reloj virtual. El segundo intento falla si se adelanta.
function retryFixture(){
 let now=0
 const calls:number[]=[]
 function request(){calls.push(now);return calls.length===1?{status:429,retryAfter:'2'}:{status:now>=2000?200:429,retryAfter:'2'}}
 const first=request()
 if(first.status===429)now+=Number(first.retryAfter)*1000
 const last=request()
 return {test:'checkout.retry-after',passed:last.status===200&&calls.length===2&&calls[1]-calls[0]===2000,attemptsMs:calls,status:last.status}
}
export const demos = [
  ...suites, ...relaySuites,
  {id:'FIX-429', title:'Validar hotfix · Retry-After',lookups:['test:retry-after']},
  { id: 'AUD-FACT', title: 'Auditar nueve facturas', lookups: ['LOTE-1', 'LOTE-2', 'LOTE-3'] },
  { id: 'CON-8472', title: 'Consultar diferencia F-8472', lookups: ['F-8472'] },
  { id: 'REV-8472', title: 'Revisar factura F-8472', lookups: ['F-8472'] },
]

/** Caso de ejemplo (de la flota o de la sala de demo) cuya instrucción es `prompt`. */
export function exampleFor(prompt: string): { id: string, lookups: string[] } | undefined {
  const sample = samples.find(item => item.title === prompt)
  return sample ? { id: sample.id, lookups: [sample.id] } : demos.find(item => item.title === prompt)
}

/** Instrucción de un caso de ejemplo, para lanzarlo por su identificador. */
export function exampleTitle(id: string): string | undefined {
  return (samples.find(item => item.id === id) ?? demos.find(item => item.id === id))?.title
}

/** Registro ficticio que devuelve la herramienta `consultar_registro`. */
export function evidence(reference: string): unknown {
  if(reference==='test:retry-after')return retryFixture()
  if(reference.startsWith('pkg:') && suites.some(s=>s.lookups.includes(reference)))return {package:reference.slice(4),from:'v3',to:'v4',fixture:true,check:'compatible'}
  const lot = /^LOTE-(\d+)$/.exec(reference)
  if (lot) {
    const rows = invoices.slice((Number(lot[1]) - 1) * lotSize, Number(lot[1]) * lotSize)
    return rows.length ? rows : undefined
  }
  return samples.find(item => item.id === reference)?.evidence ?? invoices.find(item => item.folio === reference)
}

function demoConclusion(id: string): string | undefined {
  if(id.startsWith('RELAY-'))return 'Migración simulada completada. '+relayPackages.length+' paquetes verificados.'
  if(id.startsWith('SDK-'))return 'Migración simulada completada. 24 paquetes verificados.'
  if(id==='FIX-429')return retryFixture().passed?'Prueba aprobada · HTTP 429 → espera 2 s → HTTP 200':'Prueba fallida · Retry-After'
  const invoice = invoices.find(item => item.folio === 'F-8472')!
  if (id === 'AUD-FACT') {
    const differences = invoices.filter(item => item.facturaCLP !== item.ordenCLP)
      .map(item => `${item.folio} (${item.facturaCLP > item.ordenCLP ? '+' : '−'}${clp(item.facturaCLP - item.ordenCLP)})`)
    return `${invoices.length} facturas en ${invoices.length / lotSize} lotes. ${differences.length} diferencias: ${differences.join(' y ')}.`
  }
  if (id === 'CON-8472') {
    return `${invoice.folio}: la factura (${clp(invoice.facturaCLP)}) supera la orden (${clp(invoice.ordenCLP)}) en ` +
      `${clp(invoice.facturaCLP - invoice.ordenCLP)}. Revisar el cobro antes de pagar.`
  }
  if (id === 'REV-8472') return `Decisión registrada: enviar ${invoice.folio} a revisión. No se emitió un pago.`
}
