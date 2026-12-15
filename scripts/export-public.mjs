#!/usr/bin/env node
// Build one commit of the public repository from one commit of the private
// workshop. The commit's tree is exactly what `git archive <commit>` writes,
// so `export-ignore` in .gitattributes decides what is public. The author,
// the committer and the dates are fixed, so the same inputs give the same
// commit id on any machine. docs/RELEASING.md says when to run it.
//
//   node scripts/export-public.mjs --commit <workshop commit> \
//     --message "<message>" --repository <folder> [--parent <commit id>]
//
// --repository names a Git repository to write the commit into. A folder
// that does not exist yet, or is empty, becomes a fresh bare repository.
// --parent must already be in that repository. --workshop names the private
// repository to read from; it defaults to the current folder.
//
// Before it writes anything, it runs test/public-tree.test.ts and
// test/public-launch.test.ts from the exported tree against that tree, with
// the workshop's private-name list beside it, and refuses if they fail. It
// prints the new commit id and nothing else on standard output.
import { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, TextDecoder } from "node:util";

// The GitHub no-reply address of the owner's account. Never read from git
// config or from the workshop commit.
const AUTHOR = "Ben Sheridan-Edwards";
const ADDRESS = "42347559+BenSheridanEdwards@users.noreply.github.com";

const GUARDS = ["test/public-tree.test.ts", "test/public-launch.test.ts"];

// Files the export leaves out that the guards read when they are present:
// the private names to search for, the runner labels, and the workshop's own
// workflows, so a public file that names one is caught.
const GUARD_INPUTS = [".private-names", ".github/actionlint.yaml"];

// This script's own checkout, whose node_modules runs the guards.
const CHECKOUT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

class Refusal extends Error {}

const refuse = (message) => {
  throw new Refusal(message);
};

// Git sees none of the caller's GIT_ variables. Many of them pick another
// repository, object store, ref store, template, attributes source or config
// (GIT_DIR, GIT_COMMON_DIR, GIT_OBJECT_DIRECTORY, GIT_TEMPLATE_DIR, ...), and
// the export needs none. Then: no system or global config, no system
// attributes file, and no replace refs, so only the archived commit itself
// decides what is exported.
function gitEnv() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.toUpperCase().startsWith("GIT_"),
    ),
  );

  return {
    ...env,
    GIT_ATTR_NOSYSTEM: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: devNull,
    GIT_NO_REPLACE_OBJECTS: "1",
  };
}

// The repository's own config still applies, so the settings that change
// what `git archive` writes are fixed here: no line-ending conversion.
const FIXED_CONFIG = [
  "-c",
  `core.attributesFile=${devNull}`,
  "-c",
  "core.autocrlf=false",
  "-c",
  "core.eol=lf",
];

function git(cwd, args, options = {}) {
  return execFileSync("git", [...FIXED_CONFIG, ...args], {
    cwd,
    env: gitEnv(),
    maxBuffer: 1 << 30,
    stdio: ["pipe", "pipe", "pipe"],
    ...options,
  });
}

function tryGit(cwd, args) {
  try {
    return git(cwd, args, { encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}

function readOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      commit: { type: "string" },
      message: { type: "string" },
      repository: { type: "string" },
      parent: { type: "string" },
      workshop: { type: "string", default: "." },
    },
  });

  for (const name of ["commit", "message", "repository"])
    if (!values[name]) refuse(`--${name} is required.`);

  if (values.parent !== undefined && !/^[0-9a-f]{40}$/.test(values.parent))
    refuse(
      `--parent must be a full 40-character commit id, not "${values.parent}".`,
    );

  return values;
}

