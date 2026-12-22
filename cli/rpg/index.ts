/**
 * `rpg` — headless CLI entrypoint over the plugin's own calculations, session logs,
 * statblocks, spells, maps, encounter catalog, and encounter simulator.
 */

import { runCli } from "./cli";

const out = (s: string) => {
  process.stdout.write(s.endsWith("\n") ? s : `${s}\n`);
};
const err = (s: string) => {
  process.stderr.write(s.endsWith("\n") ? s : `${s}\n`);
};

runCli(process.argv.slice(2), { out, err }).then(
  // Exit once stdout has drained: a pipe takes writes asynchronously, and a large document (a run's
  // per-trial arrays) would otherwise be cut off at the pipe's buffer size.
  (code) => process.stdout.write("", () => process.exit(code)),
  (e) => {
    process.stderr.write(`rpg: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(2);
  }
);
