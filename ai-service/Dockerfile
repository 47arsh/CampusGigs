FROM python:3.10-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
    && groupadd --gid 10001 campusgigs \
    && useradd --uid 10001 --gid 10001 --no-create-home campusgigs \
    && install -d -o campusgigs -g campusgigs -m 0750 /app/chroma_db

COPY main.py ./
COPY knowledge ./knowledge
COPY rag ./rag
COPY services ./services

USER 10001:10001
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
