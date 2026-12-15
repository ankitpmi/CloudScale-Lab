import { readFile, writeFile, rename, unlink } from "node:fs/promises";

import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { config } from "../config/index.js";
import type { MonitoredDockerContainer } from "../docker/docker.service.js";

const execFileAsync = promisify(execFile);

function generateNginxConfig(containers: MonitoredDockerContainer[]): string {
  const upstreamServers = containers
    .map((container) => `    server ${container.name}:3000;`)
    .join("\n");

  return `upstream cloudscale_backend {
    # Dynamically managed healthy application containers
${upstreamServers}
}

server {
    listen 80;
    server_name localhost;

    location / {
        proxy_pass http://cloudscale_backend;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`;
}

/**
 * Atomically writes a configuration file.
 * Temporary and destination files must be on the same filesystem.
 */
async function atomicWrite(
  destinationPath: string,
  content: string,
): Promise<void> {
  const temporaryPath = path.join(
    path.dirname(destinationPath),
    `.nginx-${process.pid}-${Date.now()}.tmp`,
  );

  try {
    await writeFile(temporaryPath, content, "utf8");
    await rename(temporaryPath, destinationPath);
  } finally {
    await unlink(temporaryPath).catch(() => undefined);
  }
}

/**
 * Validates the active Nginx configuration.
 */
async function validateNginxConfig(): Promise<void> {
  await execFileAsync("docker", [
    "exec",
    config.nginx.container,
    "nginx",
    "-t",
  ]);
}

/**
 * Reloads Nginx without stopping active connections.
 */
async function reloadNginx(): Promise<void> {
  await execFileAsync("docker", [
    "exec",
    config.nginx.container,
    "nginx",
    "-s",
    "reload",
  ]);
}

/**
 * Updates Nginx upstream servers using healthy running containers.
 *
 * Uses atomic file replacement to prevent Nginx from reading
 * partially written configuration files.
 */
export async function syncNginxUpstream(
  containers: MonitoredDockerContainer[],
): Promise<string[]> {
  const healthyContainers = containers.filter(
    (container) => container.state === "running" && container.healthy,
  );

  if (healthyContainers.length === 0) {
    throw new Error(
      "Cannot update Nginx: no healthy application containers available.",
    );
  }

  const configPath = path.resolve(process.cwd(), config.nginx.configPath);

  const previousConfig = await readFile(configPath, "utf8");
  const newConfig = generateNginxConfig(healthyContainers);

  try {
    // Prepare and atomically replace the active configuration.
    await atomicWrite(configPath, newConfig);

    // Validate the newly installed configuration.
    await validateNginxConfig();

    // Apply the configuration without stopping Nginx.
    await reloadNginx();

    console.log("Nginx upstream updated successfully.");

    return healthyContainers.map((container) => container.name);
  } catch (error) {
    console.error("Nginx update failed. Restoring previous configuration.");

    try {
      // Restore the previous configuration atomically.
      await atomicWrite(configPath, previousConfig);

      // Validate and reload the restored configuration.
      await validateNginxConfig();
      await reloadNginx();

      console.log("Previous Nginx configuration restored successfully.");
    } catch (rollbackError) {
      console.error("CRITICAL: Nginx configuration rollback failed.");

      throw new Error(
        `Nginx update failed and rollback also failed. Original error: ${
          error instanceof Error ? error.message : String(error)
        }. Rollback error: ${
          rollbackError instanceof Error
            ? rollbackError.message
            : String(rollbackError)
        }`,
      );
    }

    throw new Error(
      `Nginx upstream update failed. Previous configuration restored. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
