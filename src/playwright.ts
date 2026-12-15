// The shipped Playwright recorder. Take `test` and `expect` from here, or map
// `@playwright/test` to this file with playwright.tsconfig.json, and each
// test's browser code is recorded in Chromium. `behaviorproof coverage`
// turns the recording into coverage evidence. Advisory only (ADR 0011).
//
// It records only the page each test gets from the `page` fixture, and only
// that page's main session. It records no server code. Anything it cannot
// collect marks the recording incomplete; it never guesses.
//
// It is a guest in the user's test run (ADR 0023). Nothing that fails inside
// it changes a test's result: the fault marks the recording incomplete, or
// leaves a file the reader reads as incomplete. With an origin, it keeps the
// text of a script only when the reader could link it to app code: a file,
// or a script from the test's own origin.
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  test as base,
  type Browser,
  type BrowserContext,
  type BrowserType,
  type CDPSession,
  type Page,
  type TestInfo,
  type WorkerInfo,
} from "@playwright/test";

export * from "@playwright/test";

/** Where the recorder writes, inside each project's output folder. */
export const RECORDING_FOLDER = "behaviorproof-coverage";

type Script = {
  url: string;
  text: string;
  sourceMap?: string;
  functions: {
    functionName?: string;
    isBlockCoverage?: boolean;
    ranges: { startOffset: number; endOffset: number; count: number }[];
  }[];
};

type Dump = {
  kind: "test";
  project: string;
  shard: string;
  path: string;
  suite: string[];
  title: string;
  repeatEachIndex: number;
  retry: number;
  // The Playwright worker process, numbered from 0 in each run.
  worker: number;
  finished: boolean;
  browserIncomplete: boolean;
  serverUnavailable: boolean;
  origin?: string;
  webRoot: string;
  browser: Script[];
  server: [];
  shared: [];
};

// A project with no name still needs one in the evidence file.
export function projectName(name: string): string {
  return name || "default";
}

function shardOf(info: Pick<WorkerInfo, "config">) {
  const shard = info.config.shard;
  const total = shard?.total ?? 1;

  return {
    shard: `${shard?.current ?? 1}/${total}`,
    shards: Array.from({ length: total }, (_, i) => `${i + 1}/${total}`),
  };
}

function folder(info: Pick<TestInfo, "project">): string {
  return path.join(info.project.outputDir, RECORDING_FOLDER);
}

type Done = {
  kind: "done";
  project: string;
  shard: string;
  serverUnavailable: false;
  browserIncomplete: boolean;
  worker: number;
  shared: [];
  declared: { project: string; shard: string }[];
};

// Every page this worker's browsers open is tracked. Only a page the `page`
// fixture hands a test is recorded; any other page, such as one from
// browser.newContext(), browser.newPage() or a beforeAll hook, makes the
// recording incomplete. So does a browser a test launches itself.
const tracked = new Set<Page>();
const recorded = new WeakSet<Page>();
const trackedBrowsers = new WeakSet<Browser>();
const fixtureBrowsers = new WeakSet<Browser>();
const launchedBrowsers = new Set<Browser>();
let ownLaunch = false;

function trackContext(context: BrowserContext): void {
  for (const page of context.pages()) tracked.add(page);
  context.on("page", (page) => tracked.add(page));
}

function trackBrowser(browser: Browser): void {
  if (trackedBrowsers.has(browser)) return;
  trackedBrowsers.add(browser);
  browser.contexts().forEach(trackContext);
  const newContext = browser.newContext.bind(browser);
  const newPage = browser.newPage.bind(browser);

  browser.newContext = async (...options) => {
    const context = await newContext(...options);
    trackContext(context);

    return context;
  };

  browser.newPage = async (...options) => {
    const page = await newPage(...options);
    trackContext(page.context());
    tracked.add(page);

    return page;
  };
}

