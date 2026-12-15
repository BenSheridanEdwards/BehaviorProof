export function setupWaitTracker(
  assertions: string[],
  outcomes: string[],
  expectations: string[],
  options: { unphrasedOutcomes: string[]; script: boolean },
) {
  const { unphrasedOutcomes, script } = options;

  // Keep a locator wait only until another user action makes it setup.
  // Track occurrences, not phrases: an explicit assertion may repeat it.
  const pendingWaits: {
    assertion: number;
    outcome: number;
    phrase: number;
    described: boolean;
  }[] = [];

  const discard = () => {
    let removed = 0;

    for (const wait of pendingWaits.reverse()) {
      assertions.splice(wait.assertion, 1);
      outcomes.splice(wait.outcome, 1);

      if (wait.described) {
        expectations.splice(wait.phrase, 1);
        removed++;
      } else unphrasedOutcomes.splice(wait.phrase, 1);
    }

    pendingWaits.length = 0;

    return removed;
  };

  function record(matcher: string | undefined) {
    if (!script)
      pendingWaits.push({
        assertion: assertions.length,
        outcome: outcomes.length,
        phrase: matcher ? expectations.length : unphrasedOutcomes.length,
        described: Boolean(matcher),
      });
  }

  return { record, discard };
}
