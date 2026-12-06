"""Simulador de eventos discretos para comparar configuraciones del scheduler.

Modela el MVP de REQUISITOS.md: N cupos, dos prioridades (urgente / fondo),
preempción cooperativa en el borde de cada paso, y el costo en tokens de
pausar a un agente (pérdida del caché de prompts).

Solo usa la librería estándar. Uso:
    python3 validacion/sim.py            # barrido completo -> validacion/resultados.json
"""
from __future__ import annotations

import argparse
import heapq
import json
import math
import random
import statistics
from dataclasses import dataclass, replace
from itertools import count
from pathlib import Path

# ---------------------------------------------------------------------------
# Supuestos (todos editables; ver README de validación)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class Model:
    input_price: float   # USD por token
    output_price: float
    read: float
    write: float
    ttl: float           # segundos de cobertura simulada
    historical: bool     # reproduce el prefijo y los eventos de la referencia Anthropic


MODELS = {
    "anthropic": Model(4e-6, 20e-6, 0.05, 1.25, 300, True),
    "openai": Model(8e-6, 40e-6, 0.05, 1.25, 1800, False),
}

SHARED_PREFIX = 15_000       # system prompt + tools, compartido y siempre caliente
OUT_TOKENS = 600             # tokens de salida por llamada al modelo
CTX_GROWTH = 2_500           # tokens que se agregan al contexto por ronda


def lognorm(rng: random.Random, median: float, sigma: float) -> float:
    return median * math.exp(rng.gauss(0.0, sigma))


def gen_rounds(rng: random.Random, urgent: bool) -> list[tuple[float, float, bool]]:
    """Lista de rondas (dur_llm, dur_tool, tool_usa_cpu)."""
    n = rng.randint(3, 8) if urgent else rng.randint(10, 30)
    rounds = []
    for _ in range(n):
        llm = lognorm(rng, 10.0, 0.6)
        u = rng.random()
        if urgent:
            u *= 0.9  # las urgentes casi nunca disparan builds largos
        if u < 0.70:
            tool, cpu = lognorm(rng, 1.0, 0.5), False    # read/grep/edit
        elif u < 0.95:
            tool, cpu = lognorm(rng, 15.0, 0.5), True    # tests
        else:
            tool, cpu = lognorm(rng, 90.0, 0.4), True    # build
        rounds.append((llm, tool, cpu))
    return rounds