// Wrap each browser type, so a browser launched or connected anywhere in
// this worker is tracked, and a persistent context counts as unrecorded.
function trackLaunches(type: BrowserType): void {
  const adopt = (browser: Browser) => {
    trackBrowser(browser);
    launchedBrowsers.add(browser);

    return browser;
  };

  const launch = type.launch.bind(type);

  type.launch = async (...args) => adopt(await launch(...args));

  for (const name of ["connect", "connectOverCDP"] as const) {
    // SAFETY: the wrapper passes every argument through to the same method
    // unchanged, so each of its overloads still holds.
    const open = type[name].bind(type) as (
      ...args: unknown[]
    ) => Promise<Browser>;

    // SAFETY: as above; only the returned browser is tracked.
    type[name] = (async (...args: unknown[]) =>
      adopt(await open(...args))) as never;
  }

  const persistent = type.launchPersistentContext.bind(type);

  type.launchPersistentContext = async (...args) => {
    ownLaunch = true;

    return persistent(...args);
  };
}

/** True when a page or browser outside the recorder ran in this worker. */
function unrecordedBrowsing(): boolean {
  return (
    ownLaunch ||
    [...launchedBrowsers].some((browser) => !fixtureBrowsers.has(browser)) ||
    [...tracked].some((page) => !recorded.has(page))
  );
}

// A fault in this worker that may have lost evidence, such as a dump that
// was never written. The worker's done file then says the recording is
// incomplete. The first fault is reported once; the rest are silent.
let faulted = false;

function fault(reason: string): void {
  if (faulted) return;
  faulted = true;
  process.stderr.write(
    `BehaviorProof recorder: ${reason}. The coverage recording is marked incomplete; test results are not affected.\n`,
  );
}

// Write the whole file or leave the last one in place, so a full disk never
// leaves half a file. Returns false, and reports the fault, when it cannot.
function write(directory: string, name: string, value: Dump | Done): boolean {
  const file = path.join(directory, name);
  // The reader reads only `.json` files.
  const partial = `${file}.${process.pid}.partial`;

  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(partial, JSON.stringify(value));
    renameSync(partial, file);

    return true;
  } catch (error) {
    fault(
      `could not write ${file}: ${error instanceof Error ? error.message : String(error)}`,
    );

    try {
      rmSync(partial, { force: true });
    } catch {
      // Already reported: the recording is incomplete.
    }

    return false;
  }
}

// Any document this recorder cannot collect makes the recording incomplete.
async function watchLostDocuments(page: Page, lost: () => void) {
  let navigations = 0;

  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && ++navigations > 1) lost();
  });

  page.on("popup", lost);
  page.on("worker", lost);
  page.on("close", lost);
  page.on("crash", lost);
  // Subframes are outside this recorder's main-session scope.
  page.on("frameattached", lost);
  page.context().on("page", lost);
  page.context().on("serviceworker", lost);

  if (
    page.context().pages().length !== 1 ||
    page.workers().length ||
    page.context().serviceWorkers().length
  )
    lost();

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
        lost();
    });
    await targets.send("Target.setDiscoverTargets", { discover: true });
  } catch {
    lost();
  }

  return targets;
}

// The reader's own rule (urlPath in src/recording.ts): with an origin, a
// script counts only when it is a file or was served from that origin. Any
// other script is outside product scope and its text is never read.
function countable(url: string, origin: string | undefined): boolean {
  if (!origin) return true;

  try {
    const parsed = new URL(url);

    return parsed.protocol === "file:" || parsed.origin === origin;
  } catch {
    return false;
  }
}

type Covered = { url: string; source?: string; functions: Script["functions"] };

// A script that can never count keeps only its URL.
function stored({ url, source, functions }: Covered, origin?: string): Script {
  return countable(url, origin)
    ? { url, functions, text: source ?? "" }
    : { url, functions: [], text: "" };
}

// After the test body the recorder waits at most this long in all, so a busy
// page delays a test by about two seconds at most.
const FINISH_MS = 2_000;

const LATE = Symbol("late");

