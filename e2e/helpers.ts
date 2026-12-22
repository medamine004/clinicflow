import AxeBuilder from "@axe-core/playwright";
import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

export const ACCOUNTS = {
  admin: "Administrator",
  reception: "Reception",
  doctor: "Practitioner (Dr. Sara Haddad)",
} as const;

/** Fresh demo data and a clean session for every test. */
export async function fresh(page: Page, path = "/") {
  // Turns off fades and colour transitions (the app honours this setting), so axe never
  // measures contrast halfway through an animation.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto(`./#${path}`);
}

export async function signIn(page: Page, who: keyof typeof ACCOUNTS) {
  await page.goto("./#/login");
  await page.getByRole("button", { name: `Fill in the ${ACCOUNTS[who]} account` }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
}

/** WCAG 2.1 A/AA checks with axe-core; returns a readable list so failures explain themselves. */
export async function expectAccessible(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const found = r.violations.map((v) => `${label}: ${v.id} (${v.impact}) ${v.help} -> ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(found, found.join("\n")).toEqual([]);
}

export async function expectNoHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw, "page is wider than the screen").toBeLessThanOrEqual(cw + 1);
}
