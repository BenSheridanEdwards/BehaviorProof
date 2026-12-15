// The fixture simulation environment: a tiny "Live Sessions" product served
// as static HTML with a little client-side state. It exists so the Playwright
// suite under fixture/e2e is real, runnable proof that BehaviorProof reads.
// No framework, no build step, no network beyond localhost.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

import { guestPage } from "./app/guest.mjs";
import { livePage } from "./app/live.mjs";
import { newSessionPage } from "./app/new-session.mjs";
import { notFoundPage } from "./app/not-found.mjs";
import { sessionsPage } from "./app/sessions.mjs";

const PORT = Number(process.env.FIXTURE_PORT ?? 4173);

// One module per page under fixture/app, so the dogfood reach map in
// .behaviorproof/config.json can name the behaviours each file reaches.
const pages = {
  "/sessions": sessionsPage,
  "/sessions/live": livePage,
  "/sessions/guest": guestPage,
  "/sessions/new": newSessionPage,
};

// Each page's browser code is a file served at its repository path, so a
// coverage recording can map what the browser ran back to that file.
const scripts = [
  "/fixture/app/browser/live.js",
  "/fixture/app/browser/mute.js",
  "/fixture/app/browser/new-session.js",
  "/fixture/app/browser/sessions.js",
];

export function startFixtureServer(port = PORT) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname === "/" ? "/sessions" : url.pathname;
    // Browser chrome is not a visit to the malformed-session page.
    if (path === "/favicon.ico") {
      response.writeHead(204).end();
      return;
    }
    if (scripts.includes(path)) {
      readFile(new URL(`..${path}`, import.meta.url)).then(
        (script) => {
          response.writeHead(200, {
            "content-type": "text/javascript; charset=utf-8",
          });
          response.end(script);
        },
        () => {
          response.writeHead(500, {
            "content-type": "text/plain; charset=utf-8",
          });
          response.end("Could not read fixture script.\n");
        },
      );
      return;
    }
    // Pages render per request, so their code runs while a test uses them.
    const page = pages[path];
    response.writeHead(page ? 200 : 404, {
      "content-type": "text/html; charset=utf-8",
    });
    response.end((page ?? notFoundPage)());
  });
  server.listen(port);
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startFixtureServer();
  process.stdout.write(`Fixture app listening on http://localhost:${PORT}\n`);
}
