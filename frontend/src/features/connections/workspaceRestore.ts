import { getAllWindows } from "@tauri-apps/api/window";
import { ApiError } from "../../api";
import { useAppStore, type AppSettings } from "../../state/store";
import { disposeTerminalSessionController } from "../../terminal/TerminalSessionController";
import { connectionRequest, safePreferences } from "./api";

interface RestorePreferences {
  settings?: unknown;
  terminalLayout?: unknown;
  definedGroups?: unknown;
  collapsedGroups?: unknown;
}

async function checkWindows() {
  const windows = await getAllWindows().catch(() => []);
  if (!windows.some((win) => win.label === "main")) {
    throw new Error("Could not check open windows. Try restoring again.");
  }
  const state = useAppStore.getState();
  if (Object.keys(state.terminalTransfers).length ||
      windows.some((win) => win.label.startsWith("map-") || win.label.startsWith("detached-"))) {
    throw new Error("Close detached maps and terminals and finish moving tabs before restoring.");
  }
}

function savePreferences(incoming: RestorePreferences = {}) {
  const state = useAppStore.getState();
  const settings = safePreferences(incoming.settings, state.settings as unknown as Record<string, unknown>);
  for (const category of Object.keys(settings) as (keyof AppSettings)[]) {
    if (!state.updateSettings(category, settings[category] as Partial<AppSettings[typeof category]>)) {
      return false;
    }
  }
  const layout = incoming.terminalLayout;
  if (layout === "single" || layout === "columns" || layout === "rows" || layout === "grid") {
    localStorage.setItem("terminalLayout", JSON.stringify(layout));
  }
  for (const name of ["definedGroups", "collapsedGroups"] as const) {
    const values = incoming[name];
    const groups = Array.isArray(values)
      ? values.filter((value): value is string => typeof value === "string" && value.length <= 100).slice(0, 10000)
      : [];
    localStorage.setItem(name, JSON.stringify(groups));
  }
  return true;
}

function invalidateWorkspace(phase: "reloading" | "unconfirmed") {
  // Imported IDs may match unrelated records. No old editor may survive the commit,
  // even if storage is full or the webview refuses the subsequent reload.
  for (const tab of useAppStore.getState().terminalTabs) {
    disposeTerminalSessionController(tab.id, { preserveSession: true });
  }
  useAppStore.setState((state) => ({
    workspaceRestore: phase,
    hostsEpoch: state.hostsEpoch + 1, hosts: [], selectedHost: null, recentConnections: [],
    terminalTabs: [], terminalGroups: [], activeTabId: null, sessionIds: {}, tabStatuses: {},
    terminalInstances: {}, terminalSockets: {}, terminalClosures: {}, overlayStates: {},
    snippets: [], quickActions: [], activeSftpHostId: null, openSftpHostIds: [],
    sftpBrowserStates: {}, sftpCapabilities: {}, networkMapOpenIds: [], networkMapActiveId: null,
    networkMapInitialized: false, networkMapViewStates: {}, networkMapFocusRequest: null,
    confirmDialog: null,
  }));
  const state = useAppStore.getState();
  void Promise.allSettled([state.fetchHosts(), state.fetchRecentConnections(), state.refreshVaultStatus()]);
}

export function reloadWorkspace() {
  try {
    window.location.reload();
  } catch {
    // Keep the blocking recovery screen and its reload button available.
  }
}

export async function restoreWorkspace(body: { password: string; archive: unknown; confirmation: string }) {
  if (useAppStore.getState().workspaceRestore) return;
  useAppStore.setState({ workspaceRestore: "pending" });
  try {
    await checkWindows();
  } catch (error) {
    useAppStore.setState({ workspaceRestore: null });
    throw error;
  }

  // Remove old host IDs before replacement, while layout writers are suspended.
  let previousLayout: string | null;
  try {
    previousLayout = localStorage.getItem("netrix_layout");
    if (previousLayout !== null) localStorage.removeItem("netrix_layout");
  } catch {
    useAppStore.setState({ workspaceRestore: null });
    throw new Error("Could not clear the saved terminal layout. Check local storage before restoring.");
  }
  let result: { restored: boolean; preferences?: RestorePreferences };
  try {
    result = await connectionRequest("/backups/restore", "POST", body);
  } catch (error) {
    if (error instanceof ApiError && error.status >= 400) {
      useAppStore.setState({ workspaceRestore: null });
      if (previousLayout !== null) {
        try {
          localStorage.setItem("netrix_layout", previousLayout);
        } catch {
          useAppStore.getState().addToast("The terminal layout could not be saved. Your tabs are still open.", "error");
        }
      }
      throw error;
    }
    // A lost response may follow a committed replacement. Do not retry the POST.
    invalidateWorkspace("unconfirmed");
    return;
  }
  if (result?.restored !== true) {
    invalidateWorkspace("unconfirmed");
    return;
  }
  invalidateWorkspace("reloading");
  try {
    if (savePreferences(result.preferences)) {
      reloadWorkspace();
      return;
    }
  } catch {
    // The database is already committed. Preference errors must never unlock old UI.
  }
  useAppStore.setState({ workspaceRestore: "preferences-failed" });
}
