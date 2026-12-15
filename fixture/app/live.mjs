// The live session view: reconnecting brings the transcript back.
import { layout } from "./layout.mjs";

export const livePage = () =>
  layout(
    "Live session",
    `<h1>Product review</h1>
<div class="card"><p class="muted" id="state">Connection lost</p>
<button id="reconnect">Reconnect</button>
<button id="mute" aria-pressed="false">Mute</button>
<section id="transcript" hidden><h2>Transcript</h2><p>…and that is why the join button hides for guests.</p></section></div>
<script src="/fixture/app/browser/live.js"></script>
<script src="/fixture/app/browser/mute.js"></script>`,
  );
