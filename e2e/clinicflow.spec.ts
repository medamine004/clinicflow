import { expect, test } from "@playwright/test";
import { expectAccessible, expectNoHorizontalScroll, fresh, signIn } from "./helpers.ts";

test.describe("public pages", () => {
  test("landing page states demo mode and passes accessibility checks in both themes", async ({ page }) => {
    await fresh(page);
    await expect(page.getByRole("note")).toContainText("Demo mode");
    await expectAccessible(page, "landing (light)");
    await page.getByRole("button", { name: "Switch light or dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", /light|dark/);
    await expectAccessible(page, "landing (other theme)");
    await expectNoHorizontalScroll(page);
  });

  test("a patient books a visit, then finds and cancels it", async ({ page }) => {
    await fresh(page, "/book");
    await page.getByRole("button", { name: /General consultation/ }).click();
    // Book from tomorrow on: a slot today could fall inside the 2-hour online cancellation cut-off.
    const slot = page.getByRole("button", { name: /^\d\d:\d\d/ }).first();
    await page.locator(".day").nth(1).click();
    for (let i = 2; i < 8 && !(await slot.isVisible({ timeout: 1500 }).catch(() => false)); i++) {
      await page.locator(".day").nth(i).click();
    }
    await slot.click();
    await page.getByLabel("Full name").fill("Playwright Patient");
    await page.getByLabel("Phone").fill("+216 20 555 444");
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByRole("heading", { name: "You're booked" })).toBeVisible();
    const ref = (await page.getByTestId("ref").textContent())!;
    const code = (await page.getByTestId("code").textContent())!;
    await expectAccessible(page, "booking confirmation");

    await page.goto("./#/manage");
    await page.getByLabel("Booking reference").fill(ref);
    await page.getByLabel("Cancellation code").fill(code);
    await page.getByRole("button", { name: "Find booking" }).click();
    await page.getByRole("button", { name: "Cancel this appointment" }).click();
    await expect(page.getByText("cancelled", { exact: true })).toBeVisible();
  });
});

test.describe("staff app", () => {
  test("reception books an existing patient from the schedule and sees it in the list", async ({ page }) => {
    await fresh(page);
    await signIn(page, "reception");
    await page.goto("./#/app/schedule");
    await page.getByRole("button", { name: "New appointment" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Patient", { exact: true }).selectOption({ index: 1 });
    const patient = (await dialog.getByLabel("Patient", { exact: true }).locator("option:checked").textContent())!.split(" · ")[0]!;
    for (let i = 0; i < 6; i++) {
      const d = await page.evaluate((n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), i + 1);
      await dialog.getByLabel("Date").fill(d);
      if (await dialog.locator(".slot").first().isVisible({ timeout: 1500 }).catch(() => false)) break;
    }
    await dialog.locator(".slot").first().click();
    await dialog.getByRole("button", { name: "Book appointment" }).click();
    await expect(page.getByText("Appointment booked")).toBeVisible();
    await expect(page.getByRole("button", { name: new RegExp(`Open appointment of ${patient}`) }).first()).toBeVisible();
  });

  for (const scheme of ["light", "dark"] as const) test(`every page a role can open passes accessibility checks and fits the screen (${scheme})`, async ({ page }) => {
    test.setTimeout(60_000); // visits 11 pages and runs axe on each
    await page.emulateMedia({ colorScheme: scheme });
    await fresh(page);
    await signIn(page, "admin");
    for (const [path, heading] of [
      ["/app", /^Good/], ["/app/schedule", "Schedule"], ["/app/patients", "Patients"], ["/app/billing", "Billing"],
      ["/app/reminders", "Reminders"], ["/app/reports", "Reports"], ["/app/audit", "Audit log"], ["/app/settings", "Settings"], ["/app/profile", "Your profile"],
    ] as const) {
      await page.goto(`./#${path}`);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await page.waitForLoadState("networkidle");
      await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
      await expectAccessible(page, `${path} (${scheme})`);
      await expectNoHorizontalScroll(page);
    }
    // A patient record, including its dialog.
    await page.goto("./#/app/patients");
    await page.getByRole("table").getByRole("link").first().click();
    await expect(page.getByRole("tab", { name: /^Visits/ })).toBeVisible();
    await expectAccessible(page, "patient record");
    await page.getByRole("button", { name: "Edit details" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAccessible(page, "edit patient dialog");
  });

  test("a practitioner cannot open admin pages, even by typing the address", async ({ page }) => {
    await fresh(page);
    await signIn(page, "doctor");
    await expect(page.getByRole("link", { name: "Billing" })).toHaveCount(0);
    await page.goto("./#/app/audit");
    await expect(page.getByText("Not available for your role")).toBeVisible();
  });

  test("mobile navigation opens and closes", async ({ page, isMobile }) => {
    test.skip(!isMobile, "mobile layout only");
    await fresh(page);
    await signIn(page, "reception");
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Patients" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Patients" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Close menu" })).toHaveCount(0);
    await expectNoHorizontalScroll(page);
  });
});

test("screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to refresh docs/screenshots");
  const shot = (name: string) => page.screenshot({ path: `docs/screenshots/${name}.png` });
  await page.emulateMedia({ colorScheme: "light" });
  await fresh(page);
  await page.waitForTimeout(300);
  await shot("landing");
  // Patient booking flow (JPEG names kept from v1 so old links still work).
  const jpg = (name: string) => page.screenshot({ path: `docs/screenshots/${name}.jpg`, type: "jpeg", quality: 85 });
  await page.goto("./#/book");
  await page.getByRole("button", { name: /General consultation/ }).click();
  await page.locator(".day").nth(1).click();
  await page.getByRole("button", { name: /^\d\d:\d\d/ }).first().waitFor();
  await jpg("1-time");
  await page.getByRole("button", { name: /^\d\d:\d\d/ }).first().click();
  await page.getByLabel("Full name").fill("Sample Patient");
  await page.getByLabel("Phone").fill("+216 20 123 456");
  await jpg("2-details");
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await page.getByRole("heading", { name: "You're booked" }).waitFor();
  await jpg("3-confirmed");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto("./#/");
  await signIn(page, "admin");
  await page.waitForTimeout(400);
  await shot("dashboard");
  await page.screenshot({ path: "public/screenshots/dashboard.jpg", type: "jpeg", quality: 82 });
  await page.goto("./#/app/schedule"); await page.waitForTimeout(400); await shot("schedule");
  await page.goto("./#/app/reports"); await page.waitForTimeout(400); await shot("reports");
  await page.goto("./#/app/billing"); await page.getByRole("tab", { name: "Invoices" }).click(); await page.waitForTimeout(300); await shot("billing");
  await page.goto("./#/app/patients"); await page.getByRole("table").getByRole("link").first().click(); await page.waitForTimeout(300); await shot("patient-record");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("./#/app"); await page.waitForTimeout(400); await shot("dashboard-dark");
});
