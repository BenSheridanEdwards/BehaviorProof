import assert from "node:assert/strict";
import { z } from "zod";
import { once } from "node:events";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "vitest";
import { pathToFileURL } from "node:url";

async function fixture(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-server-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, "fixture");
  cpSync("fixture", directory, { recursive: true });

  // SAFETY: This imports our copied server.mjs, which exports startFixtureServer.
  const { startFixtureServer } = (await import(
    pathToFileURL(path.join(directory, "server.mjs")).href
  )) as { startFixtureServer: (port: number) => Server };

  const server = startFixtureServer(0);
  t.onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });
  await once(server, "listening");
  const address = z.object({ port: z.number() }).parse(server.address());

  const get = (pathname: string) =>
    fetch(`http://127.0.0.1:${address.port}${pathname}`, {
      signal: AbortSignal.timeout(3000),
    });

  return { directory, get };
}

test("the fixture serves browser files verbatim and refuses files outside its allowlist", async (t) => {
  const { directory, get } = await fixture(t);

  for (const name of ["sessions", "live", "mute", "new-session"]) {
    const response = await get(`/fixture/app/browser/${name}.js`);
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get("content-type"),
      "text/javascript; charset=utf-8",
    );
    assert.equal(
      await response.text(),
      readFileSync(path.join(directory, "app/browser", `${name}.js`), "utf8"),
    );
  }

  for (const pathname of [
    "/fixture/server.mjs",
    "/fixture/app/browser/unknown.js",
    "/fixture/app/browser/../layout.mjs",
  ]) {
    const response = await get(pathname);
    assert.equal(response.status, 404);
    assert.match(await response.text(), /That session link is not valid/);
  }
});

test("an unreadable browser file returns an error without stopping the fixture", async (t) => {
  const { directory, get } = await fixture(t);
  const script = path.join(directory, "app/browser/sessions.js");
  const original = readFileSync(script);
  rmSync(script);

  const failed = await get("/fixture/app/browser/sessions.js");
  assert.equal(failed.status, 500);
  assert.match(await failed.text(), /Could not read fixture script/);
  assert.equal((await get("/sessions")).status, 200);

  writeFileSync(script, original);
  const recovered = await get("/fixture/app/browser/sessions.js");
  assert.equal(recovered.status, 200);
  assert.equal(await recovered.text(), original.toString());
});

test("the browser's icon request never renders the malformed-session page", async (t) => {
  const { get } = await fixture(t);
  const icon = await get("/favicon.ico");
  assert.equal(icon.status, 204);
  assert.equal(await icon.text(), "");
  const broken = await get("/sessions/broken");
  assert.equal(broken.status, 404);
  assert.match(await broken.text(), /That session link is not valid/);
});
