"""FastAPI backend server for histo-wsi-seg."""

import mimetypes
import os
import pathlib
import re
import typing

import fastapi
import fastapi.middleware.cors
import fastapi.responses
import fastapi.staticfiles
import pydantic
import yaml

import backend.adapters.base
import backend.config_loader
import backend.i18n
import backend.model_index
import backend.registry
import backend.runner
import backend.stages
import backend.task_profiles

SAFE_RECIPE_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")


# ---------------------------------------------------------------------------
# Pydantic request schemas (Python 3.8 compatible typing.*)
# ---------------------------------------------------------------------------


class PreviewCommandRequest(pydantic.BaseModel):
    step_id: str
    params: typing.Dict[str, typing.Any] = pydantic.Field(default_factory=dict)
    extra_args: typing.Optional[typing.Union[str, typing.List[str]]] = ""
    env: typing.Dict[str, str] = pydantic.Field(default_factory=dict)
    context: typing.Dict[str, typing.Any] = pydantic.Field(default_factory=dict)


class StartRunRequest(pydantic.BaseModel):
    step_id: str
    params: typing.Dict[str, typing.Any] = pydantic.Field(default_factory=dict)
    extra_args: typing.Optional[typing.Union[str, typing.List[str]]] = ""
    env: typing.Dict[str, str] = pydantic.Field(default_factory=dict)
    task_profile: typing.Optional[str] = None
    label: typing.Optional[str] = None
    context: typing.Dict[str, typing.Any] = pydantic.Field(default_factory=dict)


class ChainStepInput(pydantic.BaseModel):
    step_id: str
    label: typing.Optional[str] = None
    params: typing.Dict[str, typing.Any] = pydantic.Field(default_factory=dict)
    extra_args: typing.Optional[typing.Union[str, typing.List[str]]] = ""
    env: typing.Dict[str, str] = pydantic.Field(default_factory=dict)


class StartChainRequest(pydantic.BaseModel):
    chain_id: typing.Optional[str] = None
    title: typing.Optional[str] = None
    task_profile: typing.Optional[str] = None
    steps: typing.Optional[typing.List[ChainStepInput]] = None
    shared_params: typing.Dict[str, typing.Any] = pydantic.Field(default_factory=dict)
    context: typing.Dict[str, typing.Any] = pydantic.Field(default_factory=dict)


class SaveRecipeRequest(pydantic.BaseModel):
    name: str
    content: typing.Optional[str] = None
    yaml_text: typing.Optional[str] = None
    data: typing.Optional[typing.Dict[str, typing.Any]] = None


# ---------------------------------------------------------------------------
# Recipe helpers
# ---------------------------------------------------------------------------


def _normalize_recipe_name(name: str) -> str:
    clean = name.strip()
    if clean.endswith(".yaml"):
        clean = clean[:-5]
    elif clean.endswith(".yml"):
        clean = clean[:-4]
    if not SAFE_RECIPE_NAME_RE.match(clean):
        raise fastapi.HTTPException(
            status_code=400,
            detail="Recipe name must start with alphanumeric and contain only letters, digits, '.', '_', '-'.",
        )
    return clean


def _recipe_path(cfg: backend.config_loader.AppConfig, name: str) -> pathlib.Path:
    clean = _normalize_recipe_name(name)
    return (cfg.recipes_dir / f"{clean}.yaml").resolve()


def _list_recipes(cfg: backend.config_loader.AppConfig) -> typing.List[typing.Dict[str, typing.Any]]:
    items: typing.List[typing.Dict[str, typing.Any]] = []
    if not cfg.recipes_dir.is_dir():
        return items
    for path in sorted(cfg.recipes_dir.iterdir()):
        if not path.is_file() or path.suffix.lower() not in (".yaml", ".yml"):
            continue
        title = path.stem
        description = ""
        task_profile = None
        try:
            parsed = yaml.safe_load(path.read_text(encoding="utf-8"))
            if isinstance(parsed, dict):
                title = str(parsed.get("name") or parsed.get("title") or path.stem)
                description = str(parsed.get("description") or "")
                task_profile = parsed.get("task_profile")
        except Exception:
            pass
        stat = path.stat()
        items.append(
            {
                "name": path.stem,
                "filename": path.name,
                "title": title,
                "description": description,
                "task_profile": task_profile,
                "mtime": stat.st_mtime,
                "size_bytes": stat.st_size,
            }
        )
    return items


