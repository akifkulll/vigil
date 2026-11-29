/**
 * `bun run suggest-maps`: suggestions for the row-meaning maps (#42). Nothing is written to the maps.
 *
 *   bun run suggest-maps <file.xls>... [--llm] [--out review.csv]
 *       Rows of these filings that the maps do not know (by family, role code and label) get a suggested item, in a
 *       review file: "approve" for confident suggestions, "map by hand" for the rest.
 *   bun run suggest-maps --eval [--split templates|half] [--llm] [--out review.csv]
 *       Accuracy on a held-out part of the hand-made maps (see heldOut in row-suggest.ts).
 *
 * `--llm` asks the model chosen in the settings (#253) about the rows the label step is unsure of; with no provider
 * set, it stops with a message. `--settings` reads another settings file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { parseKapXls } from "@vigil/core";
import {
  type Accuracy,
  accuracy,
  heldOut,
  hideItems,
  type MapRow,
  readItems,
  readMaps,
  review,
  reviewCsv,
  type Split,
  type Suggestion,
  suggestByLabel,
  suggestByLlm,
  unknownRows,
} from "../row-suggest.ts";
import { defaultSettingsPath, readSettings, type StoredLlmSettings } from "../settings.ts";

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    eval: { type: "boolean", default: false },
    split: { type: "string", default: "templates" },
    llm: { type: "boolean", default: false },
    out: { type: "string" },
    settings: { type: "string" },
  },
  allowPositionals: true,
});

function llmSettings(): StoredLlmSettings {
  const s = readSettings(values.settings ?? defaultSettingsPath()).llm;
  if (s === null) {
    console.error("LLM features are off: choose a provider in the settings (#253), or run without --llm.");
    process.exit(1);
  }
  return s;
}

async function suggest(rows: MapRow[], examples: MapRow[]): Promise<Suggestion[]> {
  const byLabel = suggestByLabel(rows, examples);
  if (!values.llm) return byLabel;
  const settings = llmSettings();
  const unsure = review(byLabel)
    .filter(([, r]) => r === "map by hand")
    .map(([s]) => s);
  console.error(`asking ${settings.provider} (${settings.model}) about ${unsure.length} of ${rows.length} rows`);
  const { suggestions: answered, stopped } = await suggestByLlm(unsure, examples, readItems(), settings, {
    progress: (done, total) => console.error(`  ${done}/${total}`),
  });
  const asked = answered.filter((s) => s.note !== "the model stopped before this row").length;
  if (stopped !== null)
    console.error(
      `the model stopped after ${asked} of ${unsure.length} rows (${stopped.slice(0, 120)}); the rest keep the label suggestion`,
    );
  const byRow = new Map(answered.map((s) => [s.row, s]));
  return byLabel.map((s) => byRow.get(s.row) ?? s);
}

const pct = (c: number, n: number) => (n === 0 ? "-" : `${((100 * c) / n).toFixed(1)}%`);
function report(a: Accuracy) {
  console.log(`rows            ${a.rows}, correct ${a.correct} (${pct(a.correct, a.rows)})`);
  console.log(
    `  with an item  ${a.mapped.rows}, correct ${a.mapped.correct} (${pct(a.mapped.correct, a.mapped.rows)})`,
  );
  console.log(
    `  approve       ${a.approve.rows} (${pct(a.approve.rows, a.rows)} of rows), correct ${a.approve.correct} (${pct(a.approve.correct, a.approve.rows)})`,
  );
  console.log(
    `  map by hand   ${a.byHand.rows}, correct ${a.byHand.correct} (${pct(a.byHand.correct, a.byHand.rows)})`,
  );
}

const maps = readMaps();
if (values.eval) {
  const split = values.split as Split;
  if (split !== "templates" && split !== "half") throw new Error(`--split: templates or half, not ${values.split}`);
  const { train, test } = heldOut(maps, split);
  const { rows, truth } = hideItems(test);
  const reviewed = review(await suggest(rows, train));
  console.log(`split ${split}: learn from ${train.length} rows, test on ${test.length} general rows`);
  report(accuracy(reviewed, truth));
  if (values.out) writeFileSync(values.out, reviewCsv(reviewed));
} else {
  if (positionals.length === 0) {
    console.error(
      "usage: bun run suggest-maps <file.xls>... [--llm] [--out review.csv] | --eval [--split templates|half]",
    );
    process.exit(2);
  }
  const all = Object.values(maps).flat();
  const rows = unknownRows(
    positionals.map((file) => parseKapXls(readFileSync(file), basename(file))),
    all,
  );
  const reviewed = review(await suggest(rows, all));
  const out = values.out ?? "row-suggestions.csv";
  writeFileSync(out, reviewCsv(reviewed));
  const approve = reviewed.filter(([, r]) => r === "approve").length;
  console.log(
    `${rows.length} rows not in the maps: ${approve} to approve, ${rows.length - approve} to map by hand -> ${out}`,
  );
}
