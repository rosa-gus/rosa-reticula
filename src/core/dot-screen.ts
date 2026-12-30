import { roundEven } from "./math.ts";

const samplesPerSide = 4;
const samplesPerPixel = samplesPerSide ** 2;
// Four pixels between centers at the smallest setting leaves room to draw a dot.
const minimumPitch = 4;

type DotScreen = { pitch: number; table: Uint8Array };
let cached: { key: string; screen: DotScreen } | undefined;

export function dotScreen(palette: readonly number[], cellSize: number): DotScreen {
  const pitch = minimumPitch * cellSize;
  const key = `${pitch}:${palette.join(",")}`;
  if (cached?.key === key) return cached.screen;

  const side = pitch * samplesPerSide;
  const sampleCount = side ** 2;
  // Center on a pixel so the tightest dots do not split across a 2×2 block.
  const center = side + samplesPerSide;
  const samples = Array.from({ length: sampleCount }, (_, i) => {
    const x = i % side, y = Math.floor(i / side);
    const dx = Math.abs(2 * x + 1 - center), dy = Math.abs(2 * y + 1 - center);
    const radiusSquared = Math.min(dx, 2 * side - dx) ** 2 + Math.min(dy, 2 * side - dy) ** 2;
    const pixel = Math.floor(y / samplesPerSide) * pitch + Math.floor(x / samplesPerSide);
    const offset = pixel * samplesPerPixel + (y % samplesPerSide) * samplesPerSide + x % samplesPerSide;
    return { radiusSquared, offset };
  });
  samples.sort((a, b) => a.radiusSquared - b.radiusSquared);

  const starts = new Uint16Array(sampleCount);
  const ringWeights = new Float64Array(sampleCount);
  // Equal distances share coverage so a growing dot remains symmetric.
  for (let start = 0; start < sampleCount;) {
    let end = start + 1;
    while (end < sampleCount && samples[end].radiusSquared === samples[start].radiusSquared) end++;
    for (let i = start; i < end; i++) {
      starts[samples[i].offset] = start;
      ringWeights[samples[i].offset] = 1 / (end - start);
    }
    start = end;
  }

  const table = new Uint8Array(pitch ** 2 * 256);
  let lower = 0;
  for (let value = 0; value < 256; value++) {
    const tone = value / 255;
    while (lower < palette.length - 2 && palette[lower + 1] <= tone) lower++;
    const low = palette[lower], high = palette[lower + 1];
    const coveredSamples = sampleCount * (tone - low) / (high - low);
    for (let pixel = 0; pixel < pitch ** 2; pixel++) {
      const start = pixel * samplesPerPixel;
      let covered = 0;
      for (let i = start; i < start + samplesPerPixel; i++)
        covered += Math.max(0, Math.min(1, (coveredSamples - starts[i]) * ringWeights[i]));
      table[pixel * 256 + value] = roundEven(255 * (low + (high - low) * covered / samplesPerPixel));
    }
  }

  const screen = { pitch, table };
  cached = { key, screen };
  return screen;
}
