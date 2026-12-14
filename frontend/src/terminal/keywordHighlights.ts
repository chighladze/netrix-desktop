import type { IDisposable, IMarker, Terminal } from "xterm";
import type { HighlightRule } from "../state/store";

interface HighlightedRow {
  marker: IMarker;
  decorations: IDisposable[];
  onTrim: IDisposable;
}

function release(row: HighlightedRow) {
  row.onTrim.dispose();
  // Remove decorations while the marker still has its original line number.
  for (const decoration of row.decorations) decoration.dispose();
  row.marker.dispose();
}

/** Each highlighted line owns one marker, independent of search and other addons. */
export class KeywordHighlights {
  private readonly rows: HighlightedRow[] = [];
  private readonly rules: HighlightRule[];

  constructor(private readonly term: Terminal, rules: readonly HighlightRule[]) {
    this.rules = rules.filter(rule => rule.isActive && rule.keyword.length > 0);
  }

  // xterm adjusts marker.line when scrollback moves. Read its live position.
  private lowerBound(line: number) {
    let low = 0;
    let high = this.rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (this.rows[mid].marker.line < line) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  refresh(start: number, end: number) {
    if (!this.rules.length) return;
    const buffer = this.term.buffer.active;
    if (buffer.type === "alternate") return;
    const first = Math.max(0, Math.min(start, end));
    const last = Math.min(buffer.length - 1, Math.max(start, end));
    let index = this.lowerBound(first);
    for (let line = first; line <= last; line++) {
      while (this.rows[index]?.marker.line === line) {
        release(this.rows.splice(index, 1)[0]);
      }
      const text = buffer.getLine(line)?.translateToString(true);
      if (!text) continue;
      let row: HighlightedRow | undefined;
      for (const rule of this.rules) {
        for (let pos = text.indexOf(rule.keyword); pos >= 0; pos = text.indexOf(rule.keyword, pos + 1)) {
          if (!row) {
            const marker = this.term.registerMarker(line - buffer.baseY - buffer.cursorY);
            if (!marker) break;
            const onTrim = marker.onDispose(() => {
              // xterm also removes the associated decorations on buffer trim.
              const removed = this.rows.findIndex(item => item.marker === marker);
              if (removed >= 0) this.rows.splice(removed, 1);
            });
            row = { marker, decorations: [], onTrim };
            this.rows.splice(index++, 0, row);
          }
          const decoration = this.term.registerDecoration({
            marker: row.marker,
            x: pos,
            width: rule.keyword.length,
            ...(rule.highlightType === "foreground"
              ? { foregroundColor: rule.color }
              : { backgroundColor: rule.color + "44" }),
          });
          if (decoration) row.decorations.push(decoration);
        }
      }
    }
  }

  clear() {
    while (this.rows.length) release(this.rows.pop()!);
  }
}
