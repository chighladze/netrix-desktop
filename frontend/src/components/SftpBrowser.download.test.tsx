import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import SftpBrowser from "./SftpBrowser";
import { useAppStore } from "../state/store";
import { sftpTargetKey, type TransferJob } from "../features/sftp/api";

const http = vi.hoisted(() => ({ json: vi.fn(), download: vi.fn() }));
vi.mock("../api", () => ({
  getApiBase: async () => "http://mock.invalid",
  authenticatedFetch: http.download,
  fetchJsonOrThrow: http.json,
  getApiErrorMessage: async () => "Unexpected HTTP error",
}));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...await original<object>(),
  isTauri: () => false,
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setupDownload() {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network disabled"); }));
  const notify = vi.fn();
  const makeWriter = () => ({
    write: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    abort: vi.fn(async () => {}),
  });
  const writer = makeWriter();
  const picker = vi.fn(async () => ({ createWritable: async () => writer }));
  vi.stubGlobal("showSaveFilePicker", picker);
  const host = {
    id: 1, revision: 1, name: "Test server", hostname: "files.test", port: 22,
    username: "synthetic", connection_type: "ssh" as const,
  };
  const file = { name: "note.txt", path: "/data/note.txt", entry_type: "file", size: 4 };
  useAppStore.setState({
    ...useAppStore.getInitialState(), activeView: "files", addToast: notify,
    hosts: [host], activeSftpHostId: 1, openSftpHostIds: [1],
    sftpCapabilities: { 1: { host_id: 1, capability: "sftp", status: "supported", can_probe: true } },
    sftpBrowserStates: { 1: {
      hostId: 1, connectionKey: sftpTargetKey(host), currentPath: "/data",
      directoryStatus: "ready", directoryError: null, selectedEntry: file, updatedAt: 0,
      directory: { host_id: 1, path: "/data", entries: [file] },
    } },
  }, true);

  const jobs: TransferJob[] = [];
  http.json.mockImplementation(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === "/sftp/hosts/1/transfers") {
      const job: TransferJob = {
        id: "job-" + jobs.length, host_id: 1, kind: "download",
        path: JSON.parse(String(init.body)).path, status: "queued",
        bytes_done: 0, bytes_total: file.size, error: null,
      };
      jobs.unshift(job);
      return { ...job };
    }
    if (path === "/sftp/transfers") return { transfers: jobs.map((job) => ({ ...job })) };
    // The sidecar leaves terminal jobs unchanged on cancellation.
    const job = jobs.find((item) => path === "/sftp/transfers/" + item.id || path === "/sftp/transfers/" + item.id + "/cancel");
    if (!job) throw new Error("Unexpected endpoint " + url);
    return { ...job };
  });
  http.download.mockImplementation(async (url: string) => {
    const job = jobs.find((item) => item.id === new URL(url).searchParams.get("transfer_id"));
    if (!job) throw new Error("Unexpected download");
    job.status = "completed";
    job.bytes_done = file.size;
    return new Response("data");
  });
  render(<SftpBrowser />);
  return { jobs, file, host, notify, picker, writer, makeWriter };
}

async function refresh() {
  await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
}

async function clickAndRefresh(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
  await refresh();
}

it("waits for local close before reporting a completed download", async () => {
  const { writer, notify } = setupDownload();
  let finish!: () => void;
  writer.close.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
  await clickAndRefresh("Download");
  expect(writer.close).toHaveBeenCalledOnce();
  expect(screen.getByText("Saving locally")).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("Saving locally");
  expect(screen.queryByText("Completed")).toBeNull();
  expect(screen.queryByText("Clear finished")).toBeNull();
  expect(screen.queryByText("100%")).toBeNull();
  expect(notify).not.toHaveBeenCalled();
  await act(async () => { finish(); });
  expect(screen.getByText("Completed")).toBeTruthy();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
  expect(notify).toHaveBeenCalledWith("Downloaded note.txt", "success");
});

it("labels browser handoff neutrally across polls without claiming local completion", async () => {
  const { notify, writer } = setupDownload();
  vi.stubGlobal("showSaveFilePicker", undefined);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await clickAndRefresh("Download");
  await refresh();
  expect(click).toHaveBeenCalledOnce();
  expect(writer.write).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledExactlyOnceWith("Sent note.txt to the browser", "info");
  expect(screen.getByText("Sent to browser").classList.contains("text-gray-400")).toBe(true);
  expect(screen.getByRole("progressbar").getAttribute("aria-valuetext")).toBe("Sent to browser");
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
  expect(screen.queryByText("100%")).toBeNull();
  expect(screen.queryByText("Completed")).toBeNull();
  expect(screen.queryByRole("button", { name: /Retry download/ })).toBeNull();
});

it("keeps a failed save across polls and retries only that file with a new destination", async () => {
  const { jobs, file, notify, writer, picker, makeWriter } = setupDownload();
  writer.close.mockRejectedValueOnce(new Error("Local disk full"));
  await clickAndRefresh("Download");
  await refresh();
  expect(writer.abort).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledWith("Local disk full", "error");
  expect(jobs[0].status).toBe("completed");
  expect(screen.getByText("Failed")).toBeTruthy();
  expect(screen.getByText("Local disk full")).toBeTruthy();
  expect(screen.getByText("1 finished · 1 failed")).toBeTruthy();
  expect(screen.queryByText("Completed")).toBeNull();
  expect(screen.queryByText("100%")).toBeNull();
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
  expect(picker).toHaveBeenCalledOnce();

  // A changed selection must never change the retried remote path.
  const other = { ...file, name: "other.txt", path: "/data/other.txt" };
  act(() => useAppStore.getState().setSftpBrowserState(1, {
    directory: { host_id: 1, path: "/data", entries: [file, other] }, selectedEntry: other,
  }));
  const retry = "Retry download " + file.path;
  picker.mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"));
  await clickAndRefresh(retry);
  expect(jobs).toHaveLength(1);
  expect(picker).toHaveBeenCalledTimes(2);

  const second = makeWriter();
  picker.mockResolvedValueOnce({ createWritable: async () => second });
  await clickAndRefresh(retry);
  expect(picker).toHaveBeenCalledTimes(3);
  expect(jobs.map((job) => job.path)).toEqual([file.path, file.path]);
  expect(writer.write).toHaveBeenCalledOnce();
  expect(second.close).toHaveBeenCalledOnce();
  expect(screen.getByText("Completed")).toBeTruthy();
  expect(screen.getByText("Failed")).toBeTruthy();
  expect(screen.queryByRole("button", { name: retry })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("does not offer the original retry after a saved SSH profile changes destination", async () => {
  const { host, file, writer, jobs } = setupDownload();
  writer.write.mockRejectedValueOnce(new Error("Local write failed"));
  await clickAndRefresh("Download");
  expect(screen.getByRole("button", { name: "Retry download " + file.path })).toBeTruthy();
  const changed = { ...host, hostname: "another.test", revision: 2 };
  const view = useAppStore.getState().sftpBrowserStates[1];
  act(() => useAppStore.setState({
    hosts: [changed],
    sftpBrowserStates: { 1: { ...view, connectionKey: sftpTargetKey(changed) } },
  }));
  await refresh();
  expect(screen.queryByRole("button", { name: /Retry download/ })).toBeNull();
  expect(jobs).toHaveLength(1);
  expect(writer.close).not.toHaveBeenCalled();
});
