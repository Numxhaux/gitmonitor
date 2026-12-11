import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectRepository, getAvailableRepositories } from "../../api/repository.api";
import Repositories from "./Repositories";

vi.mock("../../api/repository.api", () => ({
  connectRepository: vi.fn(),
  deleteRepository: vi.fn(),
  deleteWebhook: vi.fn(),
  getAvailableRepositories: vi.fn(),
  pauseRepositoryMonitoring: vi.fn(),
  updateRepositoryWebhook: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  document.documentElement.removeAttribute("data-theme");
});

async function openAddRepository(theme = "dark") {
  document.documentElement.setAttribute("data-theme", theme);
  getAvailableRepositories.mockResolvedValue({ repositories: [] });
  render(
    <Repositories
      repositories={[]}
      user={{ githubId: 123 }}
      onRefresh={vi.fn()}
      onSelectRepository={vi.fn()}
      onNavigate={vi.fn()}
    />,
  );
  const opener = screen.getByRole("button", { name: "Add Repository" });
  opener.focus();
  fireEvent.click(opener);
  await screen.findByText("No unconnected repositories found.");
  return opener;
}

describe("Add Repository dialog", () => {
  it.each(["dark", "light"])("opens with labelled modal focus and dismisses with Escape in %s theme", async (theme) => {
    const opener = await openAddRepository(theme);
    const dialog = screen.getByRole("dialog", { name: "Add Repository" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document.activeElement, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("does not dismiss when saving", async () => {
    await openAddRepository();
    const dialog = screen.getByRole("dialog", { name: "Add Repository" });
    let reject;
    connectRepository.mockReturnValueOnce(new Promise((_, fail) => {
      reject = fail;
    }));
    fireEvent.change(within(dialog).getByLabelText(/enter owner\/repo/i), {
      target: { value: "owner/example" },
    });
    fireEvent.submit(dialog);

    const saving = await screen.findByRole("button", { name: "Connecting…" });
    expect(saving.disabled).toBe(true);
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Add Repository" })).toBe(dialog);

    await act(async () => reject(new Error("mock connection failed")));
    expect(screen.getByRole("alert").textContent).toContain("Unable to connect repository");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
