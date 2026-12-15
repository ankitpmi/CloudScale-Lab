import { config } from "../config/index.js";

import {
  discoverMonitoredContainers,
  removeApplicationContainer,
} from "../docker/docker.service.js";

import { syncNginxUpstream } from "../nginx/nginx.service.js";

import { syncPrometheusTargets } from "../prometheus/service-discovery.service.js";

/**
 * Scale in the application by removing one healthy container.
 *
 * Nginx stops routing traffic to the target before Docker removes it.
 * Prometheus discovery is updated after successful container removal.
 */
export async function scaleInApplicationContainer(
  containerName: string,
): Promise<void> {
  console.log("\n========== Scale-In Operation ==========");

  // Step 1: Discover current application containers.
  const containers = await discoverMonitoredContainers();

  const healthyContainers = containers.filter(
    (container) => container.state === "running" && container.healthy,
  );

  // Step 2: Check minimum replica count.
  if (healthyContainers.length <= config.scaling.minReplicas) {
    throw new Error(
      `Cannot scale in. Minimum healthy replicas: ${config.scaling.minReplicas}`,
    );
  }

  // Step 3: Find the requested container.
  const target = containers.find(
    (container) => container.name === containerName,
  );

  if (!target) {
    throw new Error(`Container not found: ${containerName}`);
  }

  if (!target.healthy || target.state !== "running") {
    throw new Error(
      `Cannot scale in an unhealthy or stopped container: ${containerName}`,
    );
  }

  // Step 4: Prepare the remaining healthy containers.
  const remainingContainers = healthyContainers.filter(
    (container) => container.id !== target.id,
  );

  if (remainingContainers.length < config.scaling.minReplicas) {
    throw new Error("Scale-in would violate the minimum replica limit.");
  }

  console.log(`Target container: ${target.name}`);
  console.log(`Current healthy replicas: ${healthyContainers.length}`);
  console.log(`Remaining replicas: ${remainingContainers.length}`);

  // Step 5: Remove the target from Nginx before stopping it.
  console.log("\nUpdating Nginx upstream...");

  await syncNginxUpstream(
    containers.map((container) =>
      container.id === target.id ? { ...container, healthy: false } : container,
    ),
  );

  console.log(`${target.name} removed from Nginx upstream.`);

  // Step 6: Stop and remove the Docker container.
  try {
    await removeApplicationContainer(target.id);

    console.log(`${target.name} removed from Docker successfully.`);
  } catch (error) {
    console.error(
      "Docker removal failed. Attempting to restore service configurations...",
    );

    // Restore Nginx and Prometheus using the refreshed fleet.
    try {
      const refreshedContainers = await discoverMonitoredContainers();

      await syncNginxUpstream(refreshedContainers);
      await syncPrometheusTargets(refreshedContainers);

      console.log("Nginx and Prometheus configurations restored.");
    } catch (rollbackError) {
      console.error("Failed to restore service configurations:", rollbackError);
    }

    throw new Error(
      `Scale-in failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  // Step 7: Discover the remaining application containers.
  const updatedContainers = await discoverMonitoredContainers();

  const finalHealthyContainers = updatedContainers.filter(
    (container) => container.state === "running" && container.healthy,
  );

  if (finalHealthyContainers.length < config.scaling.minReplicas) {
    throw new Error(
      `Scale-in completed, but remaining healthy replicas (${finalHealthyContainers.length}) are below the configured minimum (${config.scaling.minReplicas}).`,
    );
  }

  // Step 8: Update Prometheus service discovery.
  console.log("\nUpdating Prometheus service discovery...");

  const registeredTargets = await syncPrometheusTargets(updatedContainers);

  console.log("Prometheus targets updated:", registeredTargets);

  // Step 9: Confirm successful scale-in.
  console.log("\n========== Scale-In Completed ==========");
  console.log(`Removed container: ${target.name}`);
  console.log(`Remaining healthy replicas: ${finalHealthyContainers.length}`);
  console.log("Prometheus targets:", registeredTargets);
}
