#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python -m pip install --no-cache-dir -r requirements.txt
python scripts/prepare.py
python -m service.train
python -m src.eda
npm --prefix frontend ci --include=dev
npm --prefix frontend run build
