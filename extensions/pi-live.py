#!/usr/bin/env python3
"""Lanzar una sesión de Pi en segundo plano con Relevo."""
import argparse
import fcntl
import hashlib
import json
import os
import shutil
import signal
import socket
import sqlite3
import time
from pathlib import Path
from tempfile import TemporaryFile
import re
import subprocess
import sys
import uuid
from urllib.request import Request, urlopen
from urllib.parse import urljoin

ROOT = Path(os.environ.get("PI_CODING_AGENT_DIR", Path.home() / ".pi/agent")).expanduser().resolve() / "relevo-jobs/live"
EXTENSION = Path(__file__).resolve().with_name("relevo.js")


def worker_active(directory, state):
    path = directory / "worker.lock"
    if not path.exists():
        # Los lanzadores anteriores dejaban Pi abierto después de responder.
        return state.get("status") in ("running", "queued") or (directory / "continuo").exists()
    with path.open("r") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
    return False


def launch(key, continuous, prompt, demo_index=None, title=None):
    if not prompt.strip() or not key.strip():
        raise ValueError("Se necesita una clave y el encargo por stdin.")
    model = "relevo-demo/cpu-ram" if demo_index is not None else os.environ.get("RELEVO_PI_MODEL", "")
    job = "pi-live-" + str(uuid.uuid5(uuid.NAMESPACE_URL, str(ROOT) + "/" + key))
    directory = ROOT / job
    directory.mkdir(parents=True, exist_ok=True)
    signature = hashlib.sha256(json.dumps([os.getcwd(), prompt, model, continuous,
                               os.environ.get("RELEVO_URL", "http://127.0.0.1:3127")]).encode()).hexdigest()
    with (directory / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        meta = directory / "signature"
        if meta.exists() and meta.read_text() != signature:
            raise ValueError("La clave ya identifica otra tarea o configuración.")
        if not meta.exists():
            (directory / "signature.tmp").write_text(signature)
            (directory / "signature.tmp").replace(meta)
        if not (directory / "launched").exists():
            with (directory / "worker.lock").open("a") as worker:
                # El hijo hereda este descriptor. El sistema libera el bloqueo incluso si Pi muere.
                try:
                    fcntl.flock(worker, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return handle("status", job)
                if continuous:
                    (directory / "continuo").touch()
                title = title or "Relevo · " + " ".join(prompt.split())[:75]
                cmd = ["pi", "-p", "-e", str(EXTENSION), "--session-id", job, "--name", title]
                if model:
                    cmd.extend(["--model", model])
                env = dict(os.environ, RELEVO_LIVE_ID=job, RELEVO_LIVE_DIR=str(directory),
                           RELEVO_URL=os.environ.get("RELEVO_URL") or "http://127.0.0.1:3127")
                env.pop("RELEVO_DEMO_INDEX", None)
                if demo_index is not None:
                    env["RELEVO_DEMO_INDEX"] = str(demo_index)
                    cmd.extend(["-e", str(EXTENSION.with_name("demo-local.js")), "--offline",
                                "--no-tools", "--no-mcp", "--no-skills", "--no-context-files"])
                    (directory / "demo").touch()
                with TemporaryFile() as task, (directory / "stderr.log").open("wb") as errors:
                    task.write(prompt.encode())
                    task.seek(0)
                    subprocess.Popen(cmd, env=env, stdin=task, stdout=subprocess.DEVNULL, stderr=errors,
                                     start_new_session=True, pass_fds=(worker.fileno(),))
                (directory / "launched").touch()
    return handle("status", job)


def handle(command, job):
    if not re.fullmatch(r"pi-live-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", job) or not (ROOT / job / "signature").is_file():
        raise ValueError("ID de sesión desconocido en este perfil.")
    directory = ROOT / job
    if command == "takeover":
        return takeover(directory, job)
    if command == "pause":
        (directory / "continuo").unlink(missing_ok=True)
    state = directory / "estado.json"
    result = json.loads(state.read_text()) if state.exists() else {"status": "starting"}
    live = worker_active(directory, result)
    if command == "active":
        return live
    if not live and result["status"] in ("starting", "queued", "running"):
        result = {**result, "status": "failed", "error": "Pi terminó antes de completar la tarea."}
    return {"id": job, "live": live, "continuous": live and (directory / "continuo").exists(), **result}


def demo():
    for marker in ROOT.glob("*/demo"):
        if handle("active", marker.parent.name):
            raise ValueError("Ya hay una demo en curso.")
    batch = str(uuid.uuid4())
    tasks = json.loads(EXTENSION.with_name("demo.json").read_text())
    url = urljoin(os.environ.get("RELEVO_URL") or "http://127.0.0.1:3127", "/api/resources")
    headers = {"Content-Type": "application/json"}
    if token := os.environ.get("RELEVO_TOKEN"):
        headers["Authorization"] = "Bearer " + token
    config = json.dumps({"maxSlots": len(tasks), "minSlots": 0}).encode()
    with urlopen(Request(url, data=config, headers=headers), timeout=5) as response:
        response.read()
    jobs = []
    for i, (name, _, mib, passes, title) in enumerate(tasks):
        prompt = f"{title}. Demo local de {name}: {passes} pasadas por ciclo sobre {mib} MiB, en bucle."
        jobs.append(launch(f"{batch}-{i}", True, prompt, i, title)["id"])
    return {"agents": jobs}


def lock_holders(files):
    if not files:
        return set()
    proc = subprocess.run(["lsof", "-t", *files], capture_output=True, text=True)
    if proc.returncode not in (0, 1) or (proc.returncode and proc.stderr.strip()):
        raise ValueError("No se pudo verificar la propiedad de los procesos: " + proc.stderr.strip())
    return {int(pid) for pid in proc.stdout.split()}


def takeover(directory, job):
    if not handle("active", job):
        return True
    (directory / "continuo").unlink(missing_ok=True)
    # Pedir el aborto a Pi permite que guarde el turno antes de soltar el JSONL.
    try:
        with socket.socket(socket.AF_UNIX) as control:
            control.settimeout(2)
            control.connect(os.readlink(directory / "control"))
            control.sendall(b'{"action":"abort"}')
            control.shutdown(socket.SHUT_WR)
            control.recv(4096)
    except OSError:
        pass  # El hijo puede estar arrancando o cerrando ya su socket.
    for _ in range(50):
        if not handle("active", job):
            return True
        time.sleep(0.1)

    # Un hijo bloqueado en admisión puede tardar en procesar el aborto.
    # Señalar sólo el grupo del escritor que mantiene este bloqueo.
    lock = directory / "worker.lock"
    if lock.is_file():
        for pid in lock_holders([str(lock)]):
            try:
                if os.getpgid(pid) == pid:
                    os.killpg(pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
    for _ in range(50):
        if not handle("active", job):
            return True
        time.sleep(0.1)
    raise ValueError("El agente aún está escribiendo. Vuelve a abrir la sesión con /resume.")


def kill_agents(current_session):
    jobs = {p.parent.name for p in ROOT.glob("pi-live-*/signature")}
    locks = []
    groups = set()
    legacy_count = 0
    for job in jobs:
        directory = ROOT / job
        (directory / "continuo").unlink(missing_ok=True)
        lock = directory / "worker.lock"
        if lock.exists():
            locks.append(str(lock))
        elif shutil.which("tmux"):
            # Sólo para sesiones privadas creadas por el lanzador histórico.
            result = subprocess.run(["tmux", "-L", job, "kill-session", "-t", "=" + job], capture_output=True)
            legacy_count += int(result.returncode == 0)
    for pid in lock_holders(locks):
        try:
            if os.getpgid(pid) == pid:
                groups.add(pid)
        except ProcessLookupError:
            pass
    old = ROOT.parent / "jobs.sqlite"
    if old.exists():
        with sqlite3.connect(old) as db:
            for job, pid in db.execute("SELECT id,pid FROM jobs"):
                jobs.add(job)
                if pid:
                    cmd = subprocess.run(["ps", "-p", str(pid), "-o", "command="], capture_output=True, text=True)
                    if cmd.stdout.strip().endswith("pi-child.py _work " + job) and os.getpgid(pid) == pid:
                        groups.add(pid)
    def signal_groups(sig):
        for pid in list(groups):
            try:
                os.killpg(pid, sig)
            except ProcessLookupError:
                groups.remove(pid)
    count = len(groups)
    signal_groups(signal.SIGTERM)
    for _ in range(30):
        signal_groups(0)
        if not groups:
            break
        time.sleep(0.1)
    signal_groups(signal.SIGKILL)
    for _ in range(30):
        signal_groups(0)
        if not groups:
            break
        time.sleep(0.1)
    if groups or lock_holders(locks):
        raise ValueError("Hay procesos que siguen activos. Repite /kill.")
    sessions = ROOT.parent.parent / "sessions"
    archive = ROOT.parent / "archivadas" / str(uuid.uuid4())
    moved = []
    for file in sessions.rglob("*.jsonl"):
        job = file.stem.rsplit("_", 1)[-1]
        if job not in jobs:
            continue
        with file.open() as history:
            header = json.loads(history.readline())
        if header.get("id") != job or header.get("type") != "session":
            continue
        target = archive / file.relative_to(sessions)
        target.parent.mkdir(parents=True, exist_ok=True)
        file.rename(target)
        moved.append(job)
    return {"stopped": count + legacy_count, "archived": len(moved), "currentArchived": current_session in moved}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("spawn")
    create.add_argument("key")
    create.add_argument("--continuo", action="store_true")
    for cmd in ("status", "pause", "active", "takeover"):
        sub.add_parser(cmd).add_argument("id")
    sub.add_parser("demo")
    sub.add_parser("kill").add_argument("--current-session")
    args = parser.parse_args()
    if args.command in ("status", "active", "pause", "takeover"):
        return handle(args.command, args.id)
    ROOT.mkdir(parents=True, exist_ok=True)
    with (ROOT / "launcher.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.command == "demo":
            return demo()
        if args.command == "kill":
            return kill_agents(args.current_session)
        return launch(args.key, args.continuo, sys.stdin.read())


if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
