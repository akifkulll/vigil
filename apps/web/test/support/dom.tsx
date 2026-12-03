/**
 * Component tests with a DOM (#258). Most web tests render to a string (`renderToStaticMarkup`); a component that
 * changes when the user clicks or types needs a document. `withDom()` gives the test file one (happy-dom) for its
 * own duration only: the DOM globals are added before its first test and removed after its last, so the other test
 * files keep running without `window`, as server components do.
 *
 *   withDom();
 *   test("…", async () => {
 *     const view = await mount(<Component />);
 *     await view.click(view.button("Kaldır"));
 *     expect(view.text()).toContain("Evet, kaldır");
 *     await view.unmount();
 *   });
 *
 * Import the component under test inside the test (or after `withDom()` has run) only if it reads `window` when its
 * module loads; components that use the API client should be tested without network calls.
 */

import { afterAll, beforeAll } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ReactNode } from "react";

export function withDom(): void {
  beforeAll(() => {
    GlobalRegistrator.register({ url: "http://127.0.0.1:3000/" });
    // React warns about updates outside `act` unless it knows it runs in a test.
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterAll(async () => {
    await GlobalRegistrator.unregister();
  });
}

export interface Mounted {
  container: HTMLElement;
  /** The visible text, whitespace collapsed. */
  text(): string;
  /** The first button whose text is `label` (exactly, after trimming); throws when there is none. */
  button(label: string): HTMLButtonElement;
  click(element: HTMLElement): Promise<void>;
  unmount(): Promise<void>;
}

/** Render `node` into a fresh element of the document, as the browser would after hydration. */
export async function mount(node: ReactNode): Promise<Mounted> {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(node));
  return {
    container,
    text: () => (container.textContent ?? "").replace(/\s+/g, " ").trim(),
    button(label) {
      const found = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
      if (!found) throw new Error(`no button "${label}"`);
      return found;
    },
    async click(element) {
      await act(async () => element.click());
    },
    async unmount() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}
