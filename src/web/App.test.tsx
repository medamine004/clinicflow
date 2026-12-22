// @vitest-environment jsdom
// UI tests: render the real app with the in-browser DemoApi (same ClinicService as the server) and act like a user.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { DemoApi, DEMO_STORAGE_KEY } from "./api.ts";
import { App } from "./App.tsx";

// A Monday morning, so Dr. Sara has free slots the same day after the 60-minute notice.
const clock = () => new Date(2027, 0, 4, 8, 0);

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

let storage: Storage;
let session: Storage;
const newApi = () => new DemoApi(storage, clock, session);

beforeEach(() => {
  storage = memoryStorage();
  session = memoryStorage();
  history.replaceState(null, "", "/");
});

function go(path: string) {
  history.replaceState(null, "", "#" + path);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

async function bookConsultation(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /General consultation/ }));
  const slot = (await screen.findAllByRole("button", { name: /^\d\d:\d\d/ }))[0]!;
  const time = slot.textContent!;
  await user.click(slot);
  await user.type(screen.getByLabelText("Full name"), "Test Patient");
  await user.type(screen.getByLabelText("Phone"), "+216 20 999 888");
  await user.click(screen.getByRole("button", { name: "Confirm booking" }));
  await screen.findByRole("heading", { name: "You're booked" });
  return { time, ref: screen.getByTestId("ref").textContent!, code: screen.getByTestId("code").textContent! };
}

async function signIn(user: ReturnType<typeof userEvent.setup>, account: "Administrator" | "Reception" | "Practitioner (Dr. Sara Haddad)") {
  go("/login");
  await user.click(await screen.findByRole("button", { name: `Fill in the ${account} account` }));
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening)/ });
}

describe("public site", () => {
  it("labels demo mode and presents the product honestly", async () => {
    render(<App api={newApi()} />);
    expect(screen.getByRole("note")).toHaveTextContent(/Demo mode/);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/small clinic/);
    expect(screen.getByText(/no reminder is actually sent/)).toBeInTheDocument();
  });

  it("books an appointment end to end and removes the slot from the list", async () => {
    const user = userEvent.setup();
    go("/book");
    render(<App api={newApi()} />);
    const { time, ref, code } = await bookConsultation(user);
    expect(ref).toBeTruthy();
    expect(code.length).toBeGreaterThan(8);
    expect(storage.getItem(DEMO_STORAGE_KEY)).toContain("Test Patient");

    await user.click(screen.getByRole("button", { name: "Book another appointment" }));
    await user.click(await screen.findByRole("button", { name: /General consultation/ }));
    const times = (await screen.findAllByRole("button", { name: /^\d\d:\d\d/ })).map((b) => b.textContent);
    expect(times).not.toContain(time);
  });

  it("shows field errors from validation", async () => {
    const user = userEvent.setup();
    go("/book");
    render(<App api={newApi()} />);
    await user.click(await screen.findByRole("button", { name: /General consultation/ }));
    await user.click((await screen.findAllByRole("button", { name: /^\d\d:\d\d/ }))[0]!);
    await user.type(screen.getByLabelText("Full name"), "Test Patient");
    await user.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByText("Enter a phone number or an e-mail address.")).toBeInTheDocument();
    expect(screen.getByLabelText("Phone")).toHaveAttribute("aria-invalid", "true");
  });

  it("lets the patient find and cancel the booking with the reference and code", async () => {
    const user = userEvent.setup();
    go("/book");
    render(<App api={newApi()} />);
    const { ref, code } = await bookConsultation(user);
    go("/manage");
    await user.type(await screen.findByLabelText("Booking reference"), ref);
    await user.type(screen.getByLabelText("Cancellation code"), "wrong-code");
    await user.click(screen.getByRole("button", { name: "Find booking" }));
    expect(await screen.findByText(/No booking matches/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Cancellation code"));
    await user.type(screen.getByLabelText("Cancellation code"), code);
    await user.click(screen.getByRole("button", { name: "Find booking" }));
    await user.click(await screen.findByRole("button", { name: "Cancel this appointment" }));
    expect(await screen.findByText("cancelled")).toBeInTheDocument();
  });
});

