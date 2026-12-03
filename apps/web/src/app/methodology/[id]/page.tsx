import { redirect } from "next/navigation";
import { methodologyHref } from "../../../lib/methodology.ts";

/** Redirect API definition/methodology links (`/methodology/{id}`) to `/metodoloji#{id}` (#172). */
export default async function MethodologyAnchorRedirectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(methodologyHref(id));
}
