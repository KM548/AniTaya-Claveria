import networkConfig from "../network.config.json" with { type: "json" };

const healthUrl = `http://${networkConfig.api.localHost}:${networkConfig.api.port}/healthz`;
const deadline = Date.now() + 120_000;
let nextNotice = 0;
let ready = false;

while (Date.now() < deadline) {
  try {
    const response = await fetch(healthUrl, {
      signal: AbortSignal.timeout(2_000),
    });
    if (response.ok) {
      const health = await response.json();
      if (health.status === "ok") {
        console.log("API is ready; starting Vite.");
        ready = true;
        break;
      }
    }
  } catch {
    // The API is expected to refuse connections while it is starting.
  }

  if (Date.now() >= nextNotice) {
    console.log(`Waiting for the API at ${healthUrl}...`);
    nextNotice = Date.now() + 10_000;
  }
  await new Promise((resolve) => setTimeout(resolve, 1_000));
}

if (!ready) {
  console.error("The API did not become ready within 120 seconds. Check the dev:server output and MongoDB connection.");
  process.exitCode = 1;
}
