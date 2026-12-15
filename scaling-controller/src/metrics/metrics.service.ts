import { createServer, type Server } from "node:http";
import { Gauge, Registry, collectDefaultMetrics } from "prom-client";

import type { DockerContainer } from "../docker/docker.service.js";

const registry = new Registry();

collectDefaultMetrics({
  register: registry,
});

const containerInfoGauge = new Gauge({
  name: "cloudscale_container_info",
  help: "Metadata mapping CloudScale application containers to Docker container IDs.",
  labelNames: ["container_name", "container_id", "id"] as const,
  registers: [registry],
});

let metricsServer: Server | null = null;

/**
 * Updates container metadata exposed to Prometheus.
 */
export function updateContainerMetadata(containers: DockerContainer[]): void {
  containerInfoGauge.reset();

  const runningContainers = containers.filter(
    (container) => container.state === "running",
  );

  for (const container of runningContainers) {
    containerInfoGauge.set(
      {
        container_name: container.name,
        container_id: container.id,
        id: `/docker/${container.id}`,
      },
      1,
    );
  }
}

/**
 * Starts the HTTP server that exposes Prometheus metrics.
 */
export async function startMetricsServer(port: number): Promise<void> {
  if (metricsServer) {
    return;
  }

  metricsServer = createServer(async (request, response) => {
    if (request.url === "/health") {
      response.writeHead(200, {
        "Content-Type": "application/json",
      });

      response.end(JSON.stringify({ status: "healthy" }));
      return;
    }

    if (request.url === "/metrics") {
      try {
        response.writeHead(200, {
          "Content-Type": registry.contentType,
        });

        response.end(await registry.metrics());
      } catch (error) {
        console.error("Failed to generate Prometheus metrics:", error);

        response.writeHead(500);
        response.end("Failed to generate metrics");
      }

      return;
    }

    response.writeHead(404);
    response.end("Not Found");
  });

  await new Promise<void>((resolve, reject) => {
    metricsServer!.once("error", reject);

    metricsServer!.listen(port, "0.0.0.0", () => {
      metricsServer!.removeListener("error", reject);
      console.log(`Prometheus exporter listening on port ${port}`);
      resolve();
    });
  });
}
