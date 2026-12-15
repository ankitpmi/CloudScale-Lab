import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { config } from "../config/index.js";

const execFileAsync = promisify(execFile);

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
}

/**
 * Discovers all CloudScale Lab application containers.
 *
 * --no-trunc ensures Docker returns the complete container ID.
 */
export async function discoverApplicationContainers(): Promise<
  DockerContainer[]
> {
  const filters = [
    `label=${config.docker.projectLabel}`,
    `label=${config.docker.roleLabel}`,
  ];

  const { stdout } = await execFileAsync("docker", [
    "ps",
    "-a",
    "--no-trunc",
    ...filters.flatMap((filter) => ["--filter", filter]),
    "--format",
    "{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}",
  ]);

  if (!stdout.trim()) {
    return [];
  }

  return stdout
    .trim()
    .split("\n")
    .map((line) => {
      const [id, name, image, state, status] = line.split("\t");

      return {
        id,
        name,
        image,
        state,
        status,
      };
    });
}

/**
 * Checks whether the application inside a Docker container
 * responds successfully to its /health endpoint.
 */
export async function checkContainerHealth(
  containerId: string,
): Promise<boolean> {
  const healthCheckScript = `
    fetch("http://127.0.0.1:3000/health")
      .then(async (response) => {
        if (!response.ok) {
          process.exit(1);
        }

        const body = await response.json();

        process.exit(body.status === "healthy" ? 0 : 1);
      })
      .catch(() => process.exit(1));
  `;

  try {
    await execFileAsync(
      "docker",
      ["exec", containerId, "node", "-e", healthCheckScript],
      {
        timeout: 5000,
      },
    );

    return true;
  } catch {
    return false;
  }
}

export interface MonitoredDockerContainer extends DockerContainer {
  healthy: boolean;
}

/**
 * Discovers application containers and checks their health.
 */
export async function discoverMonitoredContainers(): Promise<
  MonitoredDockerContainer[]
> {
  const containers = await discoverApplicationContainers();

  return Promise.all(
    containers.map(async (container) => {
      const healthy =
        container.state === "running" &&
        (await checkContainerHealth(container.id));

      return {
        ...container,
        healthy,
      };
    }),
  );
}

/**
 * Creates the next available application container.
 *
 * New containers are attached to the existing Docker network
 * and receive the labels required for controller discovery.
 */
export async function createApplicationContainer(): Promise<{
  id: string;
  name: string;
}> {
  const { stdout } = await execFileAsync("docker", [
    "ps",
    "-a",
    "--filter",
    `label=${config.docker.projectLabel}`,
    "--filter",
    `label=${config.docker.roleLabel}`,
    "--format",
    "{{.Names}}",
  ]);

  const existingNames = stdout.trim().split("\n").filter(Boolean);

  const existingNumbers = existingNames.map((name) => {
    const match = name.match(/^app-server-(\d+)$/);
    return match ? Number(match[1]) : 0;
  });

  const nextNumber = Math.max(0, ...existingNumbers) + 1;
  const containerName = `app-server-${nextNumber}`;

  console.log(`Creating application container: ${containerName}`);

  const { stdout: containerId } = await execFileAsync("docker", [
    "run",
    "-d",
    "--name",
    containerName,
    "--network",
    config.docker.network,
    "--restart",
    "unless-stopped",
    "--label",
    config.docker.projectLabel,
    "--label",
    config.docker.roleLabel,
    "--label",
    "com.cloudscale.managed=true",
    "--env",
    `SERVER_ID=${containerName}`,
    "--env",
    "NODE_ENV=production",
    config.docker.image,
  ]);

  return {
    id: containerId.trim(),
    name: containerName,
  };
}

export async function removeApplicationContainer(
  containerId: string,
): Promise<void> {
  const { stdout } = await execFileAsync("docker", [
    "inspect",
    containerId,
    "--format",
    "{{json .Config.Labels}}",
  ]);

  const labels = JSON.parse(stdout) as Record<string, string>;

  if (
    labels["com.cloudscale.project"] !== "cloudscale-lab" ||
    labels["com.cloudscale.role"] !== "application" ||
    labels["com.cloudscale.managed"] !== "true"
  ) {
    throw new Error(`Refusing to remove unmanaged container: ${containerId}`);
  }

  console.log(`Stopping application container: ${containerId}`);

  await execFileAsync("docker", ["stop", "--time", "10", containerId]);

  console.log(`Removing application container: ${containerId}`);

  await execFileAsync("docker", ["rm", containerId]);

  console.log("Application container removed successfully.");
}
