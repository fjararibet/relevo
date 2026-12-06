#!/usr/bin/env python3
"""Lanzar o adjuntar una TUI local de Pi con Relevo."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import uuid

ROOT = Path(os.environ.get("PI_CODING_AGENT_DIR", Path.home() / ".pi/agent")).expanduser().resolve() / "relevo-jobs/live"
EXTENSION = Path(__file__).resolve().with_name("relevo.js")


def tmux(job, *args, **kwargs):
    return subprocess.run(["tmux", "-L", job, *args], **kwargs)


def alive(job):
    return tmux(job, "has-session", "-t", "=" + job, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0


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
        initial = directory / "encargo"
        if not (directory / "launched").exists():
            if not alive(job):
                initial.write_text(prompt)
                if continuous:
                    (directory / "continuo").touch()
                title = "Relevo · " + " ".join(prompt.split())[:75]
                # Servidor tmux privado por tarea: hereda este perfil, proveedor y entorno.
                cmd = [shutil.which("pi") or "pi", "-e", str(EXTENSION), "--session-id", job, "--name", title]
                if model:
                    cmd.extend(["--model", model])
                env = dict(os.environ, RELEVO_LIVE_ID=job, RELEVO_LIVE_DIR=str(directory),
                           RELEVO_URL=os.environ.get("RELEVO_URL") or "http://127.0.0.1:3127")
                env.pop("TMUX", None)
                env.pop("TMUX_PANE", None)
                tmux(job, "-f", "/dev/null", "new-session", "-d", "-s", job, "-c", os.getcwd(), *cmd, env=env, check=True)
            (directory / "launched").touch()
    return {"id": job, "live": alive(job)}


def handle(command, job):
    if not re.fullmatch(r"pi-live-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", job) or not (ROOT / job / "signature").is_file():
        raise ValueError("ID de sesión viva desconocido en este perfil.")
    directory = ROOT / job
    if command == "attach":
        if not alive(job):
            raise ValueError("La TUI se cerró. Abre el historial con /resume.")
        env = os.environ.copy()
        env.pop("TMUX", None)
        env.pop("TMUX_PANE", None)
        os.execvpe("tmux", ["tmux", "-L", job, "attach-session", "-t", "=" + job], env)
    if command == "pause":
        (directory / "continuo").unlink(missing_ok=True)
    state = directory / "estado.json"
    result = json.loads(state.read_text()) if state.exists() else {"status": "starting"}
    live = alive(job)
    if not live:
        result["status"] = "closed"
    return {"id": job, "live": live, "continuous": live and (directory / "continuo").exists(), **result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("spawn")
    create.add_argument("key")
    create.add_argument("--continuo", action="store_true")
    for cmd in ("status", "attach", "pause"):
        sub.add_parser(cmd).add_argument("id")
    args = parser.parse_args()
    if not shutil.which("tmux"):
        raise ValueError("Se necesita tmux para las sesiones en vivo.")
    return launch(args.key, args.continuo) if args.command == "spawn" else handle(args.command, args.id)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
