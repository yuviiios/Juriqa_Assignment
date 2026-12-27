import logging
import time
from contextlib import contextmanager
from uuid import uuid4

from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from prometheus_client import Counter, Histogram

from .config import settings

provider = TracerProvider()
if settings().otel_exporter_otlp_endpoint:
    provider.add_span_processor(
        BatchSpanProcessor(
            OTLPSpanExporter(endpoint=settings().otel_exporter_otlp_endpoint.rstrip("/") + "/v1/traces")
        )
    )
tracer = provider.get_tracer("juriqa")
duration = Histogram("juriqa_research_seconds", "Time per research request", ["mode"])
steps = Counter("juriqa_steps", "Completed agent steps", ["step"])
tokens = Counter("juriqa_model_tokens", "Reported model token usage")
results = Counter("juriqa_results", "Research outcomes", ["outcome"])
logger = logging.getLogger("uvicorn.error")


@contextmanager
def observe(mode, request_id):
    start = time.monotonic()
    with tracer.start_as_current_span(
        "contract.research", record_exception=False, set_status_on_exception=False
    ) as span:
        span.set_attribute("request.id", request_id or str(uuid4()))
        span.set_attribute("research.mode", mode)
        try:
            yield span
        finally:
            elapsed = time.monotonic() - start
            duration.labels(mode).observe(elapsed)
            logger.info("request=%s mode=%s duration_ms=%d", request_id, mode, elapsed * 1000)
