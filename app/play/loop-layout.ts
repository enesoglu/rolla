/**
 * 8 × 7 dikdörtgen harf halkasının saf yerleşim hesabı.
 *
 * 8 sütun × 7 satırlık ızgaranın kenarı tam 26 hücredir:
 * üst kenar 8 + sağ kenar 6 + alt kenar 7 + sol kenar 5 = 26.
 * İçteki 6 × 5 alan (sütun 2..7, satır 2..6) ipucuna ayrılır.
 */

export const LOOP_COLS = 8;
export const LOOP_ROWS = 7;
export const LOOP_CAPACITY = 2 * LOOP_COLS + 2 * (LOOP_ROWS - 2);

export type LoopCell = {
  /** 1-tabanlı CSS Grid satırı (1..7). */
  row: number;
  /** 1-tabanlı CSS Grid sütunu (1..8). */
  col: number;
};

function assertValidCount(count: number): void {
  if (!Number.isInteger(count) || count < 0 || count > LOOP_CAPACITY) {
    throw new RangeError(`Harf sayısı 0..${LOOP_CAPACITY} aralığında tam sayı olmalı: ${count}`);
  }
}

function perimeterCell(slot: number): LoopCell {
  // Üst kenar: sol üstten (1, 1) sağ üste (1, 8)
  if (slot < LOOP_COLS) {
    return { row: 1, col: slot + 1 };
  }

  // Sağ kenar: (2, 8) -> (7, 8)
  const rightEnd = LOOP_COLS + LOOP_ROWS - 1;
  if (slot < rightEnd) {
    return { row: slot - LOOP_COLS + 2, col: LOOP_COLS };
  }

  // Alt kenar: (7, 7) -> (7, 1)
  const bottomEnd = rightEnd + LOOP_COLS - 1;
  if (slot < bottomEnd) {
    return { row: LOOP_ROWS, col: LOOP_COLS - (slot - rightEnd + 1) };
  }

  // Sol kenar: (6, 1) -> (2, 1)
  return { row: LOOP_ROWS - (slot - bottomEnd + 1), col: 1 };
}

/**
 * Verilen harf indeksini ve toplam harf sayısını 8 × 7 ızgaranın kenarındaki
 * hücreye eşler. Sol üstten (satır 1, sütun 1) başlar ve saat yönünde ilerler.
 */
export function loopCell(index: number, count: number): LoopCell {
  assertValidCount(count);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError(`Harf indeksi 0..${count - 1} aralığında tam sayı olmalı: ${index}`);
  }
  return perimeterCell(index);
}

/**
 * Alfabe 26 harften kısaysa (ör. 25 harfli İngilizce alfabe) kenarın sonunda
 * boş plaka olarak kalacak hücreleri saat yönü sırasıyla döner.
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
 * Kısa görünür yükseklikte (klavye açıkken) yatay şeritteki CSS `order` değeri:
 * aktif harf baştan üçüncü yuvaya (önceki iki harfin hemen sağına) yerleşir,
 * böylece JS olmadan görünür alanda kalır ve tüm halka saat yönünde sarar.
 */
export function stripOrder(index: number, count: number, activeIndex: number): number {
  if (activeIndex < 0 || count <= 1) return index;
  const lead = Math.min(2, count - 1);
  return (((index - activeIndex + lead) % count) + count) % count;
}
