import type { Frame, GrayFrame, Parameters } from "./types.ts";
import { composite, rgb, roundEven, smoothstep } from "./math.ts";
import { bayerMatrices, pairRanksForStrength, quantizationTables } from "./screens.ts";
import { gaussianBlur } from "./blur.ts";
import { BLUE_NOISE_SIZE, blueNoiseRanks } from "./blue-noise.ts";
import { dotScreen } from "./dot-screen.ts";
import { floydSteinberg } from "./error-diffusion.ts";

function lumaSum(r: number, g: number, b: number): number {
  return r * 19595 + g * 38470 + b * 7471;
}

export function tonalBase(frame: Frame, p: Parameters): Uint8Array {
  const gray = new Uint8Array(frame.width * frame.height),
    background = rgb(p.background);
  let total = 0;
  for (let i = 0; i < gray.length; i++) {
    const offset = i * 4,
      alpha = frame.rgba[offset + 3];
    const r = composite(frame.rgba[offset], background[0], alpha);
    const g = composite(frame.rgba[offset + 1], background[1], alpha);
    const b = composite(frame.rgba[offset + 2], background[2], alpha);
    gray[i] = Math.floor((lumaSum(r, g, b) + 32768) / 65536);
    total += gray[i];
  }
  const mean = Math.floor(total / gray.length + 0.5),
    contrast = Math.fround(p.contrast);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let index = 0;
    while (index < p.curve.length - 2 && p.curve[index + 1][0] <= v / 255)
      index++;
    const [x0, y0] = p.curve[index],
      [x1, y1] = p.curve[index + 1];
    lut[v] = roundEven(255 * (y0 + ((y1 - y0) * (v / 255 - x0)) / (x1 - x0)));
  }
  for (let i = 0; i < gray.length; i++) {
    const adjusted = Math.max(
      0,
      Math.min(
        255,
        Math.trunc(
          Math.fround(mean + Math.fround(contrast * (gray[i] - mean))),
        ),
      ),
    );
    gray[i] = lut[adjusted];
  }
  return gray;
}

