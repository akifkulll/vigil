/**
 * Tabs that keep the open tab in the URL (#244): selecting a tab writes `?<urlParam>=<id>` with replaceState and
 * keeps the other query parameters; without `urlParam` the URL is left alone. Run with a DOM (#258).
 */
import { describe, expect, test } from "bun:test";
import { Tabs } from "../src/components/Tabs.tsx";
import { mount, withDom } from "./support/dom.tsx";

withDom();

const TABS = [
  { id: "bilanco", label: "Bilanço", content: "B" },
  { id: "gelir", label: "Gelir tablosu", content: "G" },
];
const selected = (container: HTMLElement) => container.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

describe("tabs in the URL", () => {
  test("starts on `initial`; a click selects the tab and writes it to the URL, other parameters kept", async () => {
    window.history.replaceState(null, "", "/sirketler/KATMR?rapor=300");
    const view = await mount(<Tabs label="Tablolar" tabs={TABS} initial="gelir" urlParam="tablo" />);
    expect(selected(view.container)).toBe("Gelir tablosu");
    await view.click(view.button("Bilanço"));
    expect(selected(view.container)).toBe("Bilanço");
    expect(window.location.pathname).toBe("/sirketler/KATMR");
    expect(new URLSearchParams(window.location.search).get("tablo")).toBe("bilanco");
    expect(new URLSearchParams(window.location.search).get("rapor")).toBe("300");
    await view.unmount();
  });

  test("without urlParam the URL does not change", async () => {
    window.history.replaceState(null, "", "/kalite");
    const view = await mount(<Tabs label="Tablolar" tabs={TABS} />);
    expect(selected(view.container)).toBe("Bilanço");
    await view.click(view.button("Gelir tablosu"));
    expect(selected(view.container)).toBe("Gelir tablosu");
    expect(window.location.search).toBe("");
    await view.unmount();
  });
});
