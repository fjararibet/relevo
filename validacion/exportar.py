"""Convierte resultados.json en los archivos que lee el dashboard."""
import json
from pathlib import Path

here = Path(__file__).parent
d = json.loads((here / "resultados.json").read_text())
code = (here / "sim.py").read_text()
keys = {
    "FIFO": "fifo",
    "Prioridad sin preempción": "prio",
    "Reserva 1 cupo": "res1",
    "Preempción por paso (cola al final)": "pre_cola",
    "Preempción por paso (retoma primero)": "pre_retoma",
    "Preempción + retoma por caché": "pre_cache",
    "Preempción + caché + keep-alive": "pre_keepalive",
}
r1 = lambda x: None if x != x else round(x, 1)
r3 = lambda x: None if x != x else round(x, 3)
pol = [{
    "key": keys[r["policy"]], "politica": r["policy"], "cupos": r["slots"], "carga": r["load"],
    "espera_p95_s": r1(r["wait_p95"]), "espera_p50_s": r1(r["wait_p50"]),
    "urgentes_atendidas_pct": r1(100 * r["urg_started"] / r["urg_n"]) if r["urg_n"] else None,
    "fondo_por_hora": r1(r["bg_per_hour"]), "preempciones": r1(r["preemptions"]),
    "varados": r1(r["stranded"]), "varados_edad_min": r1(r["stranded_age_min"]),
    "costo_tarea_usd": r3(r["cost_per_bg_task"]), "sobrecosto_pct": r1(r["overhead_pct"]),
} for r in d["policies"]]
res = [{"reservados": r["reserved"], "preempcion": "sí" if r["preempt"] else "no",
        "espera_p95_s": r1(r["wait_p95"]), "espera_max_s": r1(r["wait_max"]),
        "fondo_por_hora": r1(r["bg_per_hour"]), "uso_cupos_pct": r1(100 * r["util"])}
       for r in d["reserve_sweep"]]
cor = [{"nucleos": r["cores"], "cupos": r["slots"], "fondo_por_hora": r1(r["bg_per_hour"]),
        "espera_p95_s": r1(r["wait_p95"]), "respuesta_urgente_p95_s": r1(r["resp_p95"])}
       for r in d["cores_sweep"]]
meta = lambda extra: [{"label": "sim.py", "value": code, "type": "code", "lang": "python"},
                      {"label": "Semillas", "value": extra}, {"label": "Horizonte", "value": "2 h simuladas por corrida"}]
for name, rows, s in [("politicas", pol, "5 por punto"), ("reserva", res, "5 por punto"), ("nucleos", cor, "3 por punto")]:
    (here / "datos" / f"{name}.json").write_text(json.dumps({"rows": rows, "meta": meta(s)}, ensure_ascii=False))
    print(name, len(rows))
