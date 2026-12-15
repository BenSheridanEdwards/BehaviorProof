// Renders a BehaviorProof PR comment (Markdown exactly as posted by the
// report workflow) to HTML and a PNG, so a record state can be shown in the
// README. Usage:
//   tsx scripts/render-record.ts --in comment.md --out shot.png \
//     [--title "PR #12 · widened, kept, narrowed"] [--status "success · Advisory: …"]
// Set BEHAVIORPROOF_CHROME to a Chromium binary; the default is macOS Chrome.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { marked, type Tokens } from "marked";

function option(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(name);

  return index >= 0 ? process.argv[index + 1] : fallback;
}

const input = option("--in");
const output = option("--out");

if (!input || !output) throw new Error("Usage: --in <markdown> --out <png>");

const title = option("--title", path.basename(input, ".md"))!;
const status = option("--status", "");

const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*\n?/;

interface AlertIcons {
  NOTE: string;
  TIP: string;
  IMPORTANT: string;
  WARNING: string;
  CAUTION: string;
  [name: string]: string;
}

const ALERT_ICON: AlertIcons = {
  NOTE: "ℹ️",
  TIP: "💡",
  IMPORTANT: "❗",
  WARNING: "⚠️",
  CAUTION: "🛑",
};

marked.use({
  gfm: true,
  renderer: {
    blockquote(token: Tokens.Blockquote) {
      const first = token.tokens[0];
      const raw = first && "text" in first ? String(first.text) : "";
      const match = ALERT.exec(raw);

      if (!match)
        return `<blockquote>${this.parser.parse(token.tokens)}</blockquote>`;
      const kind = match[1]!;

      const rest = token.raw
        .split("\n")
        .map((line) => line.replace(/^>\s?/, ""))
        .join("\n")
        .replace(ALERT, "");

      return `<div class="alert alert-${kind.toLowerCase()}"><p class="alert-title">${ALERT_ICON[kind]} ${kind[0]}${kind.slice(1).toLowerCase()}</p>${marked.parse(rest)}</div>`;
    },
    listitem(token: Tokens.ListItem) {
      const inner = this.parser.parse(token.tokens);

      // marked already emits the GFM checkbox input; only mark the item so
      // the stylesheet can drop its bullet.
      return token.task
        ? `<li class="task">${inner}</li>`
        : `<li>${inner}</li>`;
    },
  },
});

const markdown = readFileSync(input, "utf8");

// Screenshots must show the whole record, so the collapsed section is open.
// SAFETY: marked uses synchronous renderers here and no async extension.
const body = (marked.parse(markdown) as string).replace(
  /<details>/g,
  "<details open>",
);

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>
body{margin:0;padding:36px;background:#f6f8fa;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:#1f2328}
.comment{max-width:900px;margin:auto;background:#fff;border:1px solid #d1d9e0;border-radius:6px;overflow:hidden}
.head{background:#f6f8fa;border-bottom:1px solid #d1d9e0;padding:10px 16px;font-size:14px;display:flex;justify-content:space-between;gap:16px;align-items:center}
.head b{font-weight:600}.head .bot{display:inline-block;background:#eaeef2;border-radius:12px;padding:0 7px;font-size:12px;margin-left:6px;color:#59636e}
.status{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#59636e}.status.success::before{content:"● ";color:#1a7f37}.status.failure::before{content:"● ";color:#cf222e}.status.pending::before{content:"● ";color:#bf8700}
.body{padding:16px;font-size:14px;line-height:1.5;word-wrap:break-word}
.body h2{font-size:1.5em;border-bottom:1px solid #d1d9e0;padding-bottom:.3em;margin:0 0 16px}
.body h3{font-size:1.25em;margin:24px 0 16px}.body p{margin:0 0 16px}.body ul{padding-left:2em;margin:0 0 16px}.body ul ul{margin:0}
.body li+li{margin-top:.25em}.body code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:85%;background:#eff1f3;padding:.2em .4em;border-radius:6px}
.body sub{font-size:85%;color:#59636e}.body blockquote{margin:0 0 16px;padding:0 1em;color:#59636e;border-left:.25em solid #d1d9e0}
.body hr{border:0;border-top:2px solid #d1d9e0;margin:24px 0}.body details{margin:0 0 16px}.body summary{cursor:pointer;font-weight:600}
.body strong{font-weight:600}.body em{color:#59636e}
.body pre{background:#f6f8fa;border-radius:6px;padding:12px 14px;margin:8px 0 12px;overflow:auto;font-size:85%;line-height:1.45}.body pre code{background:transparent;padding:0;font-size:100%;white-space:pre}
.body details{border-left:2px solid #d1d9e0;padding-left:10px;margin:6px 0 10px}.body summary{font-size:13px;color:#59636e}
.alert{margin:0 0 16px;padding:8px 16px;border-left:.25em solid #d1d9e0}.alert p{margin:0 0 8px}.alert p:last-child{margin:0}.alert-title{font-weight:600}
.alert-caution{border-color:#cf222e}.alert-caution .alert-title{color:#cf222e}.alert-warning{border-color:#bf8700}.alert-warning .alert-title{color:#9a6700}
.alert-note{border-color:#0969da}.alert-note .alert-title{color:#0969da}
li.task{list-style:none;margin-left:-1.4em}li.task input{margin:0 .4em 0 0;vertical-align:middle}
</style></head><body><div class="comment"><div class="head"><span><b>github-actions</b><span class="bot">bot</span> commented · ${title}</span>${status ? `<span class="status ${/^success/.test(status) ? "success" : /^failure/.test(status) ? "failure" : "pending"}">${status}</span>` : ""}</div><div class="body">${body}</div></div></body></html>`;

const htmlPath = path.join(
  mkdtempSync(path.join(tmpdir(), "behaviorproof-record-")),
  "record.html",
);

writeFileSync(htmlPath, html);

const chrome =
  process.env.BEHAVIORPROOF_CHROME ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const result = spawnSync(
  chrome,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--hide-scrollbars",
    `--window-size=1100,${option("--height", "1400")}`,
    `--screenshot=${path.resolve(output)}`,
    `file://${path.resolve(htmlPath)}`,
  ],
  { encoding: "utf8" },
);

if (result.status !== 0) throw new Error(result.stderr || "Chrome failed.");

process.stdout.write(`Rendered ${input} → ${output}\n`);
