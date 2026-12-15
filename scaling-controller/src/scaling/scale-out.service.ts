import { config } from "../config/index.js";

import {
  createApplicationContainer,
  discoverMonitoredContainers,
  checkContainerHealth,
  removeApplicationContainer,
} from "../docker/docker.service.js";

import { syncNginxUpstream } from "../nginx/nginx.service.js";

import { syncPrometheusTargets } from "../prometheus/service-discovery.service.js";

const HEALTH_CHECK_INTERVAL_MS = 3_000;
const MAX_HEALTH_CHECK_ATTEMPTS = 10;

interface CreatedContainer {
  id: string;
  name: string;
}

/**
 * Wait until a newly created application container becomes healthy.
 */
async function waitForContainerHealth(
  container: CreatedContainer,
): Promise<void> {
  console.log(`\nWaiting for ${container.name} to become healthy...`);

  for (let attempt = 1; attempt <= MAX_HEALTH_CHECK_ATTEMPTS; attempt++) {
    const healthy = await checkContainerHealth(container.id);

    console.log(
      `${container.name} health check ${attempt}/${MAX_HEALTH_CHECK_ATTEMPTS}: ${
        healthy ? "HEALTHY" : "NOT HEALTHY"
      }`,
    );

    if (healthy) {
      return;
    }

    if (attempt < MAX_HEALTH_CHECK_ATTEMPTS) {
      await new Promise((resolve) =>
        setTimeout(resolve, HEALTH_CHECK_INTERVAL_MS),
      );
    }
  }

  throw new Error(
    `${container.name} did not become healthy after ${MAX_HEALTH_CHECK_ATTEMPTS} attempts.`,
  );
}

/**
 * Scale out the application by creating additional containers.
 *
 * New containers are registered with Prometheus and Nginx
 * only after successful health verification.
 */
export async function scaleOutApplication(
  increment: number = config.scaling.scaleOutIncrement,
): Promise<string[]> {
  console.log("\n========== Scale-Out Operation ==========");

  if (!Number.isInteger(increment) || increment <= 0) {
    throw new Error("Scale-out increment must be a positive integer.");
  }

  const initialContainers = await discoverMonitoredContainers();

  const healthyContainers = initialContainers.filter(
    (container) => container.state === "running" && container.healthy,
  );

  if (healthyContainers.length !== initialContainers.length) {
    throw new Error(
      "Cannot scale out safely: one or more discovered application containers are unhealthy or stopped.",
    );
  }

  const currentReplicas = healthyContainers.length;
  const desiredReplicas = currentReplicas + increment;

  console.log(`Current healthy replicas: ${currentReplicas}`);
  console.log(`Requested new replicas: ${increment}`);
  console.log(`Desired replicas: ${desiredReplicas}`);
  console.log(`Maximum replicas: ${config.scaling.maxReplicas}`);

  if (desiredReplicas > config.scaling.maxReplicas) {
    throw new Error(
      `Cannot scale out. Maximum replicas: ${config.scaling.maxReplicas}.`,
    );
  }

  const createdContainers: CreatedContainer[] = [];

  try {
    // Step 1: Create the requested number of containers.
    for (let index = 0; index < increment; index++) {
      const created = await createApplicationContainer();

      createdContainers.push(created);

      console.log(`Created ${created.name} with container ID: ${created.id}`);
    }

    // Step 2: Wait for every new container to become healthy.
    for (const created of createdContainers) {
      await waitForContainerHealth(created);
    }

    // Step 3: Discover the complete application fleet again.
    const updatedContainers = await discoverMonitoredContainers();

    console.log("\n========== Updated Fleet Discovery ==========");
    console.log(`Discovered containers: ${updatedContainers.length}`);

    // Step 4: Verify each newly created container.
    for (const created of createdContainers) {
      // Compare by unique container name because Docker run returns
      // a full ID, while docker ps may return an abbreviated ID.
      const discovered = updatedContainers.find(
        (container) => container.name === created.name,
      );

      console.log("\n========== Container Verification ==========");
      console.log("Expected container:", created.name);
      console.log("Created container ID:", created.id);
      console.log("Discovered container:", discovered);

      if (!discovered) {
        throw new Error(
          `${created.name} was not found during fleet discovery.`,
        );
      }

      if (discovered.state !== "running") {
        throw new Error(
          `${created.name} has unexpected state: ${discovered.state}.`,
        );
      }

      if (!discovered.healthy) {
        throw new Error(
          `${created.name} failed the updated fleet health check.`,
        );
      }

      console.log(`${created.name}: VERIFIED`);
    }

    // Step 5: Ensure the complete fleet is healthy.
    const finalHealthyContainers = updatedContainers.filter(
      (container) => container.state === "running" && container.healthy,
    );

    if (finalHealthyContainers.length !== desiredReplicas) {
      throw new Error(
        `Expected ${desiredReplicas} healthy replicas, but found ${finalHealthyContainers.length}.`,
      );
    }

    // Step 6: Update Prometheus service discovery.
    console.log("\nUpdating Prometheus service discovery...");

    const registeredTargets = await syncPrometheusTargets(updatedContainers);

    console.log("Prometheus targets updated:", registeredTargets);

    // Step 7: Update Nginx upstream.
    console.log("\nUpdating Nginx upstream configuration...");

    const registeredContainers = await syncNginxUpstream(updatedContainers);

    // Step 8: Log successful scaling operation.
    console.log("\n========== Scale-Out Completed ==========");
    console.log(`Healthy replicas: ${finalHealthyContainers.length}`);
    console.log("Prometheus targets:", registeredTargets);
    console.log("Nginx upstream containers:", registeredContainers);

    return registeredContainers;
  } catch (error) {
    console.error("\nScale-out failed. Starting cleanup...");

    // Step 1: Remove newly created containers in reverse order.
    for (const created of [...createdContainers].reverse()) {
      try {
        console.log(`Cleaning up ${created.name}...`);

        await removeApplicationContainer(created.id);

        console.log(`${created.name} removed successfully.`);
      } catch (cleanupError) {
        console.error(`Failed to clean up ${created.name}:`, cleanupError);
      }
    }

    // Step 2: Rediscover the remaining application fleet.
    // Step 3: Restore Prometheus and Nginx configurations.
    try {
      console.log("\nRestoring service configurations...");

      const refreshedContainers = await discoverMonitoredContainers();

      await syncPrometheusTargets(refreshedContainers);

      await syncNginxUpstream(refreshedContainers);

      console.log("Prometheus and Nginx configurations restored successfully.");
    } catch (rollbackError) {
      console.error("Failed to restore service configurations:", rollbackError);
    }

    throw new Error(
      `Scale-out operation failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
