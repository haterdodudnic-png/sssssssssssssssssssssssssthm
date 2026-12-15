#!/usr/bin/env bash
# Sobe a U.A.N localmente. Uso: ./iniciar.sh   (no Render o comando de início é: python app.py)
cd "$(dirname "$0")"
python3 -m pip install -q -r requirements.txt || exit 1
exec python3 app.py
