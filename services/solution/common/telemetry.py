"""Instrumentation OpenTelemetry des services NotaDesk (variante `solution`).

Tout est explicite, sans agent ni `opentelemetry-instrument` : chaque bloc
correspond à une étape de l'atelier (voir docs/ATELIER_OTEL_DIFF.md).

La configuration vient des variables d'environnement standard OTel, posées
dans docker/compose.yml (et podman/compose.yml) :
    OTEL_SERVICE_NAME, OTEL_RESOURCE_ATTRIBUTES, OTEL_EXPORTER_OTLP_ENDPOINT,
    OTEL_EXPORTER_OTLP_PROTOCOL, OTEL_METRIC_EXPORT_INTERVAL
"""

from __future__ import annotations

import json
import logging
import os
import sys
from datetime import datetime, timezone

from fastapi import FastAPI
from opentelemetry import metrics, trace
from opentelemetry._logs import set_logger_provider
from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.instrumentation.psycopg import PsycopgInstrumentor
from opentelemetry.instrumentation.redis import RedisInstrumentor
from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.metrics.view import ExplicitBucketHistogramAggregation, View
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor

# Attributs standard d'un LogRecord Python : tout le reste vient de `extra=`.
_STANDARD_LOG_ATTRS = frozenset(vars(logging.makeLogRecord({})).keys()) | {"message", "asctime"}

HTTP_DURATION_BUCKETS_S = (0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.3, 0.5, 0.75, 1, 2.5, 5, 7.5, 10)


class JsonFormatter(logging.Formatter):
    """Log JSON sur stdout, avec trace_id/span_id pour `docker compose logs`."""

    def format(self, record: logging.LogRecord) -> str:
        ctx = trace.get_current_span().get_span_context()
        payload = {
            "ts": datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat(),
            "level": record.levelname,
            "service": os.getenv("OTEL_SERVICE_NAME", "unknown"),
            "logger": record.name,
            "message": record.getMessage(),
        }
        if ctx.is_valid:
            payload["trace_id"] = format(ctx.trace_id, "032x")
            payload["span_id"] = format(ctx.span_id, "016x")
        extras = {k: v for k, v in vars(record).items() if k not in _STANDARD_LOG_ATTRS}
        return json.dumps({**payload, **extras}, ensure_ascii=False, default=str)


def _resource() -> Resource:
    # Resource.create() lit déjà OTEL_SERVICE_NAME et OTEL_RESOURCE_ATTRIBUTES
    # (deployment.environment=tp). On ajoute la version du service.
    return Resource.create({"service.version": os.getenv("SERVICE_VERSION", "0.0.0")})


def _setup_traces(resource: Resource) -> None:
    provider = TracerProvider(resource=resource)
    provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    trace.set_tracer_provider(provider)


def _setup_metrics(resource: Resource) -> None:
    reader = PeriodicExportingMetricReader(OTLPMetricExporter())
    # Seuils par défaut + 0,3 s, pour pouvoir écrire le SLI « réponse en moins
    # de 300 ms » de l'atelier 2 (..._bucket{le="0.3"}).
    http_buckets = View(
        instrument_name="http.server.request.duration",
        aggregation=ExplicitBucketHistogramAggregation(HTTP_DURATION_BUCKETS_S),
    )
    metrics.set_meter_provider(MeterProvider(resource=resource, metric_readers=[reader], views=[http_buckets]))


def _setup_logs(resource: Resource) -> None:
    provider = LoggerProvider(resource=resource)
    provider.add_log_record_processor(BatchLogRecordProcessor(OTLPLogExporter()))
    set_logger_provider(provider)

    stdout = logging.StreamHandler(sys.stdout)
    stdout.setFormatter(JsonFormatter())
    # Le LoggingHandler OTel attache automatiquement trace_id et span_id du span courant.
    otlp = LoggingHandler(level=logging.INFO, logger_provider=provider)

    root = logging.getLogger()
    root.handlers = [stdout, otlp]
    root.setLevel(logging.INFO)
    # Bruit inutile pour l'atelier.
    for noisy in ("httpx", "httpcore", "uvicorn.access"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def setup() -> None:
    """À appeler une fois, au tout début du service, avant de créer clients et pools."""
    resource = _resource()
    _setup_traces(resource)
    _setup_metrics(resource)
    _setup_logs(resource)
    # Auto-instrumentation des bibliothèques clientes.
    HTTPXClientInstrumentor().instrument()
    PsycopgInstrumentor().instrument(enable_commenter=False, skip_dep_check=True)
    RedisInstrumentor().instrument()


def instrument_app(app: FastAPI) -> None:
    """Spans serveur + métriques RED (http.server.request.duration)."""
    FastAPIInstrumentor.instrument_app(app, excluded_urls="/health,/admin/chaos")
