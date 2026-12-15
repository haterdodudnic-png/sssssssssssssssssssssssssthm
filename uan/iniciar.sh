#!/usr/bin/env bash
# Sobe a U.A.N com o túnel do cloudflared. Uso: ./iniciar.sh
cd "$(dirname "$0")"
python3 -m pip install -q -r requirements.txt || exit 1
exec python3 app.py
