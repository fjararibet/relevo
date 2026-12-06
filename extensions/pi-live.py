#!/usr/bin/env python3
"""Lanzar una sesión de Pi en segundo plano con Relevo."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
from tempfile import TemporaryFile
import re
import subprocess
import sys
import uuid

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


def launch(key, continuous):
    prompt = sys.stdin.read()
    if not prompt.strip() or not key.strip():
        raise ValueError("Se necesita una clave y el encargo por stdin.")
    model = os.environ.get("RELEVO_PI_MODEL", "")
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
                title = "Relevo · " + " ".join(prompt.split())[:75]
                cmd = ["pi", "-p", "-e", str(EXTENSION), "--session-id", job, "--name", title]
                if model:
                    cmd.extend(["--model", model])
                env = dict(os.environ, RELEVO_LIVE_ID=job, RELEVO_LIVE_DIR=str(directory),
                           RELEVO_URL=os.environ.get("RELEVO_URL") or "http://127.0.0.1:3127")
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("spawn")
    create.add_argument("key")
    create.add_argument("--continuo", action="store_true")
    for cmd in ("status", "pause", "active"):
        sub.add_parser(cmd).add_argument("id")
    args = parser.parse_args()
    return launch(args.key, args.continuo) if args.command == "spawn" else handle(args.command, args.id)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
