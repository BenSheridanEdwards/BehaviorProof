import { subscribe } from "node:diagnostics_channel";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { Session } from "node:inspector/promises";
import { isAbsolute, relative } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", {
  callCount: true,
  detailed: true,
});

const inFlight = new Set();
subscribe("http.server.request.start", ({ request, response }) => {
  if (request.socket.localPort !== Number(process.env.FIXTURE_PORT)) return;
  inFlight.add(request);
  response.once("close", () => inFlight.delete(request));
});
subscribe("http.server.response.finish", ({ request }) => {
  inFlight.delete(request);
});

async function cut() {
  const deadline = Date.now() + 5_000;
  while (inFlight.size) {
    if (Date.now() >= deadline) throw new Error("App requests did not finish");
    await setTimeout(5);
  }
  const { result } = await session.post("Profiler.takePreciseCoverage");
  const scripts = [];
  for (const script of result) {
    if (!script.url.startsWith("file://")) continue;
    const file = fileURLToPath(script.url);
    const path = relative(process.cwd(), file).replaceAll("\\", "/");
    // Built-ins, dependencies and the recorder itself are outside product scope.
    if (
      !path ||
      isAbsolute(path) ||
      path.startsWith("../") ||
      path.split("/").includes("node_modules") ||
      path.startsWith("fixture/recorder/")
    )
      continue;
    scripts.push({ ...script, text: await readFile(file, "utf8") });
  }
  return scripts;
}

let pending = Promise.resolve();
createServer((request, response) => {
  if (request.method !== "POST" || request.url !== "/cut") {
    response.writeHead(404).end();
    return;
  }
  // A queued cut must finish before another can reset the counters.
  pending = pending.then(async () => {
    try {
      const scripts = await cut();
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(scripts));
    } catch (error) {
      response.writeHead(503).end(String(error));
    }
  });
}).listen(Number(process.env.FIXTURE_COVERAGE_PORT), "127.0.0.1");
