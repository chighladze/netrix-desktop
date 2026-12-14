import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Connections from "../../components/Connections";
import { ApiError } from "../../api";
import { useAppStore } from "../../state/store";
import type { SavedHostDto } from "../../types/host";
import { transferTerminalWindow } from "../../terminal/windowHandoff";
import WorkspaceRestoreBoundary from "./WorkspaceRestoreBoundary";
import { restoreWorkspace } from "./workspaceRestore";

const mocks = vi.hoisted(() => ({ request: vi.fn(), windows: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getAllWindows: mocks.windows }));
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  connectionRequest: mocks.request,
}));

const initial = useAppStore.getState();
const oldHost: SavedHostDto = {
  id: 1, revision: 1, name: "Old lab", hostname: "old.invalid", port: 22,
  username: "fixture", connection_type: "ssh",
};
const restoredHost = { ...oldHost, revision: 2, name: "New lab", hostname: "new.invalid" };
const body = {
  password: "fixture-password", confirmation: "RESTORE BACKUP",
  archive: { version: 1, salt: "mock", ciphertext: "mock" },
};

describe("workspace replacement", () => {
  beforeEach(() => {
    mocks.windows.mockResolvedValue([{ label: "main" }]);
    mocks.request.mockResolvedValue({
      restored: true,
      preferences: {
        settings: { terminal: { fontSize: 18 } },
        terminalLayout: "columns", definedGroups: ["Lab"], collapsedGroups: [],
      },
    });
    useAppStore.setState({
      activeView: "connections", connectionsTab: "backups", isVaultUnlocked: true,
      hosts: [oldHost], selectedHost: oldHost,
      terminalTabs: [{ id: "old", isConnected: false, host: oldHost }],
      refreshVaultStatus: vi.fn(async () => null),
      fetchRecentConnections: vi.fn(async () => {}),
      fetchHosts: vi.fn(async () => {
        useAppStore.setState({ hosts: [restoredHost] });
        return [restoredHost];
      }),
    });
    useAppStore.getState().saveLayout();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    mocks.request.mockReset();
    mocks.windows.mockReset();
    localStorage.clear();
    useAppStore.setState(initial, true);
  });

  it.each(["appSettings", "terminalLayout", "definedGroups", "collapsedGroups"])(
    "retires old host actions when %s cannot be saved after commit",
    async (failedKey) => {
      const write = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
        if (key === failedKey) throw new Error("Synthetic storage error");
        write.call(this, key, value);
      });
      render(<WorkspaceRestoreBoundary><Connections /></WorkspaceRestoreBoundary>);
      const file = new File(["mock"], "fixture.json", { type: "application/json" });
      Object.defineProperty(file, "text", { value: async () => JSON.stringify(body.archive) });
      fireEvent.change(screen.getByLabelText("Choose encrypted backup"), { target: { files: [file] } });
      await screen.findByText("Selected: fixture.json");
      fireEvent.change(screen.getByLabelText("Backup password"), { target: { value: body.password } });
      fireEvent.change(screen.getByLabelText("Type RESTORE BACKUP to confirm replacement"), {
        target: { value: body.confirmation },
      });
      fireEvent.click(screen.getByRole("button", { name: "Replace workspace from backup" }));
      expect((await screen.findByRole("alert")).textContent).toContain(
        "Workspace restored, but local preferences could not be saved",
      );
      expect(screen.getByRole("button", { name: "Reload workspace" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Keys & identities" })).toBeNull();
      act(() => useAppStore.getState().setActiveView("connections", "credentials"));
      expect(screen.queryByRole("button", { name: "Assign to host" })).toBeNull();
      expect(useAppStore.getState().hosts).toEqual([restoredHost]);
      expect(useAppStore.getState().selectedHost).toBeNull();
      expect(useAppStore.getState().terminalTabs).toEqual([]);
      expect(mocks.request).toHaveBeenCalledExactlyOnceWith("/backups/restore", "POST", body);
      if (failedKey === "appSettings") expect(useAppStore.getState().settings).toBe(initial.settings);
    },
  );

  it("suppresses the old layout throughout replacement and stays blocked if reload fails", async () => {
    expect(localStorage.getItem("netrix_layout")).toContain('"hostId":1');
    const reload = vi.fn(() => {
      useAppStore.getState().saveLayout();
      throw new Error("Reload unavailable");
    });
    vi.stubGlobal("window", { location: { reload } });
    const restoring = restoreWorkspace(body);
    expect(useAppStore.getState().workspaceRestore).toBe("pending");
    const open = vi.fn();
    await expect(transferTerminalWindow({
      tabId: "old", host: oldHost, target: "detached-new", open, release: vi.fn(),
    })).rejects.toThrow("workspace restore");
    expect(open).not.toHaveBeenCalled();
    await restoring;
    expect(reload).toHaveBeenCalledOnce();
    expect(localStorage.getItem("netrix_layout")).toBeNull();
    expect(localStorage.getItem("definedGroups")).toBe('["Lab"]');
    expect(useAppStore.getState().workspaceRestore).toBe("reloading");
    expect(useAppStore.getState().hosts).toEqual([restoredHost]);
    await restoreWorkspace(body);
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  it.each(["map-fixture", "detached-terminal-1"])("blocks restore with %s open", async (label) => {
    mocks.windows.mockResolvedValue([{ label: "main" }, { label }]);
    await expect(restoreWorkspace(body)).rejects.toThrow("Close detached");
    expect(mocks.request).not.toHaveBeenCalled();
    expect(useAppStore.getState().workspaceRestore).toBeNull();
    expect(useAppStore.getState().hosts).toEqual([oldHost]);
  });

  it("requires a successful native window check", async () => {
    mocks.windows.mockRejectedValue(new Error("IPC unavailable"));
    await expect(restoreWorkspace(body)).rejects.toThrow("Could not check open windows");
    expect(mocks.request).not.toHaveBeenCalled();
    expect(useAppStore.getState().workspaceRestore).toBeNull();
  });

  it("puts the original layout back when the backend rejects an archive", async () => {
    const layout = localStorage.getItem("netrix_layout");
    expect(layout).not.toBeNull();
    mocks.request.mockRejectedValue(new ApiError("Invalid archive", 400));
    await expect(restoreWorkspace(body)).rejects.toThrow("Invalid archive");
    expect(localStorage.getItem("netrix_layout")).toBe(layout);
    expect(useAppStore.getState().workspaceRestore).toBeNull();
    expect(useAppStore.getState().hosts).toEqual([oldHost]);
    expect(useAppStore.getState().terminalTabs[0].id).toBe("old");
    expect(useAppStore.getState().fetchHosts).not.toHaveBeenCalled();
  });

  it("does not leave old IDs editable if the restore response is lost", async () => {
    mocks.request.mockRejectedValue(new TypeError("Response lost"));
    await restoreWorkspace(body);
    expect(useAppStore.getState().workspaceRestore).toBe("unconfirmed");
    expect(useAppStore.getState().terminalTabs).toEqual([]);
    expect(mocks.request).toHaveBeenCalledOnce();
  });
});
