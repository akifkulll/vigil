# Row-meaning maps

The same row number means different things in different templates, and a row number can shift within one role code
between periods (ALBRK `par-banks_role_210013`: row 91 in 2026/1, row 94 in 2026/2; `docs/kap.md`). These maps give
each row of each template a **canonical item**, so a metric can ask for `revenue` or `total_assets` instead of a row
number. Issues #30–#34.

| File | Template families | Issue |
|---|---|---|
| `general.csv` | `general` | #30 |
| `banks.csv` | `banks`, `par-banks` (participation banks) | #31 |
| `holding.csv` | `holding` | #32 |
| `insurance.csv` | `insurance` | #33 |
| `finance.csv` | `finance` | #34 |
| `canonical_items.csv` | the item list, with a definition for each | |

## Columns

| Column | Meaning |
|---|---|
| `template_family`, `role_code`, `statement` | as the parser gives them |
| `part` | the part of the statement the row is in (see below) |
| `row_2026_2` | the row number in 2026/2, for reading the file; **not** a key |
| `label_tr` | the row's label, exactly as in the file |
| `canonical_item` | an item from `canonical_items.csv`, or `-` when the row has no canonical meaning |
| `files_2026_2` | how many 2026/2 filings had a value in this row |

**A row is matched by `template_family` + `role_code` + `part` + `label_tr`**, never by its number. The part is needed
because some labels repeat: `Ticari Alacaklar` is both a current and a non-current asset, and the insurance template
lists `ESAS FAALİYETLERDEN ALACAKLAR` and `FİNANSAL BORÇLAR` on both sides. A row's part is set by the total or heading
rows before it, in order:

| Statement | Parts |
|---|---|
| general / holding balance sheet | `current_assets`, `noncurrent_assets` (up to `TOPLAM VARLIKLAR`), `current_liabilities`, `noncurrent_liabilities` (up to `TOPLAM YÜKÜMLÜLÜKLER`), `equity` |
| insurance balance sheet | the same five, closed by `CARİ VARLIKLAR TOPLAMI`, `TOPLAM VARLIKLAR`, `KISA VADELİ YÜKÜMLÜLÜKLER TOPLAMI`, `UZUN VADELİ YÜKÜMLÜLÜKLER TOPLAMI` |
| bank / finance balance sheet | `assets` (up to `VARLIKLAR TOPLAMI`), `liabilities_equity` |
| general / holding income statement | `profit_or_loss`, then `oci` from `Kar veya Zararda Yeniden Sınıflandırılmayacaklar` |
| bank / finance income statement | `continuing`, `discontinued`, `total` |
| insurance income statement | `non_life`, `life`, `pension`, `non_technical` (closed by each `TEKNİK BÖLÜM DENGESİ` row; the balances repeated in the non-technical part are not mapped again) |
| other comprehensive income | `oci` |
| cash flow | `operating`, `investing`, `financing`, `cash` |
| off-balance sheet | `off_balance_sheet` (no row is mapped) |

Only rows with a value in at least one 2026/2 filing are listed (782 filings). A row that first appears in a later
period has no entry until the maps are brought up to date; a loader should treat an unknown label as unmapped, never
guess from the number.

## What is mapped

The totals and the main lines a metric would use. Sub-lines, related/non-related party splits and template-specific
detail are `-`: they have a meaning, but not one that is compared across companies. Lease liabilities in the general
template sit inside borrowings, split by related party, so they are not mapped separately.

Values keep KAP's signs: expenses are usually negative (`Satışların Maliyeti`, `Finansman Giderleri`), and some bank
and insurance rows say so in the label (`(-)`).

## Differences between variants

- **General.** `310003` is the income statement with other comprehensive income, `310000` without it (OCI is then in
  `420000`); rows 3–62 are the same. `310002` (one filing) is a shorter statement with its own row numbers. `520003`
  is the indirect cash flow statement and `510011` the direct one (6 filings). The labels of the direct statement differ,
  so fewer of its lines are mapped.
- **Holding.** The balance sheet (`210015`) and cash flow (`520003`) are the general template's. The income statement
  (`310004`, `310030`) differs. It has `TOPLAM HASILAT` and `TOPLAM MALİYETLER`, and `Hasılat` (row 3) is commercial revenue only. The share of equity-method
  profit is part of `ESAS FAALİYET KARI`, not below it as in the general template.
- **Banks.** `210011`/`310017` (46 filings) and `210010`/`310016` (6) number their rows differently. `210010` has
  `Donuk Alacaklar` and `Özel Karşılıklar (-)` where `210011` has `Beklenen Zarar Karşılıkları (-)`; `310016` has
  `KREDİ KARŞILIKLARI (-)` for the expected credit loss expense. Participation banks (`par-banks`) use profit share
  for interest (`KAR PAYI GELİRLERİ`, `KATILIM FONU`); they map to the same items. In the bank cash flow statement the
  investing and financing totals come **before** their lines; in the finance template they come after.
- **Insurance** and **finance** have one variant each in 2026/2.

## Changing a map

Every mapping is approved by a person. `bun run suggest-maps <file.xls>...` lists the rows of those filings that no
map knows yet, with a suggested item and a confidence, in a review file (`approve` / `map by hand`; add `--llm` to ask
the model chosen in the settings about the unsure rows). It never writes a map. `bun run suggest-maps --eval` measures
it on held-out parts of these maps (#42). A PR that changes a map says which rows changed
and why. `packages/core/test/row-maps.test.ts` checks that every item is defined, no item appears twice in one statement,
and the labels agree with the hand-checked golden files.
