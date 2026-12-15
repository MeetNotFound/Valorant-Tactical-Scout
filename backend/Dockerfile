FROM python:3.11-slim

WORKDIR /app

# Install system dependencies for psycopg2 and geoalchemy2
RUN apt-get update && apt-get install -y \
    gcc \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY . .

EXPOSE 8000

ENV PYTHONPATH=/app

# $PORT is how Render (and every PaaS) says where to listen; the default
# keeps local compose behaviour byte-identical (8000).
CMD uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}