// The workshop commit, and the committer line that gives the date.
function workshopCommit(workshop, name) {
  const id =
    tryGit(workshop, [
      "rev-parse",
      "--verify",
      "--quiet",
      `${name}^{commit}`,
    ]) ?? refuse(`${name} is not a commit in ${path.resolve(workshop)}.`);

  // `git archive` also reads $GIT_DIR/info/attributes, which is this
  // machine's, not the commit's.
  const local = git(workshop, ["rev-parse", "--git-path", "info/attributes"], {
    encoding: "utf8",
  }).trim();

  if (
    existsSync(path.resolve(workshop, local)) &&
    readFileSync(path.resolve(workshop, local), "utf8").trim()
  )
    refuse(
      `${local} sets attributes on this machine only. Empty it, so only the commit's .gitattributes decides what is exported.`,
    );

  const header = git(workshop, ["cat-file", "commit", id], {
    encoding: "utf8",
  });

  const date = /^committer .* (\d+ [+-]\d{4})$/m.exec(header)?.[1];

  if (!date) refuse(`${id} has no committer date.`);

  return { id, date };
}

// The repository to write into. A folder that does not exist yet, or is
// empty, is made a bare repository only once the export has passed every
// check (`create`). Any other folder must be a repository's own folder,
// never a folder inside another repository's work tree.
function targetRepository(folder) {
  const absolute = path.resolve(folder);

  if (!existsSync(absolute)) return { path: absolute, create: true };

  if (!statSync(absolute).isDirectory())
    refuse(`${absolute} is a file, not a Git repository or an empty folder.`);

  if (readdirSync(absolute).length === 0)
    return { path: absolute, create: true };

  const inWorkTree = tryGit(absolute, ["rev-parse", "--is-inside-work-tree"]);

  if (inWorkTree === undefined)
    refuse(`${absolute} is neither a Git repository nor an empty folder.`);

  // Git, not a comparison of path strings, says whether this folder is the
  // repository's own: its git folder, or the top of its work tree.
  const own =
    tryGit(absolute, ["rev-parse", "--git-dir"]) === "." ||
    (inWorkTree === "true" &&
      tryGit(absolute, ["rev-parse", "--show-prefix"]) === "");

  if (!own)
    refuse(
      `${absolute} is inside the Git repository at ${tryGit(absolute, ["rev-parse", inWorkTree === "true" ? "--show-toplevel" : "--absolute-git-dir"])}, not a repository itself. Name that repository's own folder, or an empty folder.`,
    );

  const format = tryGit(absolute, ["rev-parse", "--show-object-format"]);

  if (format !== "sha1")
    refuse(
      `${absolute} uses ${format} object ids; the public repository uses sha1.`,
    );

  return { path: absolute, create: false };
}

function checkParent(target, parent) {
  if (parent === undefined) return;

  if (
    target.create ||
    tryGit(target.path, ["cat-file", "-t", parent]) !== "commit"
  )
    refuse(
      `The parent commit ${parent} is not in ${target.path}. Write it there first, with the same --repository.`,
    );
}

