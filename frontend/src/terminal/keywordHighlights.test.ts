import { describe, expect, it, vi } from "vitest";
import { Terminal } from "xterm";
import type { HighlightRule } from "../state/store";
import { KeywordHighlights } from "./keywordHighlights";

const rule: HighlightRule = {
  id: "test",
  keyword: "WARN",
  isActive: true,
  highlightType: "foreground",
  color: "#cc8800",
};

function write(term: Terminal, text: string) {
  return new Promise<void>(resolve => term.write(text, resolve));
}

describe("keyword highlights with the xterm buffer", () => {
  it("replaces every match on the same row without accumulating markers", async () => {
    const term = new Terminal({ allowProposedApi: true });
    try {
      await write(term, "WARN WARN");
      const other = term.registerMarker(0);
      const highlights = new KeywordHighlights(term, [rule]);
      const register = vi.spyOn(term, "registerDecoration");
      highlights.refresh(0, 0);
      expect(register.mock.calls.map(([options]) => options.x)).toEqual([0, 5]);
      const removed = vi.fn();
      register.mock.results[0].value.onDispose(removed);
      register.mockRestore();
      for (let i = 0; i < 1000; i++) highlights.refresh(0, 0);
      expect(removed).toHaveBeenCalledTimes(1);
      expect(term.markers).toHaveLength(2);
      await write(term, "\r\x1b[2KOK");
      highlights.refresh(0, 0);
      expect(term.markers).toEqual([other]);
      highlights.clear();
      expect(other?.isDisposed).toBe(false);
    } finally {
      term.dispose();
    }
  });

  it("follows scrolling markers, clears on rule changes and tolerates buffer resets", async () => {
    const term = new Terminal({ allowProposedApi: true, rows: 2, scrollback: 1 });
    try {
      const highlights = new KeywordHighlights(term, [rule]);
      await write(term, "WARN\r\nWARN\r\nWARN");
      highlights.refresh(0, 2);
      expect(term.markers).toHaveLength(3);
      await write(term, "\r\nOK");
      expect(term.markers).toHaveLength(2);
      highlights.refresh(1, 2);
      expect(term.markers.map(m => m.line)).toEqual([0, 1]);
      highlights.clear();
      expect(term.markers).toHaveLength(0);
      new KeywordHighlights(term, [{ ...rule, isActive: false }, { ...rule, keyword: "" }]).refresh(0, 2);
      expect(term.markers).toHaveLength(0);
      highlights.refresh(0, 2);
      term.reset();
      highlights.clear();
      expect(term.markers).toHaveLength(0);
    } finally {
      term.dispose();
    }
  });
});
