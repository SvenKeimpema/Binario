FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PYTHONUNBUFFERED=1 \
    ITALIAN_HOST=0.0.0.0 \
    PORT=8420 \
    ITALIAN_ALLOWED_HOSTS=* \
    ITALIAN_DB=/app/data/progress.db \
    ITALIAN_MODELS_DIR=/app/models

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

COPY app ./app
COPY content ./content
COPY static ./static
COPY scripts ./scripts

RUN mkdir -p /app/data /app/models

# Optional: set --build-arg DOWNLOAD_MODELS=true to bake speech models into the image.
ARG DOWNLOAD_MODELS=false
RUN if [ "$DOWNLOAD_MODELS" = "true" ]; then uv run --no-sync python scripts/download_models.py; fi

EXPOSE 8420

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/api/course" >/dev/null || exit 1

CMD ["uv", "run", "--no-sync", "python", "-m", "app.main"]
