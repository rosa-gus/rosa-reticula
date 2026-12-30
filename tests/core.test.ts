import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { tonalBase, screenGray, duotone, colorize } from '../src/core/pipeline.ts'
import { gaussianBlur } from '../src/core/blur.ts'
import { bayerMatrices, ORIGINAL_PAIR_STRENGTH, pairRanksForStrength } from '../src/core/screens.ts'
import { BLUE_NOISE_SIZE, blueNoiseRanks } from '../src/core/blue-noise.ts'
import { dotScreen } from '../src/core/dot-screen.ts'
import { floydSteinberg } from '../src/core/error-diffusion.ts'
import { original, profiles, copyRecipe } from '../src/profiles/registry.ts'
import { parseRecipe, validateParameters } from '../src/profiles/schema.ts'

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/pillow-12.3.0.json', import.meta.url), 'utf8'))
for (const fixture of fixtures.cases) {
  test(`Python parity: ${fixture.name}`, () => {
    const frame = { width: fixture.width, height: fixture.height, rgba: new Uint8ClampedArray(fixture.rgba) }
    const base = tonalBase(frame, original)
    assert.deepEqual([...base], fixture.base, 'tonal base')
    const gray = screenGray(base, frame.width, frame.height, original)
    assert.deepEqual([...gray.gray], fixture.gray, 'treated grayscale')
    const mapped = duotone(gray, original.shadow, original.highlight)
    assert.deepEqual([...mapped.rgba].filter((_, i) => i % 4 !== 3), fixture.rgb, 'duotone')
    for (const [radius, pixels] of Object.entries(fixture.blur)) {
      assert.deepEqual([...gaussianBlur(base, frame.width, frame.height, Number(radius))], pixels, `blur radius ${radius}`)
    }
  })
}
test('pair density increases above the original strength and preserves the rank permutation', () => {
  const ranks = Array.from({ length: 256 }, (_, i) => i)
  const originalRanks = pairRanksForStrength(ORIGINAL_PAIR_STRENGTH)
  assert.deepEqual(pairRanksForStrength(0), originalRanks)
  const changedPositions = (screen: Uint8Array) => screen.filter((rank, i) => rank !== originalRanks[i]).length
  assert.equal(changedPositions(pairRanksForStrength(0.9)), 8)
  assert.equal(changedPositions(pairRanksForStrength(1)), 24)
  for (let step = 85; step <= 100; step++) {
    assert.deepEqual([...pairRanksForStrength(step / 100)].sort((a, b) => a - b), ranks)
  }
})
test('all built-in profiles survive recipe serialization', () => {
  for (const profile of profiles) assert.deepEqual(parseRecipe(JSON.parse(JSON.stringify(profile))), profile)
})
test('recipes default to one pixel per cell and preserve an explicit cell size', () => {
  const { cellSize, ...legacy } = original
  const recipe = { ...profiles[0], parameters: legacy }
  assert.equal(parseRecipe(recipe).parameters.cellSize, 1)
  assert.equal(parseRecipe({ ...recipe, parameters: { ...legacy, cellSize: 8 } }).parameters.cellSize, 8)
})
test('recipes round-trip dither methods and use Bayer when the method is absent', () => {
  const { ditherMethod, ...legacy } = original
  const recipe = { ...profiles[0], parameters: legacy }
  assert.equal(parseRecipe(recipe).parameters.ditherMethod, 'bayer')
  for (const method of ['floyd-steinberg', 'blue-noise', 'dot']) {
    const saved = { ...recipe, parameters: { ...legacy, ditherMethod: method } }
    assert.deepEqual(parseRecipe(JSON.parse(JSON.stringify(saved))), saved)
  }
})
test('recipes default to the 4×4 Bayer matrix and preserve a selected matrix size', () => {
  const { bayerSize, ...legacy } = original
  const recipe = { ...profiles[0], parameters: legacy }
  assert.equal(parseRecipe(recipe).parameters.bayerSize, 4)
  for (const size of [2, 4, 8]) {
    const saved = { ...recipe, parameters: { ...legacy, bayerSize: size } }
    assert.deepEqual(parseRecipe(JSON.parse(JSON.stringify(saved))), saved)
  }
})
test('recipes preserve the color mode and default to duotone when it is absent', () => {
  const { preserveColors, ...legacy } = original
  const recipe = { ...profiles[0], parameters: legacy }
  assert.equal(parseRecipe(recipe).parameters.preserveColors, false)
  const saved = { ...recipe, parameters: { ...legacy, preserveColors: true } }
  assert.deepEqual(parseRecipe(JSON.parse(JSON.stringify(saved))), saved)
  assert.throws(() => validateParameters({ ...original, preserveColors: 'true' }))
})