// The workshop's private names at this commit, as the private-name guard in
// test/public-tree.test.ts reads them.
function privateNames(workshop, id) {
  if (!inTree(workshop, id, ".private-names"))
    refuse(
      `${id} has no .private-names, so the private-name guard cannot run.`,
    );

  return readGuardInput(workshop, id, ".private-names")
    .toString("utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => new RegExp(line, "iu"));
}

// The message is as public as the tree. It is not repeated in the refusal,
// so the name does not reach a log either.
function checkMessage(workshop, id, message) {
  if (privateNames(workshop, id).some((pattern) => pattern.test(message)))
    refuse(
      "The commit message matches a line of .private-names, so nothing was written. Write the message without that name.",
    );
}

// Make the target a fresh bare repository, and return how to put the folder
// back as it was found if writing the commit then fails.
function createTarget(target) {
  if (!target.create) return () => {};

  const existed = existsSync(target.path);
  const made = mkdirSync(target.path, { recursive: true });

  const undo = () => {
    if (!existed) rmSync(made ?? target.path, { recursive: true, force: true });
    else
      for (const entry of readdirSync(target.path))
        rmSync(path.join(target.path, entry), { recursive: true, force: true });
  };

  try {
    git(target.path, ["init", "--quiet", "--bare", "--object-format=sha1"]);
  } catch (error) {
    undo();
    throw error;
  }

  return undo;
}

// Refuse an attribute whose output does not come from the commit alone:
// `export-subst` writes text that can depend on the repository the archive
// is made in, and `filter=` runs a driver from this machine's config.
function checkNoSubstitution(workshop, id) {
  const files = git(workshop, ["ls-tree", "-r", "-z", "--name-only", id], {
    encoding: "utf8",
  })
    .split("\0")
    .filter((file) => path.posix.basename(file) === ".gitattributes");

  for (const file of files)
    if (
      /export-subst|\bfilter=/.test(
        git(workshop, ["show", `${id}:${file}`], { encoding: "utf8" }),
      )
    )
      refuse(
        `${file} at ${id} uses export-subst or a filter, so the export would not be the same everywhere.`,
      );
}

// The bytes of a NUL-terminated header field.
const fieldBytes = (block, start, length) => {
  const bytes = block.subarray(start, start + length);
  const end = bytes.indexOf(0);

  return bytes.subarray(0, end < 0 ? length : end);
};

const octal = (block, start, length) =>
  Number.parseInt(
    fieldBytes(block, start, length).toString("latin1").trim() || "0",
    8,
  );

// A name as readable text: ASCII as it is, every other byte as \xNN.
const escaped = (bytes) =>
  [...bytes]
    .map((byte) =>
      byte >= 0x20 && byte < 0x7f
        ? String.fromCharCode(byte)
        : `\\x${byte.toString(16).padStart(2, "0")}`,
    )
    .join("");

// A path or link target from the archive, refused rather than rewritten when
// it is not valid UTF-8: Git keeps a path's bytes, and the public tree must
// have the same ones. A leading U+FEFF is part of the name, not a byte order
// mark to drop.
function utf8(bytes, what) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return refuse(
      `${what} "${escaped(bytes)}" is not valid UTF-8, so nothing was written. Rename it in the workshop.`,
    );
  }
}

// The key=value records of a pax extended header, each value as bytes.
function paxRecords(data) {
  const records = {};
  let at = 0;

  while (at < data.length) {
    const space = data.indexOf(0x20, at);
    const length = Number(data.subarray(at, space).toString("latin1"));
    const record = data.subarray(space + 1, at + length - 1);
    const equals = record.indexOf(0x3d);

    records[record.subarray(0, equals).toString("latin1")] = record.subarray(
      equals + 1,
    );
    at += length;
  }

  return records;
}

function pathOf(header, pax) {
  if (pax.path) return utf8(pax.path, "The path");

  const prefix = fieldBytes(header, 345, 155);
  const name = fieldBytes(header, 0, 100);

  return utf8(
    prefix.length ? Buffer.concat([prefix, Buffer.from("/"), name]) : name,
    "The path",
  );
}

function entryFrom(header, data, pax) {
  const type = String.fromCharCode(header[156] || 0x30);
  const file = pathOf(header, pax);

  if (type === "5") return undefined;

  if (type === "2")
    return {
      path: file,
      mode: "120000",
      data: Buffer.from(
        utf8(
          pax.linkpath ?? fieldBytes(header, 157, 100),
          `The link target of ${file}`,
        ),
        "utf8",
      ),
    };

  if (type !== "0")
    refuse(
      `git archive wrote an entry of type "${type}" for ${file}, which this script does not read.`,
    );

  return {
    path: file,
    mode: octal(header, 100, 8) & 0o111 ? "100755" : "100644",
    data,
  };
}

// The files of the tar archive `git archive` writes, in its order. A folder
// is not a file: Git keeps no empty folders, so none is kept here.
function tarEntries(tar) {
  const entries = [];
  let pax = {};
  let at = 0;

  while (at + 512 <= tar.length && tar[at] !== 0) {
    const header = tar.subarray(at, at + 512);
    const size = octal(header, 124, 12);
    const data = tar.subarray(at + 512, at + 512 + size);
    const type = String.fromCharCode(header[156]);

    at += 512 + Math.ceil(size / 512) * 512;

    if (type === "g") continue;

    if (type === "x") {
      pax = paxRecords(data);
      continue;
    }

    const entry = entryFrom(header, Buffer.from(data), pax);

    pax = {};

    if (entry) entries.push(entry);
  }

  return entries;
}