# ---------------------------------------------------------------------------
# Filesystem helpers
# ---------------------------------------------------------------------------


def _allowed_fs_roots(cfg: backend.config_loader.AppConfig) -> typing.List[pathlib.Path]:
    candidates = [
        cfg.project_root,
        cfg.pipeline_root,
        cfg.workspace_root,
        cfg.data_dir,
        cfg.runs_dir,
        cfg.models_dir,
        cfg.outputs_dir,
        cfg.recipes_dir,
    ]
    roots: typing.List[pathlib.Path] = []
    seen: typing.Set[str] = set()
    for p in candidates:
        try:
            rp = p.resolve()
            key = os.path.normcase(str(rp))
            if key not in seen:
                seen.add(key)
                roots.append(rp)
        except Exception:
            continue
    return roots


def _resolve_fs_path(cfg: backend.config_loader.AppConfig, raw_path: typing.Optional[str]) -> pathlib.Path:
    if not raw_path or not raw_path.strip():
        return cfg.workspace_root.resolve()
    p = pathlib.Path(raw_path.strip())
    if not p.is_absolute():
        p = (cfg.project_root / p).resolve()
    else:
        p = p.resolve()

    allowed = _allowed_fs_roots(cfg)
    p_norm = os.path.normcase(str(p))
    for root in allowed:
        root_norm = os.path.normcase(str(root))
        if p_norm == root_norm or p_norm.startswith(root_norm + os.sep):
            return p

    raise fastapi.HTTPException(
        status_code=403,
        detail=f"Path is outside allowed workspace/project roots: {p}",
    )


# ---------------------------------------------------------------------------
# App factory
# ---------------------------------------------------------------------------


