import { redirect } from "next/navigation";
import { ApiClientError, api } from "../lib/api.ts";
import { shouldRedirectToSetup } from "../lib/first-run.ts";

export const dynamic = "force-dynamic";

/** Start page: empty local installations open first-run setup (#165); loaded installations open findings (#81). */
export default async function Home() {
  try {
    const meta = await api.meta();
    if (shouldRedirectToSetup(meta)) redirect("/kurulum");
  } catch (cause) {
    if (!(cause instanceof ApiClientError)) throw cause;
  }
  redirect("/bulgular");
}
