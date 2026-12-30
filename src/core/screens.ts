import { roundEven } from "./math.ts";

export const DEFAULT_CELL_SIZE = 1;
export const MAX_CELL_SIZE = 8;
export const DEFAULT_BAYER_SIZE = 4;
export const ORIGINAL_PAIR_STRENGTH = 0.85;

const originalPairCount = 4;
const maxPairCount = 16;

const bayer2 = [[0, 2], [3, 1]];

function expandBayer(matrix: readonly (readonly number[])[]): number[][] {
  const size = matrix.length;
  return Array.from({ length: size * 2 }, (_, y) =>
    Array.from({ length: size * 2 }, (_, x) =>
      4 * matrix[y % size][x % size] + bayer2[Math.floor(y / size)][Math.floor(x / size)],
    ),
  );
}

const bayer4 = expandBayer(bayer2);
export const bayerMatrices = { 2: bayer2, 4: bayer4, 8: expandBayer(bayer4) };

function pairScreen(pairCount: number): Uint8Array {
  const ranks = new Uint8Array(256);
  for (let cy = 0; cy < 4; cy++)
    for (let cx = 0; cx < 4; cx++) {
      const cell = bayer4.map((row) => [...row]),
        rank = bayer4[cy][cx];
      if (rank < pairCount) {
        // Rotate each additional group of four to keep both pair axes dispersed.
        const direction = (rank + Math.floor(rank / 4)) % 4;
        const [dx, dy] = [
          [1, 0],
          [0, 1],
          [3, 0],
          [0, 3],
        ][direction];
        [cell[2][2], cell[dy][dx]] = [cell[dy][dx], cell[2][2]];
      }
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++)
          ranks[(cy * 4 + y) * 16 + cx * 4 + x] = cell[y][x] * 16 + rank;
    }
  return ranks;
}

const pairScreens = Array.from(
  { length: maxPairCount - originalPairCount + 1 },
  (_, extraPairs) => pairScreen(originalPairCount + extraPairs),
);

export function pairRanksForStrength(strength: number): Uint8Array {
  const density = Math.max(0, (strength - ORIGINAL_PAIR_STRENGTH) / (1 - ORIGINAL_PAIR_STRENGTH));
  const extraPairs = Math.round(density * (maxPairCount - originalPairCount));
  return pairScreens[extraPairs];
}

export function quantizationTables(
  palette: readonly number[],
  count: number,
): Uint8Array {
  const table = new Uint8Array(count * 256);
  for (let v = 0; v < 256; v++) {
    const value = v / 255;
    let lower = 0;
    while (lower < palette.length - 2 && palette[lower + 1] <= value) lower++;
    const low = palette[lower],
      high = palette[lower + 1],
      fraction = (value - low) / (high - low);
    for (let rank = 0; rank < count; rank++)
      table[rank * 256 + v] = roundEven(
        255 * (fraction > (rank + 0.5) / count ? high : low),
      );
  }
  return table;
}
