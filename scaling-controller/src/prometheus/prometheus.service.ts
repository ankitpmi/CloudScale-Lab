import { config } from "../config/index.js";

interface PrometheusResponse {
  status: "success" | "error";
  error?: string;
  data?: {
    resultType: string;
    result: Array<{
      metric: Record<string, string>;
      value: [number, string];
    }>;
  };
}

/**
 * Returns CPU usage percentage for a Docker container.
 * Returns null when Prometheus has no data for the container.
 */
export async function getContainerCpuUsage(
  containerId: string,
): Promise<number | null> {
  const query = `
    100 * rate(
      container_cpu_usage_seconds_total{
        job="cadvisor",
        cpu="total",
        id=~".*/${containerId}.*"
      }[1m]
    )
  `;

  const url = new URL("/api/v1/query", config.prometheus.url);
  url.searchParams.set("query", query);

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Prometheus HTTP error: ${response.status}`);
  }

  const result = (await response.json()) as PrometheusResponse;

  if (result.status !== "success") {
    throw new Error(
      `Prometheus query failed: ${result.error ?? "Unknown error"}`,
    );
  }

  const cpuValue = result.data?.result[0]?.value[1];

  if (cpuValue === undefined) {
    return null;
  }

  const cpuUsage = Number(cpuValue);

  if (!Number.isFinite(cpuUsage)) {
    return null;
  }

  return Number(cpuUsage.toFixed(2));
}
