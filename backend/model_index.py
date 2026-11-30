"""Fast, metadata-only scanner for .ckpt, .pth, and .pt model assets in the workspace."""

import hashlib
import json
import os
import pathlib
import typing

import backend.config_loader

MODEL_EXTENSIONS = {".ckpt", ".pth", ".pt"}
SKIP_DIR_NAMES = {".git", "__pycache__", ".venv", "venv", "node_modules", ".mypy_cache"}


def _read_json_safe(path: pathlib.Path) -> typing.Optional[typing.Dict[str, typing.Any]]:
    if not path.is_file():
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else None
    except Exception:
        return None


def _inspect_sidecar_config(
    ckpt_path: pathlib.Path,
) -> typing.Tuple[typing.Optional[pathlib.Path], typing.Optional[typing.Dict[str, typing.Any]]]:
    candidates = [
        ckpt_path.with_suffix(".config.json"),
        ckpt_path.parent / "config.json",
        ckpt_path.parent.parent / "config.json",
    ]
    for candidate in candidates:
        data = _read_json_safe(candidate)
        if data is not None:
            return candidate, data
    return None, None


def _infer_engine_and_profile(
    ckpt_path: pathlib.Path,
    config: typing.Optional[typing.Dict[str, typing.Any]],
) -> typing.Tuple[str, typing.Optional[str]]:
    ext = ckpt_path.suffix.lower()
    engine = "lightning" if ext == ".ckpt" else "pytorch"
    task_profile: typing.Optional[str] = None
    if config:
        raw_profile = config.get("task_profile")
        if raw_profile:
            task_profile = str(raw_profile)
    return engine, task_profile


def _scan_root(
    root: pathlib.Path,
    source: str,
) -> typing.List[typing.Dict[str, typing.Any]]:
    if not root.exists() or not root.is_dir():
        return []

    records: typing.List[typing.Dict[str, typing.Any]] = []
    for dirpath, dirnames, filenames in os.walk(str(root)):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIR_NAMES and not d.startswith(".")]
        for fname in filenames:
            ext = os.path.splitext(fname)[1].lower()
            if ext not in MODEL_EXTENSIONS:
                continue
            full_path = pathlib.Path(dirpath) / fname
            try:
                stat = full_path.stat()
            except OSError:
                continue

            cfg_path, cfg_data = _inspect_sidecar_config(full_path)
            engine, task_profile = _infer_engine_and_profile(full_path, cfg_data)

            arch = None
            encoder = None
            input_size = None
            classes = None
            if cfg_data:
                arch = cfg_data.get("architecture") or cfg_data.get("arch")
                encoder = cfg_data.get("encoder") or cfg_data.get("encoder_name")
                input_size = cfg_data.get("input_size")
                classes = cfg_data.get("classes")

            try:
                rel_path = str(full_path.relative_to(root))
            except ValueError:
                rel_path = full_path.name

            asset_id = hashlib.sha1(str(full_path.resolve()).encode("utf-8")).hexdigest()[:12]
            records.append(
                {
                    "id": asset_id,
                    "name": full_path.name,
                    "display_name": f"{full_path.parent.name}/{full_path.name}",
                    "path": str(full_path.resolve()),
                    "dir": str(full_path.parent.resolve()),
                    "relative_path": rel_path.replace("\\", "/"),
                    "ext": ext,
                    "size_bytes": stat.st_size,
                    "size_mb": round(stat.st_size / (1024 * 1024), 2),
                    "mtime": stat.st_mtime,
                    "source": source,
                    "engine": engine,
                    "task_profile": task_profile,
                    "arch": arch,
                    "encoder": encoder,
                    "input_size": input_size,
                    "classes": classes,
                    "has_config": cfg_data is not None,
                    "config_path": str(cfg_path.resolve()) if cfg_path else None,
                    "config": cfg_data,
                }
            )
    return records


def scan_models(cfg: backend.config_loader.AppConfig) -> typing.List[typing.Dict[str, typing.Any]]:
    """Scan workspace model and output directories and return deduplicated asset records."""
    roots: typing.List[typing.Tuple[pathlib.Path, str]] = [
        (cfg.models_dir, "workspace_models"),
        (cfg.outputs_dir, "workspace_outputs"),
    ]

    seen_paths: typing.Set[str] = set()
    results: typing.List[typing.Dict[str, typing.Any]] = []
    for root, source in roots:
        for rec in _scan_root(root, source):
            norm = os.path.normcase(rec["path"])
            if norm in seen_paths:
                continue
            seen_paths.add(norm)
            results.append(rec)

    results.sort(key=lambda r: (-float(r["mtime"]), r["name"]))
    return results
