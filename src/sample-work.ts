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
export function conclusion(id:string){const r=samples.find(x=>x.id===id)!;const d=r.evidence;
 switch(id){case 'FAC-8472':return 'La factura supera la orden en $'+(d.facturaCLP!-d.ordenCLP!).toLocaleString('es-CL')+'. Derivar a Compras antes del pago.';
 case 'INC-431':return 'La tasa de error fue '+(100*d.errores503!/d.solicitudes!)+' %. Revisar la disponibilidad de checkout en Santiago.';
 case 'PR-218':return 'Bloquear el merge hasta corregir el caso de SKU duplicado.';
 case 'ENV-092':return 'Falta '+(d.bultosEsperados!-d.bultosRecibidos!)+' bulto. Solicitar recepción de la guía '+d.guia+'.';
 case 'CIE-116':return 'Los 18 abonos cuadran. Diferencia: $0.';
 case 'SOP-704':return 'Hay dos intentos, pero solo una captura de $24.990. No corresponde devolver un segundo cobro.';
 case 'QA-302':return 'Los 32 casos pasaron en la versión 2.8.1.';
 default:return 'El conteo físico tiene '+(d.sistema!-d.conteo!)+' unidades menos. Solicitar reconteo.'}}
