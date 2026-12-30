import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { parseHTML } from 'linkedom'
import { defaultMessages } from '../src/i18n/catalog-loaders.generated.ts'
import { flattenCatalog } from '../scripts/generate_locale_types.mjs'
import { localize, setLocale } from '../src/i18n/runtime.ts'

// Match Vite's ?raw import when running DOM tests directly in Node.
const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('/workbench.html?raw')) {
      return { format: 'module', source: `export default ${JSON.stringify(readFileSync(new URL(url), 'utf8'))}`, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})
const { mountWorkbench } = await import('../src/ui/workbench.ts')
hooks.deregister()

function mountedWorkbench() {
  const { document } = parseHTML('<html><body><div id="root"></div></body></html>')
  const root = document.querySelector('#root')!
  mountWorkbench(root as unknown as HTMLElement)
  return root
}

test('HTML template mounts translated controls, metadata, and reusable help panels', () => {
  const root = mountedWorkbench()
  for (const id of ['language', 'examples', 'profile', 'curve', 'dither-method', 'bayer-size', 'export-format'])
    assert.equal(root.querySelector(`#${id}`)?.tagName, 'SELECT')
  assert.equal(root.querySelector('#curve option[value="linear"]')?.textContent, 'Linear')
  assert.deepEqual([...root.querySelectorAll('#dither-method option')].map(option => option.textContent), [
    'Ordered Bayer', 'Floyd–Steinberg', 'Blue noise', 'Dots',
  ])
  assert.deepEqual([...root.querySelectorAll('.advanced #bayer-size option')].map(option => option.textContent), [
    '2×2', '4×4', '8×8',
  ])
  assert.ok(root.querySelector('#bayer-size option[value="4"][selected]'))
  assert.ok(root.querySelector('#preserve-colors[type="checkbox"]:not([checked])'))
  assert.equal(root.querySelector('#preserve-colors + .checkbox-mark[aria-hidden="true"]')?.textContent, '[X]')
  assert.equal(root.querySelector('label[for="preserve-colors"] [data-i18n]')?.textContent, 'Preserve image colors')
  assert.equal(root.querySelector('#export-image')?.textContent.trim(), 'EXPORT PNG')
  assert.equal(root.querySelector('#select-image')?.textContent.trim(), 'Open image')
  assert.equal(root.querySelector('#result-canvas')?.getAttribute('aria-label'), 'Treated image')
  assert.ok(root.querySelector('#canvas-wrap > .drop-overlay [data-i18n="workbench.drop"]'))
  const info = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(root.querySelector('.brand-version')?.textContent, `v${info.version}`)
  assert.equal(root.querySelector('[data-license]')?.textContent, info.license)
  assert.equal(root.querySelector('[data-brand-image]')?.getAttribute('src'), './rosa-reticula-brand.png')
  assert.equal(root.querySelectorAll('#tone-controls input[type="range"]').length, 5)
  assert.deepEqual([...root.querySelectorAll('#tone-controls input, #tone-controls select')].map(control => control.id), [
    'contrast', 'dither-method', 'screen', 'cellSize', 'pairs', 'protection',
  ])
  assert.equal(root.querySelector('#dither-controls h3')?.textContent, 'Dither method')
  assert.ok(root.querySelector('#dither-controls h3 label[for="dither-method"]'))
  for (const id of ['profile', 'dither-method', 'bayer-size', 'curve', 'pulse-model', 'pulse-curve', 'export-format', 'video-format'])
    assert.ok(root.querySelector(`.subsection-heading :is(h2, h3) label[for="${id}"]`)?.textContent, id)
  assert.equal(root.querySelectorAll('#dither-controls input[type="range"]').length, 4)
  assert.ok(root.querySelector('.settings-content[role="region"][tabindex="0"]'))
  assert.equal(root.querySelectorAll('.advanced input[type="range"]').length, 1)
  assert.equal(root.querySelectorAll('.tooltip-trigger').length, 10)
  assert.equal(root.querySelectorAll('template').length, 0)
  assert.equal(root.querySelectorAll('option span').length, 0)
  for (const id of ['contrast', 'screen', 'cellSize', 'pairs', 'protection', 'blur']) {
    const input = root.querySelector(`#${id}`)!
    assert.equal(input.getAttribute('data-param'), id)
    assert.equal(input.getAttribute('aria-describedby'), `${id}-help`)
    assert.ok(root.querySelector(`label[for="${id}"]`)?.textContent)
    assert.ok(root.querySelector(`#${id}-value[for="${id}"]`))
  }
  assert.ok(root.querySelector('#cellSize[min="1"][max="8"][step="1"]'))
  assert.equal(root.querySelector('label[for="cellSize"]')?.textContent, 'Cell size')
})

