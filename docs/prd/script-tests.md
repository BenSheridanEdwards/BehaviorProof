# Script-style E2E capture

- **Decision:** [Script adapter decision](../design/script-tests.md)

## Intent

Repositories with E2E scripts can include them in the behaviour record
without rewriting or executing them. Unknown proof stays visible as unread.

## Behaviours

- **Script capture is off by default and validates its path patterns.**
  - Proved by [script capture is off by default and refuses invalid script patterns](../../test/script-tests.test.ts)
  - Proved by [matches repository path globs with literal punctuation and segment boundaries](../../test/script-tests.test.ts)

- **A script has one path-based identity and an honest title.**
  - Proved by [reads a script title from the first comment sentence and keeps its ID across a title edit](../../test/script-tests.test.ts)
  - Proved by [uses an honest file-name title and reads the first comment after imports](../../test/script-tests.test.ts)

- **Scripts expose page actions, assertions and called named checks without adding data outcomes to Playwright facts.**
  - Proved by [reads playwright-core page actions and node:assert locator outcomes](../../test/script-tests.test.ts)
  - Proved by [reads data assertion messages and literal source phrases only in scripts](../../test/script-tests.test.ts)
  - Proved by [reads local named checks and called helpers but leaves unused functions unread](../../test/script-tests.test.ts)
  - Proved by [boolean check reporters expose named outcomes without an invented checkbox action](../../test/script-tests.test.ts)

- **A companion entry contributes to the same test and names its step provenance.**
  - Proved by [follows existing companion entries one hop and records the step's file](../../test/script-tests.test.ts)

- **The record shows changed outcomes and unread scripts, while ignore prefixes govern both refs.**
  - Proved by [a script PR records changed outcomes, additions, removals and unread entries from Git](../../test/script-tests.test.ts)
  - Proved by [names scripts with nothing readable and syntax errors instead of inventing a test](../../test/script-tests.test.ts)
  - Proved by [large scripts retain bounded steps and outcomes with a digest of every item](../../test/script-tests.test.ts)

- **Direct failure guards expose the required condition, without asserting that an error message passed.**
  - Proved by [direct failure guards read their required condition instead of claiming their error message passed](../../test/script-tests.test.ts)

- **Header titles skip declaration comments and mechanism sentences.**
  - Proved by [titles ignore declaration comments, instructions and directives and join header lines](../../test/script-tests.test.ts)

- **Named booleans prove their named outcomes; condition-first failure messages never claim success.**
  - Proved by [boolean check names are outcomes and condition-first messages never claim success](../../test/script-tests.test.ts)

- **Local proof follows calls and callback references through nested functions with a cycle guard.**
  - Proved by [local function reach follows arguments, callback references, nested arrows and cycles](../../test/script-tests.test.ts)
  - Proved by [local function names respect nested bindings and parameter shadowing](../../test/script-tests.test.ts)

- **Script statements prefer short human outcomes while complete captured facts remain available.**
  - Proved by [script wording prefers human outcomes and keeps complete facts outside the short statement](../../test/script-tests.test.ts)
  - Proved by [changed script records show bounded deltas and full folded facts even past line eighty](../../test/script-tests.test.ts)

- **Named condition, value and method changes break the contract visibly.**
  - Proved by [a named check retains its condition and a changed condition breaks its contract](../../test/script-tests.test.ts)
  - Proved by [a named assertion retains its values and assertion method in the record](../../test/script-tests.test.ts)

- **Support edits change an unchanged script only when its compared facts differ. Other imported modules remain production code.**
  - Proved by [an unchanged script reports a companion or imported helper change and deletion](../../test/script-tests.test.ts)
  - Proved by [helper source changes list no script when its captured facts stay the same](../../test/script-tests.test.ts)

- **Only enforced product assertions pin a script behaviour.**
  - Proved by [preconditions literal checks and logging checks never pin a behaviour](../../test/script-tests.test.ts)
  - Proved by [failure guards and exported roots stay captured without claiming proof](../../test/script-tests.test.ts)
  - Proved by [only launcher arguments within script scope or the same directory supply companions](../../test/script-tests.test.ts)

- **Script reading respects bindings, adapter precedence, path scope and size limits.**
  - Proved by [nested destructured catch and loop bindings hide outer assertions](../../test/script-tests.test.ts)
  - Proved by [large messages comments and undeclared calls have bounded capture cost](../../test/script-tests.test.ts)
  - Proved by [a deep local function chain becomes an unread entry instead of crashing capture](../../test/script-tests.test.ts)
  - Proved by [configured Playwright imports take precedence over script globs](../../test/script-tests.test.ts)
  - Proved by [dropping script scope names every file that left the record even when gutted or deleted](../../test/script-tests.test.ts)
  - Proved by [folded script details share the source budget and remain whole across pages](../../test/script-tests.test.ts)
  - Proved by [outcome changes beyond the item cap name the limit and file diff without digest outcomes](../../test/script-tests.test.ts)

- **Production edits cannot flood the record with scripts whose facts did not change.**
  - Proved by [an outside production edit lists no scripts and still follows the production path](../../test/script-tests.test.ts)
  - Proved by [an outside module supplying an outcome remains support and losing its assert changes the script](../../test/script-tests.test.ts)
  - Proved by [a shared script helper changes only users whose compared facts differ](../../test/script-tests.test.ts)

- **A script test the PR adds or changes links the changed app code it imports. A path it only names stays unlinked.**
  - Proved by [an edited script test that now imports changed app code names that test where the code changed](../../test/script-tests.test.ts)
  - Proved by [an added and an unchanged script test that both import changed app code are named together, each with its state](../../test/script-tests.test.ts)
  - Proved by [an added script test that only names an app file in a command leaves the file unlinked](../../test/script-tests.test.ts)
  - Proved by [a capture from a build without imported modules keeps the setup sentence for an added script test](../../test/script-tests.test.ts)

- **Only comment and whitespace edits remain tidied. Unread code edits need a look and include a bounded diff from the exact refs.**
  - Proved by [comment and whitespace only script edits remain tidied](../../test/script-tests.test.ts)
  - Proved by [script code diffs fold at forty lines and retain the late hunk](../../test/script-tests.test.ts)
  - Proved by [changed script records show bounded deltas and full folded facts even past line eighty](../../test/script-tests.test.ts)

- **Local throw and boolean reporters use any function name. Source comparison removes formatting noise while retaining required grouping.**
  - Proved by [local throw and assertion wrappers use any name and condition-first messages describe the condition](../../test/script-tests.test.ts)
  - Proved by [unnamed script checks normalise quotes and parentheses without losing required grouping](../../test/script-tests.test.ts)

- **Import lookup preserves the Playwright path and refuses a cut script module listing. Invalid globs fail capture. Empty script suites use neutral wording.**
  - Proved by [Playwright import resolution avoids a full tree listing when scripts are off](../../test/script-tests.test.ts)
  - Proved by [script module listings stop at the byte cap without throwing or claiming complete proof](../../test/script-tests.test.ts)
  - Proved by [capture refuses invalid script globs and returns a failing CLI status](../../test/script-tests.test.ts)
  - Proved by [an empty configured script suite uses adapter-neutral wording](../../test/script-tests.test.ts)
