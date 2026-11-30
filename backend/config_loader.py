"""Configuration loader and path resolution for histo-wsi-seg."""

import dataclasses
import pathlib
import sys
import typing

import yaml

PROJECT_ROOT = pathlib.Path(__file__).resolve().parents[1]
DEFAULT_CONFIG_PATH = PROJECT_ROOT / "config.yaml"


def _resolve_path(raw: typing.Optional[str], base: pathlib.Path) -> pathlib.Path:
    if not raw:
        return base
    p = pathlib.Path(raw)
    if p.is_absolute():
        return p.resolve()
    return (base / p).resolve()


@dataclasses.dataclass
class AppConfig:
    project_root: pathlib.Path
    config_path: pathlib.Path
    project_name: str
    short_name: str
    host: str
    port: int
    open_browser: bool
    pipeline_root: pathlib.Path
    python_executable: str
    data_dir: pathlib.Path
    workspace_root: pathlib.Path
    runs_dir: pathlib.Path
    models_dir: pathlib.Path
    outputs_dir: pathlib.Path
    recipes_dir: pathlib.Path
    raw: typing.Dict[str, typing.Any] = dataclasses.field(default_factory=dict)

    def ensure_workspace_dirs(self) -> None:
        for directory in (
            self.workspace_root,
            self.runs_dir,
            self.models_dir,
            self.outputs_dir,
            self.recipes_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)

    def to_public_dict(self) -> typing.Dict[str, typing.Any]:
        return {
            "project": {
                "name": self.project_name,
                "short_name": self.short_name,
            },
            "server": {
                "host": self.host,
                "port": self.port,
                "open_browser": self.open_browser,
            },
            "engines": {
                "pipeline_root": str(self.pipeline_root),
                "python_executable": self.python_executable,
            },
            "workspace": {
                "root": str(self.workspace_root),
                "runs_dir": str(self.runs_dir),
                "models_dir": str(self.models_dir),
                "outputs_dir": str(self.outputs_dir),
                "recipes_dir": str(self.recipes_dir),
            },
            "paths": {
                "project_root": str(self.project_root),
                "pipeline_root": str(self.pipeline_root),
                "pipeline_root_exists": self.pipeline_root.exists(),
                "data_dir": str(self.data_dir),
                "data_dir_exists": self.data_dir.exists(),
                "workspace_root": str(self.workspace_root),
                "runs_dir": str(self.runs_dir),
                "models_dir": str(self.models_dir),
                "outputs_dir": str(self.outputs_dir),
                "recipes_dir": str(self.recipes_dir),
                "python_executable": self.python_executable,
            },
        }


def load_config(config_path: typing.Optional[pathlib.Path] = None) -> AppConfig:
    cfg_path = pathlib.Path(config_path).resolve() if config_path else DEFAULT_CONFIG_PATH
    raw: typing.Dict[str, typing.Any] = {}
    if cfg_path.is_file():
        with open(cfg_path, "r", encoding="utf-8") as f:
            loaded = yaml.safe_load(f)
            if isinstance(loaded, dict):
                raw = loaded

    project_cfg = raw.get("project") or {}
    server_cfg = raw.get("server") or {}
    engines_cfg = raw.get("engines") or {}
    datasets_cfg = raw.get("datasets") or {}
    workspace_cfg = raw.get("workspace") or {}

    py_exec = str(engines_cfg.get("python_executable") or "").strip()
    if not py_exec or py_exec.lower() == "python":
        py_exec = sys.executable

    app_cfg = AppConfig(
        project_root=PROJECT_ROOT,
        config_path=cfg_path,
        project_name=str(
            project_cfg.get("name")
            or "Histological Whole-Slide Image Segmentation Pipeline"
        ),
        short_name=str(project_cfg.get("short_name") or "histo-wsi-seg"),
        host=str(server_cfg.get("host") or "127.0.0.1"),
        port=int(server_cfg.get("port") or 7890),
        open_browser=bool(server_cfg.get("open_browser", True)),
        pipeline_root=_resolve_path(
            engines_cfg.get("pipeline_root", "."), PROJECT_ROOT
        ),
        python_executable=py_exec,
        data_dir=_resolve_path(
            datasets_cfg.get("default_dir", "workspace/data"), PROJECT_ROOT
        ),
        workspace_root=_resolve_path(workspace_cfg.get("root", "workspace"), PROJECT_ROOT),
        runs_dir=_resolve_path(workspace_cfg.get("runs_dir", "workspace/runs"), PROJECT_ROOT),
        models_dir=_resolve_path(workspace_cfg.get("models_dir", "workspace/models"), PROJECT_ROOT),
        outputs_dir=_resolve_path(
            workspace_cfg.get("outputs_dir", "workspace/outputs"), PROJECT_ROOT
        ),
        recipes_dir=_resolve_path(workspace_cfg.get("recipes_dir", "recipes"), PROJECT_ROOT),
        raw=raw,
    )
    app_cfg.ensure_workspace_dirs()
    return app_cfg
