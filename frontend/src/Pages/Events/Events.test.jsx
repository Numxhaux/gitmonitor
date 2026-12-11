import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEventFilters, getEvents } from "../../api/event.api";
import Events from "./Events";

vi.mock("../../api/event.api", () => ({
  getEvent: vi.fn(),
  getEventFilters: vi.fn(),
  getEvents: vi.fn(),
}));

beforeEach(() => {
  getEventFilters.mockResolvedValue({
    branches: ["main"], users: ["sample"], actions: [], eventTypes: ["push"],
  });
  getEvents.mockResolvedValue({ events: [], total: 40, totalPages: 2, limit: 25 });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

async function renderEvents() {
  render(
    <MemoryRouter initialEntries={["/events?search=keep"]}>
      <Events selectedRepositoryId="sample-repo" />
    </MemoryRouter>
  );
  await screen.findByText("Page 1 of 2");
}

function editDate(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("event date filters", () => {
  it("applies inclusive local days on page 1, keeping existing filters; clear just the dates", async () => {
    await renderEvents();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(getEvents).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));

    editDate("From", "2026-03-08");
    editDate("To", "2026-03-08");
    fireEvent.click(screen.getByRole("button", { name: "Apply dates" }));
    await waitFor(() => expect(getEvents).toHaveBeenLastCalledWith(expect.objectContaining({
      page: 1,
      from: new Date(2026, 2, 8).toISOString(),
      to: new Date(new Date(2026, 2, 9).getTime() - 1).toISOString(),
      search: "keep",
      repositoryId: "sample-repo",
      category: "main",
    })));

    fireEvent.click(screen.getByRole("button", { name: "Clear dates" }));
    await waitFor(() => {
      const params = getEvents.mock.lastCall[0];
      expect(params).toMatchObject({ page: 1, search: "keep", repositoryId: "sample-repo" });
      expect(params).not.toHaveProperty("from");
      expect(params).not.toHaveProperty("to");
    });
    expect(screen.getByLabelText("From").value).toBe("");
    expect(screen.getByLabelText("To").value).toBe("");
  });

  it("accepts one-sided bounds and does not send an inverted range", async () => {
    await renderEvents();
    editDate("To", "2026-03-08");
    fireEvent.click(screen.getByRole("button", { name: "Apply dates" }));
    await waitFor(() => {
      const params = getEvents.mock.lastCall[0];
      expect(params.to).toBe(new Date(new Date(2026, 2, 9).getTime() - 1).toISOString());
      expect(params).not.toHaveProperty("from");
    });
    const count = getEvents.mock.calls.length;
    editDate("From", "2026-03-09");
    fireEvent.click(screen.getByRole("button", { name: "Apply dates" }));

    expect(screen.getByRole("alert").textContent).toMatch(/from date must be on or before/i);
    expect(getEvents).toHaveBeenCalledTimes(count);
  });

  it("applies precise rolling presets and allows replacing them with dates", async () => {
    await renderEvents();
    const now = Date.parse("2026-03-09T12:34:56.789Z");
    vi.spyOn(Date, "now").mockReturnValue(now);
    for (const [label, hours] of [["Last 24h", 24], ["Last 7d", 168], ["Last 30d", 720]]) {
      const preset = screen.getByRole("button", { name: label });
      fireEvent.click(preset);
      await waitFor(() => expect(getEvents).toHaveBeenLastCalledWith(expect.objectContaining({
        from: new Date(now - hours * 60 * 60 * 1000).toISOString(),
        to: new Date(now).toISOString(),
        page: 1,
      })));
      expect(preset.getAttribute("aria-pressed")).toBe("true");
    }
    editDate("From", "2026-03-08");
    fireEvent.click(screen.getByRole("button", { name: "Apply dates" }));
    await waitFor(() => {
      const params = getEvents.mock.lastCall[0];
      expect(params.from).toBe(new Date(2026, 2, 8).toISOString());
      expect(params).not.toHaveProperty("to");
    });
    expect(screen.getByRole("button", { name: "Last 30d" }).getAttribute("aria-pressed")).toBe("false");
  });
});
