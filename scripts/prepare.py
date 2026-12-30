"""Install only verified upstream sources and the five benchmark tables.

No downloaded model binaries are opened. Existing files must match the lock.
"""
import hashlib
import json
from pathlib import Path
import re
import shutil
import tempfile
import time
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
REV = "26cd1875df7608013d3775866756f5d19e6ba98e"
REPO = "DIVYESH-HARI/workshop-machine-failure-forecast"
URL = f"https://codeload.github.com/{REPO}/zip/{REV}"


def sources():
    files = json.loads((ROOT / "scripts/engine-lock.json").read_text())
    manifest = (ROOT / "data/MANIFEST.md").read_text(encoding="utf-8")
    rows = re.findall(r"^- (PdM_\w+\.csv)\s+" + chr(96) + r"([a-f0-9]{64})", manifest, re.M)
    if len(rows) != 5:
        raise RuntimeError("Expected five Kaggle checksums")
    files.update({"data/raw/" + name: digest for name, digest in rows})
    return files


def verify(path, data, expected):
    if path.endswith(".py"):
        data = data.replace(b"\r\n", b"\n")
    if hashlib.sha256(data).hexdigest() != expected:
        raise RuntimeError(f"Checksum mismatch for {path}. Inspect the file before retrying.")


def download(dest):
    for attempt in range(3):
        try:
            with urlopen(URL, timeout=120) as source, dest.open("wb") as out:
                shutil.copyfileobj(source, out)
            return
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def install():
    pending = {}
    for path, expected in sources().items():
        file = ROOT / path
        if file.is_file():
            verify(path, file.read_bytes(), expected)
        else:
            pending[path] = expected
    if pending:
        print(f"Fetching {REPO} at {REV[:8]}...", flush=True)
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "source.zip"
            download(archive)
            with ZipFile(archive) as z:
                for path, expected in pending.items():
                    content = z.read(f"workshop-machine-failure-forecast-{REV}/{path}")
                    if path.endswith(".csv"):
                        # Git stores LF. Kaggle v3 hashes use CRLF.
                        content = content.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
                    verify(path, content, expected)
                    file = ROOT / path
                    file.parent.mkdir(parents=True, exist_ok=True)
                    with file.open("xb") as out:
                        out.write(content)
    print("Engine and five Kaggle tables verified.")


def index_telemetry():
    """Index contiguous machine runs so a request reads only one machine."""
    target = ROOT / "data/processed/telemetry-index.json"
    if target.exists():
        return
    runs = {}
    with (ROOT / "data/raw/PdM_telemetry.csv").open("rb") as f:
        offset = len(f.readline())
        previous = None
        for row in f:
            mid = str(int(row.split(b",", 2)[1]))
            if mid != previous:
                runs.setdefault(mid, []).append([offset, 0])
            runs[mid][-1][1] += len(row)
            offset += len(row)
            previous = mid
    if len(runs) != 100:
        raise RuntimeError("Incomplete fleet index")
    target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(runs))


if __name__ == "__main__":
    install()
    index_telemetry()
