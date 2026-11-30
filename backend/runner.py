"""Subprocess step and chain runner with persistent logs, snapshots, and SSE streaming."""

import asyncio
import datetime
import json
import os
import pathlib
import subprocess
import threading
import typing
import uuid

import yaml

import backend.adapters.base
import backend.config_loader
import backend.stages


def _utc_now_iso() -> str:
    return datetime.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def _make_run_id(prefix: str) -> str:
    ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    short = uuid.uuid4().hex[:6]
    safe_prefix = "".join(ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in prefix)[:28]
    return f"{ts}_{safe_prefix}_{short}"


class _ActiveRun:
    def __init__(self, run_id: str, run_dir: pathlib.Path, meta: typing.Dict[str, typing.Any]) -> None:
        self.run_id = run_id
        self.run_dir = run_dir
        self.log_path = run_dir / "run.log"
        self.meta_path = run_dir / "meta.json"
        self.snapshot_path = run_dir / "snapshot.yaml"
        self.meta = meta
        self.lock = threading.Lock()
        self.stop_requested = False
        self.process: typing.Optional[subprocess.Popen] = None
        self.done_event = threading.Event()
        self.subscribers: typing.List[typing.Tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = []

    def save_meta(self) -> None:
        with self.lock:
            tmp = self.meta_path.with_suffix(".json.tmp")
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.meta, f, indent=2, ensure_ascii=False)
            tmp.replace(self.meta_path)

    def append_log(self, line: str) -> None:
        with self.lock:
            with open(self.log_path, "a", encoding="utf-8", errors="replace") as f:
                f.write(line)
            subscribers = list(self.subscribers)

        for loop, queue in subscribers:
            try:
                loop.call_soon_threadsafe(queue.put_nowait, ("log", line))
            except Exception:
                pass

    def notify_status(self) -> None:
        with self.lock:
            payload = dict(self.meta)
            subscribers = list(self.subscribers)
        for loop, queue in subscribers:
            try:
                loop.call_soon_threadsafe(queue.put_nowait, ("status", payload))
            except Exception:
                pass

    def mark_done(self) -> None:
        self.done_event.set()
        with self.lock:
            payload = dict(self.meta)
            subscribers = list(self.subscribers)
        for loop, queue in subscribers:
            try:
                loop.call_soon_threadsafe(queue.put_nowait, ("done", payload))
            except Exception:
                pass


