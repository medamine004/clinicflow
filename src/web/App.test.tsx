// @vitest-environment jsdom
// UI tests: render the real app with the in-browser DemoApi and act like a user.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_STAFF } from "../domain/seed.ts";
import { DemoApi } from "./api.ts";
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
beforeEach(() => { storage = memoryStorage(); });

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

describe("ClinicFlow app (demo mode)", () => {
  it("labels demo mode clearly", async () => {
    render(<App api={new DemoApi(storage, clock)} />);
    expect(screen.getByRole("note")).toHaveTextContent(/Demo mode/);
  });

  it("books an appointment end to end and removes the slot from the list", async () => {
    const user = userEvent.setup();
    const api = new DemoApi(storage, clock);
    render(<App api={api} />);
    const { time, ref, code } = await bookConsultation(user);
    expect(ref).toBeTruthy();
    expect(code.length).toBeGreaterThan(8);
    expect(storage.getItem("clinicflow-demo-v1")).toContain("Test Patient");

    await user.click(screen.getByRole("button", { name: "Book another appointment" }));
    await user.click(await screen.findByRole("button", { name: /General consultation/ }));
    const times = (await screen.findAllByRole("button", { name: /^\d\d:\d\d/ })).map((b) => b.textContent);
    expect(times).not.toContain(time);
  });

  it("shows field errors from validation", async () => {
    const user = userEvent.setup();
    render(<App api={new DemoApi(storage, clock)} />);
    await user.click(await screen.findByRole("button", { name: /General consultation/ }));
    await user.click((await screen.findAllByRole("button", { name: /^\d\d:\d\d/ }))[0]!);
    await user.type(screen.getByLabelText("Full name"), "Test Patient");
    await user.click(screen.getByRole("button", { name: "Confirm booking" }));
    expect(await screen.findByText("Enter a phone number or an e-mail address.")).toBeInTheDocument();
    expect(screen.getByLabelText("Phone")).toHaveAttribute("aria-invalid", "true");
  });

  it("lets the patient find and cancel the booking with the reference and code", async () => {
    const user = userEvent.setup();
    render(<App api={new DemoApi(storage, clock)} />);
    const { ref, code } = await bookConsultation(user);
    await user.click(screen.getByRole("button", { name: "My booking" }));
    await user.type(screen.getByLabelText("Booking reference"), ref);
    await user.type(screen.getByLabelText("Cancellation code"), "wrong-code");
    await user.click(screen.getByRole("button", { name: "Find booking" }));
    expect(await screen.findByText(/No booking matches/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Cancellation code"));
    await user.type(screen.getByLabelText("Cancellation code"), code);
    await user.click(screen.getByRole("button", { name: "Find booking" }));
    await user.click(await screen.findByRole("button", { name: "Cancel this appointment" }));
    expect(await screen.findByText("cancelled")).toBeInTheDocument();
  });

  it("requires staff sign-in, then shows the agenda and updates a status", async () => {
    const user = userEvent.setup();
    render(<App api={new DemoApi(storage, clock)} />);
    await bookConsultation(user);
    await user.click(screen.getByRole("button", { name: "Staff" }));

    await user.type(screen.getByLabelText("Password"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/incorrect/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Password"));
    await user.type(screen.getByLabelText("Password"), DEMO_STAFF.password);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    const card = (await screen.findByText("Test Patient")).closest("li")!;
    await user.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(await within(card).findByText("cancelled")).toBeInTheDocument();
  });
});
