import type { Company } from "@vigil/api-types";
import type { Metadata } from "next";
import { CompanyList } from "../../components/CompanyList.tsx";
import { ApiClientError } from "../../lib/api.ts";
import { loadAllCompanies } from "../../lib/companies.ts";

export const metadata: Metadata = { title: "Şirketler" };
export const dynamic = "force-dynamic";

/** Company list page (#169): works with mock data and the real API. */
export default async function CompaniesPage() {
  let companies: Company[] | null = null;
  let error: string | null = null;
  try {
    companies = await loadAllCompanies();
  } catch (cause) {
    if (!(cause instanceof ApiClientError)) throw cause;
    error = cause.message;
  }

  return (
    <div className="page-stack">
      <h1>Şirketler</h1>
      {error && <output>{error}</output>}
      {companies && <CompanyList companies={companies} />}
    </div>
  );
}
