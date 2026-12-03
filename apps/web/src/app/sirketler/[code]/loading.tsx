/** Shown by Next.js while the company page loads its report and statements (#244). */
export default function CompanyLoading() {
  return (
    <div className="page-stack">
      <output className="notice" aria-live="polite">
        Şirket ve tabloları yükleniyor…
      </output>
    </div>
  );
}
