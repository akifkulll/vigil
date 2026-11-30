# Vigil

> ⚠️ **Not investment advice.** Vigil does not give buy/sell recommendations, price targets or return forecasts. It only reports what changed in the financial statements that Borsa Istanbul companies publish on KAP.

Vigil scans the quarterly financial statements of Borsa Istanbul companies on [KAP](https://www.kap.org.tr), flags material changes with explicit financial rules, and shows how every number was calculated and where it came from.

**Status:** early, Phase 0 (data correctness). See the [milestones](https://github.com/octacity-org/vigil/milestones) for the roadmap.

## How it works

1. **Download** the quarterly bulk archive of financial statements from KAP.
2. **Parse** the five KAP templates (general, bank, finance, holding, insurance) into a common data model.
3. **Check** subtotals and cross-statement reconciliation before computing anything.
4. **Signal** material changes with rule-based checks:
   - **S1 – Gross margin break:** 3-month gross margin against the same quarter last year.
   - **S2 – Profit–cash divergence:** profit and cash components side by side, accrual ratio.
   - **S3 – Restated comparatives:** prior-period figures changed in the balance sheet.

Every signal carries its inputs, its calculation steps and its source (file, statement, row, column).

## Principles

- **Rule-based:** every result can be recomputed by hand.
- **No approximations:** if a metric cannot be computed from the available data, Vigil says *not computable* and why.
- **Consistency first:** a filing that fails reconciliation or subtotal checks produces no signal.
- **No price talk:** Vigil describes statements; it never comments on share prices.

## Quick start

Vigil is written in TypeScript and runs on [Bun](https://bun.sh) (decision 0010).

```bash
git clone https://github.com/octacity-org/vigil.git
cd vigil
bun install
bun test
```

Run `bun run web` from the repository root or `bun run dev` from `apps/web` to preview the web app at
`http://127.0.0.1:3000` with example data. To use the local Vigil API during development, set
`NEXT_PUBLIC_VIGIL_MOCK_API=0` in `apps/web/.env.local` and restart Next.js.

KAP files are **not** part of this repository. Download a quarter locally into `data/raw/{year}_{quarter}/` (retries, recovers what it can from a cut-off download and lists lost files; exits 1 if the quarter is incomplete). The files are also stored in the Zova archive `data/vigil.zova`, and `bun run process` then loads them into `data/vigil.duckdb`:

```bash
bun run download 2026 2 data/raw
```

Tests that need raw files are skipped when they are missing. To get just the files the tests use (about 11 MB instead of a whole quarter):

```bash
bun run download --files tests/raw_files.txt data/raw
```

CI does the same in its `golden` job, so a parser change that breaks a golden value fails the pull request (decision 0007).

Load a parsed quarter into DuckDB (re-running replaces each filing, it never duplicates rows):

```bash
bun run load data/raw/2026_2 data/vigil.duckdb
```

It prints the parse report (failed files and why) and checks that the row count of every filing in the database matches it.

Run the server process (collector, processor and API in one process, `docs/ARCHITECTURE.md`, "Running it"); it follows KAP for new reports and serves the API on `http://127.0.0.1:8787`:

```bash
bun run start data
```

Check a quarter before using it (parse status, subtotals and cross-statement reconciliation, one row per file):

```bash
bun run quality data/raw/2026_2 reports/quality_2026_2.csv
```

It writes the CSV and a Markdown summary next to it, and exits with an error if any file fails a blocking check or cannot be parsed.

Draw the 50-finding precision sample after the thresholds and the findings population are frozen (decision 0019):

```powershell
bun run sample-findings
```

The default seed, `vigil-50-2026-11-01-round-1`, belongs to configuration version `2026-11-01`. The command opens
`data/vigil.duckdb` read-only and writes `labeler-a.csv`, `labeler-b.csv` and `sample.json` under the ignored local
directory `reports/labeling/`. The CSVs contain the same 50 findings in different deterministic orders and no
KAP-derived financial amounts. `sample.json` records the seed, configuration hash, population hash and the sampled
`finding_id` / `disclosure_id` pairs. Before labeling starts, the coordinator copies only that manifest into the
round's `docs/validation/round-N/` directory and commits it; the labeler CSVs remain private until decision 0019's
publishing step. For example, in PowerShell:

```powershell
New-Item -ItemType Directory -Force docs/validation/round-1
Copy-Item reports/labeling/sample.json docs/validation/round-1/sample.json
```

For another output directory or database, PowerShell can use one line:

```powershell
bun run sample-findings --db data/vigil.duckdb --out reports/labeling/round-1 --seed vigil-50-2026-11-01-round-1
```

Or use PowerShell's backtick continuation:

```powershell
bun run sample-findings `
  --db data/vigil.duckdb `
  --out reports/labeling/round-2 `
  --seed vigil-50-NEW-CONFIG-round-2
```

After any threshold or methodology change, the configuration version must change and the **coordinator is responsible
for choosing and recording a new explicit `--seed`**. The command cannot determine whether an explicitly supplied
seed was used in an earlier round. It refuses to overwrite an existing output directory. A `finding_id` can identify
more than one disclosure; the manifest and CSVs keep `disclosure_id` because the current finding-detail API returns
only the newest disclosure for such an id.

## Documentation

| Document | Content |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Components, repository layout, storage, API principles |
| [`docs/VIGIL.md`](docs/VIGIL.md) | Full project document (Turkish): methodology, worked KATMR example, roles, roadmap, known issues |
| [`docs/DATA_CONTRACT.md`](docs/DATA_CONTRACT.md) | Data contract draft (Turkish) |
| [`docs/SCHEMA.md`](docs/SCHEMA.md) | Bitemporal storage schema and example queries |
| [`docs/kap.md`](docs/kap.md) | KAP file format: download, encoding, header, tables, rows, value cells, columns |
| [`docs/glossary.md`](docs/glossary.md) | Turkish–English glossary of financial statement terms |
| [`docs/decisions/`](docs/decisions/) | Recorded methodology and project decisions |

## Contributing

Contributions with and without code are welcome: golden dataset entries, template row maps and methodology discussions need financial knowledge, not programming. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [`good first issue`](https://github.com/octacity-org/vigil/labels/good%20first%20issue) and [`no-code`](https://github.com/octacity-org/vigil/labels/no-code) labels.

Background and discussion: [Discussion #11](https://github.com/orgs/octacity-org/discussions/11).

## License

Code is licensed under [Apache-2.0](LICENSE). KAP data is not redistributed; it is downloaded from the source by each user.