@dataclass
class Agent:
    id: int
    urgent: bool
    arrival: float
    rounds: list
    ctx0: int
    step: int = 0                 # índice de paso: 2*ronda (+1 si es tool)
    first_start: float | None = None
    end: float | None = None
    last_llm: float | None = None  # inicio de la última llamada al modelo
    cached_ctx: int = 0            # contexto que quedó en caché tras la última llamada
    paused_at: float | None = None
    preemptions: int = 0
    cost: float = 0.0
    cost_lost: float = 0.0         # sobrecosto por caché vencido tras una pausa
    keepalive_cost: float = 0.0
    seq: int = 0                   # orden en la cola
    seq0: int = 0                  # orden original de llegada

    @property
    def n_steps(self) -> int:
        return 2 * len(self.rounds)

    def ctx(self) -> int:
        return self.ctx0 + CTX_GROWTH * (self.step // 2)


@dataclass
class Config:
    slots: int = 8
    reserved: int = 0              # cupos solo para urgentes
    preempt: bool = True           # preempción cooperativa en borde de paso
    priority: bool = True          # False = FIFO puro
    resume: str = "tail"           # "tail" (REQUISITOS) | "head" (vuelve a su lugar original)
                                   # | "cache" (primero los de caché vivo, luego "head")
    keepalive: bool = False        # pings para mantener caliente el caché de pausados
    cpu_cores: int = 8             # núcleos para tools pesadas (tests/builds)
    name: str = ""


@dataclass
class Workload:
    urgent_per_hour: float = 60.0
    burst: int = 1                 # urgentes que llegan juntas
    bg_backlog: int = 2000          # trabajo de fondo siempre disponible
    horizon: float = 2 * 3600.0
    seed: int = 0


def simulate(cfg: Config, wl: Workload, model: Model = MODELS["anthropic"]) -> dict:
    ping_interval = 0.9 * model.ttl
    rng = random.Random(wl.seed)
    t = 0.0
    ev: list = []
    tie = count()
    seq = count()

    def push(time, kind, a):
        heapq.heappush(ev, (time, next(tie), kind, a))

    agents: list[Agent] = []
    for i in range(wl.bg_backlog):
        a = Agent(i, False, 0.0, gen_rounds(rng, False), rng.randint(10_000, 30_000))
        a.seq = a.seq0 = next(seq)
        agents.append(a)
    bg_q = list(agents)          # cola de fondo (orden por seq o por caché)
    urg_q: list[Agent] = []

    # llegadas urgentes (Poisson, en ráfagas)
    ta = 0.0
    nid = wl.bg_backlog
    rate = wl.urgent_per_hour / 3600.0 / wl.burst
    while rate > 0:
        ta += rng.expovariate(rate)
        if ta > wl.horizon:
            break
        for _ in range(wl.burst):
            a = Agent(nid, True, ta, gen_rounds(rng, True), rng.randint(5_000, 15_000))
            nid += 1
            agents.append(a)
            push(ta, "arrive", a)

    running: dict[int, Agent] = {}
    cpu_free = cfg.cpu_cores
    cpu_q: list[tuple[Agent, float]] = []
    busy_slot_time = 0.0
    last_t = 0.0
    keepalive_total = 0.0

    def free_slots() -> int:
        return cfg.slots - len(running)

    def bg_running() -> int:
        return sum(1 for a in running.values() if not a.urgent)

    def pick_bg() -> Agent | None:
        if not bg_q:
            return None
        if cfg.resume == "cache":
            # primero los pausados con caché aún vivo, el que vence antes primero
            warm = [a for a in bg_q if a.last_llm is not None and t - a.last_llm < model.ttl]
            if warm:
                a = min(warm, key=lambda x: x.last_llm)
                bg_q.remove(a)
                return a
        key = (lambda x: x.seq) if cfg.resume == "tail" else (lambda x: x.seq0)
        a = min(bg_q, key=key)
        bg_q.remove(a)
        return a

    def start_step(a: Agent):
        nonlocal cpu_free
        r = a.rounds[a.step // 2]
        if a.step % 2 == 0:  # llamada al modelo
            ctx = a.ctx()
            if a.last_llm is not None and t - a.last_llm < model.ttl:
                hit, miss = a.cached_ctx, ctx - a.cached_ctx
            else:
                hit, miss = 0, ctx
                if a.paused_at is not None and a.last_llm is not None:
                    # costo extra que causó la pausa: lo que habría sido lectura
                    a.cost_lost += a.cached_ctx * model.input_price * (model.write - model.read)
            c = (SHARED_PREFIX * model.read + hit * model.read + miss * model.write) * model.input_price
            c += OUT_TOKENS * model.output_price
            a.cost += c
            a.last_llm = t
            a.cached_ctx = ctx + OUT_TOKENS if model.historical else ctx
            a.paused_at = None
            push(t + r[0], "step_done", a)
        else:  # ronda de herramientas
            dur, cpu = r[1], r[2]
            if cpu:
                if cpu_free > 0:
                    cpu_free -= 1
                    push(t + dur, "step_done_cpu", a)
                else:
                    cpu_q.append((a, dur))
            else:
                push(t + dur, "step_done", a)

    def admit(a: Agent):
        running[a.id] = a
        if a.first_start is None:
            a.first_start = t
        start_step(a)

    def dispatch():
        # asigna cupos libres
        while free_slots() > 0:
            if urg_q and cfg.priority:
                admit(urg_q.pop(0))
                continue
            if not cfg.priority:
                # FIFO puro: urgentes y fondo en la misma cola por orden de llegada
                cand = []
                if urg_q:
                    cand.append(urg_q[0])
                if bg_q:
                    cand.append(min(bg_q, key=lambda x: x.seq))
                if not cand:
                    return
                a = min(cand, key=lambda x: x.seq)
                (urg_q if a.urgent else bg_q).remove(a)
                admit(a)
                continue
            # solo fondo: respeta cupos reservados
            if bg_running() >= cfg.slots - cfg.reserved:
                return
            a = pick_bg()
            if a is None:
                return
            admit(a)

    def account(now):
        nonlocal busy_slot_time, last_t
        busy_slot_time += len(running) * (now - last_t)
        last_t = now

    dispatch()
    while ev:
        time, _, kind, a = heapq.heappop(ev)
        if time > wl.horizon:
            break
        account(time)
        t = time
        if kind == "arrive":
            a.seq = a.seq0 = next(seq)
            urg_q.append(a)
            dispatch()
            continue
        if kind == "keepalive":
            if (a.paused_at is not None and a.id not in running
                    and a.last_llm is not None
                    and abs((a.last_llm + ping_interval if model.historical else
                             max(a.paused_at, a.last_llm + ping_interval)) - t) < 1e-6):
                c = (SHARED_PREFIX + a.cached_ctx) * model.read * model.input_price
                a.keepalive_cost += c
                a.cost += c
                keepalive_total += c
                a.last_llm = t  # refresca el TTL
                push(t + ping_interval, "keepalive", a)
            continue
        if kind == "step_done_cpu":
            cpu_free += 1
            if cpu_q:
                b, d = cpu_q.pop(0)
                cpu_free -= 1
                push(t + d, "step_done_cpu", b)
        # fin de un paso de `a`: punto seguro
        a.step += 1
        if a.step >= a.n_steps:
            a.end = t
            if not model.historical:
                a.paused_at = None  # invalida pings pendientes al terminar en una herramienta
            del running[a.id]
            dispatch()
            continue
        # preempción cooperativa: cede si hay urgente esperando y no hay cupo
        if (not a.urgent and cfg.preempt and cfg.priority and urg_q and free_slots() == 0):
            del running[a.id]
            a.preemptions += 1
            a.paused_at = t
            a.seq = next(seq)          # vuelve al final de su cola
            bg_q.append(a)
            if cfg.keepalive:
                if model.historical:  # reproduce la temporización del barrido histórico
                    push((a.last_llm or t) + ping_interval, "keepalive", a)
                elif a.last_llm is not None and t < a.last_llm + model.ttl:
                    push(max(t, a.last_llm + ping_interval), "keepalive", a)
            dispatch()
            continue
        start_step(a)

    account(min(t, wl.horizon))
    urg = [a for a in agents if a.urgent]
    waits = [a.first_start - a.arrival for a in urg if a.first_start is not None]
    resp = [a.end - a.arrival for a in urg if a.end is not None]
    bg_done = [a for a in agents if not a.urgent and a.end is not None]
    stranded = [a for a in agents if not a.urgent and a.first_start is not None
                and a.end is None and a.id not in running]
    done = [a for a in agents if a.end is not None]
    hours = wl.horizon / 3600.0
    total_cost = sum(a.cost for a in agents)
    lost = sum(a.cost_lost for a in agents)

    def pct(xs, p):
        if not xs:
            return float("nan")
        xs = sorted(xs)
        k = (len(xs) - 1) * p
        lo, hi = math.floor(k), math.ceil(k)
        return xs[lo] + (xs[hi] - xs[lo]) * (k - lo)

    return {
        "urg_n": len(urg),
        "urg_started": len(waits),
        "wait_p50": pct(waits, 0.50),
        "wait_p95": pct(waits, 0.95),
        "wait_max": max(waits) if waits else float("nan"),
        "resp_p95": pct(resp, 0.95),
        "bg_per_hour": len(bg_done) / hours,
        "util": busy_slot_time / (cfg.slots * wl.horizon),
        "preemptions": sum(a.preemptions for a in agents),
        "cost_total": total_cost,
        "cost_lost_cache": lost,
        "cost_keepalive": keepalive_total,
        "cost_per_bg_task": (sum(a.cost for a in bg_done) / len(bg_done)) if bg_done else float("nan"),
        "overhead_pct": 100.0 * (lost + keepalive_total) / total_cost if total_cost else 0.0,
        "tasks_done": len(done),
        "stranded": len(stranded),
        "stranded_age_min": (statistics.fmean(wl.horizon - a.paused_at for a in stranded if a.paused_at) / 60)
                            if stranded else 0.0,
    }


def policies(slots: int) -> list[Config]:
    return [
        Config(slots, 0, preempt=False, priority=False, name="FIFO"),
        Config(slots, 0, preempt=False, priority=True, name="Prioridad sin preempción"),
        Config(slots, 1, preempt=False, priority=True, name="Reserva 1 cupo"),
        Config(slots, 0, preempt=True, priority=True, name="Preempción por paso (cola al final)"),
        Config(slots, 0, preempt=True, priority=True, resume="head", name="Preempción por paso (retoma primero)"),
        Config(slots, 0, preempt=True, priority=True, resume="cache", name="Preempción + retoma por caché"),
        Config(slots, 0, preempt=True, priority=True, resume="cache", keepalive=True, name="Preempción + caché + keep-alive"),
    ]


def run_avg(cfg: Config, wl: Workload, seeds=range(5), *, model=MODELS["anthropic"]) -> dict:
    rows = [simulate(cfg, Workload(**{**wl.__dict__, "seed": s}), model) for s in seeds]
    out = {}
    for k in rows[0]:
        vals = [r[k] for r in rows if not (isinstance(r[k], float) and math.isnan(r[k]))]
        out[k] = statistics.fmean(vals) if vals else float("nan")
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--proveedor", choices=MODELS, default="anthropic")
    parser.add_argument("--ttl-min", type=float, help="cobertura efectiva simulada en minutos")
    parser.add_argument("--salida", type=Path, help="ruta del archivo JSON")
    args = parser.parse_args()
    model = MODELS[args.proveedor]
    if args.ttl_min is not None:
        if not math.isfinite(args.ttl_min) or args.ttl_min <= 0:
            parser.error("--ttl-min debe ser finito y positivo")
        model = replace(model, ttl=60 * args.ttl_min)
    results = []
    loads = {"baja": (20, 1), "media": (60, 1), "ráfagas": (60, 4), "alta": (180, 1)}
    for slots in (4, 8, 16, 32):
        for load_name, (uph, burst) in loads.items():
            wl = Workload(urgent_per_hour=uph, burst=burst)
            for cfg in policies(slots):
                r = run_avg(cfg, wl, model=model)
                r.update(policy=cfg.name, slots=slots, load=load_name)
                results.append(r)
                print(f"N={slots:>2} {load_name:<8} {cfg.name:<34} "
                      f"p95 espera={r['wait_p95']:7.1f}s  fondo/h={r['bg_per_hour']:6.1f}  "
                      f"util={r['util']:.2f}  $/tarea={r['cost_per_bg_task']:.3f}  "
                      f"sobrecosto={r['overhead_pct']:.2f}%")
    # barrido de cupos reservados vs preempción (N=8, carga media)
    sweep = []
    for reserved in (0, 1, 2, 3):
        for pre in (False, True):
            cfg = Config(8, reserved, preempt=pre, priority=True, resume="cache",
                         name=f"r={reserved} {'preempt' if pre else 'sin preempt'}")
            r = run_avg(cfg, Workload(urgent_per_hour=60), model=model)
            r.update(policy=cfg.name, reserved=reserved, preempt=pre)
            sweep.append(r)
    # barrido de núcleos: cuántos cupos aguanta la CPU
    cores = []
    for c in (4, 8, 16):
        for slots in (4, 8, 16, 32, 64):
            cfg = Config(slots, 0, preempt=True, cpu_cores=c, resume="cache", name="preempt")
            r = run_avg(cfg, Workload(urgent_per_hour=60), seeds=range(3), model=model)
            r.update(cores=c, slots=slots)
            cores.append(r)
    root = Path(__file__).parent
    data = {"policies": results, "reserve_sweep": sweep, "cores_sweep": cores}
    historical = args.proveedor == "anthropic" and args.ttl_min is None
    if historical:
        out = args.salida or root / "resultados.json"
    else:
        out = args.salida or root / args.proveedor / f"ttl-{model.ttl / 60:g}.json"
        data["parameters"] = {"provider": args.proveedor, "ttl_min": model.ttl / 60,
                              "input_per_mtok": model.input_price * 1e6,
                              "output_per_mtok": model.output_price * 1e6,
                              "cache_read": model.read, "cache_write": model.write}
        for row in results + sweep + cores:
            for key, value in row.items():
                if isinstance(value, float) and math.isnan(value):
                    row[key] = None
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data, ensure_ascii=False, indent=1, allow_nan=historical))
    print("->", out)


if __name__ == "__main__":
    main()
