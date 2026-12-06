import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import type {RunRunner, Grant,Json} from '../../src/runs.ts';
const root=join(process.env.DATA_DIR||'data','lotes');
async function run(g:Grant){
 const task=g.input && typeof g.input==='object' && !Array.isArray(g.input)?g.input.kind:null;
 const rows=(await readFile(new URL('./facturas.csv',import.meta.url),'utf8')).trim().split('\n').slice(1).map(line=>{const [folio,a,b]=line.split(',');return {folio,orden:+a,factura:+b,diferencia:+b-+a}});
 if(!['audit','lookup','approve'].includes(String(task)))return {state:'failed' as const,error:'Tarea de ejemplo desconocida'};
 await wait(task==='audit'?3800:1600,null,{signal:g.signal});
 const hit=rows.find(x=>x.folio==='F-8472')!;
 if(task==='lookup')return {state:'completed' as const,output:{...hit,accion:'Revisar el cobro antes de pagar.'} as Json};
 if(task==='approve')return g.step===1?{state:'waiting' as const}:{state:'completed' as const,output:{folio:hit.folio,decision:'Enviar a revisión',pagoEmitido:false} as Json};
 const dir=join(root,g.id);await mkdir(dir,{recursive:true});const file=join(dir,g.step+'.json');
 await writeFile(file+'.tmp',JSON.stringify(rows.slice((g.step-1)*3,g.step*3)));await rename(file+'.tmp',file);
 if(g.step<3)return {state:'ready' as const};
 const all=(await Promise.all([1,2,3].map(async i=>JSON.parse(await readFile(join(dir,i+'.json'),'utf8')) as typeof rows))).flat();
 return {state:'completed' as const,output:{facturas:all.length,lotes:3,diferencias:all.filter(x=>x.diferencia!==0).map(x=>({folio:x.folio,clp:x.diferencia}))} as Json};
}
export default {run,recover:async()=> 'retry'} satisfies RunRunner;
