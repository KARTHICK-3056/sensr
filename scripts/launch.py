"""Double-click launcher. Run from the repository root with the project Python."""
from http.client import HTTPException
from importlib.util import find_spec
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from threading import Thread
import time
from urllib.request import ProxyHandler, build_opener
import webbrowser


HOST = "127.0.0.1"
LOCAL = build_opener(ProxyHandler({}))


def is_ready(url):
    try:
        with LOCAL.open(url + "/api/health", timeout=2) as response:
            if json.load(response).get("status") != "ok":
                return False
        with LOCAL.open(url, timeout=2) as response:
            return b"<title>SENSR" in response.read(4096)
    except (OSError, HTTPException, ValueError, AttributeError):
        return False


def open_app(url):
    print(f"Open {url}")
    if os.getenv("SENSR_NO_BROWSER") != "1":
        webbrowser.open(url)


def open_when_ready(url):
    for _ in range(90):
        if is_ready(url):
            open_app(url)
            return
        time.sleep(0.5)
    print(f"Still starting. Try {url} once the server is ready.")


def prepare():
    python = sys.executable
    packages = ("fastapi", "uvicorn", "xgboost", "sklearn", "pandas", "pyarrow",
                "python_multipart", "matplotlib", "joblib", "scipy", "numpy", "pydantic")
    if any(find_spec(package) is None for package in packages):
        subprocess.run([python, "-m", "pip", "install", "-r", "requirements.txt"], check=True)
    subprocess.run([python, "scripts/prepare.py"], check=True)
    artifacts = ["data/processed/hourly_vibration.parquet", "reports/eda_summary.json"]
    for folder in ("", "24h/"):
        artifacts.extend([f"models/{folder}model_bundle.joblib",
                          f"models/{folder}scored_snapshots.parquet", f"reports/{folder}results.csv"])
    if not all(Path(item).is_file() for item in artifacts):
        print("Training the 24-hour and 48-hour forecasts...")
        subprocess.run([python, "-m", "service.train"], check=True)
        subprocess.run([python, "-m", "src.eda"], check=True)
    if not Path("frontend/dist/index.html").is_file():
        npm = shutil.which("npm.cmd")
        if not npm:
            raise SystemExit("Install Node.js 22.16 or 24 with npm, then run start.bat again.")
        subprocess.run([npm, "--prefix", "frontend", "ci", "--include=dev"], check=True)
        subprocess.run([npm, "--prefix", "frontend", "run", "build"], check=True)


def main():
    os.environ.setdefault("OMP_NUM_THREADS", "4")
    with socket.socket() as listener:
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        for port in range(8000, 8011):
            url = f"http://{HOST}:{port}"
            try:
                listener.bind((HOST, port))
                break
            except OSError:
                if is_ready(url):
                    print("SENSR is already running.")
                    open_app(url)
                    return
        else:
            raise SystemExit("Ports 8000 through 8010 are unavailable.")

        prepare()
        import uvicorn
        print(f"Starting {url}. Keep this window open. Press Ctrl+C to stop.")
        server = uvicorn.Server(uvicorn.Config("service.main:app", host=HOST, port=port))
        Thread(target=open_when_ready, args=(url,), daemon=True).start()
        server.run(sockets=[listener])
        if not server.started:
            raise SystemExit("The web service did not start.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
