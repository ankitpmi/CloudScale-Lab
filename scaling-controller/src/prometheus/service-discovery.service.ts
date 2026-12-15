import { mkdir, rename, writeFile, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { config } from "../config/index.js";
import type { MonitoredDockerContainer } from "../docker/docker.service.js";

interface PrometheusTargetGroup {
  targets: string[];
  labels: {
    environment: string;
  };
}

const TARGET_FILE_PATH = resolve(process.cwd(), config.prometheus.targetsFile);

/**
 * Generates Prometheus file-based service discovery targets
 * from healthy, running application containers.
 */
function generatePrometheusTargets(
  containers: MonitoredDockerContainer[],
): PrometheusTargetGroup[] {
  const healthyContainers = containers.filter(
    (container) => container.state === "running" && container.healthy,
  );

  if (healthyContainers.length === 0) {
    throw new Error(
      "Cannot update Prometheus targets: no healthy application containers found.",
    );
  }

  const targets = healthyContainers.map((container) => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(container.name)) {
      throw new Error(`Invalid application container name: ${container.name}`);
    }

    return `${container.name}:3000`;
  });

  // Prevent duplicate Prometheus targets.
  if (new Set(targets).size !== targets.length) {
    throw new Error("Duplicate application targets detected.");
  }

  return [
    {
      targets,
      labels: {
        environment:
          config.app.environment === "production" ? "production" : "local",
      },
    },
  ];
}

/**
 * Atomically writes the current healthy application targets
 * to the Prometheus file-based discovery JSON file.
 */
export async function syncPrometheusTargets(
  containers: MonitoredDockerContainer[],
): Promise<string[]> {
  const targetGroups = generatePrometheusTargets(containers);

  const json = `${JSON.stringify(targetGroups, null, 2)}\n`;

  const temporaryFile = `${TARGET_FILE_PATH}.${process.pid}.tmp`;

  await mkdir(dirname(TARGET_FILE_PATH), { recursive: true });

  try {
    await writeFile(temporaryFile, json, "utf8");
    await rename(temporaryFile, TARGET_FILE_PATH);
  } catch (error) {
    await unlink(temporaryFile).catch(() => undefined);
    throw new Error(
      `Failed to update Prometheus targets: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const registeredTargets = targetGroups.flatMap((group) => group.targets);

  console.log("\n========== Prometheus Service Discovery ==========");
  console.log(`Target file: ${TARGET_FILE_PATH}`);
  console.log(`Registered targets: ${registeredTargets.length}`);

  for (const target of registeredTargets) {
    console.log(`  - ${target}`);
  }

  return registeredTargets;
}
