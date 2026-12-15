import { config } from "./config/index.js";

import { discoverMonitoredContainers } from "./docker/docker.service.js";

import { getContainerCpuUsage } from "./prometheus/prometheus.service.js";

import {
  createScalingState,
  evaluateScalingDecision,
  recordSuccessfulScaling,
} from "./scaling/scaling.service.js";

import { scaleOutApplication } from "./scaling/scale-out.service.js";

import { scaleInApplicationContainer } from "./scaling/scale-in.service.js";

import {
  startMetricsServer,
  updateContainerMetadata,
} from "./metrics/metrics.service.js";

const MONITORING_INTERVAL_MS = 15_000;

const scalingState = createScalingState();

let scalingOperationInProgress = false;

/**
 * Select the highest-numbered healthy application container
 * for scale-in.
 */
function selectScaleInTarget(
  containers: Awaited<ReturnType<typeof discoverMonitoredContainers>>,
): string | null {
  const healthyContainers = containers.filter(
    (container) => container.state === "running" && container.healthy,
  );

  const sortedContainers = [...healthyContainers].sort((a, b) => {
    const numberA = Number(a.name.match(/^app-server-(\d+)$/)?.[1] ?? 0);

    const numberB = Number(b.name.match(/^app-server-(\d+)$/)?.[1] ?? 0);

    return numberB - numberA;
  });

  return sortedContainers[0]?.name ?? null;
}

/**
 * Execute the scaling action returned by the decision engine.
 */
async function executeScalingAction(
  decision: ReturnType<typeof evaluateScalingDecision>,
): Promise<void> {
  if (decision.action === "NO_ACTION") {
    console.log("Scaling action: NO_ACTION");
    console.log(`Reason: ${decision.reason}`);
    return;
  }

  if (scalingOperationInProgress) {
    console.log(
      "A scaling operation is already in progress. Skipping this cycle.",
    );
    return;
  }

  scalingOperationInProgress = true;

  try {
    console.log("\n========== Scaling Execution ==========");
    console.log(`Action: ${decision.action}`);
    console.log(`Current replicas: ${decision.currentReplicas}`);
    console.log(`Desired replicas: ${decision.desiredReplicas}`);
    console.log(`Reason: ${decision.reason}`);

    if (decision.action === "SCALE_OUT") {
      const increment = decision.desiredReplicas - decision.currentReplicas;

      console.log(`Creating ${increment} application replicas...`);

      await scaleOutApplication(increment);
    } else if (decision.action === "SCALE_IN") {
      const containers = await discoverMonitoredContainers();

      const targetName = selectScaleInTarget(containers);

      if (!targetName) {
        throw new Error(
          "No healthy application container available for scale-in.",
        );
      }

      console.log(`Selected container for removal: ${targetName}`);

      await scaleInApplicationContainer(targetName);
    }

    // Record cooldown only after the Docker/Nginx operation succeeds.
    recordSuccessfulScaling(scalingState);

    console.log("\nScaling operation completed successfully.");
    console.log(`Cooldown started: ${config.scaling.cooldownSeconds} seconds.`);
  } catch (error) {
    console.error("\nScaling operation failed:");

    console.error(error instanceof Error ? error.message : String(error));

    // No cooldown is recorded for a failed operation.
  } finally {
    scalingOperationInProgress = false;
  }
}

/**
 * Collect metrics and evaluate the scaling policy.
 */
