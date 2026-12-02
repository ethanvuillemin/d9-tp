FROM docker.io/library/python:3.12.16-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN pip install httpx==0.29.0
WORKDIR /app
COPY loadgen.py .
RUN useradd --system --uid 10001 app
USER app
CMD ["python", "loadgen.py"]
