FROM python:3.12-slim

# Debian security fixes released since the base image was built: the official image is rebuilt
# only every few days, and CI's Trivy step fails on any fixable HIGH/CRITICAL (2026-12-02: libzstd1).
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && rm -rf /var/lib/apt/lists/*

RUN useradd --system --no-create-home --uid 10001 appuser

WORKDIR /app

COPY requirements.txt .

RUN pip install --no-cache-dir -r requirements.txt

COPY app.py .

USER appuser

EXPOSE 8000

CMD ["gunicorn", "-b", "0.0.0.0:8000", "app:app"]
