import dotenv from "dotenv";

dotenv.config();

function getRequiredString(name: string, defaultValue?: string): string {
  const value = process.env[name] ?? defaultValue;

  if (!value || value.trim().length === 0) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value.trim();
}

function getNumber(name: string, defaultValue: number): number {
  const rawValue = process.env[name];

  if (rawValue === undefined || rawValue.trim() === "") {
    return defaultValue;
  }

  const value = Number(rawValue);

  if (!Number.isFinite(value)) {
    throw new Error(`Invalid numeric environment variable: ${name}`);
  }

  return value;
}

const prometheusUrl = getRequiredString(
  "PROMETHEUS_URL",
  "http://localhost:9090",
);

const minReplicas = getNumber("MIN_REPLICAS", 4);
const maxReplicas = getNumber("MAX_REPLICAS", 8);

const scaleOutCpuThreshold = getNumber("SCALE_OUT_CPU_THRESHOLD", 60);

const scaleInCpuThreshold = getNumber("SCALE_IN_CPU_THRESHOLD", 20);

const scaleOutIncrement = getNumber("SCALE_OUT_INCREMENT", 2);
const cooldownSeconds = getNumber("COOLDOWN_SECONDS", 60);

if (!Number.isInteger(minReplicas) || minReplicas < 1) {
  throw new Error("MIN_REPLICAS must be a positive integer");
}

if (!Number.isInteger(maxReplicas) || maxReplicas < minReplicas) {
  throw new Error("MAX_REPLICAS must be an integer >= MIN_REPLICAS");
}

if (
  scaleInCpuThreshold < 0 ||
  scaleOutCpuThreshold > 100 ||
  scaleInCpuThreshold >= scaleOutCpuThreshold
) {
  throw new Error("Invalid CPU scaling thresholds");
}

if (
  scaleOutCpuThreshold <= 0 ||
  scaleOutIncrement < 1 ||
  !Number.isInteger(scaleOutIncrement)
) {
  throw new Error("Invalid scale-out configuration");
}

if (cooldownSeconds < 0) {
  throw new Error("COOLDOWN_SECONDS cannot be negative");
}

export const config = {
  app: {
    environment: getRequiredString("NODE_ENV", "development"),
  },

  prometheus: {
    url: prometheusUrl.replace(/\/+$/, ""),
    targetsFile: getRequiredString(
      "PROMETHEUS_TARGETS_FILE",
      "../monitoring/prometheus/file_sd/application-targets.json",
    ),
  },

  docker: {
    network: getRequiredString("DOCKER_NETWORK"),
    image: getRequiredString("APP_IMAGE"),
    projectLabel: getRequiredString("PROJECT_LABEL"),
    roleLabel: getRequiredString("ROLE_LABEL"),
  },

  scaling: {
    minReplicas,
    maxReplicas,
    scaleOutCpuThreshold,
    scaleInCpuThreshold,
    scaleOutIncrement,
    cooldownSeconds,
  },
  nginx: {
    container: getRequiredString("NGINX_CONTAINER", "cloudscale-lb"),
    configPath: getRequiredString(
      "NGINX_CONFIG_PATH",
      "../infrastructure/load-balancer/nginx.conf",
    ),
  },
  metrics: {
    port: getNumber("METRICS_PORT", 9100),
  },
} as const;