// How long the recorder may wait after the body. Playwright tears a test's
// fixtures down in a time slot that starts from zero, as long as the longer
// of the project's and the test's timeouts, or unlimited when either is 0
// (worker/workerProcessEntry.js, afterHooksSlot, since 1.62 at least). So
// time the test body used costs nothing here. afterEach hooks run first, in
// the same slot, so their time is already used when the recorder starts. The
// recorder takes at most half the slot, so a test with a short timeout, slow
// afterEach hooks and a page still busy at its end can still time out in
// teardown. With Playwright's default 30 s timeout the limit is two seconds.
function budget(info: TestInfo): number {
  const slot =
    info.timeout && info.project.timeout
      ? Math.max(info.timeout, info.project.timeout)
      : 0;

  return slot ? Math.min(FINISH_MS, slot / 2) : FINISH_MS;
}

// The promise's value, or LATE once `ms` has passed. A promise left behind
// never rejects unhandled, and the timer never keeps the worker alive.
function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof LATE> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(LATE), Math.max(0, ms));
    timer.unref();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: Error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

// Fetch a map a script names by URL while the page is still open. A map that
// cannot be fetched is left out, and the evidence file says so. With an
// origin, a map is fetched only from it, never from another host. Returns
// false when the time ran out before every map was fetched.
async function attachMaps(
  page: Page,
  scripts: Script[],
  origin: string | undefined,
  left: () => number,
): Promise<boolean> {
  for (const script of scripts) {
    const named = /\/\/[#@][ \t]+sourceMappingURL=([^\s'"]+)[ \t]*$/m.exec(
      script.text.slice(-4096),
    )?.[1];

    if (!named || named.startsWith("data:")) continue;

    try {
      const url = new URL(named, script.url);

      if (!["http:", "https:"].includes(url.protocol)) continue;

      if (origin && url.origin !== origin) continue;

      if (left() <= 0) return false;

      const response = await within(
        page.request.get(url.href, {
          timeout: Math.max(1, Math.min(10_000, left())),
        }),
        left(),
      );

      if (response === LATE) return false;

      if (!response.ok()) continue;
      const text = await within(response.text(), left());

      if (text === LATE) return false;
      script.sourceMap = text;
    } catch {
      // The evidence file records the script as no-source-map.
    }
  }

  return true;
}

function newDump(info: TestInfo, origin: string | undefined): Dump {
  return {
    kind: "test",
    project: projectName(info.project.name),
    shard: shardOf(info).shard,
    path: info.file,
    suite: info.titlePath.slice(1, -1),
    title: info.title,
    repeatEachIndex: info.repeatEachIndex,
    retry: info.retry,
    worker: info.workerIndex,
    finished: false,
    browserIncomplete: false,
    serverUnavailable: false,
    ...(origin ? { origin } : {}),
    webRoot: info.config.configFile
      ? path.dirname(info.config.configFile)
      : info.config.rootDir,
    browser: [],
    server: [],
    shared: [],
  };
}

function originOf(baseURL: string | undefined): string | undefined {
  try {
    return baseURL ? new URL(baseURL).origin : undefined;
  } catch {
    return undefined;
  }
}

// Collect the page's coverage after the test. It never throws, and never
// waits past its budget: whatever fails or runs out of time marks the
// recording incomplete, or leaves the unfinished dump.
type Ending = {
  targets: CDPSession | undefined;
  saved: { directory: string; file: string } | undefined;
  // How long it may wait, in milliseconds.
  wait: number;
};

