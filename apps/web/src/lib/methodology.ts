/**
 * Structured Turkish methodology content (#172), derived from `docs/VIGIL.md`, `docs/legal.md`,
 * `docs/decisions/`, and `config/vigil.json`. Wording follows `docs/legal.md`: findings and changes,
 * never directive language or prices.
 */
import type { RuleId } from "@vigil/api-types";

export const DECISIONS_BASE_URL = "https://github.com/octacity-org/vigil/blob/main/docs/decisions";

/** Map an API `methodology_url` (e.g. `/methodology/gross_margin_change`) or id to `/metodoloji#...`. */
export function methodologyHref(urlOrId?: string | null): string {
  if (!urlOrId) return "/metodoloji";
  const cleaned = urlOrId
    .replace(/^\/methodology\/?/, "")
    .replace(/^\/metodoloji#?/, "")
    .trim();
  return cleaned ? `/metodoloji#${encodeURIComponent(cleaned)}` : "/metodoloji";
}

export const WHAT_VIGIL_NEVER_DOES: readonly string[] = [
  "Yatırım tavsiyesi veya yönlendirici değerlendirme sunmaz; alım, satım ya da elde tutma önerisi üretmez.",
  "Hisse fiyatı, piyasa çarpanı veya getiri tahmini göstermez; yalnızca KAP'ta yayımlanan finansal tablo verilerini işler.",
  "Kullanıcıya özel portföy, risk profili veya izleme listesi üzerinden kişiselleştirilmiş çıktı üretmez.",
  "Eksik veya tutarsız veriden yaklaşık değer üretmez; hesaplanamayan her ölçüt nedeni ve gereken verisiyle birlikte açıkça belirtilir.",
];

export const FINANCIAL_RULES: readonly string[] = [
  "Karşılaştırma önce aynı rapor içinde yapılır; farklı raporlardaki TL tutarları için TÜFE serisi kullanılır.",
  "Marjlar 3 aylık ve geçen yılın aynı çeyreğine göre hesaplanır; kümülatif marj son çeyreği gizleyebilir.",
  "Stok–akış oranlarında yıllıklaştırma yöntemi ve ortalama kullanımı açıkça belirtilir.",
  "Kapsam tutarlılığı korunur: ana ortaklık kârı yalnızca ana ortaklık özkaynağı ile karşılaştırılır.",
  "Net borç tek ve sabit bir tanımla hesaplanır: finansal borçlanmalar (kiralamalar dahil) − nakit ve nakit benzerleri.",
  "FAVÖK varsayılan olarak tanım A ile hesaplanır (brüt kâr − faaliyet giderleri + amortisman); tanım B karşılaştırma için yanında gösterilir.",
  "İşletme sermayesi değişimi bilanço farkından değil, nakit akış tablosundan alınır.",
  "Net parasal pozisyon kazancı veya kaybı çıkarılmaz; finansman gideriyle birlikte okunur.",
  "Mutabakat ve ara toplam kontrolleri tüm oranlardan önce çalıştırılır; engelleyici kontrolden geçmeyen rapor bulgu üretmez.",
  "Hiçbir oran sektör bağlamı olmadan yorumlanmaz; ilk sürüm bulguları yalnızca genel şablon içindir.",
];

export interface FindingDefinition {
  id: RuleId;
  code: "S1" | "S2" | "S3";
  title: string;
  measures: string;
  formula: string;
  thresholds: string;
  decisions: readonly string[];
}

export const FINDING_DEFINITIONS: readonly FindingDefinition[] = [
  {
    id: "gross_margin_change",
    code: "S1",
    title: "S1 — Brüt marj değişimi",
    measures:
      "Genel şablondaki şirketlerin 3 aylık ticari brüt marjındaki yıllık (geçen yılın aynı çeyreğine göre) değişimi ölçer.",
    formula:
      "Brüt marj = brüt kâr / hasılat (3 aylık). Tetikleme: |Δmarj| ≥ X ve (|Δmarj| × hasılat) / toplam varlık ≥ Z.",
    thresholds:
      "Varsayılan yapılandırma: X = 1.000 baz puan (10 yüzde puan), Z = %1 (toplam varlık paydası), asgari 3 aylık hasılat = 100 mn TL. Kota yoktur.",
    decisions: ["0015", "0017"],
  },
  {
    id: "profit_cash_divergence",
    code: "S2",
    title: "S2 — Kâr–nakit ayrışması",
    measures: "Raporlanan dönem kârı ile faaliyetlerden elde edilen nakit akışı arasındaki ayrışmayı ölçer.",
    formula:
      "Mevcut kural (kümülatif / yıl başından bu yana): net dönem kârı ≥ 100 mn TL iken işletme faaliyetlerinden nakit akışı ≤ −100 mn TL (TMS 29 net parasal pozisyon ayrıca gösterilir).",
    thresholds:
      "Varsayılan yapılandırma (config/vigil.json → s2_profit_cash): asgari kümülatif net kâr = 100 mn TL, azami kümülatif işletme nakit akışı = −100 mn TL. Karar 0018'deki son 12 ay (TTM) tahakkuk oranı ≥ %7,5 tetikleyicisi henüz devrede değildir; #67 ile bunun yerini alacaktır.",
    decisions: ["0013", "0014", "0018"],
  },
  {
    id: "restated_comparatives",
    code: "S3",
    title: "S3 — Yeniden düzenlenmiş karşılaştırmalı kalemler",
    measures: "Bilançoda önceki dönem rakamlarının yeniden düzenlenip düzenlenmediğini tespit eder.",
    formula: "Bilanço tablosunda yeniden düzenleme sütununun (genel şablonda 6. sütun) dolu satır içermesi.",
    thresholds:
      "Yeniden düzenleme sütununda geçerli değer bulunan raporlar bulgu olarak listelenir; bitemporal şema ilk ve güncel sürümü ayrı saklar.",
    decisions: ["0002", "0005"],
  },
];

export interface MetricDefinition {
  id: string;
  name: string;
  definition: string;
  notes: string;
}

export const METRIC_DEFINITIONS: readonly MetricDefinition[] = [
  {
    id: "gross_margin",
    name: "Brüt marj",
    definition: "Brüt kâr / hasılat",
    notes: "3 aylık ve geçen yılın aynı çeyreğine göre hesaplanır; banka şablonuna uygulanmaz.",
  },
  {
    id: "ebitda_a",
    name: "FAVÖK (tanım A — varsayılan)",
    definition: "Brüt kâr − faaliyet giderleri + amortisman ve itfa giderleri",
    notes: "Ana faaliyet performansını yansıtır; esas faaliyetlerden diğer gelir/giderleri içermez (karar 0011).",
  },
  {
    id: "ebitda_b",
    name: "FAVÖK (tanım B — karşılaştırma)",
    definition: "Esas faaliyet kârı + amortisman ve itfa giderleri",
    notes: "Esas faaliyetlerden diğer gelir/giderleri içerir; tanım A ile farkı ayrı gösterilir (karar 0011).",
  },
  {
    id: "net_debt",
    name: "Net borç",
    definition: "Finansal borçlanmalar (kiralama yükümlülükleri dahil) − nakit ve nakit benzerleri",
    notes: "Finansal yatırımlar nakit gibi düşülmez (karar 0012).",
  },
  {
    id: "current_ratio",
    name: "Cari oran",
    definition: "Dönen varlıklar / kısa vadeli yükümlülükler",
    notes: "Bilanço dönemi sonu tutarlarıyla hesaplanır.",
  },
  {
    id: "quick_ratio",
    name: "Likidite oranı",
    definition: "(Dönen varlıklar − stoklar) / kısa vadeli yükümlülükler",
    notes: "Stok kalemi dışındaki dönen varlıkların kısa vadeli yükümlülüklere oranı.",
  },
  {
    id: "cash_ratio",
    name: "Nakit oranı",
    definition: "Nakit ve nakit benzerleri / kısa vadeli yükümlülükler",
    notes: "Yalnızca nakit ve nakit benzerleri kullanılır.",
  },
  {
    id: "fcf",
    name: "Serbest nakit akışı",
    definition: "İşletme faaliyetlerinden nakit akışı − yatırım harcamaları",
    notes: "Nakit akış tablosu her zaman kümülatiftir.",
  },
  {
    id: "accrual_ratio",
    name: "Tahakkuk oranı",
    definition: "(Net kâr − işletme faaliyetlerinden nakit akışı) / ortalama toplam varlık",
    notes: "Stok–akış eşleşmesi için son 12 ay akış ve ortalama toplam varlık kullanılır (karar 0014, 0018).",
  },
  {
    id: "capex_to_d_and_a",
    name: "Yatırım harcaması / amortisman",
    definition: "Yatırım harcaması / amortisman ve itfa giderleri",
    notes: "Amortisman sıfır veya eksikse hesaplanamaz olarak işaretlenir.",
  },
  {
    id: "working_capital",
    name: "İşletme sermayesi değişimi",
    definition: "Nakit akış tablosundaki işletme sermayesi bileşenleri",
    notes: "Nakit dışı düzeltmeler nedeniyle bilanço farkı değil nakit akış tablosu esas alınır (karar 0013).",
  },
  {
    id: "days_ratios",
    name: "Alacak / stok / borç gün sayısı",
    definition: "Dönem sonu ve ortalama bakiyeyle ayrı ayrı hesaplanır",
    notes: "Yıllıklaştırma yöntemi ve kullanılan dönem açıkça belirtilir (karar 0014).",
  },
];

export interface NotComputableCase {
  item: string;
  reason: string;
  needs: string;
}

export const NOT_COMPUTABLE_CASES: readonly NotComputableCase[] = [
  {
    item: "Net borç / FAVÖK",
    reason: "Son 12 ay (TTM) FAVÖK gerektirir; tek bir ara dönem raporu yeterli değildir.",
    needs: "Önceki yıl sonu raporu + TÜFE serisi",
  },
  {
    item: "3 aylık FAVÖK",
    reason: "Amortisman ve itfa giderleri nakit akış tablosunda yalnızca kümülatif raporlanır.",
    needs: "Önceki çeyrek raporu + TÜFE serisi",
  },
  {
    item: "3 aylık nakit akışı",
    reason: "Nakit akış tablosu her zaman yıl başından dönem sonuna kümülatiftir.",
    needs: "Önceki çeyrek raporu + TÜFE serisi",
  },
  {
    item: "Stok kırılımı (hammadde, yarı mamul, mamul)",
    reason: "KAP finansal tablo HTML dosyasında değil, dipnotlarda yer alır.",
    needs: "PDF finansal rapor dipnotu",
  },
  {
    item: "Esas faaliyetlerden diğer gelir/giderlerin içeriği",
    reason: "Kur farkı, vade farkı vb. ayrım ana tabloda değil dipnotlardadır.",
    needs: "PDF finansal rapor dipnotu",
  },
  {
    item: "Yabancı para (döviz) pozisyonu",
    reason: "Ana finansal tablolarda yer almaz.",
    needs: "PDF finansal rapor dipnotu",
  },
  {
    item: "Sektöre özgü olmayan ölçütler (ör. bankalarda brüt marj)",
    reason: "Banka, finans, sigorta ve holding şablonları farklı muhasebe yapısına sahiptir.",
    needs: "İlgili şablon için ayrı metodoloji",
  },
];

export interface DataCheck {
  name: string;
  formula: string;
  severity: string;
}

export const DATA_CHECKS: readonly DataCheck[] = [
  {
    name: "Bilanço dengesi",
    formula: "Toplam varlıklar = toplam kaynaklar",
    severity:
      "Engelleyici — cari ve önceki dönem sonu için kontrol edilir; başarısızsa rapor bulgu üretmez (karar 0003)",
  },
  {
    name: "Kâr tutarlılığı",
    formula: "Bilançodaki net dönem kârı = gelir tablosundaki ana ortaklık kârı",
    severity: "Engelleyici — başarısızsa rapor bulgu üretmez (karar 0003)",
  },
  {
    name: "Dönem sonu nakit mutabakatı",
    formula: "Nakit akış tablosu dönem sonu nakdi = bilançodaki nakit ve nakit benzerleri",
    severity: "Bilgilendirici — farklar kaynak satırlarıyla raporlanır, raporu engellemez (karar 0003)",
  },
  {
    name: "Dönem başı nakit mutabakatı",
    formula: "Nakit akış tablosu dönem başı nakdi = önceki dönem bilançosundaki nakit",
    severity: "Bilgilendirici — farklar kaynak satırlarıyla raporlanır, raporu engellemez (karar 0003)",
  },
  {
    name: "Ara toplam doğrulaması",
    formula: "Tablodaki her ara toplam, alt satırlarından yeniden toplanarak kontrol edilir",
    severity: "Bilinen bildirim hataları ve tek değer toleransı karar 0006'ya göre işlenir",
  },
];

export interface DecisionRecord {
  id: string;
  file: string;
  title: string;
}

export const DECISION_RECORDS: readonly DecisionRecord[] = [
  { id: "0001", file: "0001-license.md", title: "Lisans: kod için Apache-2.0, KAP verisi yeniden dağıtılmaz" },
  { id: "0002", file: "0002-bitemporal-schema.md", title: "Bitemporal veri saklama şeması" },
  { id: "0003", file: "0003-reconciliation-severity.md", title: "Hangi mutabakat kontrolleri bir raporu engeller" },
  {
    id: "0005",
    file: "0005-visible-text-is-the-value.md",
    title: "Hücrede görünen metin gerçek değerdir (title değil)",
  },
  {
    id: "0006",
    file: "0006-known-filing-errors-and-single-value-tolerance.md",
    title: "Tek değer toleransı ve bilinen KAP bildirim hataları",
  },
  { id: "0007", file: "0007-golden-tests-in-ci.md", title: "CI'da altın veri seti testleri" },
  {
    id: "0008",
    file: "0008-local-first-release.md",
    title: "İlk sürüm kullanıcının bilgisayarında Docker ile çalışır",
  },
  { id: "0009", file: "0009-zova-and-duckdb.md", title: "Ham arşiv ve durum için Zova, analiz için DuckDB" },
  { id: "0010", file: "0010-typescript-and-bun.md", title: "TypeScript ve Bun çalışma ortamı" },
  { id: "0011", file: "0011-ebitda-definition.md", title: "Varsayılan FAVÖK tanımı A; yanında tanım B" },
  {
    id: "0012",
    file: "0012-net-debt-scope.md",
    title: "Net borç kapsamı (kiralamalar dahil, finansal yatırımlar hariç)",
  },
  { id: "0013", file: "0013-working-capital-scope.md", title: "İşletme sermayesi kapsamı ve bileşenleri" },
  {
    id: "0014",
    file: "0014-annualisation-and-averages.md",
    title: "Yıllıklaştırma (TÜFE ile TTM) ve ortalama kuralları",
  },
  {
    id: "0015",
    file: "0015-materiality-thresholds.md",
    title: "Önemlilik eşikleri: toplam varlık, X = 1.000 bps, Z = %1",
  },
  { id: "0016", file: "0016-sector-comparison-groups.md", title: "Sektör karşılaştırma grupları (en az 5 şirket)" },
  {
    id: "0017",
    file: "0017-company-type-from-kap-sectors.md",
    title: "Şirket türü belirleme (KAP sektör sınıflandırması)",
  },
  {
    id: "0018",
    file: "0018-profit-cash-divergence-trigger.md",
    title: "Kâr–nakit ayrışması (S2) tetikleyicisi: TTM tahakkuk oranı ≥ %7,5",
  },
  {
    id: "0019",
    file: "0019-labeling-protocol.md",
    title: "Etiketleme protokolü: iki bağımsız değerlendirici ve hakem",
  },
];

/** `S1` from `S1 — Brüt marj değişimi`; the rule id itself when the rule has no definition here (#247). */
export const ruleCode = (rule: string) => FINDING_DEFINITIONS.find((d) => d.id === rule)?.title.split(" — ")[0] ?? rule;
