import { describe, expect, it } from "vitest";

import {
  emptyLoopCells,
  LOOP_CAPACITY,
  LOOP_COLS,
  LOOP_ROWS,
  loopCell,
  stripOrder,
  type LoopCell,
} from "./loop-layout";

const cellKey = ({ row, col }: LoopCell) => `${row},${col}`;

function isEdgeCell({ row, col }: LoopCell): boolean {
  const inBounds = row >= 1 && row <= LOOP_ROWS && col >= 1 && col <= LOOP_COLS;
  const onEdge = row === 1 || row === LOOP_ROWS || col === 1 || col === LOOP_COLS;
  return inBounds && onEdge;
}

function allGridEdgeKeys(): Set<string> {
  const keys = new Set<string>();
  for (let row = 1; row <= LOOP_ROWS; row++) {
    for (let col = 1; col <= LOOP_COLS; col++) {
      if (isEdgeCell({ row, col })) {
        keys.add(cellKey({ row, col }));
      }
    }
  }
  return keys;
}

describe("loopCell — 8 × 7 perimeter placement", () => {
  it("26 letters fill all 26 perimeter cells of the 8 × 7 grid exactly once", () => {
    expect(LOOP_COLS).toBe(8);
    expect(LOOP_ROWS).toBe(7);
    expect(LOOP_CAPACITY).toBe(26);

    const cells = Array.from({ length: 26 }, (_, i) => loopCell(i, 26));

    expect(cells.every(isEdgeCell)).toBe(true);
    expect(new Set(cells.map(cellKey))).toEqual(allGridEdgeKeys());
    expect(emptyLoopCells(26)).toEqual([]);
  });

  it("25 letters leave one empty plate at the last slot", () => {
    const letters25 = Array.from({ length: 25 }, (_, i) => loopCell(i, 25));
    const letters26 = Array.from({ length: 26 }, (_, i) => loopCell(i, 26));
    const empties = emptyLoopCells(25);

    expect(letters25).toEqual(letters26.slice(0, 25));
    expect(empties).toHaveLength(1);
    expect(empties[0]).toEqual(letters26[25]);
    expect(empties[0]).toEqual({ row: 2, col: 1 });

    const combined = new Set([...letters25, ...empties].map(cellKey));
    expect(combined).toEqual(allGridEdgeKeys());
  });

  it("starts at top-left and proceeds continuously clockwise", () => {
    const cells = Array.from({ length: 26 }, (_, i) => loopCell(i, 26));

    // Four corners and end of loop (just below top-left)
    expect(cells[0]).toEqual({ row: 1, col: 1 });
    expect(cells[7]).toEqual({ row: 1, col: 8 });
    expect(cells[13]).toEqual({ row: 7, col: 8 });
    expect(cells[20]).toEqual({ row: 7, col: 1 });
    expect(cells[25]).toEqual({ row: 2, col: 1 });

    // Every consecutive pair of cells (including 25 -> 0) is edge-adjacent.
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i];
      const b = cells[(i + 1) % cells.length];
      const manhattan = Math.abs(a.row - b.row) + Math.abs(a.col - b.col);
      expect(manhattan, `step ${i} -> ${(i + 1) % cells.length}`).toBe(1);
    }

    // Screen angle around the center (row 4, col 4.5) increases clockwise at each step.
    const centerRow = (LOOP_ROWS + 1) / 2;
    const centerCol = (LOOP_COLS + 1) / 2;
    const baseAngle = Math.atan2(cells[0].row - centerRow, cells[0].col - centerCol);
    const clockwiseAngles = cells.map(({ row, col }) => {
      const raw = Math.atan2(row - centerRow, col - centerCol) - baseAngle;
      return raw < 0 ? raw + 2 * Math.PI : raw;
    });

    for (let i = 1; i < clockwiseAngles.length; i++) {
      expect(clockwiseAngles[i]).toBeGreaterThan(clockwiseAngles[i - 1]);
    }
  });

  it("throws RangeError on invalid index or count", () => {
    expect(() => loopCell(-1, 26)).toThrow(RangeError);
    expect(() => loopCell(26, 26)).toThrow(RangeError);
    expect(() => loopCell(25, 25)).toThrow(RangeError);
    expect(() => loopCell(0, 27)).toThrow(RangeError);
    expect(() => emptyLoopCells(27)).toThrow(RangeError);
  });
});

describe("stripOrder — horizontal strip order on short viewports", () => {
  it("moves active letter near the visible start while preserving a bijection of all letters", () => {
    for (const activeIndex of [0, 3, 19, 25]) {
      const orders = Array.from({ length: 26 }, (_, i) => stripOrder(i, 26, activeIndex));
      expect(orders[activeIndex]).toBe(2);
      expect(new Set(orders).size).toBe(26);
    }
  });

  it("preserves natural alphabet order when no letter is active", () => {
    const orders = Array.from({ length: 26 }, (_, i) => stripOrder(i, 26, -1));
    expect(orders).toEqual(Array.from({ length: 26 }, (_, i) => i));
  });
});