async function finish(
  page: Page,
  dump: Dump,
  { targets, saved, wait }: Ending,
): Promise<void> {
  const lost = () => {
    dump.browserIncomplete = true;
  };

  const deadline = Date.now() + wait;
  const left = () => deadline - Date.now();

  try {
    const coverage =
      left() > 0 ? await within(page.coverage.stopJSCoverage(), left()) : LATE;

    if (coverage === LATE) lost();
    else {
      dump.browser = coverage.map((script) => stored(script, dump.origin));

      if (!(await attachMaps(page, dump.browser, dump.origin, left))) lost();
    }
  } catch {
    lost();
  }

  // No session means record() already marked the recording incomplete.
  if (targets) {
    const detached =
      left() > 0
        ? await within(targets.detach(), left()).catch(() => LATE)
        : LATE;

    if (detached === LATE) lost();
  }

  if (unrecordedBrowsing()) lost();
  dump.finished = true;

  if (saved) write(saved.directory, saved.file, dump);
}

async function record(
  page: Page,
  use: () => Promise<void>,
  info: TestInfo,
  baseURL: string | undefined,
): Promise<void> {
  recorded.add(page);
  const dump = newDump(info, originOf(baseURL));

  const lost = () => {
    dump.browserIncomplete = true;
  };

  let saved: { directory: string; file: string } | undefined;
  let targets: CDPSession | undefined;

  // A dump that says unfinished goes first: if the test never ends, or the
  // last write fails, the reader reads this test as not reported.
  try {
    saved = { directory: folder(info), file: `${randomUUID()}.json` };

    if (!write(saved.directory, saved.file, dump)) lost();
  } catch {
    fault("could not name the recording file");
    lost();
    saved = undefined;
  }

  try {
    targets = await watchLostDocuments(page, lost);
  } catch {
    lost();
  }

  try {
    await page.coverage.startJSCoverage({
      resetOnNavigation: false,
      reportAnonymousScripts: false,
    });
  } catch {
    lost();
  }

  // The test's own error reaches Playwright unchanged; finish never throws.
  try {
    await use();
  } finally {
    await finish(page, dump, {
      targets,
      saved,
      wait: budget(info),
    });
  }
}

function doneFile(info: WorkerInfo, browserIncomplete: boolean): Done {
  const { shard, shards } = shardOf(info);

  return {
    kind: "done",
    project: projectName(info.project.name),
    shard,
    serverUnavailable: false,
    browserIncomplete,
    worker: info.workerIndex,
    shared: [],
    declared: info.config.projects.flatMap((project) =>
      shards.map((each) => ({
        project: projectName(project.name),
        shard: each,
      })),
    ),
  };
}

/** Playwright's `test`, with each Chromium test's `page` recorded. */
export const test = base.extend<object, { behaviorproofWorker: void }>({
  behaviorproofWorker: [
    async ({ browserName, playwright }, use, info) => {
      if (browserName !== "chromium") return use();
      let saved: { directory: string; name: string } | undefined;

      try {
        for (const type of [
          playwright.chromium,
          playwright.firefox,
          playwright.webkit,
        ])
          trackLaunches(type);
      } catch {
        fault("could not watch the browsers this worker launches");
      }

      // The done file says incomplete until this worker ends well, so a
      // worker whose last write fails is never read as complete.
      try {
        saved = {
          directory: path.join(info.project.outputDir, RECORDING_FOLDER),
          name: `done-${info.workerIndex}-${randomUUID()}.json`,
        };
        write(saved.directory, saved.name, doneFile(info, true));
      } catch {
        fault("could not name the done file");
      }

      try {
        await use();
      } finally {
        if (saved)
          write(
            saved.directory,
            saved.name,
            doneFile(info, faulted || unrecordedBrowsing()),
          );
      }
    },
    { auto: true, scope: "worker" },
  ],
  // The browser fixture's own browser is the one the recorder expects.
  browser: [
    async ({ browser }, use) => {
      fixtureBrowsers.add(browser);

      try {
        trackBrowser(browser);
      } catch {
        fault("could not watch the test's browser");
      }

      await use(browser);
    },
    { scope: "worker" },
  ],
  // Only a test that uses `page` gets a page, so a test that does not is
  // never given a browser.
  page: async ({ page, browserName, baseURL }, use, info) => {
    if (browserName !== "chromium") return use(page);

    return record(page, () => use(page), info, baseURL);
  },
});

export default test;
