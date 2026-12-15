// The caution: the red box at the top of the record that names each problem
// once (.agents/ARCHITECTURE.md, "The caution"). Each reason sits under a
// heading that says what was found, read from the detail policy gave it when
// it created the reason. A report saved before those details renders as it
// always did, under one heading.
import { isAcceptanceReason } from "./catalogue-reasons.js";
import { DECLARATION_MATCH_PERCENT } from "./deterministic-reviewer.js";
import { count } from "./english.js";
import { literalFindingText } from "./literal-findings.js";
import { cautionLine, markdownText } from "./markdown.js";
import { tableSafeCode } from "./report-removed.js";
import { namedReason, visibleReason } from "./report-wording.js";
import { UNDECLARED_UNREAD_FILE } from "./unread-evidence.js";
const SHOWN = 10;
// In reading order: what could not be read leads, as capture's reasons do.
const SECTIONS = [
    "incomplete",
    "disagreement",
    "unproven",
    "lost",
    "other",
];
const HEADINGS = {
    incomplete: () => "This record is incomplete:",
    disagreement: () => "BehaviorProof couldn't match these changes to the PR description:",
    unproven: (total) => total === 1
        ? "BehaviorProof found no E2E test that proves this declared behaviour:"
        : `BehaviorProof found no E2E test that proves these ${total} declared behaviours:`,
    lost: (total) => total === 1
        ? "BehaviorProof couldn't verify this catalogue entry's E2E proof:"
        : `BehaviorProof couldn't verify the E2E proof of these ${total} catalogue entries:`,
    other: () => "This record needs attention:",
};
const noGroups = () => ({
    test: [],
    support: [],
    unread: [],
});
const sectionOf = (detail) => detail ? (detail.qualification ?? detail.kind) : "other";
const notDeclared = (total, noun, names, clause = "") => `> - **${count(total, noun)} not declared in the PR description${clause}:** ${names
    .slice(0, 8)
    .join(", ")}${total > 8 ? `, …and ${total - 8} more` : ""}.`;
