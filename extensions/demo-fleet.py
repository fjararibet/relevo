"""Cien sesiones externas. Un proceso de Pi por cupo concedido, durante un ciclo."""
import fcntl
import json
import os
import re
import signal
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(os.environ.get("PI_CODING_AGENT_DIR", Path.home() / ".pi/agent")).resolve() / "relevo-jobs/live"
HERE = Path(__file__).resolve().parent
TASKS = json.loads((HERE / "demo.json").read_text())
RUNNING = ROOT / "fleet-running"


def api(path, body=None, key=None):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Idempotency-Key"] = key
    if token := os.environ.get("RELEVO_TOKEN"):
        headers["Authorization"] = "Bearer " + token
    url = (os.environ.get("RELEVO_URL") or "http://127.0.0.1:3127").rstrip("/")
    req = Request(url + "/api/" + path, json.dumps(body).encode() if body is not None else None, headers)
    with urlopen(req, timeout=5) as response:
        return json.load(response)


class Agent:
    def __init__(self, number, batch, sessions):
        self.index = number % len(TASKS)
        name, _, mib, passes, task = TASKS[self.index]
        self.title = f"{task} · lote {number // len(TASKS) + 1:03}"
        self.prompt = f"{self.title}. Demo local de {name}: {passes} pasadas sobre {mib} MiB."
        self.job = "pi-live-" + str(uuid.uuid5(batch, str(number)))
        self.directory = ROOT / self.job
        self.directory.mkdir()
        (self.directory / "worker.lock").touch()
        (self.directory / "signature").write_text(self.job)
        (self.directory / "scheduled").write_text(str(batch))
        stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        self.history = sessions / (stamp.replace(":", "-") + "_" + self.job + ".jsonl")
        # Pi usa este mismo JSONL al recibir un cupo o al tomar el chat con /resume.
        header = dict(type="session", version=3, id=self.job, timestamp=stamp, cwd=os.getcwd())
        title = dict(type="session_info", id="00000001", parentId=None, timestamp=stamp, name=self.title)
        self.history.write_text(json.dumps(header) + "\n" + json.dumps(title) + "\n")
        self.process = None
        self.remote = api("sessions", dict(client="pi", priority=50, turn=True,
                          label=self.title + " · #" + self.job), self.job)["id"]

    def launch(self, turn):
        with (self.directory / "lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if not (self.directory / "scheduled").exists():
                return
            with (self.directory / "worker.lock").open("a") as worker, (self.directory / "stderr.log").open("ab") as log:
                fcntl.flock(worker, fcntl.LOCK_EX | fcntl.LOCK_NB)
                env = dict(os.environ, RELEVO_LIVE_ID=self.job, RELEVO_LIVE_DIR=str(self.directory),
                           RELEVO_DEMO_INDEX=str(self.index), RELEVO_DEMO_SESSION=self.remote, RELEVO_DEMO_TURN=str(turn))
                cmd = ["pi", "-p", "-e", str(HERE / "relevo.js"), "-e", str(HERE / "demo-local.js"),
                       "--session", str(self.history), "--model", "relevo-demo/cpu-ram", "--offline",
                       "--no-tools", "--no-mcp", "--no-skills", "--no-context-files", self.prompt]
                self.process = subprocess.Popen(cmd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                                stderr=log, pass_fds=(worker.fileno(),), start_new_session=True)

    def stop_local(self):
        (self.directory / "scheduled").unlink(missing_ok=True)
        if self.process and self.process.poll() is None:
            try:
                os.killpg(self.process.pid, signal.SIGTERM)
                self.process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                os.killpg(self.process.pid, signal.SIGKILL)
                self.process.wait()
            except ProcessLookupError:
                pass

    def stop(self):
        self.stop_local()
        try:
            status = api("runs/" + self.remote + "/cancel", {})
        except HTTPError as error:
            if error.code in (404, 409):
                return
            raise
        if status.get("status") == "cancelling":
            view = api("sessions/" + self.remote)
            if view["status"] == "cancelling":
                api("sessions/" + self.remote + "/release", {"turn": view["turn"], "next": "done"})

    def tick(self):
        if self.process and self.process.poll() is None:
            return True
        # Leer la sesión renueva el permiso de espera con la API instalada.
        try:
            view = api("sessions/" + self.remote)
        except HTTPError as error:
            if error.code != 404:
                raise
            self.stop_local()
            return False
        if not (self.directory / "scheduled").exists():
            self.stop()
            return False
        if view["status"] == "cancelling":
            self.stop()
            return False
        if view["status"] in ("failed", "finished", "cancelled"):
            (self.directory / "scheduled").unlink(missing_ok=True)
            return False
        if self.process:
            if self.process.returncode or view["status"] == "running":
                self.stop()
                return False
            self.process = None
        if view["status"] == "waiting":
            api("sessions/" + self.remote + "/turn", {"turn": view["turn"]})
        elif view["status"] == "running":
            self.launch(view["turn"])
        return True


def run():
    batch = uuid.UUID(RUNNING.read_text())
    sessions = ROOT.parent.parent / "sessions" / ("--" + re.sub(r"[/\\:]", "-", os.getcwd().lstrip("/")) + "--")
    sessions.mkdir(parents=True, exist_ok=True)
    agents = {}
    try:
        for number in range(100):
            if not RUNNING.exists():
                return
            agent = Agent(number, batch, sessions)
            agents[agent.remote] = agent
        print(json.dumps({"agents": [agent.job for agent in agents.values()]}), flush=True)
        # Cerrar la tubería permite que /demo vuelva al chat.
        sys.stdout.close()
        while agents and RUNNING.exists():
            for key, agent in list(agents.items()):
                if not RUNNING.exists():
                    break
                try:
                    if not agent.tick():
                        del agents[key]
                except OSError as error:
                    print(error, file=sys.stderr, flush=True)
                    if not isinstance(error, HTTPError):
                        break
            time.sleep(2)
    finally:
        RUNNING.unlink(missing_ok=True)
        reachable = True
        for agent in agents.values():
            if reachable:
                try:
                    agent.stop()
                except OSError as error:
                    print(error, file=sys.stderr)
                    reachable = False  # Sin servidor, los permisos caducan al dejar de renovarlos.
            else:
                agent.stop_local()


if __name__ == "__main__":
    run()
