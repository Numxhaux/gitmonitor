import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../context/ThemeProvider";
import AppLayout from "./Applayout";

vi.mock("../../api/repository.api", () => ({
  getRepositories: async () => ({ repositories: [] }),
}));
vi.mock("../../context/authContext", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("../../Pages/Dashboard/Dashboard", () => ({
  default: () => <h1>Dashboard page</h1>,
}));
vi.mock("../../Pages/Events/Events", () => ({
  default: () => <h1>Events page</h1>,
}));

beforeEach(() => {
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function renderLayout() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <ThemeProvider>
          <AppLayout />
        </ThemeProvider>
      </MemoryRouter>
    );
  });
}

describe("sidebar keyboard navigation", () => {
  it("marks just the current destination and updates it after navigation", async () => {
    await renderLayout();
    const dashboard = screen.getByRole("button", { name: "Dashboard" });
    const events = screen.getByRole("button", { name: "Events" });

    expect(dashboard.getAttribute("aria-current")).toBe("page");
    expect(events.hasAttribute("aria-current")).toBe(false);
    fireEvent.click(events);
    expect(screen.getByRole("heading", { name: "Events page" })).toBeTruthy();
    expect(events.getAttribute("aria-current")).toBe("page");
    expect(dashboard.hasAttribute("aria-current")).toBe(false);
  });

  it("closes the drawer on Escape, restoring focus to the menu opener", async () => {
    await renderLayout();
    const opener = screen.getByRole("button", { name: "Open menu" });
    const close = screen.getByRole("button", { name: "Close menu", hidden: true });

    opener.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(close);
    expect(opener.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(close, { key: "ArrowDown" });
    expect(close.closest("aside").classList.contains("sidebar--open")).toBe(true);

    fireEvent.keyDown(close, { key: "Escape" });
    expect(close.closest("aside").classList.contains("sidebar--open")).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(opener.getAttribute("aria-expanded")).toBe("false");
  });

  it("returns focus after the close button or a navigation choice", async () => {
    await renderLayout();
    const opener = screen.getByRole("button", { name: "Open menu" });
    const close = screen.getByRole("button", { name: "Close menu", hidden: true });

    fireEvent.click(opener);
    fireEvent.click(close);
    expect(document.activeElement).toBe(opener);
    expect(opener.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(opener);
    fireEvent.click(screen.getByRole("button", { name: "Events" }));
    expect(screen.getByRole("heading", { name: "Events page" })).toBeTruthy();
    expect(document.activeElement).toBe(opener);
    expect(opener.getAttribute("aria-expanded")).toBe("false");
  });

  it("does not move focus on Escape when the drawer is closed", async () => {
    await renderLayout();
    const search = screen.getByRole("searchbox", { name: "Search events" });
    search.focus();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(document.activeElement).toBe(search);
  });
});
