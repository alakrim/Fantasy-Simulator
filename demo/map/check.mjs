import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { generateGeography } from '../../src/map/geography.ts';
import { buildUiApp } from '../../src/ui/build.mjs';
import { startUiServer } from '../../src/ui/dev-server.mjs';

// Optional dev-only smoke test. Playwright and its browser stay outside the app.
const { chromium } = createRequire(import.meta.url)('playwright');
const { server, url } = await startUiServer({ port: 0, buildDir: buildUiApp().outDir });
try {
  for (const mode of ['webgl2', 'canvas']) {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: mode === 'webgl2' ? ['--enable-unsafe-swiftshader'] : ['--disable-webgl'],
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 410, height: 820 },
        hasTouch: true,
        reducedMotion: 'reduce',
      });
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(url);
      if (mode === 'webgl2') {
        for (const seed of [0, 7, 98765, 0xffffffff]) {
          const data = await page.evaluate(async (n) => {
            const { generateGeography } = await import('/src/map/geography.js');
            return JSON.stringify(generateGeography(n));
          }, seed);
          assert.equal(data, JSON.stringify(generateGeography(seed)));
        }
        console.log('Node and Chromium geography matched on four seeds including the raster');
      }
      // Record the positions at which labels are painted. Tap them through
      // the actual screen's pointer handlers, without reading private view state.
      await page.evaluate(() => {
        window.labels = [];
        const orig = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...args) {
          if (this.canvas.id === 'map-canvas') window.labels.push({ text, x, y });
          return orig.call(this, text, x, y, ...args);
        };
      });
      await page.locator('#btn-new-world').click();
      await page.locator('#seed-input').fill('Peony');
      await page.locator('#btn-enter-world').click();
      await page.locator('#btn-story-enter').click({ timeout: 90000 });
      await page.locator('[data-atlas="' + mode + '"]').waitFor();
      await page.waitForFunction(() => window.labels.length > 0);
      const label = await page.evaluate(() => window.labels[0]);
      const rect = await page.locator('#map-canvas').boundingBox();
      await page.touchscreen.tap(rect.x + label.x, rect.y + label.y);
      const sheet = page.locator('.county-sheet-title');
      await sheet.waitFor({ timeout: 4000 });
      assert.ok((await sheet.innerText()).includes(label.text));
      await page.locator('#btn-visit-settlement').click();
      await page.locator('#btn-map-home').click();
      await page.locator('[data-layer="political"]').click();
      await page.locator('[data-layer="unrest"]').click();
      await page.locator('#btn-map-zin').click();
      await page.locator('#btn-map-fit').click();
      await page.locator('#btn-map-home').click();
      await page.waitForFunction(() =>
        document.querySelector('[data-layer=""]').classList.contains('active'),
      );

      // Exercise the standalone public interface on a second surface.
      const generator = await page.evaluate(async () => {
        const { GameSession } = await import('/src/ui/session.js');
        const { MapView } = await import('/src/map/map-view.js');
        const session = new GameSession();
        const { projection } = session.newWorld('Peony');
        const geo = session.getGeography();
        const root = document.createElement('div');
        root.style.cssText = 'position:fixed;inset:0;z-index:9999';
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'display:block;width:100%;height:100%';
        root.append(canvas);
        document.body.append(root);
        const events = [];
        const view = new MapView(canvas, (e) => events.push(e));
        const county = projection.knowledge.indexOf(3);
        view.setState({ geo, projection, theme: 'night' });
        view.focusCounty(county);
        view.zoomBy(4);
        window.testMap = { view, projection, events, county };
        return geo.generator;
      });
      assert.match(generator, /^atlas@/);
      await page.waitForFunction(() => window.testMap.events.some((e) => e.zoomTier === 'district'));
      const tap = () => page.touchscreen.tap(205, 410);
      await tap();
      const { county, events } = await page.evaluate(() => ({
        county: window.testMap.county,
        events: window.testMap.events,
      }));
      assert.deepEqual(events.at(-1), { type: 'settlementTap', settlement: county });
      await page.evaluate(() => {
        const { view, projection } = window.testMap;
        view.setState({ projection: { ...projection, settlements: [], movers: [] } });
      });
      await tap();
      assert.deepEqual(await page.evaluate(() => window.testMap.events.at(-1)), {
        type: 'countyTap',
        county,
      });
      await page.mouse.move(205, 410);
      await page.mouse.down();
      await page.waitForTimeout(620);
      await page.mouse.up();
      assert.deepEqual(await page.evaluate(() => window.testMap.events.at(-1)), {
        type: 'countyLongPress',
        county,
      });
      await page.evaluate(() => {
        const { view, projection, events } = window.testMap;
        events.length = 0;
        view.setState({ projection: { ...projection, knowledge: projection.knowledge.map(() => 0) } });
      });
      await tap();
      assert.deepEqual(
        await page.evaluate(() => window.testMap.events.filter((e) => e.type !== 'cameraIdle')),
        [],
      );
      if (mode === 'webgl2') {
        // Observe actual draws on the second map. Switching the system
        // motion setting should also wake an otherwise idle surface.
        await page.evaluate(async () => {
          const { view, projection } = window.testMap;
          const { airKinds } = await import('/vendor/atlas/src/renderer/air.js');
          const gl = Array.from(document.querySelectorAll('[data-atlas]')).at(-1).getContext('webgl2');
          const draw = gl.drawArraysInstanced.bind(gl);
          const counts = { gusts: 0, steam: 0 };
          gl.drawArraysInstanced = (...args) => {
            if (gl.isEnabled(gl.BLEND) && !gl.getParameter(gl.DEPTH_WRITEMASK)) {
              const prog = gl.getParameter(gl.CURRENT_PROGRAM);
              const loc = gl.getUniformLocation(prog, 'kind');
              const kind = loc && gl.getUniform(prog, loc);
              if (kind === airKinds.curl) counts.gusts++;
              if (kind === airKinds.steam) counts.steam++;
            }
            draw(...args);
          };
          window.airCounts = counts;
          view.setState({ projection, theme: 'day' });
          view.visitSettlement(13);
          await new Promise(requestAnimationFrame);
        });
        assert.deepEqual(await page.evaluate(() => window.airCounts), { gusts: 0, steam: 0 });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.waitForFunction(() => window.airCounts.gusts >= 2 && window.airCounts.steam >= 2);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const stopped = await page.evaluate(async () => {
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
          const before = { ...window.airCounts };
          window.testMap.view.draw();
          await new Promise(requestAnimationFrame);
          return [before, window.airCounts];
        });
        assert.deepEqual(stopped[0], stopped[1]);
        console.log('Wind and steam followed live motion preferences');
      }
      await page.evaluate(() => window.testMap.view.destroy());
      assert.equal(await page.locator('[data-atlas]').count(), 1);
      assert.deepEqual(errors, []);
      console.log(
        mode + ' passed opening, label tap, county sheet, layer, zoom, settlement, terrain and hidden taps',
      );
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
