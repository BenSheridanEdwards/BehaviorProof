// The guest view of a session: no join button, a sign-in prompt.
import { layout } from "./layout.mjs";

export const guestPage = () =>
  layout(
    "Guest",
    `<h1>Product review</h1>
<div class="card"><p>You are viewing as a guest.</p>
<button hidden>Join</button>
<p class="banner">Sign in to join</p></div>`,
  );
