import client from 'prom-client';

// Prometheus metrics for this backend. Scraped by Prometheus over the
// internal `monitoring-net` network only; the public nginx only proxies
// /api/*, so /metrics is not reachable from outside.
export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

export const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests',
  labelNames: ['method', 'route', 'status_code'],
  registers: [registry],
});

export const httpRequestDurationSeconds = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

function routeLabel(req) {
  const path = req.route?.path;
  if (!path) return 'unmatched';
  const base = req.baseUrl || '';
  const route = (base + (path.startsWith('/') ? path : `/${path}`)) || '/';
  // Collapse bare ids that slip through (e.g. /api/things/123) to bound cardinality.
  return route
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{12,}(?=\/|$)/gi, '/:id');
}

export function metricsMiddleware(req, res, next) {
  if (req.path === '/metrics') return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
    const labels = {
      method: req.method,
      route: routeLabel(req),
      status_code: String(res.statusCode),
    };
    httpRequestsTotal.inc(labels);
    httpRequestDurationSeconds.observe(labels, durationSeconds);
  });
  next();
}

export async function metricsHandler(_req, res) {
  res.setHeader('Content-Type', registry.contentType);
  res.end(await registry.metrics());
}

export function registerMetrics(app) {
  app.use(metricsMiddleware);
  app.get('/metrics', metricsHandler);
}