function archive(workshop, id) {
  checkNoSubstitution(workshop, id);

  return tarEntries(
    git(workshop, ["-c", "tar.umask=0002", "archive", "--format=tar", id]),
  );
}

function writeTree(folder, entries) {
  for (const entry of entries) {
    const file = path.join(folder, entry.path);

    mkdirSync(path.dirname(file), { recursive: true });

    if (entry.mode === "120000") symlinkSync(entry.data.toString("utf8"), file);
    else {
      writeFileSync(file, entry.data);
      chmodSync(file, entry.mode === "100755" ? 0o755 : 0o644);
    }
  }
}

// Each workshop file the guards read that the export leaves out, put beside
// the exported tree but not in its index, so the guards see it as private.
// Whether the path is in the commit's tree. This asks the tree, not the
// object store, so a listed file whose blob is missing still counts and its
// read is refused rather than skipped.
const inTree = (workshop, id, file) =>
  tryGit(workshop, ["rev-parse", "--verify", "--quiet", `${id}:${file}`]) !==
  undefined;

// A guard input's bytes as Git stores them. A file the commit lists but Git
// cannot read is refused: the guards must never see less than the commit.
function readGuardInput(workshop, id, file) {
  try {
    return git(workshop, ["cat-file", "blob", `${id}:${file}`]);
  } catch {
    return refuse(
      `The guard input ${file} at ${id} cannot be read, so nothing was written.`,
    );
  }
}

