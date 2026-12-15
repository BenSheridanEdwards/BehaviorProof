// behaviorproof-kit
export const AGENT_SKILLS = [
  {
    name: "behaviorproof-read-record",
    content:
      "---\nname: behaviorproof-read-record\ndescription: Use when reading a BehaviorProof record on a pull request.\n---\n<!-- behaviorproof-kit -->\n\n# Read a record\n\nThe record answers whether the pull request changed what the product does\nand whether the tests and code still agree.\n\n## Read in order\n\nEach section appears only when it has something to show.\nThe headings use N for the entry count:\n\n1. ### ✅ New behaviours proven by E2E — N\n2. ### ⭕ New behaviours not pinned — N\n3. ### ⚠️ Behaviour intent changes — N\n   The sign is 🔁 instead when the description was read and every entry under it is declared and its own test proves the change.\n4. ### 🛠️ Code changed under these behaviours — N\n   The count is absent when this section lists only files without accepted reach links.\n5. ### ❌ Behaviours no longer pinned — N\n6. **Test helpers changed — N**\n7. **Links between app code and behaviours changed**\n8. ### 📋 Behaviours stated but not proven — N\n   **Behaviours proven but not stated — N** follows beneath it, or appears\n   as ### 📋 Behaviours proven but not stated — N on its own.\n\n## Read the evidence\n\n“Not proven yet” means waiting for results. It never means passed.\n“Proof is read from the test code”, under the opening line, means the proof comes from reading a test that BehaviorProof did not run. It never means the test passed: a failing test run still needs fixing.\nAn assessment line is advice, never proof.\nRead the test evidence before drawing a conclusion from an assessment.\n",
  },
  {
    name: "behaviorproof-write-spec-entry",
    content:
      "---\nname: behaviorproof-write-spec-entry\ndescription: Use when adding or editing a BehaviorProof spec entry.\n---\n<!-- behaviorproof-kit -->\n\n# Write a spec entry\n\nSpec files live under `.behaviorproof/specs/` and end in `.md`.\nA `# Title` names the feature.\n\n## Write the behaviour\n\nPut entries in list items under `## Behaviours`.\nUse this shape:\n\n```markdown\n# Sign in\n\n## Behaviours\n\n- `sign-in`: Given a guest, when they sign in, then they see their account.\n```\n\nA key uses letters, digits, `.`, `_` and `-`.\nIt starts with a letter or digit.\nAn indented bullet is a note, not an entry.\n\n## Check the shared key\n\nAn entry with the same key as a catalogue entry or a scenario is the same behaviour.\nKeep that key when the wording changes.\nRun `behaviorproof compare` to see what is stated but not proven.\n",
  },
  {
    name: "behaviorproof-accept-catalogue",
    content:
      "---\nname: behaviorproof-accept-catalogue\ndescription: Use when reviewing and accepting a BehaviorProof catalogue.\n---\n<!-- behaviorproof-kit -->\n\n# Accept a catalogue\n\nProposed wording is not trusted until a human or agent accepts it.\nRead the proposed behaviours and the tests that prove them.\n\n## First setup\n\nSetup writes the first `.behaviorproof/catalogue.json`.\nReview that file and commit it to accept it.\n\n## Accept a report proposal\n\nUse the report directory from the run you reviewed:\n\n```sh\nbehaviorproof accept --report <dir>\n```\n\nThe command copies the report's proposed catalogue into the repository.\nReview the resulting diff before committing it.\nCommitting the catalogue accepts it.\n\n## Review the pull request\n\nNobody approves their own pull request.\nAcceptance of wording does not turn an assessment into proof.\n",
  },
  {
    name: "behaviorproof-declare-behaviour-change",
    content:
      "---\nname: behaviorproof-declare-behaviour-change\ndescription: Use when declaring user-visible behaviour changes in a pull request body.\n---\n<!-- behaviorproof-kit -->\n\n# Declare a behaviour change\n\nPut declarations under `## Behaviour changes` in the pull request body.\nState each user-visible change as Given/When/Then.\n\n## Describe the outcome\n\nName the starting situation, the action and the outcome a user can observe.\nUse one declaration for each change.\n\n```markdown\n## Behaviour changes\n\n- Given a guest, when they sign in, then they see their account.\n```\n\n## No behaviour change\n\nWrite `None` when there is no user-visible behaviour change.\nA scope or reason may follow it, for example `None. Docs only.`\n\nA change the pull request does not declare can be flagged.\nRead `.agents/examples/pr-body.md` for the host's own example.\n",
  },
];
