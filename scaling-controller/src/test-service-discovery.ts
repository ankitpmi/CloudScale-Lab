import { syncPrometheusTargets } from "./prometheus/service-discovery.service.js";

import type { MonitoredDockerContainer } from "./docker/docker.service.js";

const testContainers: MonitoredDockerContainer[] = [
  {
    id: "container-001",
    name: "app-server-1",
    image: "cloudscale-app:v1",
    state: "running",
    status: "Up",
    healthy: true,
  },
  {
    id: "container-002",
    name: "app-server-2",
    image: "cloudscale-app:v1",
    state: "running",
    status: "Up",
    healthy: true,
  },
  {
    id: "container-003",
    name: "app-server-3",
    image: "cloudscale-app:v1",
    state: "running",
    status: "Up",
    healthy: true,
  },
  {
    id: "container-004",
    name: "app-server-4",
    image: "cloudscale-app:v1",
    state: "running",
    status: "Up",
    healthy: true,
  },
  {
    id: "container-005",
    name: "app-server-5",
    image: "cloudscale-app:v1",
    state: "running",
    status: "Up",
    healthy: false,
  },
];

async function main(): Promise<void> {
  console.log("Testing Prometheus service discovery...");

  const targets = await syncPrometheusTargets(testContainers);

  console.log("\nTest completed.");
  console.log("Registered targets:", targets);
}

main().catch((error) => {
  console.error("Service discovery test failed:", error);
  process.exitCode = 1;
});
