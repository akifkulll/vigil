/**
 * The header search bar (#254), tested apart from its author (CONTRIBUTING rule 5). Written from the issue: search as
 * you type against `GET /v1/companies?q=` (#217), keyboard navigation, Turkish characters; done when typing a code
 * or a name opens the company page. Also the case found in review: Enter never opens a company from an earlier query.
 * Run with a DOM (#258); the API client is a stub, so no network call is made.
 */
import { describe, expect, test } from "bun:test";
import type { Company, ListResponse } from "@vigil/api-types";
import { companyPath, HeaderSearch } from "../src/components/HeaderSearch.tsx";
import { type Mounted, mount, withDom } from "./support/dom.tsx";

withDom();

const company = (code: string, title: string | null): Company => ({
  code,
  codes: [code],
  title,
  template: "general",
  sector: null,
  member_id: null,
  latest_report: null,
});
const KATMR = company("KATMR", "KATMERCİLER ARAÇ ÜSTÜ EKİPMAN SANAYİ VE TİCARET A.Ş.");
const ISCTR = company("ISCTR", "TÜRKİYE İŞ BANKASI A.Ş.");
const AKBNK = company("AKBNK", "AKBANK T.A.Ş.");
const ALL = [KATMR, ISCTR, AKBNK];

/** A stub of the API's search: matches like the server (folded, case-insensitive); answers when `release` is called. */
function stubClient({ manual = false } = {}) {
  const fold = (s: string) =>
    s
      .toLocaleLowerCase("tr-TR")
      .replace(/[ışğüöç]/g, (c) => ({ ı: "i", ş: "s", ğ: "g", ü: "u", ö: "o", ç: "c" })[c] ?? c);
  const asked: { q?: string; limit?: number }[] = [];
  const pending: (() => void)[] = [];
  return {
    asked,
    release: () => {
      for (const p of pending.splice(0)) p();
    },
    companies: (q: { q?: string; limit?: number } = {}) => {
      asked.push(q);
      const term = fold(q.q ?? "");
      const items = ALL.filter((c) => [c.code, c.title ?? ""].some((v) => fold(v).includes(term)));
      const answer: ListResponse<Company> = { items, next_cursor: null, total: items.length };
      if (!manual) return Promise.resolve(answer);
      return new Promise<ListResponse<Company>>((resolve) => pending.push(() => resolve(answer)));
    },
  };
}

