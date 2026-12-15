import { createApplicationContainer } from "./docker/docker.service.js";
import { checkContainerHealth } from "./docker/docker.service.js";

async function main(): Promise<void> {
  console.log("Creating application container...\n");

  const container = await createApplicationContainer();

  console.log("Container created:");
  console.log(container);

  console.log("\nWaiting for application startup...");

  let healthy = false;

  for (let attempt = 1; attempt <= 10; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 3000));

    healthy = await checkContainerHealth(container.id);

    console.log(
      `Health check ${attempt}/10: ${healthy ? "HEALTHY" : "NOT READY"}`,
    );

    if (healthy) {
      break;
    }
  }

  if (!healthy) {
    throw new Error(
      `${container.name} was created but did not become healthy.`,
    );
  }

  console.log(`\n${container.name} is healthy!`);
}

main().catch((error: unknown) => {
  console.error("Container creation test failed:", error);
  process.exitCode = 1;
});
