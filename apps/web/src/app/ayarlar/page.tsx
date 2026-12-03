import type { Settings, StorageSummary } from "@vigil/api-types";
import type { Metadata } from "next";
import { SettingsManager } from "../../components/SettingsManager.tsx";
import { ApiClientError, api } from "../../lib/api.ts";

export const metadata: Metadata = { title: "Ayarlar" };
export const dynamic = "force-dynamic";

/** Settings page (#173, #252, #253). */
export default async function SettingsPage() {
  let settings: Settings | null = null;
  let storage: StorageSummary | null = null;
  let error: string | null = null;

  try {
    [settings, storage] = await Promise.all([api.settings(), api.storage()]);
  } catch (cause) {
    if (!(cause instanceof ApiClientError)) throw cause;
    error = cause.message;
  }

  return (
    <div className="page-stack">
      {error && (
        <output className="notice notice-error" role="alert">
          {error}
        </output>
      )}
      <SettingsManager initialSettings={settings} initialStorage={storage} />
    </div>
  );
}