async function act(fn: () => void | Promise<void>) {
  const { act } = await import("react");
  await act(async () => {
    await fn();
  });
}
const input = (view: Mounted) => view.container.querySelector("input") as HTMLInputElement;
async function type(view: Mounted, text: string) {
  const el = input(view);
  await act(() => {
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function key(view: Mounted, k: string) {
  await act(() => {
    input(view).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });
}
/** Wait for the stubbed API's promise and React's update. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const options = (view: Mounted) =>
  [...view.container.querySelectorAll('[role="option"]')].map((o) => ({
    code: o.querySelector(".header-search-code")?.textContent,
    selected: o.getAttribute("aria-selected") === "true",
  }));
const status = (view: Mounted) => view.container.querySelector("output")?.textContent ?? "";

async function setup(client = stubClient()) {
  const went: string[] = [];
  const view = await mount(<HeaderSearch client={client} debounceMs={0} onNavigate={(href) => went.push(href)} />);
  return { view, went, client };
}

describe("search as you type", () => {
  test("asks the API with the typed text, and lists what it answers", async () => {
    const { view, client } = await setup();
    await type(view, "katm");
    await settle();
    expect(client.asked.at(-1)?.q).toBe("katm");
    expect(options(view).map((o) => o.code)).toEqual(["KATMR"]);
    expect(input(view).getAttribute("aria-expanded")).toBe("true");
    await view.unmount();
  });

  test("an empty box asks nothing and shows no list", async () => {
    const { view, client } = await setup();
    await type(view, "   ");
    await settle();
    expect(client.asked).toEqual([]);
    expect(options(view)).toEqual([]);
    await view.unmount();
  });

  test("no match is said in the live region, not as an option", async () => {
    const { view } = await setup();
    await type(view, "zzzz");
    await settle();
    expect(options(view)).toEqual([]);
    expect(status(view)).toBe("Eşleşen şirket bulunamadı.");
    expect(view.container.querySelector("output")?.getAttribute("aria-live")).toBe("polite");
    await view.unmount();
  });

  test("an API error is said, without a list", async () => {
    const view = await mount(
      <HeaderSearch
        debounceMs={0}
        onNavigate={() => {}}
        client={{ companies: () => Promise.reject(new Error("down")) }}
      />,
    );
    await type(view, "katmr");
    await settle();
    expect(status(view)).toBe("Arama şu an yapılamıyor.");
    expect(options(view)).toEqual([]);
    await view.unmount();
  });
});

describe("Turkish characters", () => {
  test.each([
    ["İş Bankası", "ISCTR"],
    ["iş bankası", "ISCTR"],
    ["is bankasi", "ISCTR"],
    ["KATMERCİLER", "KATMR"],
    ["katmerciler", "KATMR"],
  ])("%s finds %s", async (text, code) => {
    const { view } = await setup();
    await type(view, text);
    await settle();
    expect(options(view).map((o) => o.code)).toContain(code);
    await view.unmount();
  });
});

describe("typing a code or a name opens the company page", () => {
  test("a code, then Enter", async () => {
    const { view, went } = await setup();
    await type(view, "KATMR");
    await settle();
    await key(view, "Enter");
    expect(went).toEqual([companyPath("KATMR")]);
    expect(input(view).value).toBe("");
    await view.unmount();
  });

  test("a name, then Enter", async () => {
    const { view, went } = await setup();
    await type(view, "Akbank");
    await settle();
    await key(view, "Enter");
    expect(went).toEqual(["/sirketler/AKBNK"]);
    await view.unmount();
  });

  test("a click on a result", async () => {
    const { view, went } = await setup();
    await type(view, "a");
    await settle();
    const link = view.container.querySelector('[role="option"][href="/sirketler/AKBNK"]') as HTMLElement;
    await view.click(link);
    expect(went).toEqual(["/sirketler/AKBNK"]);
    await view.unmount();
  });
});

describe("keyboard navigation", () => {
  test("arrows move through the results and wrap; Enter opens the highlighted one", async () => {
    const { view, went } = await setup();
    await type(view, "a");
    await settle();
    const codes = options(view).map((o) => o.code);
    expect(codes.length).toBeGreaterThan(1);
    await key(view, "ArrowDown");
    expect(options(view).findIndex((o) => o.selected)).toBe(0);
    await key(view, "ArrowDown");
    expect(options(view).findIndex((o) => o.selected)).toBe(1);
    await key(view, "ArrowUp");
    await key(view, "ArrowUp");
    expect(options(view).findIndex((o) => o.selected)).toBe(codes.length - 1);
    const active = input(view).getAttribute("aria-activedescendant");
    expect(view.container.querySelector(`[id="${active}"]`)?.getAttribute("aria-selected")).toBe("true");
    await key(view, "Enter");
    expect(went).toEqual([companyPath(codes.at(-1) as string)]);
    await view.unmount();
  });

  test("Escape closes the list and opens nothing", async () => {
    const { view, went } = await setup();
    await type(view, "katmr");
    await settle();
    await key(view, "Escape");
    expect(options(view)).toEqual([]);
    expect(input(view).getAttribute("aria-expanded")).toBe("false");
    expect(went).toEqual([]);
    await view.unmount();
  });
});

describe("Enter never opens a company from an earlier query", () => {
  test("typing on and pressing Enter before the new answer does nothing; the new answer is then used", async () => {
    const client = stubClient({ manual: true });
    const { view, went } = await setup(client);
    await type(view, "katmerci");
    await act(() => client.release());
    await settle();
    expect(options(view).map((o) => o.code)).toEqual(["KATMR"]);

    await type(view, "akbnk");
    await key(view, "Enter");
    expect(went).toEqual([]);
    expect(options(view)).toEqual([]);
    expect(status(view)).toBe("Aranıyor…");

    await act(() => client.release());
    await settle();
    expect(options(view).map((o) => o.code)).toEqual(["AKBNK"]);
    await key(view, "Enter");
    expect(went).toEqual(["/sirketler/AKBNK"]);
    await view.unmount();
  });
});