test('template IDs and accessibility references satisfy the controller contract', () => {
  const root = mountedWorkbench()
  const ids = [...root.querySelectorAll('[id]')].map(node => node.id)
  assert.equal(new Set(ids).size, ids.length, 'Duplicate element IDs')
  const controller = readFileSync(new URL('../src/app/controller.ts', import.meta.url), 'utf8')
  for (const match of controller.matchAll(/\bel(?:<\w+>)?\("([\w-]+)"\)/g))
    assert.ok(root.querySelector(`#${match[1]}`), `Missing controller element: ${match[1]}`)
  for (const node of root.querySelectorAll('[for], [aria-describedby], [aria-labelledby], [aria-controls], [popovertarget]')) {
    for (const attribute of ['for', 'aria-describedby', 'aria-labelledby', 'aria-controls', 'popovertarget']) {
      for (const id of (node.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean))
        assert.ok(root.querySelector(`#${id}`), `Missing ${attribute} target: ${id}`)
    }
  }
})

test('all HTML translation keys exist and language changes preserve controls and values', async () => {
  const root = mountedWorkbench()
  const messages = flattenCatalog(defaultMessages)
  for (const node of root.querySelectorAll('*')) {
    for (const attribute of node.attributes) {
      if (attribute.name === 'data-i18n' || attribute.name.startsWith('data-i18n-'))
        assert.ok(Object.hasOwn(messages, attribute.value), `Unknown translation: ${attribute.value}`)
    }
  }
  const canvas = root.querySelector('#result-canvas')!
  const contrast = root.querySelector('#contrast')!
  contrast.setAttribute('value', '1.7')
  const format = root.querySelector('#export-format')!
  format.querySelector('[value="webp"]')!.setAttribute('selected', '')
  await setLocale('pt-BR', { persist: false, updateUrl: false })
  try {
    localize(root as unknown as HTMLElement)
    assert.equal(root.querySelector('#select-image')?.textContent.trim(), 'Abrir imagem')
    assert.equal(root.querySelector('#mode-image')?.textContent.trim(), 'Imagem')
    assert.equal(root.querySelector('#tab-treatment')?.textContent.trim(), 'Tratamento')
    assert.equal(root.querySelector('#pulse-play')?.textContent.trim(), 'Reproduzir')
    assert.equal(root.querySelector('[popovertarget="dither-method-help"]')?.textContent.trim(), '[?]')
    assert.equal(root.querySelector('#contrast-help .tooltip-title')?.textContent, 'Contraste')
    assert.equal(root.querySelector('#cellSize-help .tooltip-title')?.textContent, 'Tamanho da célula')
    assert.ok(root.querySelector('#cellSize-help [data-help-explanation]')?.textContent.includes('Matriz Bayer'))
    assert.equal(root.querySelector('label[for="bayer-size"]')?.textContent, 'Matriz Bayer')
    assert.equal(root.querySelector('label[for="preserve-colors"] [data-i18n]')?.textContent, 'Preservar cores da imagem')
    assert.equal(root.querySelector('#dither-method option[value="blue-noise"]')?.textContent, 'Ruído azul')
    assert.equal(root.querySelector('#dither-method option[value="dot"]')?.textContent, 'Pontos')
    assert.equal(root.querySelector('#result-canvas'), canvas)
    assert.equal(root.querySelector('#contrast'), contrast)
    assert.equal(contrast.getAttribute('value'), '1.7')
    assert.equal(root.querySelector('#export-format'), format)
    assert.ok(format.querySelector('[value="webp"]')?.hasAttribute('selected'))
  } finally {
    await setLocale('en-US', { persist: false, updateUrl: false })
  }
})


