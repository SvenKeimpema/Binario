@echo off
cd /d "%~dp0"
echo Starting Binario Local GPU/AI Worker...
uv run python -m app.worker
pause
