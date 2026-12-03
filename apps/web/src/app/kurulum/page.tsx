import type { DownloadState, Meta, Settings } from "@vigil/api-types";
import type { Metadata } from "next";
import { FirstRunSetup } from "../../components/FirstRunSetup.tsx";
import { ApiClientError, api } from "../../lib/api.ts";

export const metadata: Metadata = { title: "İlk kurulum" };
export const dynamic = "force-dynamic";

/** First-run setup screen (#165, #250, #251). */
export default async function FirstRunPage() {
  let meta: Meta | null = null;
  let settings: Settings | null = null;
  let downloadState: DownloadState | null = null;
  let error: string | null = null;

  try {
    [meta, settings, downloadState] = await Promise.all([api.meta(), api.settings(), api.downloads()]);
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
      <FirstRunSetup meta={meta} settings={settings} downloadState={downloadState} />
    </div>
  );
}