export function screenGray(
  base: Uint8Array,
  width: number,
  height: number,
  p: Parameters,
): GrayFrame {
  if (p.screen === 0) return { width, height, gray: base.slice() };
  let sampled = base;
  if ((p.ditherMethod === "bayer" || p.ditherMethod === "dot") && p.cellSize > 1) {
    sampled = new Uint8Array(base.length);
    for (let top = 0; top < height; top += p.cellSize) {
      for (let left = 0; left < width; left += p.cellSize) {
        const bottom = Math.min(top + p.cellSize, height),
          right = Math.min(left + p.cellSize, width);
        let sum = 0;
        for (let y = top; y < bottom; y++)
          for (let x = left; x < right; x++) sum += base[y * width + x];
        const average = roundEven(sum / ((bottom - top) * (right - left)));
        for (let y = top; y < bottom; y++)
          sampled.fill(average, y * width + left, y * width + right);
      }
    }
  }
  const pairedTones = p.ditherMethod === "bayer" ? sampled : base;
  const blur = gaussianBlur(base, width, height, p.blur);
  const bayer = bayerMatrices[p.bayerSize];
  const blueNoise = p.ditherMethod === "blue-noise";
  const dot = p.ditherMethod === "dot" ? dotScreen(p.palette, p.cellSize) : undefined;
  const diffused = p.ditherMethod === "floyd-steinberg"
    ? floydSteinberg(base, width, height, p.palette)
    : undefined;
  const regular = diffused
    ? undefined
    : dot?.table ?? quantizationTables(p.palette, blueNoise ? blueNoiseRanks.length : bayer.length ** 2);
  const pairedRanks = pairRanksForStrength(p.pairs);
  const paired = quantizationTables(p.palette, pairedRanks.length);
  const tone = new Uint8Array(256),
    protection = new Uint8Array(256),
    signature = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    tone[v] = roundEven(
      255 *
        smoothstep(p.shadows[0], p.shadows[1], v / 255) *
        (1 - smoothstep(p.shadows[2], p.shadows[3], v / 255)),
    );
    protection[v] = roundEven(255 * (1 - p.protection * smoothstep(4, 18, v)));
    signature[v] = roundEven(
      255 *
        p.pairs *
        smoothstep(p.signature[0], p.signature[1], v / 255) *
        (1 - smoothstep(p.signature[2], p.signature[3], v / 255)),
    );
  }
  const gray = new Uint8Array(base.length);
  const columns = new Uint32Array(width);
  for (let x = 0; x < width; x++)
    columns[x] = Math.floor(x / p.cellSize);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / p.cellSize),
      bayerRow = bayer[row % bayer.length],
      blueNoiseRowOffset = (row % BLUE_NOISE_SIZE) * BLUE_NOISE_SIZE,
      dotRowOffset = dot ? (y % dot.pitch) * dot.pitch : 0,
      pairedRowOffset = (row % 16) * 16;
    for (let x = 0; x < width; x++) {
      const i = y * width + x,
        v = base[i],
        column = columns[x];
      const weight = Math.floor(
        (tone[v] * protection[Math.abs(v - blur[i])]) / 255,
      );
      let rank: number;
      if (dot) rank = dotRowOffset + (x % dot.pitch);
      else if (blueNoise) rank = blueNoiseRanks[blueNoiseRowOffset + (column % BLUE_NOISE_SIZE)];
      else rank = bayerRow[column % bayer.length];
      // Cell averages drive quantization; masks and blending use the source tone.
      const referenceLevel = diffused ? diffused[i] : regular![rank * 256 + sampled[i]];
      const reference = composite(referenceLevel, v, weight);
      const pairs = composite(
        paired[pairedRanks[pairedRowOffset + (column % 16)] * 256 + pairedTones[i]],
        v,
        weight,
      );
      const treated = composite(pairs, reference, signature[v]);
      gray[i] =
        p.screen === 1
          ? treated
          : composite(treated, v, roundEven(p.screen * 255));
    }
  }
  return { width, height, gray };
}
export function duotone(
  frame: GrayFrame,
  shadow: string,
  highlight: string,
): Frame {
  const dark = rgb(shadow),
    light = rgb(highlight),
    rgba = new Uint8ClampedArray(frame.gray.length * 4);
  const tables = dark.map((a, c) =>
    Uint8Array.from({ length: 256 }, (_, v) =>
      roundEven(a + ((light[c] - a) * v) / 255),
    ),
  );
  for (let i = 0; i < frame.gray.length; i++) {
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = tables[c][frame.gray[i]];
    rgba[i * 4 + 3] = 255;
  }
  return { width: frame.width, height: frame.height, rgba };
}

export function colorize(gray: GrayFrame, source: Frame, p: Parameters): Frame {
  if (!p.preserveColors) return duotone(gray, p.shadow, p.highlight);

  const rgba = new Uint8ClampedArray(gray.gray.length * 4);
  const background = rgb(p.background);
  for (let i = 0; i < gray.gray.length; i++) {
    const offset = i * 4;
    const alpha = source.rgba[offset + 3];
    const r = composite(source.rgba[offset], background[0], alpha);
    const g = composite(source.rgba[offset + 1], background[1], alpha);
    const b = composite(source.rgba[offset + 2], background[2], alpha);
    const luma = lumaSum(r, g, b) / 65536;
    const target = gray.gray[i];
    const below = luma - Math.min(r, g, b);
    const above = Math.max(r, g, b) - luma;
    // Scale all chroma differences together when the new luma would clip.
    const chroma = Math.min(
      below > target ? target / below : 1,
      above > 255 - target ? (255 - target) / above : 1,
    );
    rgba[offset] = target + (r - luma) * chroma;
    rgba[offset + 1] = target + (g - luma) * chroma;
    rgba[offset + 2] = target + (b - luma) * chroma;
    rgba[offset + 3] = 255;
  }
  return { width: gray.width, height: gray.height, rgba };
}

export function treat(frame: Frame, p: Parameters): GrayFrame {
  return screenGray(tonalBase(frame, p), frame.width, frame.height, p);
}
