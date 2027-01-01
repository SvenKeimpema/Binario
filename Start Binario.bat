@echo off
cd /d "%~dp0"
where uv >nul 2>nul || (echo Install uv first: https://docs.astral.sh/uv/ & pause & exit /b 1)
where ollama >nul 2>nul || echo Ollama is not installed. Conversations need it: https://ollama.com
if not exist .venv uv sync || (pause & exit /b 1)
if not exist models\voices-v1.0.bin uv run python scripts\download_models.py || (pause & exit /b 1)
if not exist models\whisper-large-v3\model.bin uv run python scripts\download_models.py || (pause & exit /b 1)
uv run --offline python -m app.main --open --phone
pause
