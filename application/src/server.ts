import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";

import os from "node:os";
import { performance } from "node:perf_hooks";
import client from "prom-client";

// --------------------------------------------------
// Application configuration
// --------------------------------------------------

const app = express();

const PORT = Number(process.env.PORT) || 3000;

const SERVER_ID = process.env.SERVER_ID || os.hostname();

// --------------------------------------------------
// Prometheus configuration
// --------------------------------------------------

const register = new client.Registry();

client.collectDefaultMetrics({
  register,
});

// Total HTTP requests
const httpRequestsTotal = new client.Counter({
  name: "http_requests_total",
  help: "Total number of HTTP requests",
  labelNames: ["method", "route", "status"] as const,
});

// HTTP response duration
const httpRequestDuration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route", "status"] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
});

register.registerMetric(httpRequestsTotal);
register.registerMetric(httpRequestDuration);

// --------------------------------------------------
// Request monitoring middleware
// --------------------------------------------------

app.use((req: Request, res: Response, next: NextFunction) => {
  const startTime = performance.now();

  res.on("finish", () => {
    const duration = (performance.now() - startTime) / 1000;

    const labels = {
      method: req.method,
      route: req.path,
      status: res.statusCode.toString(),
    };

    httpRequestsTotal.inc(labels);
    httpRequestDuration.observe(labels, duration);
  });

  next();
});

// --------------------------------------------------
// Root endpoint
// --------------------------------------------------

app.get("/", (_req: Request, res: Response) => {
  res.json({
    message: "Welcome to CloudScale Lab",
    serverId: SERVER_ID,
    hostname: os.hostname(),
    platform: os.platform(),
    timestamp: new Date().toISOString(),
  });
});

// --------------------------------------------------
// Health check endpoint
// --------------------------------------------------

app.get("/health", (_req: Request, res: Response) => {
  res.status(200).json({
    status: "healthy",
    serverId: SERVER_ID,
    timestamp: new Date().toISOString(),
  });
});

// --------------------------------------------------
// CPU workload simulation
// --------------------------------------------------

app.get("/api/work", (req: Request, res: Response) => {
  const requestedDuration = Number(req.query.durationMs ?? 100);

  if (
    !Number.isInteger(requestedDuration) ||
    requestedDuration < 10 ||
    requestedDuration > 1000
  ) {
    return res.status(400).json({
      error: "durationMs must be an integer between 10 and 1000",
    });
  }

  const startTime = performance.now();
  const endTime = startTime + requestedDuration;

  let result = 0;

  // Simulate CPU-intensive work
  while (performance.now() < endTime) {
    result += Math.sqrt(Math.random() * 1000);
  }

  const actualProcessingTime = performance.now() - startTime;

  return res.json({
    message: "Work completed successfully",
    serverId: SERVER_ID,
    requestedDurationMs: requestedDuration,
    actualProcessingTimeMs: Number(actualProcessingTime.toFixed(2)),
    result,
  });
});

// --------------------------------------------------
// Prometheus metrics endpoint
// --------------------------------------------------

app.get("/metrics", async (_req: Request, res: Response) => {
  res.setHeader("Content-Type", register.contentType);

  res.end(await register.metrics());
});

// --------------------------------------------------
// 404 handler
// --------------------------------------------------

app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: "Route not found",
  });
});

// --------------------------------------------------
// Global error handler
// --------------------------------------------------

app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Application error:", error);

  res.status(500).json({
    error: "Internal server error",
  });
});

// --------------------------------------------------
// Start server
// --------------------------------------------------

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log("------------------------------------");
  console.log("CloudScale Lab Application Started");
  console.log("------------------------------------");
  console.log(`Server ID : ${SERVER_ID}`);
  console.log(`Hostname  : ${os.hostname()}`);
  console.log(`Port      : ${PORT}`);
  console.log("------------------------------------");
});

// Graceful shutdown
const shutdown = (signal: string) => {
  console.log(`${signal} received. Shutting down...`);

  server.close(() => {
    console.log("HTTP server closed.");
    process.exit(0);
  });

  setTimeout(() => {
    console.error("Forced shutdown.");
    process.exit(1);
  }, 10000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
