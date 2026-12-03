import { redirect } from "next/navigation";

/** Redirect English API path `/methodology` to the Turkish methodology page (#172). */
export default function MethodologyRedirectPage() {
  redirect("/metodoloji");
}
