"""Shared adapter dataclasses and Hydra / argparse command builders."""

import dataclasses
import pathlib
import shlex
import typing

import backend.config_loader


@dataclasses.dataclass
class StepField:
    name: str
    label: str
    type: str  # path | string | int | float | bool | select | list
    default: typing.Any = None
    group: str = "core"  # core | advanced
    description: str = ""
    cli_flag: typing.Optional[str] = None  # argparse flag (e.g. "--data-dir") or Hydra key
    options_source: typing.Optional[str] = None
    options: typing.Optional[typing.List[typing.Any]] = None
    placeholder: str = ""
    required: bool = False
    is_flag_only: bool = False  # True for store_true boolean argparse flags

    def to_dict(self) -> typing.Dict[str, typing.Any]:
        data: typing.Dict[str, typing.Any] = {
            "name": self.name,
            "label": self.label,
            "type": self.type,
            "default": self.default,
            "group": self.group,
            "description": self.description,
        }
        if self.cli_flag is not None:
            data["cli_flag"] = self.cli_flag
        if self.options_source is not None:
            data["options_source"] = self.options_source
        if self.options is not None:
            data["options"] = list(self.options)
        if self.placeholder:
            data["placeholder"] = self.placeholder
        if self.required:
            data["required"] = True
        if self.is_flag_only:
            data["is_flag_only"] = True
        return data


@dataclasses.dataclass
class StepSpec:
    id: str
    code: str
    stage_id: str
    engine: str  # pipeline module/engine identifier (e.g. "wsi")
    cli_style: str  # hydra | argparse
    title: str
    description: str
    script_rel: str
    task_profiles: typing.List[str]
    fields: typing.List[StepField]
    title_key: str = ""
    description_key: str = ""
    default_env: typing.Dict[str, str] = dataclasses.field(default_factory=dict)
    is_long_running: bool = False
    output_hint: str = ""

    def to_dict(self) -> typing.Dict[str, typing.Any]:
        data: typing.Dict[str, typing.Any] = {
            "id": self.id,
            "code": self.code,
            "stage_id": self.stage_id,
            "engine": self.engine,
            "cli_style": self.cli_style,
            "title": self.title,
            "description": self.description,
            "script_rel": self.script_rel,
            "task_profiles": list(self.task_profiles),
            "fields": [f.to_dict() for f in self.fields],
            "default_env": dict(self.default_env),
            "is_long_running": self.is_long_running,
            "output_hint": self.output_hint,
        }
        if self.title_key:
            data["title_key"] = self.title_key
        if self.description_key:
            data["description_key"] = self.description_key
        return data


@dataclasses.dataclass
class CommandSpec:
    step_id: str
    engine: str
    cli_style: str
    argv: typing.List[str]
    cwd: str
    env: typing.Dict[str, str]
    preview: str
    script_path: str
    script_exists: bool

    def to_dict(self) -> typing.Dict[str, typing.Any]:
        return {
            "step_id": self.step_id,
            "engine": self.engine,
            "cli_style": self.cli_style,
            "argv": list(self.argv),
            "cwd": self.cwd,
            "env": dict(self.env),
            "preview": self.preview,
            "script_path": self.script_path,
            "script_exists": self.script_exists,
        }


def parse_extra_args(extra_args: typing.Optional[typing.Union[str, typing.List[str]]]) -> typing.List[str]:
    if not extra_args:
        return []
    if isinstance(extra_args, list):
        return [str(x) for x in extra_args if str(x).strip()]
    text = str(extra_args).strip()
    if not text:
        return []
    try:
        return shlex.split(text, posix=True)
    except ValueError:
        return text.split()


def _format_hydra_value(field: StepField, value: typing.Any) -> typing.Optional[str]:
    if value is None:
        return None
    if isinstance(value, str):
        trimmed = value.strip()
        if trimmed == "":
            return None
        if trimmed.lower() == "null":
            return "null"
        if field.type == "list":
            if trimmed.startswith("[") and trimmed.endswith("]"):
                return trimmed
            parts = [p.strip() for p in trimmed.split(",") if p.strip()]
            return "[" + ",".join(parts) + "]"
        if field.type == "path":
            trimmed = trimmed.replace("\\", "/")
        needs_quote = any(ch in trimmed for ch in (" ", ":", "(", ")", ",", "=", "$", "{", "}"))
        if needs_quote and not (
            (trimmed.startswith("'") and trimmed.endswith("'"))
            or (trimmed.startswith('"') and trimmed.endswith('"'))
        ):
            escaped = trimmed.replace("'", "\\'")
            return f"'{escaped}'"
        return trimmed

    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (list, tuple)):
        items: typing.List[str] = []
        for item in value:
            if isinstance(item, str):
                s = item.strip()
                if any(ch in s for ch in (" ", ":", "(", ")", ",")):
                    s = f"'{s}'"
                items.append(s)
            elif isinstance(item, bool):
                items.append("true" if item else "false")
            else:
                items.append(str(item))
        return "[" + ",".join(items) + "]"
    return str(value)


def _format_shell_preview(
    argv: typing.List[str],
    cwd: str,
    env: typing.Dict[str, str],
) -> str:
    def _quote(token: str) -> str:
        if not token:
            return '""'
        if any(ch in token for ch in (" ", "\t", "(", ")", "&", ";")):
            return '"' + token.replace('"', '\\"') + '"'
        return token

    lines: typing.List[str] = []
    lines.append(f"# cwd: {cwd}")
    for k, v in env.items():
        lines.append(f"# env: {k}={v}")
    lines.append(" ".join(_quote(tok) for tok in argv))
    return "\n".join(lines)


def build_step_command(
    step: StepSpec,
    cfg: backend.config_loader.AppConfig,
    params: typing.Optional[typing.Dict[str, typing.Any]] = None,
    extra_args: typing.Optional[typing.Union[str, typing.List[str]]] = None,
    env_overrides: typing.Optional[typing.Dict[str, str]] = None,
) -> CommandSpec:
    resolved_params = dict(params or {})
    engine_root = cfg.pipeline_root
    script_path = (engine_root / step.script_rel).resolve()

    argv: typing.List[str] = [cfg.python_executable, step.script_rel]

    for field in step.fields:
        if field.name in resolved_params:
            val = resolved_params[field.name]
        else:
            val = field.default

        if val is None:
            continue
        if isinstance(val, str) and val.strip() == "":
            continue

        if step.cli_style == "hydra":
            key = field.cli_flag or field.name
            formatted = _format_hydra_value(field, val)
            if formatted is not None:
                argv.append(f"{key}={formatted}")
        else:
            flag = field.cli_flag or ("--" + field.name.replace("_", "-"))
            if field.type == "bool":
                if field.is_flag_only:
                    if bool(val):
                        argv.append(flag)
                else:
                    argv.extend([flag, "true" if bool(val) else "false"])
            elif isinstance(val, (list, tuple)):
                if len(val) > 0:
                    argv.append(flag)
                    argv.extend(str(item) for item in val)
            else:
                argv.extend([flag, str(val)])

    argv.extend(parse_extra_args(extra_args))

    env: typing.Dict[str, str] = dict(step.default_env)
    if env_overrides:
        for k, v in env_overrides.items():
            if k and v is not None:
                env[str(k)] = str(v)

    cwd_str = str(engine_root)
    preview = _format_shell_preview(argv, cwd_str, env)
    return CommandSpec(
        step_id=step.id,
        engine=step.engine,
        cli_style=step.cli_style,
        argv=argv,
        cwd=cwd_str,
        env=env,
        preview=preview,
        script_path=str(script_path),
        script_exists=script_path.is_file(),
    )
