// The new session form.
import { layout } from "./layout.mjs";

export const newSessionPage = () =>
  layout(
    "New session",
    `<h1>New session</h1>
<form class="card" id="create">
  <label for="name">Session name</label><input id="name" name="name" required>
  <div style="margin-top:12px"><button type="submit">Create</button></div>
  <p class="banner ok" id="created" hidden>Session created</p>
</form>
<script src="/fixture/app/browser/new-session.js"></script>`,
  );