class PipelineRunner:
    def __init__(
        self,
        cfg: backend.config_loader.AppConfig,
        stage_registry: backend.stages.StageRegistry,
    ) -> None:
        self.cfg = cfg
        self.stage_registry = stage_registry
        self._lock = threading.Lock()
        self._active_runs: typing.Dict[str, _ActiveRun] = {}

    def _build_env(self, cmd: backend.adapters.base.CommandSpec) -> typing.Dict[str, str]:
        env = os.environ.copy()
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        env.update(cmd.env)
        return env

    def _run_single_command(
        self,
        active: _ActiveRun,
        cmd: backend.adapters.base.CommandSpec,
        step_index: int,
        total_steps: int,
    ) -> int:
        header = (
            f"\n{'=' * 72}\n"
            f"[{_utc_now_iso()}] Step {step_index + 1}/{total_steps}: {cmd.step_id}\n"
            f"CWD: {cmd.cwd}\n"
            f"CMD: {' '.join(cmd.argv)}\n"
            f"{'=' * 72}\n"
        )
        active.append_log(header)

        if not cmd.script_exists:
            active.append_log(f"[ERROR] Script not found: {cmd.script_path}\n")
            return 127

        if active.stop_requested:
            active.append_log("[INFO] Stop requested before step started.\n")
            return -1

        try:
            proc = subprocess.Popen(
                cmd.argv,
                cwd=cmd.cwd,
                env=self._build_env(cmd),
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=1,
                universal_newlines=True,
                encoding="utf-8",
                errors="replace",
            )
        except Exception as exc:
            active.append_log(f"[ERROR] Failed to launch process: {exc}\n")
            return 1

        with active.lock:
            active.process = proc
            active.meta["pid"] = proc.pid
            active.meta["current_step_index"] = step_index
            active.meta["current_step_id"] = cmd.step_id
        active.save_meta()
        active.notify_status()

        assert proc.stdout is not None
        try:
            for line in proc.stdout:
                active.append_log(line)
        except Exception as exc:
            active.append_log(f"[WARN] Log stream interrupted: {exc}\n")
        finally:
            try:
                proc.stdout.close()
            except Exception:
                pass

        return_code = proc.wait()
        with active.lock:
            active.process = None
            active.meta["pid"] = None
        return return_code

    def _worker(
        self,
        active: _ActiveRun,
        commands: typing.List[backend.adapters.base.CommandSpec],
    ) -> None:
        final_status = "completed"
        last_rc = 0
        try:
            for idx, cmd in enumerate(commands):
                if active.stop_requested:
                    final_status = "stopped"
                    break

                rc = self._run_single_command(active, cmd, idx, len(commands))
                last_rc = rc
                with active.lock:
                    active.meta["steps"][idx]["return_code"] = rc
                    active.meta["steps"][idx]["status"] = (
                        "stopped"
                        if active.stop_requested
                        else ("completed" if rc == 0 else "failed")
                    )
                active.save_meta()
                active.notify_status()

                if active.stop_requested:
                    final_status = "stopped"
                    break
                if rc != 0:
                    final_status = "failed"
                    active.append_log(
                        f"\n[ERROR] Step '{cmd.step_id}' exited with code {rc}. Stopping run.\n"
                    )
                    break
        except Exception as exc:
            final_status = "failed"
            last_rc = 1
            active.append_log(f"\n[ERROR] Unhandled runner exception: {exc}\n")
        finally:
            with active.lock:
                active.meta["status"] = final_status
                active.meta["return_code"] = last_rc
                active.meta["finished_at"] = _utc_now_iso()
            active.save_meta()
            active.append_log(
                f"\n[{_utc_now_iso()}] Run finished with status={final_status} (exit_code={last_rc}).\n"
            )
            active.mark_done()

    def start_run(
        self,
        step_id: str,
        params: typing.Optional[typing.Dict[str, typing.Any]] = None,
        extra_args: typing.Optional[typing.Union[str, typing.List[str]]] = None,
        env_overrides: typing.Optional[typing.Dict[str, str]] = None,
        task_profile: typing.Optional[str] = None,
        label: typing.Optional[str] = None,
    ) -> typing.Dict[str, typing.Any]:
        step = self.stage_registry.get_step(step_id)
        if step is None:
            raise ValueError(f"Unknown step_id: {step_id}")

        cmd = backend.adapters.base.build_step_command(
            step=step,
            cfg=self.cfg,
            params=params,
            extra_args=extra_args,
            env_overrides=env_overrides,
        )
        return self._launch(
            kind="step",
            title=label or f"{step.code} {step.title}",
            task_profile=task_profile,
            commands=[cmd],
            snapshot_data={
                "kind": "step",
                "step_id": step.id,
                "task_profile": task_profile,
                "params": params or {},
                "extra_args": extra_args or "",
                "env": env_overrides or {},
                "command": cmd.to_dict(),
            },
        )

    def start_chain(
        self,
        steps: typing.List[typing.Dict[str, typing.Any]],
        chain_id: typing.Optional[str] = None,
        title: typing.Optional[str] = None,
        task_profile: typing.Optional[str] = None,
    ) -> typing.Dict[str, typing.Any]:
        if not steps:
            raise ValueError("Chain must include at least one step.")

        commands: typing.List[backend.adapters.base.CommandSpec] = []
        snapshot_steps: typing.List[typing.Dict[str, typing.Any]] = []
        for item in steps:
            sid = str(item.get("step_id") or "")
            step = self.stage_registry.get_step(sid)
            if step is None:
                raise ValueError(f"Unknown step_id in chain: {sid}")
            cmd = backend.adapters.base.build_step_command(
                step=step,
                cfg=self.cfg,
                params=item.get("params") or {},
                extra_args=item.get("extra_args"),
                env_overrides=item.get("env"),
            )
            commands.append(cmd)
            snapshot_steps.append(
                {
                    "step_id": sid,
                    "label": item.get("label") or step.title,
                    "params": item.get("params") or {},
                    "extra_args": item.get("extra_args") or "",
                    "env": item.get("env") or {},
                    "command": cmd.to_dict(),
                }
            )

        return self._launch(
            kind="chain",
            title=title or chain_id or f"Chain ({len(commands)} steps)",
            task_profile=task_profile,
            commands=commands,
            snapshot_data={
                "kind": "chain",
                "chain_id": chain_id,
                "title": title,
                "task_profile": task_profile,
                "steps": snapshot_steps,
            },
        )

    def _launch(
        self,
        kind: str,
        title: str,
        task_profile: typing.Optional[str],
        commands: typing.List[backend.adapters.base.CommandSpec],
        snapshot_data: typing.Dict[str, typing.Any],
    ) -> typing.Dict[str, typing.Any]:
        prefix = commands[0].step_id if kind == "step" else (snapshot_data.get("chain_id") or "chain")
        run_id = _make_run_id(str(prefix))
        run_dir = self.cfg.runs_dir / run_id
        run_dir.mkdir(parents=True, exist_ok=True)

        meta: typing.Dict[str, typing.Any] = {
            "run_id": run_id,
            "kind": kind,
            "title": title,
            "task_profile": task_profile,
            "status": "running",
            "created_at": _utc_now_iso(),
            "finished_at": None,
            "return_code": None,
            "pid": None,
            "current_step_index": 0,
            "current_step_id": commands[0].step_id,
            "run_dir": str(run_dir),
            "log_path": str(run_dir / "run.log"),
            "snapshot_path": str(run_dir / "snapshot.yaml"),
            "steps": [
                {
                    "step_id": c.step_id,
                    "engine": c.engine,
                    "status": "pending",
                    "return_code": None,
                    "preview": c.preview,
                    "cwd": c.cwd,
                }
                for c in commands
            ],
        }

        with open(run_dir / "snapshot.yaml", "w", encoding="utf-8") as f:
            yaml.safe_dump(snapshot_data, f, sort_keys=False, allow_unicode=True)

        (run_dir / "run.log").write_text("", encoding="utf-8")

        active = _ActiveRun(run_id=run_id, run_dir=run_dir, meta=meta)
        active.save_meta()

        with self._lock:
            self._active_runs[run_id] = active

        thread = threading.Thread(
            target=self._worker,
            args=(active, commands),
            name=f"runner-{run_id}",
            daemon=True,
        )
        thread.start()
        return dict(meta)

    def stop_run(self, run_id: str) -> typing.Dict[str, typing.Any]:
        with self._lock:
            active = self._active_runs.get(run_id)
        if active is None:
            meta = self.get_run(run_id)
            if meta is None:
                raise KeyError(f"Run not found: {run_id}")
            return meta

        active.stop_requested = True
        with active.lock:
            proc = active.process
        if proc is not None and proc.poll() is None:
            active.append_log(f"\n[{_utc_now_iso()}] Stop requested by user. Terminating PID {proc.pid}...\n")
            try:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
            except Exception as exc:
                active.append_log(f"[WARN] Error terminating process: {exc}\n")

        with active.lock:
            return dict(active.meta)

    def _read_disk_meta(self, run_id: str) -> typing.Optional[typing.Dict[str, typing.Any]]:
        meta_path = self.cfg.runs_dir / run_id / "meta.json"
        if not meta_path.is_file():
            return None
        try:
            with open(meta_path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                return data
        except Exception:
            return None
        return None

    def list_runs(self, limit: int = 50) -> typing.List[typing.Dict[str, typing.Any]]:
        runs_by_id: typing.Dict[str, typing.Dict[str, typing.Any]] = {}

        if self.cfg.runs_dir.is_dir():
            for entry in self.cfg.runs_dir.iterdir():
                if not entry.is_dir():
                    continue
                disk_meta = self._read_disk_meta(entry.name)
                if disk_meta is not None:
                    runs_by_id[entry.name] = disk_meta

        with self._lock:
            for rid, active in self._active_runs.items():
                with active.lock:
                    runs_by_id[rid] = dict(active.meta)

        runs = list(runs_by_id.values())
        runs.sort(key=lambda r: str(r.get("created_at") or ""), reverse=True)
        return runs[:limit]

    def get_run(self, run_id: str, include_log: bool = True, max_log_chars: int = 200000) -> typing.Optional[typing.Dict[str, typing.Any]]:
        with self._lock:
            active = self._active_runs.get(run_id)

        if active is not None:
            with active.lock:
                meta = dict(active.meta)
        else:
            disk = self._read_disk_meta(run_id)
            if disk is None:
                return None
            meta = disk

        if include_log:
            log_path = pathlib.Path(meta.get("log_path") or (self.cfg.runs_dir / run_id / "run.log"))
            if log_path.is_file():
                try:
                    text = log_path.read_text(encoding="utf-8", errors="replace")
                    if len(text) > max_log_chars:
                        text = "... [truncated] ...\n" + text[-max_log_chars:]
                    meta["log"] = text
                except Exception:
                    meta["log"] = ""
            else:
                meta["log"] = ""

        snapshot_path = pathlib.Path(
            meta.get("snapshot_path") or (self.cfg.runs_dir / run_id / "snapshot.yaml")
        )
        if snapshot_path.is_file():
            try:
                meta["snapshot_yaml"] = snapshot_path.read_text(encoding="utf-8", errors="replace")
            except Exception:
                meta["snapshot_yaml"] = ""

        return meta

    async def stream_run(self, run_id: str) -> typing.AsyncGenerator[str, None]:
        """Async generator yielding SSE events for a running or finished run."""
        with self._lock:
            active = self._active_runs.get(run_id)

        def _sse(event: str, data: typing.Any) -> str:
            payload = json.dumps(data, ensure_ascii=False)
            return f"event: {event}\ndata: {payload}\n\n"

        if active is None:
            meta = self.get_run(run_id, include_log=True)
            if meta is None:
                yield _sse("error", {"message": f"Run not found: {run_id}"})
                return
            log_text = meta.pop("log", "")
            if log_text:
                yield _sse("log", {"chunk": log_text})
            yield _sse("done", meta)
            return

        loop = asyncio.get_running_loop()
        queue: asyncio.Queue = asyncio.Queue()

        with active.lock:
            active.subscribers.append((loop, queue))
            existing_log = ""
            if active.log_path.is_file():
                try:
                    existing_log = active.log_path.read_text(encoding="utf-8", errors="replace")
                except Exception:
                    existing_log = ""
            current_meta = dict(active.meta)
            already_done = active.done_event.is_set()

        try:
            yield _sse("status", current_meta)
            if existing_log:
                yield _sse("log", {"chunk": existing_log})
            if already_done:
                yield _sse("done", current_meta)
                return

            while True:
                try:
                    evt_type, payload = await asyncio.wait_for(queue.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    if active.done_event.is_set():
                        with active.lock:
                            yield _sse("done", dict(active.meta))
                        break
                    continue

                if evt_type == "log":
                    yield _sse("log", {"chunk": payload})
                elif evt_type == "status":
                    yield _sse("status", payload)
                elif evt_type == "done":
                    yield _sse("done", payload)
                    break
        finally:
            with active.lock:
                active.subscribers = [
                    pair for pair in active.subscribers if pair[1] is not queue
                ]
