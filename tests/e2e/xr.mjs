// Browser test in the Quest 3 emulator (IWER, started by @pmndrs/xr on localhost):
// controllers exist, the trigger clicks panel buttons, size presets and placement
// work, and the screen-mode HUD fits a low window. Run: npm run test:xr
import { createRequire } from 'node:module'
import { startServer } from './server.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright')
const RACE = process.env.RACE ?? '2025-01-melbourne'
const SHOTS = process.env.SHOTS // directory for screenshots (optional)

const srv = await startServer()
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const failures = []
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures.push(what)
}

try {
  // ---------- AR in the emulator ----------
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  // Chromium has a native navigator.xr without a device; hide it so the emulator installs.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'xr', { get: () => undefined, configurable: true }))
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(`${srv.url}#/${RACE}`)
  await page.getByText('Starta AR').waitFor()
  await page.waitForTimeout(3000)
  await page.getByText('Starta AR').click()
  await page.waitForTimeout(6000)

  // Helpers in the page: find a uikit Text by content, hold its panel under the right controller's ray, press a button.
  await page.evaluate(() => {
    const w = window
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const scene = () => w.__three.scene
    const right = () => w.__xr.getState().inputSourceStates.find((s) => s.type === 'controller' && s.inputSource.handedness === 'right')
    const rayObject = () => {
      let found
      scene().traverse((o) => {
        if (o.xrSpace && o.xrSpace === right()?.inputSource.targetRaySpace) found = o
      })
      return found
    }
    const findText = (text) => {
      let found
      scene().traverse((o) => {
        if (!found && o.constructor.name === 'Text' && o.inputProperties?.text === text) found = o
      })
      return found
    }
    const press = async (button) => {
      const c = w.__xr.getState().emulator.controllers.right
      // Software rendering in CI is slow: hold the button for several frames.
      c.updateButtonValue(button, 1)
      await sleep(400)
      c.updateButtonValue(button, 0)
      await sleep(500)
    }
    /** Moves the panel holding `text` so that the text is 0.6 m along the ray, facing it, then pulls the trigger. */
    const clickText = async (text) => {
      const t = findText(text)
      const ray = rayObject()
      if (!t || !ray) return `missing ${!t ? 'text' : 'ray'}`
      let root = t
      while (root.parent && root.parent.constructor.name !== 'Group' && root.parent.constructor.name !== 'Scene') root = root.parent
      const group = root.parent
      scene().attach(group)
      ray.updateWorldMatrix(true, false)
      const V = group.position.constructor
      const origin = new V().setFromMatrixPosition(ray.matrixWorld)
      const dir = new V(0, 0, -1).transformDirection(ray.matrixWorld)
      ray.getWorldQuaternion(group.quaternion)
      group.updateMatrixWorld(true)
      const at = t.getWorldPosition(new V())
      group.position.add(origin.clone().addScaledVector(dir, 0.6).sub(at))
      group.updateMatrixWorld(true)
      await sleep(1200) // let the pointer pick up the new target
      await press('trigger')
      return 'clicked'
    }
    const moveAway = (text) => {
      const t = findText(text)
      let root = t
      while (root.parent && root.parent.constructor.name !== 'Group' && root.parent.constructor.name !== 'Scene') root = root.parent
      root.parent.position.y += 20
    }
    /** The model group: parent chain of the base plate up to the HandleTarget below the anchor group. */
    const model = () => {
      let plate
      scene().traverse((o) => {
        if (!plate && o.isMesh && o.material?.color?.getHexString?.() === '12151b') plate = o
      })
      let m = plate
      while (m.parent && !(m.parent.matrixAutoUpdate === false && m.parent.parent?.constructor.name !== 'Group')) m = m.parent
      return m
    }
    w.__t = { sleep, right, rayObject, findText, clickText, moveAway, press, model }
  })

  const inputs = await page.evaluate(() => window.__xr.getState().inputSourceStates.map((s) => `${s.type}/${s.inputSource.handedness}`))
  check(inputs.filter((s) => s.startsWith('controller/')).length === 2, 'två kontroller skapas', inputs.join(', '))

  const speed = await page.evaluate(async () => {
    await window.__t.clickText(`${window.__clock.getState().speed}×`)
    return window.__clock.getState().speed
  })
  check(speed === 2, 'avtryckaren klickar en panelknapp (hastighet 1× → 2×)', `speed=${speed}`)

  const sel = await page.evaluate(async () => {
    const code = window.__three.scene && 'VER'
    await window.__t.clickText(code)
    return window.__clock.getState().selected
  })
  check(sel === 1, 'avtryckaren väljer förare i ställningen (VER)', `selected=${sel}`)

  const huge = await page.evaluate(async () => {
    const res = await window.__t.clickText('Enorm')
    await window.__t.sleep(800)
    const m = window.__t.model()
    const V = m.position.constructor
    return { res, size: window.__view.getState().size, scale: m.getWorldScale(new V()).x, y: m.getWorldPosition(new V()).y }
  })
  check(huge.size === 'huge' && Math.abs(huge.scale - 25) < 0.01 && Math.abs(huge.y) < 0.01, 'Enorm: skala 25 på golvet', JSON.stringify(huge))

  const placed = await page.evaluate(async () => {
    await window.__t.clickText('Bord')
    await window.__t.sleep(500)
    await window.__t.clickText('Placera')
    const placing = window.__view.getState().placing
    window.__t.moveAway('Placera') // aim at the room, not the panel
    await window.__t.sleep(800)
    let ring
    window.__three.scene.traverse((o) => {
      if (o.isMesh && o.geometry?.parameters?.innerRadius === 0.07) ring = o
    })
    const V = ring.position.constructor
    const target = ring.visible ? ring.getWorldPosition(new V()) : null
    await window.__t.press('trigger')
    await window.__t.sleep(800)
    const at = window.__t.model().getWorldPosition(new V())
    return { placing, ringVisible: ring.visible, target: target?.toArray(), at: at.toArray(), dist: target ? at.distanceTo(target) : null, after: window.__view.getState().placing }
  })
  check(placed.placing && placed.ringVisible && placed.dist != null && placed.dist < 0.02 && !placed.after, 'Placera: modellen hamnar där strålen träffar', JSON.stringify(placed))

  if (SHOTS) await page.screenshot({ path: `${SHOTS}/xr.png` })
  const bad = errors.filter((e) => !/favicon|Download the React DevTools/.test(e))
  check(bad.length === 0, 'inga fel i konsolen', bad.slice(0, 3).join(' | ').slice(0, 500))
  await page.close()

  // ---------- Screen mode in a low window (Quest browser size) ----------
  const p2 = await browser.newPage({ viewport: { width: 1280, height: 650 } })
  await p2.goto(`${srv.url}#/${RACE}`)
  await p2.waitForTimeout(6000)
  const hud = await p2.evaluate(() => {
    const scene = window.__three.scene
    const cam = window.__three.camera
    let play, scroll
    scene.traverse((o) => {
      if (o.constructor.name === 'Text' && o.inputProperties?.text === 'VER') scroll = o.parent?.parent
      if (o.constructor.name === 'Text' && /×$/.test(o.inputProperties?.text ?? '')) play = o
    })
    const V = cam.position.constructor
    const ndc = play.getWorldPosition(new V()).project(cam)
    return { speedButtonNdcY: ndc.y, maxScroll: scroll?.maxScrollPosition?.value ?? null }
  })
  check(hud.speedButtonNdcY > -1 && hud.speedButtonNdcY < 1, 'skärmläge: kontrollraden syns i fönstret', `ndcY=${hud.speedButtonNdcY.toFixed(2)}`)
  check(Array.isArray(hud.maxScroll) && hud.maxScroll[1] > 0, 'skärmläge: ställningen går att scrolla', JSON.stringify(hud.maxScroll))
  if (SHOTS) await p2.screenshot({ path: `${SHOTS}/screen-1280x650.png` })
} finally {
  await browser.close()
  await srv.close()
}
if (failures.length) {
  console.log(`\n${failures.length} fel`)
  process.exit(1)
}
console.log('\nalla kontroller ok')