function addGuardInputs(folder, workshop, id) {
  if (!inTree(workshop, id, ".private-names"))
    refuse(
      `${id} has no .private-names, so the private-name guard cannot run.`,
    );

  for (const file of [
    ...GUARD_INPUTS.filter((input) => inTree(workshop, id, input)),
    ...workflowFiles(workshop, id),
  ]) {
    const target = path.join(folder, file);

    if (existsSync(target)) continue;
    const content = readGuardInput(workshop, id, file);

    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

// The files in the workshop's .github/workflows at this commit. Names are
// read with -z, as bytes, so Git never quotes one and none is trimmed.
function workflowFiles(workshop, id) {
  const folder = ".github/workflows";

  if (tryGit(workshop, ["cat-file", "-t", `${id}:${folder}`]) !== "tree")
    return [];

  const listing = git(workshop, ["ls-tree", "-z", `${id}:${folder}`]);
  const files = [];

  for (let at = 0; at < listing.length; ) {
    const end = listing.indexOf(0, at);
    const record = listing.subarray(at, end < 0 ? listing.length : end);
    const tab = record.indexOf(0x09);

    if (end < 0 || tab < 0)
      refuse(
        `git ls-tree listed ${folder} at ${id} in a form this script does not read, so nothing was written.`,
      );
    const [, type] = record.subarray(0, tab).toString("latin1").split(" ");

    at = end + 1;

    if (type === "blob")
      files.push(`${folder}/${utf8(record.subarray(tab + 1), "The path")}`);
  }

  return files;
}

// The exported tree in a scratch Git repository, with the workshop's guard
// inputs beside it and this checkout's node_modules to run the guards with.
function guardFolder(entries, workshop, id) {
  for (const guard of GUARDS)
    if (!entries.some((entry) => entry.path === guard))
      refuse(
        `The exported tree has no ${guard}, so its public guards cannot run.`,
      );

  const modules = path.join(CHECKOUT, "node_modules");

  if (!existsSync(path.join(modules, ".bin", "vitest")))
    refuse(
      `${modules} has no vitest. Run \`pnpm install\` in ${CHECKOUT} first.`,
    );

  const folder = mkdtempSync(path.join(tmpdir(), "behaviorproof-export-"));

  // The folder holds the exported tree and the private inputs, so it goes on
  // every way out of here that does not hand it to runGuards.
  try {
    writeTree(folder, entries);
    git(folder, ["init", "--quiet"]);
    git(folder, ["add", "--all", "--force", "."]);
    addGuardInputs(folder, workshop, id);
    symlinkSync(modules, path.join(folder, "node_modules"), "dir");
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }

  return folder;
}

// The guards in the exported tree, run against that tree. A skipped guard
// test checked nothing, so it counts as a failure.
function runGuards(entries, workshop, id) {
  const folder = guardFolder(entries, workshop, id);
  const env = gitEnv();

  for (const name of Object.keys(env))
    if (name.startsWith("VITEST")) delete env[name];

  try {
    const run = spawnSync(
      path.join(folder, "node_modules", ".bin", "vitest"),
      [
        "run",
        "--reporter=default",
        "--reporter=json",
        "--outputFile.json=guards.json",
        ...GUARDS,
      ],
      { cwd: folder, env, encoding: "utf8", maxBuffer: 1 << 28 },
    );

    const output = `${run.stdout}${run.stderr}`.trim();

    if (run.status !== 0)
      refuse(
        `The exported tree of ${id} fails the public guards, so nothing was written.\n\n${output}`,
      );

    const summary = JSON.parse(
      readFileSync(path.join(folder, "guards.json"), "utf8"),
    );

    if (
      summary.numPendingTests + summary.numTodoTests > 0 ||
      summary.numPassedTests === 0
    )
      refuse(
        `Some public guards of ${id} were skipped, so nothing was written.\n\n${output}`,
      );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function quotePath(file) {
  if (file.includes("\n") || file.startsWith('"'))
    refuse(
      `The path ${JSON.stringify(file)} cannot be written by git fast-import.`,
    );

  return file;
}

// The fast-import stream for one commit with exactly these files.
function importStream({ entries, ref, date, message, parent }) {
  const parts = [];
  const text = message.endsWith("\n") ? message : `${message}\n`;
  const body = Buffer.from(text, "utf8");

  entries.forEach((entry, index) => {
    parts.push(
      Buffer.from(`blob\nmark :${index + 1}\ndata ${entry.data.length}\n`),
      entry.data,
      Buffer.from("\n"),
    );
  });

  parts.push(
    Buffer.from(
      [
        `commit ${ref}`,
        `author ${AUTHOR} <${ADDRESS}> ${date}`,
        `committer ${AUTHOR} <${ADDRESS}> ${date}`,
        `data ${body.length}`,
        "",
      ].join("\n"),
    ),
    body,
    Buffer.from(
      [
        ...(parent ? [`from ${parent}`] : []),
        "deleteall",
        ...entries.map(
          (entry, index) =>
            `M ${entry.mode} :${index + 1} ${quotePath(entry.path)}`,
        ),
        "",
        "done",
        "",
      ].join("\n"),
    ),
  );

  return Buffer.concat(parts);
}

function writeCommit(repository, commit) {
  const ref = `refs/behaviorproof-export/${process.pid}-${Date.now()}`;

  git(repository, ["fast-import", "--quiet", "--done"], {
    input: importStream({ ...commit, ref }),
  });

  const id = git(repository, ["rev-parse", ref], { encoding: "utf8" }).trim();

  git(repository, ["update-ref", "-d", ref]);

  return id;
}

/**
 * Export one workshop commit as one public commit and return its id. Every
 * check runs before anything is written, and a refusal leaves the target
 * folder as it was found.
 */
export function exportPublic(argv) {
  const options = readOptions(argv);
  const { id, date } = workshopCommit(options.workshop, options.commit);
  const target = targetRepository(options.repository);

  checkParent(target, options.parent);
  checkMessage(options.workshop, id, options.message);
  const entries = archive(options.workshop, id);

  runGuards(entries, options.workshop, id);
  const undo = createTarget(target);

  try {
    return writeCommit(target.path, {
      entries,
      date,
      message: options.message,
      parent: options.parent,
    });
  } catch (error) {
    undo();
    throw error;
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.stdout.write(`${exportPublic(process.argv.slice(2))}\n`);
  } catch (error) {
    if (!(error instanceof Refusal) && !(error instanceof TypeError))
      throw error;
    process.stderr.write(`export-public: ${error.message}\n`);
    process.exitCode = 1;
  }
}
