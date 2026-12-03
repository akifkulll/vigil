/**
 * The two example component tests of #258: components that change when the user clicks, run with a DOM
 * (`test/support/dom.tsx`). Neither makes a network call.
 */
import { describe, expect, test } from "bun:test";
import { FirstRunSetup } from "../src/components/FirstRunSetup.tsx";
import { SettingsManager } from "../src/components/SettingsManager.tsx";
import { mount, withDom } from "./support/dom.tsx";

withDom();

describe("first-run setup: choosing quarters updates the disk estimate (#250)", () => {
  test("ticking a quarter adds about 1 GB, unticking takes it away", async () => {
    const view = await mount(
      <FirstRunSetup
        meta={{ app_version: "0.1.0", config_version: "1", quarters: [] }}
        settings={{ data_dir: "/data", quarters: ["2026-2"], llm: null }}
        downloadState={{ running: false, free_bytes: 50_000_000_000, quarters: [] }}
        availableQuarters={["2026-2", "2026-1"]}
      />,
    );
    const estimate = () => /Tahmini disk gereksinimi\s*([\d,]+ [GM]B)/.exec(view.text())?.[1];
    expect(estimate()).toBe("1,0 GB");

    const boxes = [...view.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
    await view.click(boxes[1] as HTMLInputElement);
    expect(estimate()).toBe("2,0 GB");
    await view.click(boxes[0] as HTMLInputElement);
    expect(estimate()).toBe("1,0 GB");
    await view.click(view.button("Temizle"));
    expect(estimate()).toBe("0 MB");
    expect(view.button("Seçimi kaydet ve indirmeyi başlat").disabled).toBe(true);
    await view.unmount();
  });
});

describe("settings: removing a quarter asks first (#252)", () => {
  test("'Kaldır' asks for confirmation; 'Vazgeç' goes back without removing", async () => {
    const view = await mount(
      <SettingsManager
        initialSettings={{ data_dir: "/data", quarters: ["2026-2"], llm: null }}
        initialStorage={{
          total_bytes: 1_100_000_000,
          free_bytes: 50_000_000_000,
          quarters: [{ quarter: "2026-2", files: 612, reports: 610, size_bytes: 1_100_000_000 }],
        }}
      />,
    );
    expect(view.text()).not.toContain("Evet, kaldır");
    await view.click(view.button("Kaldır"));
    expect(view.text()).toContain("Evet, kaldır");
    await view.click(view.button("Vazgeç"));
    expect(view.text()).not.toContain("Evet, kaldır");
    expect(view.text()).toContain("2026 · 2. çeyrek");
    await view.unmount();
  });
});
