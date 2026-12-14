import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BroadcastPanel from "./BroadcastPanel";
import { useAppStore } from "../state/store";
import { disposeTerminalSessionController, getTerminalSessionController } from "../terminal/TerminalSessionController";
import { TestTerminalSocket } from "../test/terminalSocket";

vi.mock("../api", () => ({
  getWsBase: async () => "ws://mock.invalid",
  refreshApiToken: async () => "test-only",
  getApiBase: async () => "http://mock.invalid",
  fetchJsonOrThrow: vi.fn(),
  authenticatedFetch: vi.fn(),
  getApiErrorMessage: vi.fn(),
}));

const host = {
  id: 1, revision: 1, name: "Test terminal", hostname: "echo.test", port: 22,
  username: "synthetic", connection_type: "ssh" as const,
};
const notify = vi.fn();

beforeEach(() => {
  vi.stubGlobal("WebSocket", TestTerminalSocket);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network disabled"); }));
  TestTerminalSocket.instances = [];
  useAppStore.setState({ ...useAppStore.getInitialState(), hosts: [host], addToast: notify }, true);
});
afterEach(() => {
  for (const tab of useAppStore.getState().terminalTabs) disposeTerminalSessionController(tab.id);
  vi.unstubAllGlobals();
});

it.each([
  { state: "ready", peers: 1, delivered: 1 },
  { state: "reconnecting", peers: 1, delivered: 0 },
  { state: "moving", peers: 1, delivered: 0 },
  { state: "disconnected", peers: 1, delivered: 0 },
  { state: "moving", peers: 2, delivered: 1 },
  { state: "send throws", peers: 2, delivered: 1 },
])("counts actual sends with $peers selected and a target $state", async ({ state, peers, delivered }) => {
  const controllers = [];
  for (let i = 0; i < peers; i++) {
    const profile = { ...host, name: i === 0 ? "West" : "East" };
    const id = useAppStore.getState().addTerminalTab(profile);
    const controller = getTerminalSessionController(id)!;
    controllers.push(controller);
    await controller.connect();
    const socket = TestTerminalSocket.instances[i];
    socket.open();
    socket.control({ type: "connect", session_id: i + 1, connection: profile });
    expect(controller.getSnapshot().status).toBe("connected");
  }
  useAppStore.getState().setBroadcastMode(true);
  render(<BroadcastPanel />);
  fireEvent.click(screen.getByRole("button", { name: "SELECT ALL" }));
  expect(useAppStore.getState().broadcastTargets.size).toBe(peers);

  const last = controllers[peers - 1];
  if (state === "reconnecting") {
    await act(async () => {
      TestTerminalSocket.instances[0].close();
      await last.connect();
      TestTerminalSocket.instances.slice(-1)[0].open();
    });
    expect(last.getSnapshot().status).toBe("connecting");
  } else if (state === "moving") {
    act(() => last.setHandoffBusy(true));
  } else if (state === "disconnected") {
    act(() => TestTerminalSocket.instances[0].close());
  } else if (state === "send throws") {
    vi.spyOn(TestTerminalSocket.instances[0], "send").mockImplementationOnce(() => {
      throw new Error("Socket unavailable");
    });
  }
  const input = screen.getByRole("textbox") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "echo demo" } });
  if (peers === 1) fireEvent.keyDown(input, { key: "Enter" });
  else fireEvent.click(screen.getByRole("button", { name: "Send broadcast" }));

  const received = TestTerminalSocket.instances.map((socket) => socket.input()).filter(Boolean);
  expect(received).toEqual(Array(delivered).fill("echo demo\n"));
  if (delivered === 0) {
    expect(notify).toHaveBeenCalledWith("Nothing sent. Skipped 1 (West). Check connections and try again.", "error");
    expect(input.value).toBe("echo demo");
  } else {
    if (peers === 1) expect(notify).toHaveBeenCalledWith("Sent to 1 terminal", "success");
    else {
      const skippedName = state === "send throws" ? "West" : "East";
      expect(notify).toHaveBeenCalledWith(`Sent to 1 terminal. Skipped 1 (${skippedName}).`, "info");
    }
    expect(input.value).toBe("");
  }
  if (state === "moving" && peers === 1) {
    act(() => last.setHandoffBusy(false));
    expect(TestTerminalSocket.instances[0].input()).toBe("");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(TestTerminalSocket.instances[0].input()).toBe("echo demo\n");
    expect(input.value).toBe("");
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("bounds skipped names and excludes commands and internal tab IDs", () => {
  const ids = ["A".repeat(90), "East", "West", "Fourth", "Fifth"].map((name) =>
    useAppStore.getState().addTerminalTab({ ...host, name }),
  );
  useAppStore.getState().setBroadcastMode(true);
  useAppStore.getState().setBroadcastTargets(ids);
  render(<BroadcastPanel />);
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: "echo draft" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(notify).toHaveBeenCalledWith(
    `Nothing sent. Skipped 5 (${"A".repeat(31)}…, East, West and 2 more). Check connections and try again.`,
    "error",
  );
});
