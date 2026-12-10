import { memo, useMemo, useRef } from "react";
import Papa from "papaparse";
import { useVirtualizer } from "@tanstack/react-virtual";
import { t } from "@/i18n";

const ROW_HEIGHT = 28;
const INDEX_COL_WIDTH = 44;
const MIN_COL_WIDTH = 72;
const MAX_COL_WIDTH = 280;
const CHAR_WIDTH = 7.6;
const CELL_PADDING = 20;
const SAMPLE_ROWS = 60;

interface ParsedTable {
  headers: string[];
  rows: string[][];
  colWidths: number[];
  delimiter: string;
}

function delimiterForPath(path: string): string {
  if (/\.tsv$/i.test(path)) return "\t";
  if (/\.psv$/i.test(path)) return "|";
  return "";
}

function parseTabular(text: string, path: string): ParsedTable {
  const clean = text.replace(/^\uFEFF/, "");
  if (!clean.trim()) return { headers: [], rows: [], colWidths: [], delimiter: "," };
  const forced = delimiterForPath(path);
  const parsed = Papa.parse<string[]>(clean, {
    delimiter: forced,
    delimitersToGuess: [",", "\t", ";", "|"],
    skipEmptyLines: "greedy",
  });
  const all = parsed.data.filter((row) => Array.isArray(row) && row.length > 0);
  if (all.length === 0) return { headers: [], rows: [], colWidths: [], delimiter: parsed.meta.delimiter || "," };

  const headers = all[0].map((cell) => String(cell ?? ""));
  const rows = all.slice(1);
  let colCount = headers.length;
  for (let i = 0; i < Math.min(rows.length, SAMPLE_ROWS); i++) {
    if (rows[i].length > colCount) colCount = rows[i].length;
  }
  while (headers.length < colCount) headers.push("");

  const colWidths = new Array<number>(colCount).fill(MIN_COL_WIDTH);
  for (let c = 0; c < colCount; c++) {
    let maxLen = headers[c].length;
    const limit = Math.min(rows.length, SAMPLE_ROWS);
    for (let r = 0; r < limit; r++) {
      const val = rows[r]?.[c];
      if (val && val.length > maxLen) maxLen = val.length;
    }
    const px = Math.round(maxLen * CHAR_WIDTH + CELL_PADDING);
    colWidths[c] = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, px));
  }
  return { headers, rows, colWidths, delimiter: parsed.meta.delimiter || "," };
}

export const TabularDataView = memo(function TabularDataView({ text, path }: { text: string; path: string }) {
  const table = useMemo(() => parseTabular(text, path), [text, path]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const virtualizer = useVirtualizer({
    count: table.rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 16,
  });

  if (table.headers.length === 0) {
    return <div className="rp-empty">{t("Empty table.")}</div>;
  }

  const gridTemplateColumns = `${INDEX_COL_WIDTH}px ${table.colWidths.map((w) => `${w}px`).join(" ")}`;
  const totalWidth = INDEX_COL_WIDTH + table.colWidths.reduce((sum, w) => sum + w, 0);

  return (
    <div className="tabular-view">
      <div className="tabular-meta">
        {t("{rows} rows · {cols} columns", { rows: table.rows.length, cols: table.headers.length })}
      </div>
      <div className="tabular-scroll" ref={scrollRef}>
        <div className="tabular-canvas" style={{ width: `${totalWidth}px` }}>
          <div className="tabular-row tabular-head" style={{ gridTemplateColumns }}>
            <div className="tabular-cell tabular-idx">#</div>
            {table.headers.map((header, i) => (
              <div key={i} className="tabular-cell" title={header}>
                {header || `col_${i + 1}`}
              </div>
            ))}
          </div>
          <div className="tabular-body" style={{ height: `${virtualizer.getTotalSize()}px` }}>
            {virtualizer.getVirtualItems().map((vRow) => {
              const row = table.rows[vRow.index] ?? [];
              return (
                <div
                  key={vRow.key}
                  className="tabular-row tabular-data-row"
                  style={{
                    gridTemplateColumns,
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
                  <div className="tabular-cell tabular-idx">{vRow.index + 1}</div>
                  {table.headers.map((_, c) => {
                    const val = row[c] ?? "";
                    return (
                      <div key={c} className="tabular-cell" title={val}>
                        {val}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
});
