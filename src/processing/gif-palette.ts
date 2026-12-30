type Channels = [number, number, number];
type ColorBin = { color: Channels; count: number };

const BIN_COUNT = 32 ** 3;
const COLORS = 256;
const binIndex = (r: number, g: number, b: number) =>
  ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

function colorBox(bins: ColorBin[]) {
  const low = [255, 255, 255], high = [0, 0, 0];
  const sum: Channels = [0, 0, 0];
  let count = 0;
  for (const bin of bins) {
    count += bin.count;
    for (let c = 0; c < 3; c++) {
      low[c] = Math.min(low[c], bin.color[c]);
      high[c] = Math.max(high[c], bin.color[c]);
      sum[c] += bin.color[c] * bin.count;
    }
  }
  const ranges = high.map((value, c) => value - low[c]);
  const range = Math.max(...ranges);
  return { bins, count, sum, channel: ranges.indexOf(range), score: range ** 2 * count };
}

/** One adaptive palette for the loop keeps GIF colors stable between frames. */
export function gifColorPalette(frames: Iterable<Uint8ClampedArray>) {
  const counts = new Uint32Array(BIN_COUNT);
  const sums = new Uint32Array(BIN_COUNT * 3);
  for (const rgba of frames) {
    const stride = Math.ceil(rgba.length / 4 / 65536) | 1;
    for (let offset = 0; offset < rgba.length; offset += stride * 4) {
      const r = rgba[offset], g = rgba[offset + 1], b = rgba[offset + 2];
      const bin = binIndex(r, g, b);
      counts[bin]++;
      sums[bin * 3] += r;
      sums[bin * 3 + 1] += g;
      sums[bin * 3 + 2] += b;
    }
  }

  const byIndex = new Array<ColorBin | undefined>(BIN_COUNT);
  const bins: ColorBin[] = [];
  for (let i = 0; i < BIN_COUNT; i++) {
    const count = counts[i];
    if (!count) continue;
    const color: Channels = [sums[i * 3] / count, sums[i * 3 + 1] / count, sums[i * 3 + 2] / count];
    const bin = { color, count };
    byIndex[i] = bin;
    bins.push(bin);
  }

  const boxes = [colorBox(bins)];
  while (boxes.length < COLORS) {
    let largest = 0;
    for (let i = 1; i < boxes.length; i++)
      if (boxes[i].score > boxes[largest].score) largest = i;
    const box = boxes[largest];
    if (box.score === 0) break;
    box.bins.sort((a, b) => a.color[box.channel] - b.color[box.channel]);
    let leftCount = 0, middle = 0;
    while (leftCount * 2 < box.count && middle < box.bins.length - 1)
      leftCount += box.bins[middle++].count;
    boxes[largest] = colorBox(box.bins.slice(0, middle));
    boxes.push(colorBox(box.bins.slice(middle)));
  }

  const palette = new Uint8Array(COLORS * 3);
  boxes.forEach(({ sum, count }, i) => {
    for (let c = 0; c < 3; c++) palette[i * 3 + c] = Math.round(sum[c] / count);
  });

  const nearest = new Uint8Array(BIN_COUNT);
  for (let i = 0; i < BIN_COUNT; i++) {
    const [r, g, b] = byIndex[i]?.color ?? [
      ((i >> 10) & 31) * 8 + 3.5,
      ((i >> 5) & 31) * 8 + 3.5,
      (i & 31) * 8 + 3.5,
    ];
    let best = Infinity;
    for (let j = 0; j < boxes.length; j++) {
      const offset = j * 3;
      const distance = 2 * (r - palette[offset]) ** 2
        + 4 * (g - palette[offset + 1]) ** 2
        + (b - palette[offset + 2]) ** 2;
      if (distance < best) {
        best = distance;
        nearest[i] = j;
      }
    }
  }

  return {
    palette,
    indexFrame(rgba: Uint8ClampedArray): Uint8Array {
      const index = new Uint8Array(rgba.length / 4);
      for (let i = 0; i < index.length; i++) {
        const offset = i * 4;
        index[i] = nearest[binIndex(rgba[offset], rgba[offset + 1], rgba[offset + 2])];
      }
      return index;
    },
  };
}
