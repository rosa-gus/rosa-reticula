import { roundEven } from "./math.ts";

export function floydSteinberg(
  base: Uint8Array,
  width: number,
  height: number,
  palette: readonly number[],
): Uint8Array {
  const levels = palette.map((level) => roundEven(level * 255));
  // Index by twice the input so each midpoint between byte levels is exact.
  const nearest = new Uint8Array(511);
  let level = 0;
  for (let value = 0; value < nearest.length; value++) {
    while (level < levels.length - 1 && value > levels[level] + levels[level + 1])
      level++;
    nearest[value] = levels[level];
  }

  const gray = new Uint8Array(base.length);
  // One padding slot on either end absorbs errors that leave the image.
  let current = new Float64Array(width + 2);
  let next = new Float64Array(width + 2);
  for (let y = 0; y < height; y++) {
    const direction = y % 2 === 0 ? 1 : -1;
    const start = direction === 1 ? 1 : width;
    const end = direction === 1 ? width + 1 : 0;
    for (let x = start; x !== end; x += direction) {
      const i = y * width + x - 1;
      const value = base[i] + current[x];
      const quantized = nearest[Math.max(0, Math.min(510, Math.ceil(value * 2)))];
      gray[i] = quantized;
      const error = (value - quantized) / 16;
      current[x + direction] += error * 7;
      next[x - direction] += error * 3;
      next[x] += error * 5;
      next[x + direction] += error;
    }
    [current, next] = [next, current];
    next.fill(0);
  }
  return gray;
}
