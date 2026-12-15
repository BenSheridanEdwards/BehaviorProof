// The sentence for each cap capture applies and each committed file it
// refuses, as .agents/ARCHITECTURE.md writes them ("The capture caps" and
// "What capture can only count after reading"). Policy puts them in the
// record; the suite capture stops with them.
import { MAX_TEST_CHANGES } from "./artifact.js";
import { number } from "./english.js";
// "2 tests have … them", "1 test has … it".
function counted(dropped, noun, plural = `${noun}s`) {
    const one = dropped === 1;
    return {
        subject: `${number(dropped)} ${one ? noun : plural}`,
        have: one ? "has" : "have",
        them: one ? "it" : "them",
        their: one ? "its" : "their",
    };
}
// "1 test file … is larger … (P has N bytes), … it", "2 test files … are
// larger … (the largest, P, has N bytes), … them".
function bytesReason(overCap) {
    const { list, found, cap, dropped, path } = overCap;
    const ref = list.startsWith("base") ? "base" : "head";
    const one = dropped === 1;
    const are = one ? "is" : "are";
    const them = one ? "it" : "them";
    const larger = `larger than capture's read of ${number(cap)} bytes (${one
        ? `${path} has ${number(found)} bytes`
        : `the largest, ${path}, has ${number(found)} bytes`})`;
    const subject = (noun, plural = `${noun}s`) => `${number(dropped)} ${one ? noun : plural}`;
    if (list === "headSpecFiles")
        return `${subject("spec file")} under .behaviorproof/specs/ ${are} ${larger}, so capture did not read ${them} and this record cannot compare ${them} with the tests.`;
    if (list === "baseHelperModules" || list === "headHelperModules")
        return `${subject("module")} that E2E tests at the ${ref} ref import ${are} ${larger}, so capture did not follow ${them} and may misread what those tests do.`;
    if (list === "changedFiles")
        return `${subject("changed source file")} ${are} ${larger}, so capture could not tell whether ${one ? "it is an E2E support file" : "they are E2E support files"}; this record may miss E2E changes.`;
    return `${subject("test file")} at the ${ref} ref ${are} ${larger}, so capture did not read ${them} and this record cannot show ${one ? "its" : "their"} tests.`;
}
function fieldReason(overCap) {
    if (overCap.field === "bytes")
        return bytesReason(overCap);
    const { list, field, found, cap, dropped } = overCap;
    const ref = list.startsWith("base") ? "base" : "head";
    const longer = `longer than ${number(cap)} characters (the longest has ${number(found)})`;
    const more = (what) => `more than ${number(cap)} ${what} (the most is ${number(found)})`;
    if (list === "baseTests" || list === "headTests") {
        const { subject, have, them } = counted(dropped, "test");
        const what = field === "text"
            ? `a step, asserted outcome or assertion name ${longer}`
            : more("nested suites, steps, asserted outcomes or assertion names");
        return `${subject} at the ${ref} ref ${have} ${what}, so capture left ${them} out and this record cannot show ${them}.`;
    }
    if (list === "headSpecs") {
        const { subject, have, them } = counted(dropped, "behaviour");
        const what = field === "text"
            ? `a key, feature, given, when or then ${longer}`
            : more("then clauses");
        return `${subject} stated under .behaviorproof/specs/ ${have} ${what}, so capture left ${them} out and this record cannot compare ${them} with the tests.`;
    }
    const what = field === "path" ? `a path ${longer}` : more("lines");
    if (list === "headSpecFiles") {
        const { subject, have, them } = counted(dropped, "spec file");
        return `${subject} under .behaviorproof/specs/ ${have} ${what}, so capture did not read ${them} and this record cannot compare ${them} with the tests.`;
    }
    if (list === "changedFiles") {
        const { subject, have, them } = counted(dropped, "file this pull request changes", "files this pull request changes");
        return `${subject} ${have} ${what}, so the record leaves ${them} out and may miss changes in ${them}.`;
    }
    const { subject, have, them, their } = counted(dropped, "test file");
    return `${subject} at the ${ref} ref ${have} ${what}, so capture did not read ${them} and this record cannot show ${their} tests.`;
}
export function overCapReason(overCap) {
    if ("field" in overCap)
        return fieldReason(overCap);
    const { list, found, cap } = overCap;
    // Only lists named for a ref use it: "base" or "head".
    const ref = list.slice(0, 4);
    switch (list) {
        case "changedFiles":
            return `This pull request changes ${number(found)} files, more than capture can list, so the record covers only the first ${number(cap)} and may miss changes in the rest. Split the pull request.`;
        case "baseTestFiles":
            return `The base ref has ${number(found)} test files to read, more than capture's cap of ${number(cap)}, so capture read none of them and this record cannot compare against the base's tests. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.`;
        case "headTestFiles":
            return `The head ref has ${number(found)} test files to read, more than capture's cap of ${number(cap)}, so capture read none of them and this record cannot show the head's tests. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.`;
        case "headSpecFiles":
            return `The head ref has ${number(found)} spec files under .behaviorproof/specs/, more than capture's cap of ${number(cap)}, so capture read none of them and this record cannot compare the spec with the tests.`;
        case "baseHelperModules":
        case "headHelperModules":
            return `E2E tests at the ${ref} ref import at least ${number(found)} modules, more than capture's cap of ${number(cap)}, so capture stopped following their helpers and may misread what those tests do.`;
        case "codeChanges":
            return `This pull request changes ${number(found)} production code files, more than the record's cap of ${number(cap)}, so the record lists only the first ${number(cap)} by path and may miss behaviours under the rest. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.`;
        case "githubChanges":
            return `This pull request changes ${number(found)} files under .github/, more than the record's cap of ${number(cap)}, so the record lists only the first ${number(cap)} by path. Split the pull request.`;
        case "specChanges":
            return `This pull request changes ${number(found)} spec files, more than the record's cap of ${number(cap)}, so the record lists only the first ${number(cap)} by path. Split the pull request.`;
        case "testChanges":
            return `This pull request has ${number(found)} E2E test changes, more than the record's cap of ${number(cap)}, so the record checks only the first ${number(cap)} and not the rest. Split the pull request.`;
        case "baseTests":
        case "headTests":
            return `The ${ref} ref has ${number(found)} tests, more than the record's cap of ${number(cap)}, so the record keeps the first ${number(cap)} and cannot show the rest.`;
        case "baseUnparsed":
        case "headUnparsed":
            return `The ${ref} ref has ${number(found)} test entries BehaviorProof can't read, more than the record's cap of ${number(cap)}, so the record lists the first ${number(cap)} and cannot show the rest.`;
        case "headCdcScenarios":
            return `The head ref has ${number(found)} @cdc scenarios, more than the record's cap of ${number(cap)}, so the record lists the first ${number(cap)} and cannot show the rest.`;
        case "baseCatalogue":
        case "headCatalogue":
            return `The committed .behaviorproof/catalogue.json at the ${ref} ref has ${number(found)} entries, more than the record's cap of ${number(cap)}, so the record checks the first ${number(cap)} and not the rest.`;
        case "headSpecs":
            return `The spec under .behaviorproof/specs/ states ${number(found)} behaviours, more than the record's cap of ${number(cap)}, so the record compares the first ${number(cap)} with the tests and not the rest.`;
        case "headUnreadSpecs":
            return `The spec under .behaviorproof/specs/ has ${number(found)} entries capture could not read, more than the record's cap of ${number(cap)}, so the record lists the first ${number(cap)} and cannot show the rest.`;
        case "prBody":
            return `The pull request description has ${number(found)} characters, more than the record's cap of ${number(cap)}, so capture left it out and this record cannot read what it declares. Shorten the description.`;
    }
}
// What a file Git could not read leaves the record unable to do, for one
// file and for several (.agents/ARCHITECTURE.md, "What capture cannot read
// whole").
const UNREAD = {
    catalogue: {
        one: "capture left it out and this record cannot check the accepted behaviours against it",
        many: "",
    },
    config: {
        one: "capture read that ref with the default config and may have read the wrong files",
        many: "",
    },
    test: {
        noun: ["test file", "test files"],
        one: "this record cannot show its tests",
        many: "this record cannot show their tests",
    },
    spec: {
        noun: ["spec file", "spec files"],
        one: "this record cannot compare it with the tests",
        many: "this record cannot compare them with the tests",
    },
    module: {
        noun: ["module", "modules"],
        one: "capture did not follow it and may misread what the tests that import it do",
        many: "capture did not follow them and may misread what the tests that import them do",
    },
    source: {
        noun: ["changed source file", "changed source files"],
        one: "capture could not tell whether it is an E2E support file; this record may miss E2E changes",
        many: "capture could not tell whether they are E2E support files; this record may miss E2E changes",
    },
    change: {
        noun: ["changed file", "changed files"],
        one: "the diff this record carries stops short and may show a rename as a deletion and an addition",
        many: "the diff this record carries stops short and may show a rename as a deletion and an addition",
    },
};
export function refusalReason(refusal) {
    const { ref, file, reason } = refusal;
    if ("path" in refusal) {
        const { noun, one, many } = UNREAD[refusal.file];
        const files = refusal.files ?? 1;
        if (files > 1 && noun)
            return `Capture could not read ${number(files)} ${noun[1]} at the ${ref} ref, the first ${refusal.path} (${reason}), so ${many}.`;
        const named = noun ? `the ${noun[0]} ${refusal.path}` : refusal.path;
        return `Capture could not read ${named} at the ${ref} ref (${reason}), so ${one}.`;
    }
    if (file === "catalogue")
        return `The committed .behaviorproof/catalogue.json at the ${ref} ref is not a valid catalogue (${reason}), so capture left it out and this record cannot check the accepted behaviours against it.`;
    if (file === "config")
        return `The committed .behaviorproof/config.json at the ${ref} ref is not a valid config (${reason}), so capture read that ref with the default config and may have read the wrong files.`;
    return `The reach map in .behaviorproof/config.json at the ${ref} ref is past its caps (${reason}), so capture left it out and this record cannot place changed code under behaviours.`;
}
// The suite capture posts no record, so it names its ref instead
// (.agents/ARCHITECTURE.md, "What capture can only count after reading").
export function forRef(sentence, ref) {
    return sentence.replace(/\b[Tt]he head ref\b/g, ref);
}
export function captureFailureReasons(capture) {
    return [
        ...(capture.unreadSources
            ? [
                `Capture did not read ${number(capture.unreadSources)} changed source files, more than its cap of ${number(capture.unreadSourcesCap ?? MAX_TEST_CHANGES)}, so it could not tell E2E support files from production code; this record may miss E2E changes. Split the pull request, or add generated or vendored folders to ignore in .behaviorproof/config.json.`,
            ]
            : []),
        ...(capture.overCaps ?? []).map(overCapReason),
        ...(capture.refused ?? []).map(refusalReason),
    ];
}
