import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import networkConfig from "../network.config.json" with { type: "json" };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const python = process.platform === "win32"
  ? path.join(root, ".venv", "Scripts", "python.exe")
  : path.join(root, ".venv", "bin", "python");

if (!existsSync(python)) {
  console.error(`Python virtual environment not found at ${python}. Create it and install ai/requirements.txt first.`);
  process.exit(1);
}

const args = [
  "-m",
  "uvicorn",
  "ai.main:app",
  "--host",
  networkConfig.cropAnalysis.host,
  "--port",
  String(networkConfig.cropAnalysis.port),
  ...process.argv.slice(2),
];
const child = spawn(python, args, { cwd: root, stdio: "inherit" });

child.on("error", (error) => {
  console.error(`Could not start the AI service with ${python}.`, error);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exitCode = code ?? 1;
  }
});
