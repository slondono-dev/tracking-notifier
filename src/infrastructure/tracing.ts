import { SpanStatusCode, trace } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  ConsoleSpanExporter,
  NodeTracerProvider,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-node';
import { RequestHandler } from 'express';
import { SendResult, WebhookSender } from '../application/ports/webhook-sender';
import { TrackingEvent } from '../domain/tracking-event';

// OpenTelemetry traces printed to the console: no account or collector needed.
// Swapping ConsoleSpanExporter for an OTLP exporter would send the same spans to Jaeger, Datadog, etc.
const tracer = trace.getTracer('tracking-notifier');

export function startTracing(): () => Promise<void> {
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ 'service.name': 'tracking-notifier' }),
    spanProcessors: [new SimpleSpanProcessor(new ConsoleSpanExporter())],
  });
  provider.register();
  return () => provider.shutdown();
}

// One span per HTTP request, with its method, route and status code
export function tracingMiddleware(): RequestHandler {
  return (req, res, next) => {
    const span = tracer.startSpan(`HTTP ${req.method}`, {
      attributes: { 'http.request.method': req.method, 'url.path': req.path },
    });
    res.on('finish', () => {
      const route = req.route?.path as string | undefined;
      if (route) {
        span.updateName(`HTTP ${req.method} ${route}`);
        span.setAttribute('http.route', route);
      }
      span.setAttribute('http.response.status_code', res.statusCode);
      if (res.statusCode >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      span.end();
    });
    next();
  };
}

// Wraps any WebhookSender so every delivery attempt becomes a span (decorator, the port is unchanged)
export class TracedWebhookSender implements WebhookSender {
  constructor(private readonly inner: WebhookSender) {}

  send(url: string, event: TrackingEvent): Promise<SendResult> {
    return tracer.startActiveSpan('webhook.send', async (span) => {
      span.setAttributes({ 'event.id': event.eventId, 'url.full': url });
      const result = await this.inner.send(url, event);
      if (!result.ok) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: result.error });
      }
      span.end();
      return result;
    });
  }
}
