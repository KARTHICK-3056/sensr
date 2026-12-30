"""Serve the production build against temporary SQLite state for browser verification."""
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time

import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from service import main, plan

if __name__ == "__main__":
    if not (ROOT / "frontend/dist/index.html").is_file():
        raise SystemExit("Build the frontend first.")
    with tempfile.TemporaryDirectory() as tmp, socket.socket() as sock:
        plan.DB = Path(tmp) / "test.sqlite"
        sock.bind(("127.0.0.1", 0))
        url = "http://127.0.0.1:" + str(sock.getsockname()[1])
        server = uvicorn.Server(uvicorn.Config(main.app, log_level="warning"))
        thread = threading.Thread(target=server.run, kwargs={"sockets":[sock]}, daemon=True)
        thread.start()
        try:
            for _ in range(100):
                if server.started:
                    break
                time.sleep(.1)
            subprocess.run(["node", "frontend/smoke.mjs"], cwd=ROOT, check=True,
                           env={**os.environ, "SENSR_TEST_URL":url})
        finally:
            server.should_exit = True
            thread.join(5)
