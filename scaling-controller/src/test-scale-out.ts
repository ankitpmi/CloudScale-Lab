import { scaleOutApplication } from "./scaling/scale-out.service.js";

async function main(): Promise<void> {
  console.log("======================================");
  console.log("  CloudScale Lab Manual Scale-Out Test");
  console.log("======================================");

  await scaleOutApplication();
}

main().catch((error: unknown) => {
  console.error("\nScale-out test failed:", error);
  process.exitCode = 1;
});