def create_app(config_path: typing.Optional[pathlib.Path] = None) -> fastapi.FastAPI:
    cfg = backend.config_loader.load_config(config_path)
    stage_registry = backend.stages.StageRegistry()
    runner = backend.runner.PipelineRunner(cfg, stage_registry)
    i18n_catalog = backend.i18n.LocaleCatalog(cfg.project_root / "define")

    app = fastapi.FastAPI(
        title=cfg.project_name,
        version="0.1.0",
    )

    app.add_middleware(
        fastapi.middleware.cors.CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.state.cfg = cfg
    app.state.stage_registry = stage_registry
    app.state.runner = runner
    app.state.i18n_catalog = i18n_catalog

    # ---- Localization ----

    @app.get("/api/i18n/locales")
    def api_i18n_locales() -> typing.Dict[str, typing.Any]:
        return {
            "default_locale": i18n_catalog.default_locale,
            "locales": i18n_catalog.list_locales(),
        }

    @app.get("/api/i18n/{locale}")
    def api_i18n_messages(locale: str) -> typing.Dict[str, typing.Any]:
        return i18n_catalog.get_payload(locale)

    # ---- Bootstrap & Discovery ----

    @app.get("/api/bootstrap")
    def api_bootstrap(
        locale: typing.Optional[str] = fastapi.Query(default=None),
    ) -> typing.Dict[str, typing.Any]:
        return {
            "project": {
                "name": cfg.project_name,
                "short_name": cfg.short_name,
            },
            "config": cfg.to_public_dict(),
            "i18n": i18n_catalog.get_payload(locale),
            "task_profiles": backend.task_profiles.get_task_profiles(),
            "catalog": backend.registry.build_catalog(cfg),
            "stages": stage_registry.get_stages_payload(),
            "chains": stage_registry.list_chains(),
            "models": backend.model_index.scan_models(cfg),
            "recipes": _list_recipes(cfg),
            "runs": runner.list_runs(limit=30),
        }

    @app.get("/api/models")
    def api_models() -> typing.Dict[str, typing.Any]:
        models = backend.model_index.scan_models(cfg)
        return {"models": models, "count": len(models)}

    # ---- Command Preview ----

    def _merge_context_env(
        env_overrides: typing.Dict[str, str],
        context: typing.Dict[str, typing.Any],
    ) -> typing.Dict[str, str]:
        merged = dict(env_overrides or {})
        wandb_mode = (context or {}).get("wandb_mode")
        if wandb_mode and "WANDB_MODE" not in merged:
            merged["WANDB_MODE"] = str(wandb_mode)
        return merged

    @app.post("/api/preview-command")
    def api_preview_command(req: PreviewCommandRequest) -> typing.Dict[str, typing.Any]:
        step = stage_registry.get_step(req.step_id)
        if step is None:
            raise fastapi.HTTPException(status_code=404, detail=f"Unknown step_id: {req.step_id}")
        merged_env = _merge_context_env(req.env, req.context)
        cmd = backend.adapters.base.build_step_command(
            step=step,
            cfg=cfg,
            params=req.params,
            extra_args=req.extra_args,
            env_overrides=merged_env,
        )
        result = cmd.to_dict()
        result["command"] = result["argv"]
        result["command_str"] = result["preview"]
        snapshot = {
            "step_id": req.step_id,
            "engine": step.engine,
            "script": step.script_rel,
            "params": req.params,
            "extra_args": req.extra_args or "",
            "env": merged_env,
        }
        if req.context:
            snapshot["context"] = req.context
        result["yaml"] = yaml.safe_dump(snapshot, sort_keys=False, allow_unicode=True)
        return result

    # ---- Runs & Chains ----

    @app.post("/api/runs")
    def api_start_run(req: StartRunRequest) -> typing.Dict[str, typing.Any]:
        try:
            merged_env = _merge_context_env(req.env, req.context)
            label = req.label or (req.context or {}).get("run_name") or None
            task_profile = req.task_profile or (req.context or {}).get("task_profile") or None
            meta = runner.start_run(
                step_id=req.step_id,
                params=req.params,
                extra_args=req.extra_args,
                env_overrides=merged_env,
                task_profile=task_profile,
                label=label,
            )
            if isinstance(meta, dict) and "command_str" not in meta:
                meta["command_str"] = meta.get("preview") or ""
            return meta
        except ValueError as exc:
            raise fastapi.HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/chains/run")
    def api_start_chain(req: StartChainRequest) -> typing.Dict[str, typing.Any]:
        step_dicts: typing.List[typing.Dict[str, typing.Any]] = []
        title = req.title

        if req.steps:
            for item in req.steps:
                merged_params = dict(req.shared_params)
                merged_params.update(item.params or {})
                step_dicts.append(
                    {
                        "step_id": item.step_id,
                        "label": item.label,
                        "params": merged_params,
                        "extra_args": item.extra_args,
                        "env": item.env,
                    }
                )
        elif req.chain_id:
            chain = stage_registry.get_chain(req.chain_id)
            if chain is None:
                raise fastapi.HTTPException(status_code=404, detail=f"Unknown chain_id: {req.chain_id}")
            title = title or chain.get("title")
            for item in chain.get("steps", []):
                merged_params = dict(item.get("params") or {})
                merged_params.update(req.shared_params)
                step_dicts.append(
                    {
                        "step_id": item["step_id"],
                        "label": item.get("label"),
                        "params": merged_params,
                        "extra_args": item.get("extra_args", ""),
                        "env": item.get("env", {}),
                    }
                )
        else:
            raise fastapi.HTTPException(
                status_code=400,
                detail="Provide either 'chain_id' or a non-empty 'steps' list.",
            )

        try:
            return runner.start_chain(
                steps=step_dicts,
                chain_id=req.chain_id,
                title=title,
                task_profile=req.task_profile,
            )
        except ValueError as exc:
            raise fastapi.HTTPException(status_code=400, detail=str(exc))

    @app.get("/api/runs")
    def api_list_runs(limit: int = fastapi.Query(default=50, ge=1, le=200)) -> typing.Dict[str, typing.Any]:
        runs = runner.list_runs(limit=limit)
        return {"runs": runs, "count": len(runs)}

    @app.get("/api/runs/{run_id}")
    def api_get_run(
        run_id: str,
        include_log: bool = fastapi.Query(default=True),
    ) -> typing.Dict[str, typing.Any]:
        run = runner.get_run(run_id, include_log=include_log)
        if run is None:
            raise fastapi.HTTPException(status_code=404, detail=f"Run not found: {run_id}")
        return run

    @app.post("/api/runs/{run_id}/stop")
    def api_stop_run(run_id: str) -> typing.Dict[str, typing.Any]:
        try:
            return runner.stop_run(run_id)
        except KeyError:
            raise fastapi.HTTPException(status_code=404, detail=f"Run not found: {run_id}")

    @app.get("/api/runs/{run_id}/stream")
    async def api_stream_run(run_id: str) -> fastapi.responses.StreamingResponse:
        return fastapi.responses.StreamingResponse(
            runner.stream_run(run_id),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    # ---- Recipes ----

    @app.get("/api/recipes")
    def api_list_recipes() -> typing.Dict[str, typing.Any]:
        recipes = _list_recipes(cfg)
        return {"recipes": recipes, "count": len(recipes)}

    @app.get("/api/recipes/{name}")
    def api_get_recipe(name: str) -> typing.Dict[str, typing.Any]:
        path = _recipe_path(cfg, name)
        if not path.is_file():
            raise fastapi.HTTPException(status_code=404, detail=f"Recipe not found: {name}")
        yaml_text = path.read_text(encoding="utf-8")
        try:
            parsed = yaml.safe_load(yaml_text)
        except Exception as exc:
            parsed = {"_parse_error": str(exc)}
        return {
            "name": path.stem,
            "path": str(path),
            "content": yaml_text,
            "yaml_text": yaml_text,
            "data": parsed,
        }

    @app.post("/api/recipes")
    def api_save_recipe(req: SaveRecipeRequest) -> typing.Dict[str, typing.Any]:
        path = _recipe_path(cfg, req.name)
        raw_yaml = req.content if req.content is not None else req.yaml_text
        if raw_yaml is not None:
            try:
                parsed = yaml.safe_load(raw_yaml)
            except Exception as exc:
                raise fastapi.HTTPException(status_code=400, detail=f"Invalid YAML: {exc}")
            content = raw_yaml
        elif req.data is not None:
            parsed = req.data
            content = yaml.safe_dump(req.data, sort_keys=False, allow_unicode=True)
        else:
            raise fastapi.HTTPException(
                status_code=400, detail="Provide either 'content', 'yaml_text', or 'data'."
            )

        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return {
            "name": path.stem,
            "path": str(path),
            "content": content,
            "yaml_text": content,
            "data": parsed,
        }

    @app.delete("/api/recipes/{name}")
    def api_delete_recipe(name: str) -> typing.Dict[str, typing.Any]:
        path = _recipe_path(cfg, name)
        if not path.is_file():
            raise fastapi.HTTPException(status_code=404, detail=f"Recipe not found: {name}")
        path.unlink()
        return {"deleted": True, "name": path.stem}

    # ---- Filesystem Browser & File Preview ----

    @app.get("/api/fs/list")
    def api_fs_list(
        path: typing.Optional[str] = fastapi.Query(default=None),
        limit: int = fastapi.Query(default=300, ge=1, le=2000),
    ) -> typing.Dict[str, typing.Any]:
        target = _resolve_fs_path(cfg, path)
        if not target.exists():
            return {
                "path": str(target),
                "exists": False,
                "parent": str(target.parent),
                "entries": [],
            }
        if not target.is_dir():
            target = target.parent

        entries: typing.List[typing.Dict[str, typing.Any]] = []
        try:
            children = sorted(
                target.iterdir(),
                key=lambda p: (not p.is_dir(), p.name.lower()),
            )
        except OSError as exc:
            raise fastapi.HTTPException(status_code=400, detail=str(exc))

        for child in children[:limit]:
            try:
                stat = child.stat()
                is_dir = child.is_dir()
                ext = child.suffix.lower() if not is_dir else ""
                entries.append(
                    {
                        "name": child.name,
                        "path": str(child.resolve()),
                        "is_dir": is_dir,
                        "ext": ext,
                        "size_bytes": 0 if is_dir else stat.st_size,
                        "mtime": stat.st_mtime,
                        "is_image": ext in {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff"},
                    }
                )
            except OSError:
                continue

        return {
            "path": str(target),
            "exists": True,
            "parent": str(target.parent),
            "entries": entries,
            "truncated": len(children) > limit,
        }

    @app.get("/api/fs/file")
    def api_fs_file(path: str = fastapi.Query(...)) -> fastapi.responses.FileResponse:
        target = _resolve_fs_path(cfg, path)
        if not target.is_file():
            raise fastapi.HTTPException(status_code=404, detail=f"File not found: {target}")
        media_type, _ = mimetypes.guess_type(str(target))
        return fastapi.responses.FileResponse(path=str(target), media_type=media_type or "application/octet-stream")

    # ---- Static Frontend Mount (must be last so /api/* takes priority) ----

    frontend_dir = cfg.project_root / "frontend"
    frontend_dir.mkdir(parents=True, exist_ok=True)
    app.mount("/", fastapi.staticfiles.StaticFiles(directory=str(frontend_dir), html=True), name="frontend")

    return app


app = create_app()
