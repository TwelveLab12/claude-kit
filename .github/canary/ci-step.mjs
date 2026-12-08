#!/usr/bin/env node
// Prints, or runs, the script of one step of a generated ci.yml, as the kit rendered it: the
// canary replays the job's own commands instead of a copy that could drift from renderCi.
//
//   node ci-step.mjs [--run] <ci.yml> <job> "<step name>"
//
// --run executes the script as a runner does (`bash -eo pipefail`, stdin closed) and exits with
// its status. A step that cannot be found fails: an empty script would pass silently.
// No YAML parser (the kit has no dependency): the layout is renderCi's, whose snapshot is in
// test/apply.test.mjs.snapshot. Jobs at 2 spaces, steps at 6, a multi-line `run: |` body at 10.

import { spawnSync } from "node:child_process";
import fs from "node:fs";

const args = process.argv.slice(2);
const runIt = args[0] === "--run";
const [file, job, name] = runIt ? args.slice(1) : args;
if (!file || !job || !name) {
  console.error('Usage : node ci-step.mjs [--run] <ci.yml> <job> "<step name>"');
  process.exit(2);
}
const text = fs.readFileSync(file, "utf8");
const jobText = text.split(`\n  ${job}:\n`)[1]?.split(/\n {2}[\w-]+:\n/)[0];
if (!jobText) {
  console.error(`job « ${job} » absent de ${file}`);
  process.exit(1);
}
const step = jobText.split(/\n(?= {6}- )/).find((s) => s.includes(`- name: ${name}\n`));
if (!step) {
  console.error(`étape « ${name} » absente du job ${job}`);
  process.exit(1);
}
const inline = /^ {8}run: (?!\|)(.+)$/m.exec(step);
const body = step
  .split("run: |\n")[1]
  ?.split("\n")
  .filter((line) => line.startsWith(" ".repeat(10)))
  .map((line) => line.slice(10))
  .join("\n");
const script = inline?.[1] ?? body;
if (!script?.trim()) {
  console.error(`étape « ${name} » sans run`);
  process.exit(1);
}
if (!runIt) {
  console.log(script);
  process.exit(0);
}
const result = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
  stdio: ["ignore", "inherit", "inherit"],
});
process.exit(result.status ?? 1);