async function runMonitoringCycle(): Promise<void> {
  console.log("\n======================================");
  console.log("       CloudScale Lab Monitor");
  console.log("======================================");

  try {
    // Step 1: Discover application containers.
    const containers = await discoverMonitoredContainers();

    // Update dynamic container metadata for Prometheus.
    updateContainerMetadata(containers);

    const runningContainers = containers.filter(
      (container) => container.state === "running",
    );

    const healthyContainers = runningContainers.filter(
      (container) => container.healthy,
    );

    console.log(`Discovered containers: ${containers.length}`);
    console.log(`Running containers: ${runningContainers.length}`);
    console.log(`Healthy containers: ${healthyContainers.length}`);

    // Step 2: Require a fully healthy fleet before scaling.
    if (
      healthyContainers.length !== runningContainers.length ||
      runningContainers.length !== containers.length
    ) {
      console.warn(
        "Unhealthy or stopped application containers detected. Skipping scaling evaluation.",
      );

      scalingState.highCpuCount = 0;
      scalingState.lowCpuCount = 0;

      return;
    }

    if (healthyContainers.length === 0) {
      console.warn("No healthy application containers available.");

      scalingState.highCpuCount = 0;
      scalingState.lowCpuCount = 0;

      return;
    }

    // Step 3: Collect CPU metrics.
    const cpuResults = await Promise.all(
      healthyContainers.map(async (container) => {
        const cpu = await getContainerCpuUsage(container.id);

        console.log(
          `${container.name} CPU: ${
            cpu === null ? "N/A" : `${cpu.toFixed(2)}%`
          }`,
        );

        return {
          name: container.name,
          cpu,
        };
      }),
    );

    // Step 4: Skip scaling if any CPU metric is missing.
    const missingMetrics = cpuResults.some(
      (result) => result.cpu === null || !Number.isFinite(result.cpu),
    );

    if (missingMetrics) {
      console.warn(
        "CPU metrics missing or invalid. Skipping scaling evaluation.",
      );

      scalingState.highCpuCount = 0;
      scalingState.lowCpuCount = 0;

      return;
    }

    // Step 5: Calculate average CPU utilization.
    const totalCpu = cpuResults.reduce(
      (sum, result) => sum + (result.cpu ?? 0),
      0,
    );

    const averageCpu = totalCpu / cpuResults.length;

    const currentReplicas = healthyContainers.length;

    console.log("\n========== Monitoring Summary ==========");
    console.log(`Average CPU: ${averageCpu.toFixed(2)}%`);
    console.log(`Current replicas: ${currentReplicas}`);
    console.log(`Minimum replicas: ${config.scaling.minReplicas}`);
    console.log(`Maximum replicas: ${config.scaling.maxReplicas}`);

    // Step 6: Evaluate scaling policy.
    const decision = evaluateScalingDecision(
      averageCpu,
      currentReplicas,
      scalingState,
    );

    console.log("\n========== Scaling Decision ==========");
    console.log(`Action: ${decision.action}`);
    console.log(`Reason: ${decision.reason}`);
    console.log(`Desired replicas: ${decision.desiredReplicas}`);
    console.log(`High CPU samples: ${scalingState.highCpuCount}`);
    console.log(`Low CPU samples: ${scalingState.lowCpuCount}`);

    // Step 7: Execute the scaling operation.
    await executeScalingAction(decision);
  } catch (error) {
    console.error("\nMonitoring cycle failed:");

    console.error(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Continuous monitoring loop.
 */
async function startMonitoring(): Promise<void> {
  // Start Prometheus exporter before monitoring begins.
  await startMetricsServer(config.metrics.port);

  console.log("\n======================================");
  console.log("       CloudScale Lab Controller");
  console.log("======================================");

  console.log(`Environment: ${config.app.environment}`);
  console.log(`Monitoring interval: ${MONITORING_INTERVAL_MS / 1000}s`);
  console.log(
    `Scale-out CPU threshold: ${config.scaling.scaleOutCpuThreshold}%`,
  );
  console.log(`Scale-in CPU threshold: ${config.scaling.scaleInCpuThreshold}%`);
  console.log(`Scale-out increment: ${config.scaling.scaleOutIncrement}`);
  console.log(`Minimum replicas: ${config.scaling.minReplicas}`);
  console.log(`Maximum replicas: ${config.scaling.maxReplicas}`);
  console.log(`Cooldown: ${config.scaling.cooldownSeconds}s`);

  while (true) {
    const cycleStartTime = Date.now();

    await runMonitoringCycle();

    const elapsedTime = Date.now() - cycleStartTime;

    const remainingTime = Math.max(0, MONITORING_INTERVAL_MS - elapsedTime);

    await new Promise((resolve) => setTimeout(resolve, remainingTime));
  }
}

startMonitoring().catch((error) => {
  console.error("CloudScale Lab Controller stopped unexpectedly:", error);

  process.exitCode = 1;
});