test('preserving colors applies treated luma and limits chroma at the gamut boundary', () => {
  const parameters = { ...original, preserveColors: true, background: '#64788c' }
  const source = {
    width: 3, height: 1,
    rgba: Uint8ClampedArray.of(40, 120, 20, 255, 40, 120, 20, 255, 0, 0, 0, 0),
  }
  const treated = { width: 3, height: 1, gray: Uint8Array.of(110, 10, 116) }
  const result = colorize(treated, source, parameters)
  assert.deepEqual(result.rgba, Uint8ClampedArray.of(65, 145, 45, 255, 3, 15, 0, 255, 100, 120, 140, 255))
  const linear = { ...parameters, contrast: 1, curve: [[0, 0], [1, 1]] } as const
  assert.deepEqual(tonalBase(result, linear), treated.gray)
  assert.deepEqual(colorize(treated, source, original), duotone(treated, original.shadow, original.highlight))
})
test('editing a recipe does not mutate its built-in profile', () => {
  const derived = copyRecipe(profiles[0]); derived.parameters.contrast = 2
  assert.equal(profiles[0].parameters.contrast, 1.1)
})
test('rejects unsafe or ambiguous imported parameters', () => {
  for (const patch of [
    { contrast: NaN }, { width: 0 }, { width: 1.5 }, { palette: [0, .5, .5, 1] },
    { palette: [.1, 1] }, { shadows: [0, .5, .2, 1] }, { curve: [[0, 0], [0, 1]] },
    { shadow: '#00000000' }, { signature: [0, 0, 0, 1] },
    { cellSize: 0 }, { cellSize: 9 }, { cellSize: 1.5 }, { cellSize: '2' }, { cellSize: null },
    { ditherMethod: 'unknown' }, { ditherMethod: null },
    { bayerSize: 3 }, { bayerSize: '8' }, { bayerSize: null },
  ]) assert.throws(() => validateParameters({ ...original, ...patch }))
  assert.throws(() => parseRecipe({ ...profiles[0], algorithm: 'unknown' }))
})
test('zero screen strength preserves the tonal base', () => {
  const base = new Uint8Array(fixtures.cases[1].base)
  assert.deepEqual(screenGray(base, 31, 19, { ...original, screen: 0, cellSize: 2 }).gray, base)
})
test('cell size scales Bayer and paired ranks on both axes, including partial cells', () => {
  const width = 37, height = 35
  const base = new Uint8Array(width * height).fill(64)
  for (const pairs of [0, 1]) {
    const parameters = {
      ...original, palette: [0, 1], shadows: [0, 0.001, 0.999, 1],
      signature: [0, 0.001, 0.999, 1], protection: 0, pairs,
    } as const
    const reference = screenGray(base, width, height, parameters).gray
    assert.ok(new Set(reference).size > 1)
    const cellSize = 2
    const scaled = screenGray(base, width, height, { ...parameters, cellSize })
    assert.equal(scaled.width, width)
    assert.equal(scaled.height, height)
    assert.deepEqual(scaled.gray, Uint8Array.from(reference, (_, index) => {
      const x = index % width, y = Math.floor(index / width)
      return reference[Math.floor(y / cellSize) * width + Math.floor(x / cellSize)]
    }))
  }
})
test('Bayer quantization samples cell means, including partial cells, with and without pairs', () => {
  const width = 5, height = 4
  const base = Uint8Array.from({ length: width * height }, (_, i) => (i + 1) * 10)
  // The four cell means are 70, 95, 170, and 195.
  const before = base.slice()
  for (const pairs of [0, 1]) {
    const parameters = {
      ...original, cellSize: 3, palette: [0, 1],
      shadows: [0, 0.001, 0.999, 1], signature: [0, 0.001, 0.999, 1],
      protection: 0, pairs,
    } as const
    const upperRight = pairs === 1 ? 255 : 0
    const expected = Uint8Array.of(
      255, 255, 255, upperRight, upperRight,
      255, 255, 255, upperRight, upperRight,
      255, 255, 255, upperRight, upperRight,
      0, 0, 0, 255, 255,
    )
    assert.deepEqual(screenGray(base, width, height, parameters).gray, expected)
    assert.deepEqual(base, before)
  }
})

