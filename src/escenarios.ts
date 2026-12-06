// Solo la flota de ejemplo usa este controlador. El scheduler es quien concede cada paso.
import {randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {Scheduler} from './scheduler.ts'
import {recipes, type SchedulingPolicy} from './policy.ts'
import {sdkScopes, relayPackages, exampleTitle, samples} from './sample-work.ts'
import type {ResourceConfig} from './resources.ts'

export const demoStepMs = 6000

type Case = 'turns'|'incident'|'meeting'
interface Scene {
  kind: Case; active:boolean; background:string[]; incident:string|null; restored:boolean
  names:Record<string,string>; before:ResourceConfig; total:number; packageCount?:number; pendingIncident?:string; request?:{title:string;source:string;receivedAt:number}
}
export function scenarios(scheduler:Scheduler, changed:()=>void) {
  let scene:Scene|null=null, original:SchedulingPolicy|null=null, applied:SchedulingPolicy|null=null
  let pending:ReturnType<typeof setImmediate>|undefined
  const names=['Investigar fallos de CI','Implementar validaciones','Revisar dependencias','Actualizar el SDK','Indexar documentación','Ejecutar pruebas']
  function finish(){
    clearImmediate(pending);pending=undefined
    if(scene)scene.active=false
    if(original&&isDeepStrictEqual(scheduler.getPolicy(),applied))scheduler.setPolicy(original)
    original=applied=null;changed()
  }
  function fill(s:Scene,count:number){
    for(const id of scheduler.batch({steps:s.kind==='turns'?4:16,stepMs:demoStepMs,priority:50,quantity:count})){
      s.background.push(id);s.names[id]=names[s.total++%names.length]
    }
  }
  function tick(){
    const s=scene;if(!s?.active)return
    const state=scheduler.snapshot(),live=state.runs.filter(r=>s.background.includes(r.id)&&!['cancelled','finished','failed'].includes(r.status))
    if(s.kind==='incident'&&!s.pendingIncident&&!s.incident&&live.length&&live.every(r=>r.status==='running'&&r.step>=3)){
      const inputs=samples.filter(item=>item.id==='PR-218'||item.id==='QA-302')
      const input=inputs[Math.floor(Math.random()*inputs.length)]
      s.request={title:input.title,source:input.source,receivedAt:Date.now()}
      s.pendingIncident=randomUUID();changed()
    }
    if(s.kind==='meeting'&&!s.restored){
      // Mantener una cola para observar la admisión incluso en reuniones largas.
      if(live.length<s.before.maxSlots!&&!state.draining)fill(s,s.before.maxSlots!)
      return
    }
    if(!s.pendingIncident&&!live.length&&(!s.incident||['finished','failed','cancelled'].includes(scheduler.status(s.incident)||'')))finish()
  }
  function schedule(){
    if(scene?.active&&!pending)pending=setImmediate(()=>{pending=undefined;tick()})
  }
  function restore(){
    if(scene?.kind!=='meeting'||!scene.active||scene.restored)throw Error('No hay una reunión que terminar.')
    scheduler.setResourceTargets(scene.before);scene.restored=true;changed()
  }
  function start(kind:unknown,priority?:unknown,ticket?:unknown){
    if(kind==='reset'){
      const s=scene
      if(!s)return
      // Desactivar la reposición de trabajo antes de cancelar o restaurar los cupos.
      const restoreLimits=s.active&&s.kind==='meeting'&&!s.restored
      s.active=false
      const owned=new Set(s.background)
      if(s.incident)owned.add(s.incident)
      const state=scheduler.snapshot()
      const live=state.runs.filter(r=>owned.has(r.id)&&!['finished','failed','cancelled'].includes(r.status))
      // Vaciar primero la cola evita conceder pasos innecesarios al liberar un cupo.
      live.sort((a,b)=>Number(a.status==='running')-Number(b.status==='running'))
      for(const r of live)scheduler.cancel(r.id)
      if(restoreLimits)scheduler.setResourceTargets(s.before)
      scene=null;finish()
      if(state.draining&&!state.queue.some(r=>!owned.has(r.id))&&!state.runs.some(r=>!owned.has(r.id)&&['running','cancelling'].includes(r.status)))scheduler.setDrain(false)
      return
    }
    if(kind==='assign'){
      const s=scene
      if(!s?.active||!s.pendingIncident||s.pendingIncident!==ticket||!s.request)throw Error('Esta solicitud ya no espera prioridad.')
      if(typeof priority!=='number'||!Number.isInteger(priority)||priority<0||priority>100)throw Error('Ingresa una prioridad entera entre 0 y 100.')
      s.incident=scheduler.batch({quantity:1,priority,steps:5,agent:{provider:'sim',modelId:'sim-1',demoPauseMs:demoStepMs,prompt:s.request.title}})[0]
      delete s.pendingIncident;changed();return
    }
    if(kind==='restore'){restore();return}
    if(kind!=='turns'&&kind!=='incident'&&kind!=='meeting')throw Error('Ejemplo desconocido.')
    const state=scheduler.snapshot(),r=state.resources
    if(scene?.active||state.occupied||state.queue.length||state.draining||!r.effectiveLimit)throw Error('Espera a que haya cupos disponibles y termine la carga actual.')
    const cap=r.effectiveLimit
    const s:Scene={kind,active:true,background:[],incident:null,restored:false,names:{},total:0,before:{maxSlots:r.maxSlots,minSlots:r.minSlots,targetCpuPercent:r.targetCpuPercent,minAvailableMemoryMiB:r.minAvailableMemoryMiB}}
    scene=s
    try{
      if(kind!=='meeting'){
        original=scheduler.getPolicy();applied=recipes.find(p=>p.id===(kind==='turns'?'round-robin':'resume-first'))!.policy;scheduler.setPolicy(applied)
      }
      if(kind==='incident'){
        s.packageCount=relayPackages.length
        for(const scope of sdkScopes.slice(0,cap))s.background.push(scheduler.batch({quantity:1,priority:90,steps:2*relayPackages.length+3,agent:{provider:'sim',modelId:'sim-1',demoPauseMs:demoStepMs,prompt:exampleTitle('RELAY-'+scope)!}})[0])
      }else fill(s,Math.max(6,cap+2))
      schedule();changed()
    }catch(err){finish();throw err}
  }
  // Una solicitud sin admitir puede sobrevivir a una actualización del servidor.
  function recoverInbox(s:Scene){
    if(!s?.active||s.kind!=='incident'||!s.pendingIncident||!s.request||s.incident||!Array.isArray(s.background))return
    if(!s.background.length||!s.background.every(id=>scheduler.status(id)==='finished'))return
    original=scheduler.getPolicy();applied=recipes.find(p=>p.id==='resume-first')!.policy
    scene=s;scheduler.setPolicy(applied);changed()
  }
  return {start,schedule,recoverInbox,state:()=>scene,close(){if(scene?.active&&scene.kind==='meeting'&&!scene.restored)restore();finish()}}
}
