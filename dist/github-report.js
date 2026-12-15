import { isOneLineRecord } from "./markdown.js";
import { needALook, needALookSegment } from "./report.js";
// The two descriptions that say nothing changed. With a need-a-look count
// they would contradict the record, so they give way to the count.
const SAYS_NOTHING_CHANGED = new Set([
    "Advisory: no behaviour changes found",
    "No behaviour changes require review",
]);
// True when production code changed and every changed file holds only
// comment or whitespace edits.
function onlyComments(code) {
    const comments = new Set(code?.commentOnly ?? []);
    return (!!code?.changes.length &&
        code.changes.every(({ path }) => comments.has(path)));
}
function reviewDescriptions(report) {
    if (report.literalFindings?.length)
        return {
            advisory: "Advisory: tests check text removed from code",
            blocking: "Tests check text removed from code. Sign-off needed in the PR report",
        };
    return report.testChanges.length > 0
        ? {
            advisory: "Advisory: behaviour changes found",
            blocking: "Behaviour changes need sign-off in the PR report",
        }
        : report.unparsed?.some((entry) => entry.changed)
            ? {
                advisory: "Advisory: an unread test file changed; see the record",
                blocking: "An unread test file changed. Sign-off needed in the PR report",
            }
            : onlyComments(report.code)
                ? {
                    advisory: "Advisory: only comments or whitespace changed in code; no E2E proof changed",
                    blocking: "Only comments or whitespace changed in code; no E2E proof changed. Sign-off needed in the PR report",
                }
                : report.code?.changes.length
                    ? {
                        advisory: "Advisory: code changed; no E2E proof changed",
                        blocking: "Code changed; no E2E proof changed. Sign-off needed in the PR report",
                    }
                    : {
                        advisory: "Advisory: no E2E proof changed; see the record",
                        blocking: "No E2E proof changed. Sign-off needed in the PR report",
                    };
}
/**
 * The BehaviorProof commit status description (.agents/ARCHITECTURE.md,
 * "The commit status"). It restates the verdict the gate already decided and
 * never changes it. When the summary line counts anything that needs a look,
 * the description ends with the same segment, so a reader of the status is
 * never told nothing changed while the record lists entries to look at. A
 * description that would say nothing changed drops that phrase instead and
 * keeps only the mode and the count ("Advisory: 8 need a look"). An approval
 * keeps its own words: a re-run restates the approval the gate accepted, so the
 * next run accepts it again. In blocking mode a report waiting for test results
 * says so, after a hard failure
 * and before any approval, which it ignores: nobody can sign off a record
 * whose results have not been read.
 */
