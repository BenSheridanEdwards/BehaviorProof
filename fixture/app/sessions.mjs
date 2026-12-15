// The sessions list, and joining or being refused from it.
import { layout } from "./layout.mjs";

export const sessionsPage = () =>
  layout(
    "Sessions",
    `<h1>Sessions</h1>
<ul role="list" aria-label="Sessions" id="sessions" style="list-style:none;padding:0">
  <li class="card"><strong>Product review</strong> <span class="muted">· live</span><div><button data-join="live">Join</button></div></li>
  <li class="card"><strong>Design critique</strong> <span class="muted">· expired</span><div><button data-join="expired">Join</button></div></li>
</ul>
<div id="result" hidden></div>
<script src="/fixture/app/browser/sessions.js"></script>`,
  );
