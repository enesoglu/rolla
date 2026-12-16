/**
 * Pure layout math for the 8 × 7 rectangular letter loop.
 *
 * The perimeter of an 8-column × 7-row grid is exactly 26 cells:
 * top edge 8 + right edge 6 + bottom edge 7 + left edge 5 = 26.
 * The inner 6 × 5 area (cols 2..7, rows 2..6) holds the clue.
 */

export const LOOP_COLS = 8;
export const LOOP_ROWS = 7;
export const LOOP_CAPACITY = 2 * LOOP_COLS + 2 * (LOOP_ROWS - 2);

export type LoopCell = {
  /** 1-based CSS Grid row (1..7). */
  row: number;
  /** 1-based CSS Grid column (1..8). */
  col: number;
};

function assertValidCount(count: number): void {
  if (!Number.isInteger(count) || count < 0 || count > LOOP_CAPACITY) {
    throw new RangeError(`Letter count must be an integer in 0..${LOOP_CAPACITY}: ${count}`);
  }
}

function perimeterCell(slot: number): LoopCell {
  // Top edge: top-left (1, 1) to top-right (1, 8)
  if (slot < LOOP_COLS) {
    return { row: 1, col: slot + 1 };
  }

  // Right edge: (2, 8) -> (7, 8)
  const rightEnd = LOOP_COLS + LOOP_ROWS - 1;
  if (slot < rightEnd) {
    return { row: slot - LOOP_COLS + 2, col: LOOP_COLS };
  }

  // Bottom edge: (7, 7) -> (7, 1)
  const bottomEnd = rightEnd + LOOP_COLS - 1;
  if (slot < bottomEnd) {
    return { row: LOOP_ROWS, col: LOOP_COLS - (slot - rightEnd + 1) };
  }

  // Left edge: (6, 1) -> (2, 1)
  return { row: LOOP_ROWS - (slot - bottomEnd + 1), col: 1 };
}

/**
 * Maps a letter index and total count to a cell on the perimeter of the 8 × 7
 * grid. Starts at top-left (row 1, col 1) and proceeds clockwise.
 */
export function loopCell(index: number, count: number): LoopCell {
  assertValidCount(count);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError(`Letter index must be an integer in 0..${count - 1}: ${index}`);
  }
  return perimeterCell(index);
}

/**
 * When the alphabet is shorter than 26 letters (e.g., 25-letter English
 * alphabet), returns the remaining perimeter cells as empty plates in clockwise
 * order.
 */
export function emptyLoopCells(count: number): LoopCell[] {
  assertValidCount(count);
  const cells: LoopCell[] = [];
  for (let slot = count; slot < LOOP_CAPACITY; slot++) {
    cells.push(perimeterCell(slot));
  }
  return cells;
}

/**
 * CSS `order` value in the horizontal strip on short viewports (keyboard open):
 * places the active letter at the third slot from the start (right after the
 * two preceding letters), keeping it visible without JS while wrapping the
 * whole loop clockwise.
 */
export function stripOrder(index: number, count: number, activeIndex: number): number {
  if (activeIndex < 0 || count <= 1) return index;
  const lead = Math.min(2, count - 1);
  return (((index - activeIndex + lead) % count) + count) % count;
}