export function commitStatusDescription(report, options) {
    const waiting = report.waiting === true && !report.hardFailure;
    const blockingApproved = options.enforcement === "blocking" &&
        options.approved &&
        !report.hardFailure &&
        !waiting;
    const reviewDescription = reviewDescriptions(report);
    const base = options.enforcement === "advisory"
        ? report.hardFailure
            ? "Advisory: behaviour findings need attention"
            : report.reviewRequired
                ? reviewDescription.advisory
                : "Advisory: no behaviour changes found"
        : report.hardFailure
            ? "Behaviour coverage is incomplete and cannot be approved"
            : waiting
                ? "Waiting for test results for this commit"
                : blockingApproved
                    ? options.approval || "Behaviour changes approved"
                    : options.green
                        ? "No behaviour changes require review"
                        : reviewDescription.blocking;
    const look = needALookSegment(needALook(report));
    if (!look || blockingApproved)
        return base;
    if (SAYS_NOTHING_CHANGED.has(base))
        return `${options.enforcement === "advisory" ? "Advisory" : "Blocking"}: ${look}`;
    return `${base} · ${look}`;
}
const REPORT_MARKER = "<!-- behaviorproof-report -->";
const HARD_FAILURE_MARKER = "<!-- behaviorproof-hard-failure -->";
const WAITING_MARKER = "<!-- behaviorproof-waiting -->";
const SHA_MARKER = /^<!-- behaviorproof-sha:([0-9a-f]{40}) -->$/i;
const DIGEST_MARKER = /^<!-- behaviorproof-digest:([0-9a-f]{12}) -->$/i;
function controls(markdown) {
    let hardFailure = false;
    let waiting = false;
    let sha;
    let digest;
    const content = markdown
        .replace(/\r\n/g, "\n")
        .split("\n")
        .filter((line) => {
        if (line === REPORT_MARKER)
            return false;
        if (line === HARD_FAILURE_MARKER) {
            hardFailure = true;
            return false;
        }
        if (line === WAITING_MARKER) {
            waiting = true;
            return false;
        }
        const shaMatch = line.match(SHA_MARKER);
        if (shaMatch) {
            sha = shaMatch[1];
            return false;
        }
        const digestMatch = line.match(DIGEST_MARKER);
        if (digestMatch) {
            digest = digestMatch[1];
            return false;
        }
        return true;
    })
        .join("\n")
        .replace(/^\n+|\n+$/g, "");
    return {
        content,
        hardFailure,
        waiting,
        ...(sha ? { sha } : {}),
        ...(digest ? { digest } : {}),
    };
}
// A fence or fold line in Markdown is indented at most three spaces; four
// make it indented code, which opens nothing. The report's own fences and
// folds sit two spaces in. The info string may hold any character, U+2028
// included, which "." would not match.
const FENCE_LINE = /^( {0,3})(`{3,}|~{3,})([\s\S]*)$/;
// A backtick fence's info string cannot hold a backtick, so "```a```" is
// inline code, not a fence.
function opensFence(fence) {
    return !!fence && (fence[2][0] === "~" || !fence[3].includes("`"));
}
function nextFrames(line, frames) {
    const top = frames.at(-1);
    const fence = FENCE_LINE.exec(line);
    if (top?.fence) {
        return fence &&
            fence[2][0] === top.fence[0] &&
            fence[2].length >= top.fence.length &&
            /^[ \t]*$/.test(fence[3])
            ? frames.slice(0, -1)
            : frames;
    }
    if (opensFence(fence))
        return [
            ...frames,
            { open: line, close: `${fence[1]}${fence[2]}`, fence: fence[2] },
        ];
    return nextDetails(line, frames);
}
function foldTags(line) {
    const open = [];
    let closes = 0;
    for (const tag of line.matchAll(/<details(?:>|\s)|<\/details>/g))
        if (tag[0][1] !== "/")
            open.push(tag.index);
        else if (open.length)
            open.pop();
        else
            closes++;
    return { open, closes };
}
function nextDetails(line, frames) {
    const top = frames.at(-1);
    const tags = foldTags(line);
    const indent = /^\s*/.exec(line)[0];
    // A fold line closes what it closes, then opens what it leaves open:
    // "</details><details>" moves to a sibling. Each fold left open reopens
    // with its own part of the line, so a fold finished earlier on the line
    // is not repeated.
    if (/^ {0,3}<\/?details(?:>|\s)/.test(line))
        return [
            ...closeFolds(frames, tags.closes),
            ...tags.open.map((at, i) => ({
                open: indent + line.slice(at, tags.open[i + 1]),
                close: `${indent}</details>`,
            })),
        ];
    if (top && /^ {0,3}<summary>/.test(line) && !top.open.includes("<summary>"))
        return [...frames.slice(0, -1), { ...top, open: `${top.open}\n${line}` }];
    return frames;
}
// Without spreading the pages into Math.max, which has an argument limit.
function longest(pages) {
    return pages.reduce((most, page) => Math.max(most, page.length), 0);
}
// Closes up to `count` folds from the top, stopping at a fence or the bottom.
function closeFolds(frames, count) {
    let open = frames;
    for (let i = 0; i < count && open.at(-1)?.close.trim() === "</details>"; i++)
        open = open.slice(0, -1);
    return open;
}
function frameText(frames, closing = false) {
    return (closing
        ? [...frames].reverse().map(({ close }) => close)
        : frames.map(({ open }) => open)).join("\n\n");
}
function closingFrames(frames) {
    if (!frames.length)
        return "";
    return (frames.at(-1)?.fence ? "\n" : "\n\n") + frameText(frames, true);
}
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// The longest start of `line` that fits `size` and ends on a grapheme
// boundary, so a cut never splits a visible character such as 👍🏽. A single
// grapheme wider than `size` (a letter with thousands of combining marks) is
// cut between code points instead, so a page still fits.
function graphemeCut(line, size) {
    if (line.length <= size)
        return line.length;
    let cut = 0;
    for (const { index, segment } of graphemes.segment(line)) {
        const end = index + segment.length;
        if (end > size)
            return cut || codePointCut(line, size);
        cut = end;
    }
    return cut;
}
// The longest start of `line` that fits `size` and never splits a surrogate
// pair.
function codePointCut(line, size) {
    const low = line.charCodeAt(size);
    return low >= 0xdc00 && low <= 0xdfff && size > 1 ? size - 1 : size;
}
// The grapheme boundaries inside `line` after `start` and before `end`, last
// first.
function boundariesBefore(line, start, end) {
    const found = [];
    for (const { index } of graphemes.segment(line.slice(start, end)))
        if (index > 0)
            found.push(start + index);
    return found.reverse();
}
// Inside a fence, a cut never starts the next piece with a run that would
// close the fence once reopened (a literal `~~~` in the source, say). The
// cut moves back, grapheme by grapheme, to the nearest place where the next
// piece cannot close it. With no such place (a run of over 500 tildes, say)
// it returns undefined, and the report keeps main's pages.
function keepFenceOpen(line, start, end, { indent, limit, fence }) {
    if (!fence || end >= line.length)
        return end;
    const room = Math.max(limit - indent.length, 1);
    const closes = (at) => {
        // Only a piece that starts with spaces and a fence character can close.
        if (!/^\s*[`~]/.test(line.slice(at, at + 8)))
            return false;
        const rest = line.slice(at);
        return !nextFrames(indent + rest.slice(0, graphemeCut(rest, room)), [fence])
            .length;
    };
    if (!closes(end))
        return end;
    return boundariesBefore(line, start, end)
        .slice(0, 512)
        .find((at) => !closes(at));
}
// One piece of a long line. Outside a fence, a piece of a line that is not
// itself a fence or fold line, and that would open a fence once cut (`~~~` in
// prose, or "```a…```" losing its closing backticks), is escaped so it
// renders as text. The test is on the piece itself, so a piece that keeps
// both ends of "```a```" stays inline code.
function cutPiece(line, start, context) {
    const prefix = start ? context.indent : "";
    const room = Math.max(context.limit - prefix.length, 1);
    let end = start + graphemeCut(line.slice(start), room);
    let escape = !context.fence &&
        context.plain &&
        opensFence(FENCE_LINE.exec(line.slice(start, end)));
    // Making room for the backslash can shorten the piece until it no longer
    // opens a fence (a third tilde carrying many accents), so test again.
    if (escape) {
        end = start + graphemeCut(line.slice(start), Math.max(room - 1, 1));
        escape = opensFence(FENCE_LINE.exec(line.slice(start, end)));
    }
    const kept = keepFenceOpen(line, start, end, context);
    end = kept ?? end;
    const piece = line.slice(start, end);
    // A piece that is itself a closing run (150 tildes cut from "~~~…x")
    // would end the reopened fence too.
    const closing = !!context.fence && !nextFrames(prefix + piece, [context.fence]).length;
    return {
        text: prefix + (escape ? piece.replace(/^( *)/, "$1\\") : piece),
        end,
        closesFence: kept === undefined || closing,
    };
}
function appendUnit(page, unit) {
    page.text = `${page.text}\n\n${unit.text}`;
    page.lines.push("");
    for (const line of unit.lines)
        page.lines.push(line);
}
function splitBlock(block, limit, cuts, open) {
    if (block.length <= limit)
        return [{ text: block, lines: block.split("\n") }];
    const chunks = [];
    let text = "";
    let lines = [];
    // The fences and folds still open from earlier blocks.
    let frames = open;
    const flush = () => {
        if (text)
            chunks.push({ text, lines });
        text = "";
        lines = [];
    };
    for (const line of block.split("\n")) {
        const fence = frames.at(-1)?.fence ? frames.at(-1) : undefined;
        const before = frames;
        frames = nextFrames(line, frames);
        if (line.length > limit) {
            if (frames !== before)
                cuts.frame = true;
            flush();
            const indent = fence ? /^\s*/.exec(fence.open)[0] : "";
            const context = cuts.main
                ? { indent: "", limit, plain: false, fence: undefined }
                : { indent, limit, plain: frames === before, fence };
            for (let start = 0; start < line.length;) {
                const { text: piece, end, closesFence, } = cutPiece(line, start, context);
                if (closesFence)
                    cuts.frame = true;
                chunks.push({ text: piece, lines: end < line.length ? [] : [line] });
                start = end;
            }
            continue;
        }
        // Main's join: an empty piece before a line is dropped.
        const candidate = text ? `${text}\n${line}` : line;
        if (candidate.length > limit) {
            flush();
            text = line;
            lines = [line];
        }
        else {
            text = candidate;
            lines.push(line);
        }
    }
    flush();
    return chunks;
}
// Blank lines inside a folded block must not turn it into separate pages.
function contentBlocks(content) {
    const blocks = [];
    let current = "";
    let depth = 0;
    let fence = "";
    for (const block of content.split("\n\n")) {
        current = current ? `${current}\n\n${block}` : block;
        for (const line of block.split("\n")) {
            const delimiter = line.match(/^[ \t]*(`{3,})([^`]*)$/);
            if (fence) {
                if (delimiter?.[1]?.startsWith(fence) && !delimiter[2]?.trim())
                    fence = "";
            }
            else if (delimiter) {
                fence = delimiter[1];
            }
            else if (/^[ \t]*<details(?:>|[ \t])/.test(line) &&
                !/<\/details>[ \t]*$/.test(line)) {
                depth++;
            }
            else if (/^[ \t]*<\/details>/.test(line)) {
                depth--;
            }
        }
        if (depth === 0 && !fence) {
            blocks.push(current);
            current = "";
        }
    }
    if (current)
        blocks.push(current);
    return blocks;
}
function contentPages(content, limit, cuts) {
    let frames = [];
    const units = contentBlocks(content).flatMap((block) => {
        const pieces = splitBlock(block, limit, cuts, frames);
        frames = block
            .split("\n")
            .reduce((active, line) => nextFrames(line, active), frames);
        return pieces;
    });
    const pages = [];
    let current;
    // The page grows in place: copying it for every paragraph would make a
    // report of many short paragraphs quadratic.
    for (const unit of units) {
        if (!current?.text)
            current = { text: unit.text, lines: [...unit.lines] };
        else if (current.text.length + 2 + unit.text.length > limit) {
            pages.push(current);
            current = { text: unit.text, lines: [...unit.lines] };
        }
        else
            appendUnit(current, unit);
    }
    if (current?.text || pages.length === 0)
        pages.push(current ?? { text: "", lines: [] });
    return pages;
}
// Pages break where main breaks them. A break inside a code fence or a
// fold closes it at the end of one page and reopens it on the next, so
// every page is balanced Markdown on its own. The fences and folds come from
// the original lines, never from where a cut fell.
function balancePages(pages) {
    let frames = [];
    return pages.map((page) => {
        const reopen = frames.length
            ? frameText(frames) + (frames.at(-1)?.fence ? "\n" : "\n\n")
            : "";
        const after = page.lines.reduce((active, line) => nextFrames(line, active), frames);
        frames = after;
        return reopen + page.text + closingFrames(after);
    });
}
function pageControls(parsed, page) {
    return [
        REPORT_MARKER,
        `<!-- behaviorproof-report-page:${page} -->`,
        ...(parsed.hardFailure ? [HARD_FAILURE_MARKER] : []),
        ...(parsed.waiting ? [WAITING_MARKER] : []),
        ...(parsed.sha ? [`<!-- behaviorproof-sha:${parsed.sha} -->`] : []),
        ...(parsed.digest
            ? [`<!-- behaviorproof-digest:${parsed.digest} -->`]
            : []),
    ].join("\n");
}
export function paginateReport(markdown, limit = 60_000) {
    if (limit < 400)
        throw new Error("BehaviorProof comment limit must be at least 400 bytes.");
    const parsed = controls(markdown);
    const render = (content) => content.map((page, index) => {
        const controls = pageControls(parsed, index + 1);
        // The one-line record's visible body is that line alone, so it carries
        // no page banner (.agents/ARCHITECTURE.md, "The one-line record").
        if (content.length === 1 && isOneLineRecord(page))
            return `${controls}\n${page}`;
        return `${controls}\n> BehaviorProof report · Page ${index + 1} of ${content.length}\n\n${page}`;
    });
    // Main's pages: breaks with main's reserve and nothing reopened. Only when
    // the controls and banner outgrow that reserve is more reserved.
    const unbalanced = () => {
        for (let reserve = 250;;) {
            const pages = render(contentPages(parsed.content, Math.max(limit - reserve, 1), {
                frame: false,
                main: true,
            }).map(({ text }) => text));
            const over = longest(pages) - limit;
            if (over <= 0 || limit - reserve <= 1)
                return pages;
            reserve += over;
        }
    };
    // Start from main's 250-character reserve. Only when a page would exceed
    // the limit, reserve that much more and paginate again.
    for (let reserve = 250;;) {
        const cuts = { frame: false };
        const pages = render(balancePages(contentPages(parsed.content, limit - reserve, cuts)));
        // A cut through a fence or fold line, or a cut inside a fence that would
        // close it, cannot be balanced: the reopened line would repeat half a tag
        // or the fence would end early. Main's pages, unbalanced, fit the limit.
        if (cuts.frame)
            return unbalanced();
        const over = longest(pages) - limit;
        if (over <= 0)
            return pages;
        reserve += over;
        // A limit too small for the reopened context keeps main's pages,
        // unbalanced, rather than shrinking pages without end.
        if (limit - reserve < 1)
            return unbalanced();
    }
}
