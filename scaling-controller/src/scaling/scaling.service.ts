import { config } from "../config/index.js";

export type ScalingAction = "SCALE_OUT" | "SCALE_IN" | "NO_ACTION";

export interface ScalingDecision {
  action: ScalingAction;
  currentReplicas: number;
  desiredReplicas: number;
  averageCpu: number | null;
  reason: string;
}

export interface ScalingState {
  highCpuCount: number;
  lowCpuCount: number;
  lastScalingTime: number | null;
}

const SCALE_OUT_REQUIRED_SAMPLES = 3;
const SCALE_IN_REQUIRED_SAMPLES = 20;

export function createScalingState(): ScalingState {
  return {
    highCpuCount: 0,
    lowCpuCount: 0,
    lastScalingTime: null,
  };
}

export function evaluateScalingDecision(
  averageCpu: number | null,
  currentReplicas: number,
  state: ScalingState,
): ScalingDecision {
  const noAction = (reason: string): ScalingDecision => ({
    action: "NO_ACTION",
    currentReplicas,
    desiredReplicas: currentReplicas,
    averageCpu,
    reason,
  });

  // Step 1: Validate CPU metrics.
  if (averageCpu === null || !Number.isFinite(averageCpu) || averageCpu < 0) {
    state.highCpuCount = 0;
    state.lowCpuCount = 0;

    return noAction("CPU metrics unavailable or invalid.");
  }

  // Step 2: Check cooldown BEFORE updating CPU counters.
  const now = Date.now();

  if (
    state.lastScalingTime !== null &&
    now - state.lastScalingTime < config.scaling.cooldownSeconds * 1000
  ) {
    return noAction("Scaling cooldown is active. CPU counters paused.");
  }

  // Step 3: Evaluate CPU conditions.
  if (averageCpu > config.scaling.scaleOutCpuThreshold) {
    state.highCpuCount++;
    state.lowCpuCount = 0;
  } else if (averageCpu < config.scaling.scaleInCpuThreshold) {
    state.lowCpuCount++;
    state.highCpuCount = 0;
  } else {
    state.highCpuCount = 0;
    state.lowCpuCount = 0;

    return noAction("CPU utilization is within the normal range.");
  }

  // Step 4: Evaluate scale-out.
  if (state.highCpuCount >= SCALE_OUT_REQUIRED_SAMPLES) {
    state.highCpuCount = 0;

    if (currentReplicas >= config.scaling.maxReplicas) {
      return noAction("Maximum replica limit reached.");
    }

    const desiredReplicas = Math.min(
      currentReplicas + config.scaling.scaleOutIncrement,
      config.scaling.maxReplicas,
    );

    return {
      action: "SCALE_OUT",
      currentReplicas,
      desiredReplicas,
      averageCpu,
      reason: "CPU remained above the scale-out threshold.",
    };
  }

  // Step 5: Evaluate scale-in.
  if (state.lowCpuCount >= SCALE_IN_REQUIRED_SAMPLES) {
    state.lowCpuCount = 0;

    if (currentReplicas <= config.scaling.minReplicas) {
      return noAction("Minimum replica limit reached.");
    }

    const desiredReplicas = Math.max(
      currentReplicas - 1,
      config.scaling.minReplicas,
    );

    return {
      action: "SCALE_IN",
      currentReplicas,
      desiredReplicas,
      averageCpu,
      reason: "CPU remained below the scale-in threshold.",
    };
  }

  // Step 6: Wait for sustained CPU conditions.
  return noAction(
    `Waiting for sustained CPU condition. High: ${state.highCpuCount}/${SCALE_OUT_REQUIRED_SAMPLES}, Low: ${state.lowCpuCount}/${SCALE_IN_REQUIRED_SAMPLES}.`,
  );
}

/**
 * Call this ONLY after a scaling operation succeeds.
 */
export function recordSuccessfulScaling(state: ScalingState): void {
  state.lastScalingTime = Date.now();

  // Start collecting fresh CPU samples after cooldown.
  state.highCpuCount = 0;
  state.lowCpuCount = 0;
}
