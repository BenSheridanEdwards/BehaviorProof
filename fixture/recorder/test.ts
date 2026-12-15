import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { relative } from "node:path";
import { test as base } from "playwright/test";
import { rawDumpSchema, scriptsSchema } from "./evidence.js";
import type { RawDump } from "./evidence.js";
export * from "playwright/test";

const rawDirectory = "coverage/fixture/raw";
const controlPort = process.env.FIXTURE_COVERAGE_PORT ?? "4184";

async function serverCut() {
  const response = await fetch(`http://127.0.0.1:${controlPort}/cut`, {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Server cut failed: ${response.status}`);
  return scriptsSchema.parse(await response.json());
}

export const test = base.extend<{ recording: void }, { recordingWorker: void }>(
  {
    recordingWorker: [
      async ({ browserName }, use, workerInfo) => {
        await use();
        if (browserName !== "chromium") return;
        let shared: RawDump["shared"] = [];
        let serverUnavailable = false;
        try {
          shared = await serverCut();
        } catch {
          serverUnavailable = true;
        }
        await mkdir(rawDirectory, { recursive: true });
        await writeFile(
          `${rawDirectory}/done-${workerInfo.workerIndex}.json`,
          JSON.stringify({
            kind: "done",
            project: workerInfo.project.name,
            shard: "1/1",
            shared,
            serverUnavailable,
          }),
        );
      },
      { auto: true, scope: "worker" },
    ],
    recording: [
      async ({ page, browserName }, use, testInfo) => {
        if (browserName !== "chromium") {
          await use();
          return;
        }
        const dump: Extract<RawDump, { kind: "test" }> = {
          kind: "test",
          project: testInfo.project.name,
          shard: "1/1",
          path: relative(process.cwd(), testInfo.file).replaceAll("\\", "/"),
          suite: testInfo.titlePath.slice(1, -1),
          title: testInfo.title,
          repeatEachIndex: testInfo.repeatEachIndex,
          retry: testInfo.retry,
          finished: false,
          browserIncomplete: false,
          serverUnavailable: false,
          browser: [],
          server: [],
          shared: [],
        };
        await mkdir(rawDirectory, { recursive: true });
        const file = `${rawDirectory}/${randomUUID()}.json`;
        await writeFile(file, JSON.stringify(rawDumpSchema.parse(dump)));
        const lostDocument = () => {
          dump.browserIncomplete = true;
        };
        let navigations = 0;
        page.on("framenavigated", (frame) => {
          if (frame === page.mainFrame() && ++navigations > 1) lostDocument();
        });
        page.on("popup", lostDocument);
        page.on("worker", lostDocument);
        page.on("close", lostDocument);
        page.on("crash", lostDocument);
        // Subframes are outside this recorder's main-session scope.
        page.on("frameattached", lostDocument);
        page.context().on("page", lostDocument);
        page.context().on("serviceworker", lostDocument);
        if (
          page.context().pages().length !== 1 ||
          page.workers().length ||
          page.context().serviceWorkers().length
        )
          lostDocument();
        // Playwright's worker event covers dedicated workers. CDP also sees
        // shared workers, which this recorder cannot collect.
        const targets = await page.context().newCDPSession(page);
        try {
          const { targetInfo } = await targets.send("Target.getTargetInfo");
          targets.on("Target.targetCreated", ({ targetInfo: target }) => {
            if (
              target.browserContextId === targetInfo.browserContextId &&
              target.type === "shared_worker"
            )
              lostDocument();
          });
          await targets.send("Target.setDiscoverTargets", { discover: true });
        } catch {
          lostDocument();
        }
        try {
          dump.shared = await serverCut();
        } catch {
          dump.serverUnavailable = true;
        }
        try {
          await page.coverage.startJSCoverage({
            resetOnNavigation: false,
            reportAnonymousScripts: false,
          });
        } catch {
          lostDocument();
        }
        await use();
        try {
          dump.browser = (await page.coverage.stopJSCoverage()).map(
            ({ source, ...script }) => ({ ...script, text: source ?? "" }),
          );
        } catch {
          lostDocument();
        }
        try {
          const scripts = await serverCut();
          // A failed start cut leaves the start of this interval unknown.
          if (!dump.serverUnavailable) dump.server = scripts;
        } catch {
          dump.serverUnavailable = true;
        }
        await targets.detach().catch(lostDocument);
        dump.finished = true;
        await writeFile(file, JSON.stringify(rawDumpSchema.parse(dump)));
      },
      { auto: true },
    ],
  },
);