const MATCH_HINT = `> - A declaration may not have matched the undeclared changed test or tests listed above. Without a matching catalogue entry, at least ${DECLARATION_MATCH_PERCENT}% of its distinct key words must appear in the test's suite name, title, steps and outcomes. Reuse the test's title words, or commit a catalogue entry with the same wording.`;
// The count lines for undeclared changes: changed tests, then test helpers,
// then unread test files. `noChange` says the PR declared no behaviour changes.
function countLines(groups, noChange) {
    const { test, support, unread } = groups;
    return [
        ...(test.length
            ? [
                notDeclared(test.length, "changed test", test.map((title) => `"${markdownText(title, 120)}"`), noChange ? ", which says no behaviour changes" : ""),
            ]
            : []),
        ...(support.length
            ? [
                notDeclared(support.length, "test helper", support.map((path) => `\`${tableSafeCode(path)}\``)),
            ]
            : []),
        ...(unread.length
            ? [
                notDeclared(unread.length, "unread test file", unread.map((path) => `\`${tableSafeCode(path)}\``)),
            ]
            : []),
    ];
}
// A line of its own inside the same bullet.
const nextLine = (text) => `\n> ${cautionLine(text).slice(4)}`;
// The sentence naming the matching test, and then the PR's own words, each
// start a line of their own.
function reasonLine(reason, quoteAt, matchAt) {
    const end = quoteAt ?? reason.length;
    const lead = matchAt === undefined
        ? cautionLine(visibleReason(reason.slice(0, end)))
        : cautionLine(visibleReason(reason.slice(0, matchAt).trimEnd())) +
            nextLine(visibleReason(reason.slice(matchAt, end)));
    return quoteAt === undefined
        ? lead
        : lead + nextLine(reason.slice(quoteAt + 1));
}
// Each undeclared change is counted in its own section's line, so one unread
// file never moves a readable change under "This record is incomplete".
function sectionedCaution(report, items) {
    const groups = new Map(SECTIONS.map((section) => [section, noGroups()]));
    const listed = items.filter(({ detail }) => {
        if (!detail?.group)
            return true;
        groups.get(sectionOf(detail))[detail.group.of].push(detail.group.label);
        return false;
    });
    const shown = listed.slice(0, SHOWN);
    const hint = listed.some(({ detail }) => detail?.noProof);
    const hinted = SECTIONS.find((section) => groups.get(section).test.length);
    const blocks = SECTIONS.flatMap((section) => {
        const own = listed.filter(({ detail }) => sectionOf(detail) === section);
        const hidden = own.filter((item) => !shown.includes(item)).length;
        const lines = [
            ...countLines(groups.get(section), report.noBehaviourChangeDeclared === true),
            ...(hint && section === hinted ? [MATCH_HINT] : []),
            ...own.flatMap((item) => shown.includes(item)
                ? [
                    reasonLine(namedReason(item.reason, report), item.detail?.quoteAt, item.detail?.matchAt),
                ]
                : []),
            ...(hidden ? [`> - …and ${hidden} more in \`report.json\`.`] : []),
        ];
        return lines.length
            ? [[`> **${HEADINGS[section](own.length)}**`, ...lines].join("\n")]
            : [];
    });
    return blocks.length ? `\n> [!CAUTION]\n${blocks.join("\n>\n")}\n` : "";
}
const UNPROVEN_REASON = /^Declared behaviour “.+” has no E2E proof(?: BehaviorProof could read)? — /;
const UNDECLARED_REASON = /^Changed E2E test "(.+)" \((.+)\) has no explicit matching intent in the PR description\.$/;
// A report saved before caution details: one heading, and the undeclared
// changes told apart by their wording, as the record always read them.
function savedCaution(report, reasons) {
    const supportFiles = new Set(report.changeRecords.flatMap((record) => record.kind === "support" ? [`${record.title}\0${record.path}`] : []));
    const groups = noGroups();
    const other = [];
    for (const reason of reasons) {
        const match = UNDECLARED_REASON.exec(reason);
        const unread = UNDECLARED_UNREAD_FILE.exec(reason);
        if (unread)
            groups.unread.push(unread[1]);
        else if (!match)
            other.push(reason);
        else if (supportFiles.has(`${match[1]}\0${match[2]}`))
            groups.support.push(match[2]);
        else
            groups.test.push(match[1]);
    }
    const lines = countLines(groups, report.noBehaviourChangeDeclared === true);
    if (groups.test.length &&
        other.some((reason) => UNPROVEN_REASON.test(reason)))
        lines.push(MATCH_HINT);
    lines.push(...other.slice(0, SHOWN).map((reason) => {
        const quote = UNPROVEN_REASON.test(reason)
            ? reason.indexOf(" The PR says: ")
            : -1;
        return reasonLine(namedReason(reason, report), quote < 0 ? undefined : quote);
    }));
    if (other.length > SHOWN)
        lines.push(`> - …and ${other.length - SHOWN} more in \`report.json\`.`);
    return `\n> [!CAUTION]\n> **This record is incomplete or inconsistent:**\n${lines.join("\n")}\n`;
}
function renderCaution(report) {
    const details = report.cautionDetails;
    const items = report.hardFailureReasons.flatMap((reason, index) => isAcceptanceReason(reason) ? [] : [{ reason, detail: details?.[index] }]);
    if (!items.length)
        return "";
    return details
        ? sectionedCaution(report, items)
        : savedCaution(report, items.map(({ reason }) => reason));
}
export function reportCaution(report) {
    const hints = (report.literalFindings ?? []).map(literalFindingText);
    return (renderCaution(report) +
        (hints.length
            ? `\n> [!CAUTION]\n> **Code and tests may disagree:**\n${hints.slice(0, SHOWN).map(cautionLine).join("\n")}\n${hints.length > SHOWN ? `> - …and ${hints.length - SHOWN} more in \`report.json\`.\n` : ""}`
            : ""));
}
