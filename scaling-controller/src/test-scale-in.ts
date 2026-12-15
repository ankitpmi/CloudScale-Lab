import { scaleInApplicationContainer } from "./scaling/scale-in.service.js";

async function main(): Promise<void> {
  console.log("CloudScale Lab - Manual Scale-In Test");

  // Remove the newest container: app-server-5.
  await scaleInApplicationContainer("app-server-5");
}

main().catch((error: unknown) => {
  console.error("Scale-in test failed:", error);
  process.exitCode = 1;
});
