// The error page for any path that is not a page, such as a malformed
// session link.
import { layout } from "./layout.mjs";

export const notFoundPage = () =>
  layout(
    "Error",
    `<h1>Error</h1><div class="card"><p>That session link is not valid.</p><a href="/sessions">Back to sessions</a></div>`,
  );
