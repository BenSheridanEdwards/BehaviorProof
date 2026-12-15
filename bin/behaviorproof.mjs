#!/usr/bin/env node
import { run } from "../dist/cli.js";

run().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(
      `BehaviorProof error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 2;
  },
);
