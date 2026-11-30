"""CLI entry point for histo-wsi-seg FastAPI WebUI."""

import argparse
import pathlib
import sys
import threading
import time
import webbrowser

APP_ROOT = pathlib.Path(__file__).resolve().parent
if str(APP_ROOT) not in sys.path:
    sys.path.insert(0, str(APP_ROOT))

import uvicorn

import backend.config_loader


def parse_args() -> argparse.Namespace:
    cfg = backend.config_loader.load_config()
    parser = argparse.ArgumentParser(
        description="Launch the histo-wsi-seg unified WebUI and FastAPI backend."
    )
    parser.add_argument(
        "--host",
        type=str,
        default=cfg.host,
        help=f"Bind host address (default: {cfg.host})",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=cfg.port,
        help=f"Bind port (default: {cfg.port})",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Do not automatically open the WebUI in the default browser.",
    )
    parser.add_argument(
        "--reload",
        action="store_true",
        help="Enable uvicorn auto-reload for development.",
    )
    return parser.parse_args()


def _open_browser_delayed(url: str, delay_sec: float = 1.2) -> None:
    def _worker() -> None:
        time.sleep(delay_sec)
        try:
            webbrowser.open(url)
        except Exception:
            pass

    threading.Thread(target=_worker, daemon=True).start()


def main() -> None:
    args = parse_args()
    cfg = backend.config_loader.load_config()
    url = f"http://{args.host}:{args.port}/"

    print(f"[histo-wsi-seg] Starting WebUI at {url}")
    print(f"[histo-wsi-seg] Pipeline root: {cfg.pipeline_root}")
    print(f"[histo-wsi-seg] Workspace:     {cfg.workspace_root}")

    if not args.no_browser and cfg.open_browser:
        _open_browser_delayed(url)

    uvicorn.run(
        "backend.server:app",
        host=args.host,
        port=args.port,
        reload=args.reload,
        app_dir=str(pathlib.Path(__file__).resolve().parent),
    )


if __name__ == "__main__":
    main()
