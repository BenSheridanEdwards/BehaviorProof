// The fixture's evidence: the shipped builder (src/recording.ts) over the
// fixture's browser and server recordings, checked against this schema.
import { z } from "zod";
import { OMISSION_REASONS } from "../../src/recording.js";

import {
  buildEvidence as buildShipped,
  type RecordingInput,
} from "../../src/recording.js";

export {
  rawDumpSchema,
  scriptsSchema,
  type RawDump,
} from "../../src/recording.js";

/** The shipped builder, with the fixture's own recorder out of scope. */
export function buildEvidence(input: RecordingInput) {
  return buildShipped({ ...input, recorderPaths: ["fixture/recorder/"] });
}

const reasons = OMISSION_REASONS;
const shortText = z.string().min(1).max(4096);
const lineNumber = z.number().int().min(1).max(10_000_000);
const linesSchema = z.array(z.tuple([lineNumber, lineNumber])).max(20_000);
const filesSchema = z
  .array(z.object({ path: shortText, lines: linesSchema }).strict())
  .max(20_000);
export const evidenceSchema = z
  .object({
    schemaVersion: z.literal(1),
    commitSha: z.string().regex(/^[0-9a-f]{40}$/),
    complete: z.boolean(),
    executions: z
      .array(
        z
          .object({
            project: shortText,
            shard: shortText,
            reported: z.boolean(),
          })
          .strict(),
      )
      .max(20_000),
    recorded: z
      .array(z.object({ path: shortText, executable: linesSchema }).strict())
      .max(20_000),
    tests: z
      .array(z.object({ testId: shortText, files: filesSchema }).strict())
      .max(20_000),
    shared: filesSchema,
    omitted: z
      .array(
        z
          .object({
            reason: z.enum(reasons),
            count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
            testId: shortText.optional(),
            path: shortText.optional(),
          })
          .strict(),
      )
      .max(reasons.length),
  })
  .strict();
export type Evidence = z.infer<typeof evidenceSchema>;