test('Floyd–Steinberg diffuses error in alternating directions within the image edges', () => {
  const input = Uint8Array.of(95, 148, 132, 68, 108, 159, 42, 177, 120, 133, 110, 145)
  const expected = Uint8Array.of(0, 255, 0, 0, 0, 255, 0, 255, 255, 0, 255, 0)
  assert.deepEqual(floydSteinberg(input, 4, 3, [0, 1]), expected)
  assert.deepEqual(floydSteinberg(Uint8Array.of(64, 64, 64), 1, 3, [0, 0.25, 1]), Uint8Array.of(64, 64, 64))
})

const binaryScreen = {
  ...original, palette: [0, 1], shadows: [0, 0.001, 0.999, 1],
  protection: 0, pairs: 0,
} as const

test('each Bayer matrix repeats at its own period and cell size scales that period', () => {
  const width = 39, height = 37, cellSize = 2
  const base = new Uint8Array(width * height).fill(97)
  for (const bayerSize of [2, 4, 8] as const) {
    const matrix = bayerMatrices[bayerSize]
    const count = bayerSize ** 2
    assert.deepEqual(matrix.flat().sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i))
    const expected = Uint8Array.from(base, (tone, index) => {
      const x = Math.floor((index % width) / cellSize) % bayerSize
      const y = Math.floor(Math.floor(index / width) / cellSize) % bayerSize
      return tone / 255 > (matrix[y][x] + 0.5) / count ? 255 : 0
    })
    assert.deepEqual(screenGray(base, width, height, { ...binaryScreen, bayerSize, cellSize }).gray, expected)
  }
})

test('blue noise scales and repeats its fixed threshold ranks on both axes', () => {
  const count = BLUE_NOISE_SIZE ** 2
  assert.deepEqual([...blueNoiseRanks].sort((a, b) => a - b), Array.from({ length: count }, (_, i) => i))
  const width = 67, height = 65, cellSize = 2
  const base = new Uint8Array(width * height).fill(64)
  const ranksOn = Math.round(64 * count / 255)
  const expected = Uint8Array.from(base, (_, index) => {
    const x = Math.floor((index % width) / cellSize) % BLUE_NOISE_SIZE
    const y = Math.floor(Math.floor(index / width) / cellSize) % BLUE_NOISE_SIZE
    return blueNoiseRanks[y * BLUE_NOISE_SIZE + x] < ranksOn ? 255 : 0
  })
  assert.deepEqual(screenGray(base, width, height, { ...binaryScreen, ditherMethod: 'blue-noise', cellSize }).gray, expected)
})

