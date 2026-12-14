FROM python:3.12-slim-trixie

# pg_dump for nightly backups (Debian trixie ships PostgreSQL 17, matching the database)
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY worker/requirements.txt worker/requirements.txt
RUN pip install --no-cache-dir -r worker/requirements.txt

COPY worker/serendip worker/serendip
COPY db/migrations db/migrations

ENV PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/worker \
    MIGRATIONS_DIR=/app/db/migrations

WORKDIR /app/worker
CMD ["python", "-m", "serendip.main"]