describe("staff app", () => {
  it("rejects a wrong password and keeps /app behind sign-in", async () => {
    const user = userEvent.setup();
    go("/app/patients");
    render(<App api={newApi()} />);
    expect(await screen.findByText("Sign in to open this page.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("E-mail"), "reception@demo.clinicflow.test");
    await user.type(screen.getByLabelText("Password"), "not-the-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/incorrect/i)).toBeInTheDocument();
  });

  it("shows reception only the pages its role allows, and no clinical notes", async () => {
    const user = userEvent.setup();
    render(<App api={newApi()} />);
    await signIn(user, "Reception");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Billing" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Audit log" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Settings" })).toBeNull();

    go("/app/patients");
    const firstPatient = within(await screen.findByRole("table")).getAllByRole("link")[0]!;
    await user.click(firstPatient);
    await screen.findByRole("tab", { name: /^Visits/ });
    expect(screen.queryByRole("tab", { name: /Clinical notes/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /Invoices/ })).toBeInTheDocument();

    go("/app/audit");
    expect(await screen.findByText("Not available for your role")).toBeInTheDocument();
  });

  it("lets a practitioner read and add clinical notes on their own patients", async () => {
    const user = userEvent.setup();
    render(<App api={newApi()} />);
    await signIn(user, "Practitioner (Dr. Sara Haddad)");
    go("/app/patients");
    await user.click(within(await screen.findByRole("table")).getAllByRole("link")[0]!);
    await user.click(await screen.findByRole("tab", { name: /Clinical notes/ }));
    expect(screen.queryByRole("tab", { name: /Invoices/ })).toBeNull();
    await user.type(screen.getByLabelText("New clinical note"), "Reviewed in UI test; no change to treatment.");
    await user.click(screen.getByRole("button", { name: "Add note" }));
    expect(await screen.findByText("Reviewed in UI test; no change to treatment.")).toBeInTheDocument();
  });

  it("lets an administrator invoice a visit, record payment and see it in the audit log", async () => {
    const user = userEvent.setup();
    render(<App api={newApi()} />);
    await signIn(user, "Administrator");
    go("/app/billing");
    const issue = await screen.findAllByRole("button", { name: "Issue invoice" });
    const before = issue.length;
    await user.click(issue[0]!);
    await waitFor(() => expect(screen.queryAllByRole("button", { name: "Issue invoice" }).length).toBe(before - 1));

    await user.click(screen.getByRole("tab", { name: "Invoices" }));
    await user.click(screen.getByRole("button", { name: "Unpaid" }));
    await user.click((await screen.findAllByRole("button", { name: "Record payment" }))[0]!);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Cash" }));
    await user.click(within(dialog).getByRole("button", { name: "Mark as paid" }));
    expect(await screen.findByText("Payment recorded")).toBeInTheDocument();

    go("/app/audit");
    expect(await screen.findAllByText("invoice.paid")).not.toHaveLength(0);
    expect(screen.getAllByText("invoice.issue").length).toBeGreaterThan(0);
  });

  it("prepares reminders and says plainly that none were sent", async () => {
    const user = userEvent.setup();
    render(<App api={newApi()} />);
    await signIn(user, "Reception");
    go("/app/reminders");
    await user.click(await screen.findByRole("button", { name: "Prepare due reminders" }));
    expect(await screen.findByText(/reminders? prepared|No reminders are due/)).toBeInTheDocument();
    expect(screen.getByText(/No SMS or e-mail provider is connected/)).toBeInTheDocument();
  });

  it("switches between light and dark themes", async () => {
    const user = userEvent.setup();
    render(<App api={newApi()} />);
    await user.click(screen.getByRole("button", { name: "Switch light or dark theme" }));
    const first = document.documentElement.getAttribute("data-theme");
    expect(["light", "dark"]).toContain(first);
    await user.click(screen.getByRole("button", { name: "Switch light or dark theme" }));
    expect(document.documentElement.getAttribute("data-theme")).not.toBe(first);
  });
});