test('media tabs and animation controls share the existing accessible workbench structure', () => {
  const root = mountedWorkbench()
  const image = root.querySelector('#mode-image')!
  const video = root.querySelector('#mode-video')!
  assert.equal(image.getAttribute('role'), 'tab')
  assert.equal(image.getAttribute('aria-selected'), 'true')
  assert.equal(video.getAttribute('aria-selected'), 'false')
  assert.equal(video.getAttribute('tabindex'), '-1')
  assert.equal(image.getAttribute('aria-controls'), video.getAttribute('aria-controls'))
  assert.equal(root.querySelector('#editor-panel')?.getAttribute('role'), 'tabpanel')
  for (const id of ['pulse-controls', 'playback', 'video-output', 'light-overlay'])
    assert.ok(root.querySelector(`#${id}`)?.hasAttribute('hidden'))
  assert.equal(root.querySelectorAll('[data-pulse]').length, 9)
  assert.equal(root.querySelector('#pulse-frequency')?.getAttribute('data-param'), null)
  for (const id of ['pulse-frequency', 'pulse-intensity']) {
    assert.equal(root.querySelector(`#${id}`)?.getAttribute('aria-describedby'), `${id}-help`)
    assert.ok(root.querySelector(`[popovertarget="${id}-help"]`))
    assert.ok(root.querySelector(`#${id}-help [data-help-explanation]`)?.textContent)
  }
  assert.ok(root.querySelector('#pulse-model option[value="organic"]')?.hasAttribute('selected'))
  assert.ok(root.querySelector('#pulse-model option[value="point"]'))
  assert.equal(root.querySelector('#pulse-controls .subsection-heading h2 label[for="pulse-model"]')?.textContent, 'Model')
  assert.ok(root.querySelector('section[aria-labelledby="pulse-model-heading"] #pulse-model'))
  for (const id of ['radius', 'softness'])
    assert.ok(root.querySelector(`#pulse-${id}`)?.closest('[data-light-model="point"]')?.hasAttribute('hidden'))
  for (const id of ['speed', 'scale', 'complexity', 'pulsation'])
    assert.ok(root.querySelector(`#pulse-${id}`)?.closest('[data-light-model="organic"]'))
  for (const value of ['gif', 'mp4']) assert.ok(root.querySelector(`#video-format option[value="${value}"]`))
  const controller = readFileSync(new URL('../src/ui/video.ts', import.meta.url), 'utf8')
  for (const match of controller.matchAll(/\bel(?:<\w+>)?\("([\w-]+)"\)/g))
    assert.ok(root.querySelector(`#${match[1]}`), `Missing animation element: ${match[1]}`)
})

test('settings tabs follow the media mode and retain their controls across navigation', () => {
  const { document, window } = parseHTML('<html><body><div id="root"></div></body></html>')
  const root = document.querySelector('#root')! as unknown as HTMLElement
  const workbench = mountWorkbench(root)
  const treatment = root.querySelector<HTMLButtonElement>('#tab-treatment')!
  const pulse = root.querySelector<HTMLButtonElement>('#tab-pulse')!
  const output = root.querySelector<HTMLButtonElement>('#tab-output')!
  const about = root.querySelector<HTMLButtonElement>('#tab-about')!
  const aboutPanel = root.querySelector<HTMLElement>('#about-settings')!
  const outputPanel = root.querySelector<HTMLElement>('#output-settings')!
  const pulsePanel = root.querySelector<HTMLElement>('#pulse-controls')!
  const width = outputPanel.querySelector<HTMLInputElement>('#width')!

  const goRight = () => {
    const event = new window.Event('keydown', { cancelable: true })
    Object.defineProperty(event, 'key', { value: 'ArrowRight' })
    treatment.dispatchEvent(event)
  }
  assert.equal(pulse.hidden, true)
  goRight()
  assert.equal(output.getAttribute('aria-selected'), 'true')
  assert.equal(outputPanel.hidden, false)
  width.value = '800'

  workbench.setAnimationMode(true)
  assert.equal(pulse.hidden, false)
  assert.equal(pulse.getAttribute('aria-selected'), 'true')
  assert.equal(pulsePanel.hidden, false)
  assert.equal(outputPanel.hidden, true)
  output.click()
  assert.equal(output.getAttribute('aria-selected'), 'true')
  assert.equal(pulsePanel.hidden, true)
  assert.equal(outputPanel.querySelector('#width'), width)
  assert.equal(width.value, '800')

  about.click()
  assert.equal(aboutPanel.hidden, false)
  assert.ok(aboutPanel.querySelector('.footer-glyph'))
  assert.ok(aboutPanel.querySelector('a[href="https://github.com/rosa-gus/rosa-reticula"]'))
  output.click()
  assert.equal(aboutPanel.hidden, true)

  workbench.setAnimationMode(false)
  assert.equal(pulse.hidden, true)
  assert.equal(treatment.getAttribute('aria-selected'), 'true')
})