test('dots keep symmetric coverage and grow without shifting the mean tone', () => {
  const { pitch, table } = dotScreen([0, 1], 2)
  assert.equal(pitch, 8)
  const center = (4 * pitch + 4) * 256
  assert.ok(table[center + 64] > table[64])
  for (const tone of [0, 16, 64, 128, 192, 255]) {
    let total = 0
    for (let x = 0; x < pitch; x++)
      for (let y = 0; y < pitch; y++) {
        const value: number = table[(y * pitch + x) * 256 + tone]
        assert.equal(value, table[(x * pitch + y) * 256 + tone])
        assert.equal(value, table[(y * pitch + (pitch - x) % pitch) * 256 + tone])
        if (tone < 255) assert.ok(value <= table[(y * pitch + x) * 256 + tone + 1])
        total += value
      }
    assert.ok(Math.abs(total / pitch ** 2 - tone) <= 0.5)
  }
})

test('dot spacing follows cell size and wraps on both axes at partial tiles', () => {
  const width = 23, height = 19, tone = 64
  const base = new Uint8Array(width * height).fill(tone)
  for (const cellSize of [1, 2]) {
    const { pitch, table } = dotScreen(binaryScreen.palette, cellSize)
    assert.equal(pitch, 4 * cellSize)
    const rendered = screenGray(base, width, height, { ...binaryScreen, ditherMethod: 'dot', cellSize })
    const expected = Uint8Array.from(base, (_, index) => {
      const x = (index % width) % pitch
      const y = Math.floor(index / width) % pitch
      return table[(y * pitch + x) * 256 + tone]
    })
    assert.deepEqual(rendered.gray, expected)
  }
})

test('dots sample the cell mean rather than the whole dot period and retain source tones for pairs', () => {
  const width = 5, height = 4
  const base = Uint8Array.from({ length: width * height }, (_, i) => (i + 1) * 10)
  const before = base.slice()
  const means = Uint8Array.of(
    70, 70, 70, 95, 95,
    70, 70, 70, 95, 95,
    70, 70, 70, 95, 95,
    170, 170, 170, 195, 195,
  )
  const parameters = { ...binaryScreen, ditherMethod: 'dot', cellSize: 3 } as const
  const { pitch, table } = dotScreen(parameters.palette, parameters.cellSize)
  assert.equal(pitch, 12)
  const expected = Uint8Array.from(means, (tone, i) => {
    const x = i % width, y = Math.floor(i / width)
    return table[((y % pitch) * pitch + x % pitch) * 256 + tone]
  })
  assert.deepEqual(screenGray(base, width, height, parameters).gray, expected)

  const paired = { ...parameters, pairs: 1, signature: [0, 0.001, 0.999, 1] } as const
  assert.deepEqual(
    screenGray(base, width, height, paired),
    screenGray(base, width, height, { ...paired, ditherMethod: 'blue-noise' }),
  )
  assert.deepEqual(base, before)
})

test('all base patterns share the Rosa pair mask and keep the base when intensity is zero', () => {
  const width = 37, height = 35
  const base = Uint8Array.from({ length: width * height }, (_, i) => i % width < 20 ? 88 : 192)
  const options = { ...binaryScreen, signature: [0, 0.1, 0.37, 0.4] } as const
  const rosa = screenGray(base, width, height, { ...options, pairs: 1 }).gray
  const bayer = screenGray(base, width, height, options).gray
  for (const pattern of [
    { bayerSize: 2 }, { bayerSize: 8 },
    { ditherMethod: 'floyd-steinberg' }, { ditherMethod: 'blue-noise' }, { ditherMethod: 'dot' },
  ] as const) {
    const parameters = { ...options, ...pattern }
    const plain = screenGray(base, width, height, parameters).gray
    const paired = screenGray(base, width, height, { ...parameters, pairs: 1 }).gray
    assert.notDeepEqual(plain, bayer)
    assert.notDeepEqual(paired, plain)
    assert.deepEqual(paired, Uint8Array.from(base, (tone, i) => tone === 88 ? rosa[i] : plain[i]))
    assert.deepEqual(screenGray(base, width, height, { ...parameters, screen: 0 }).gray, base)
    if (parameters.ditherMethod !== 'bayer')
      assert.deepEqual(screenGray(base, width, height, { ...parameters, bayerSize: 8, pairs: 1 }).gray, paired)
  }
})
