import { launchSceneBrowser, prepareScene } from './local-scene.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const url=process.argv[2]??'http://localhost:5317';
const browser = await launchSceneBrowser();
try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await prepareScene(page);
  await page.addInitScript(()=>{localStorage.setItem('eraCollapsed','1');});
  const errors=[], requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  page.on('request',r=>requests.push(r.url()));
  page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(url))errors.push(`${r.status()} ${r.url()}`);});
  await page.goto(`${url}/#year=1793`);
  await page.waitForFunction(()=>window.__ronda);
  await page.waitForTimeout(1800);
  assert.equal(requests.some(u=>u.endsWith('/data/modern.json')),false,'No modern data download in historical era');
  // Keep exact tree instance transforms to verify restoration after moving back in time.
  const old=await page.evaluate(()=>{
    const scene=window.__ronda.dbg.scene;
    window.__ronda.view(1793,'ciudad');
    const trees=scene.getObjectByName('Woodland tiles');
    window.__oldTrees=trees.children.map(m=>Array.from(m.instanceMatrix.array));
    return {wall:scene.getObjectByName('Schematic medieval enclosure').visible};
  });
  assert.equal(old.wall,true);
  await page.screenshot({path:'/tmp/ronda-modern-historical.png'});
  await page.evaluate(()=>{window.__ronda.view(2026,'deportes');window.__ronda.resume();});
  await page.waitForFunction(()=>window.__ronda.dbg.scene.getObjectByName('Present-day mapped detail')?.visible);
  await page.waitForTimeout(1800);
  const stats=await page.evaluate(()=>{
    const scene=window.__ronda.dbg.scene,modern=scene.getObjectByName('Present-day mapped detail');
    return {...modern.userData,wall:scene.getObjectByName('Schematic medieval enclosure').visible};
  });
  assert.equal(stats.wall,false);
  assert.equal(stats.features,410);
  assert.ok(stats.correctedTrees>0);
  const squares = { almocabar: 'Almocábar approach', santamaria: 'Plaza Duquesa de Parcent', puente: 'Jardines del Parador',
    toros: 'Maestranza entrance', viejo: 'Puente Viejo approaches', socorro: 'Fuente de Hércules' };
  for (const [view, name] of Object.entries(squares)) {
    await page.evaluate(id => { window.__ronda.view(2026, id); window.__ronda.resume(); }, view);
    await page.waitForFunction(name => window.__ronda.dbg.scene.getObjectByName(name)?.visible, name);
    const visible = await page.evaluate(([view, name]) => {
      const r = window.__ronda, modern = r.dbg.scene.getObjectByName('Present-day mapped detail');
      const at = (year, id) => {
        r.view(year, id);
        return modern.visible && !!modern.getObjectByName(name)?.visible;
      };
      return [at(2026, view), at(2021, view), at(2026, view), at(2026, 'general')];
    }, [view, name]);
    assert.deepEqual(visible, [true, false, true, false], name);
  }
  const seating = await page.evaluate(() => {
    const r = window.__ronda;
    const terrace = r.dbg.scene.getObjectByName('Fuente de Hércules').getObjectByName('Terrazas del Socorro');
    const visible = [2026, 1918, 2026].map(year => {
      r.view(year, 'socorro');
      let drawn = false;
      r.dbg.scene.traverseVisible(object => { if (object === terrace) drawn = true; });
      return drawn;
    });
    return { visible, sets: terrace.count, finite: terrace.instanceMatrix.array.every(Number.isFinite) };
  });
  assert.deepEqual(seating, { visible: [true, false, true], sets: 19, finite: true },
    'One batch for the modern café terraces. Keep the 1918 square clear.');
  const churches = await page.evaluate(() => {
    const r = window.__ronda;
    return [1918, 1936, 1939, 1956, 2026, 1918].map(year => {
      r.view(year, 'socorro');
      return ['Antigua iglesia del Socorro', 'Iglesia del Socorro', 'Círculo de Artistas']
        .map(name => r.dbg.scene.getObjectByName(name).visible);
    });
  });
  assert.deepEqual(churches, [[true, false, true], [false, false, true], [false, false, true],
    [false, true, true], [false, true, true], [true, false, true]], 'Socorro before, during and after reconstruction');
  const terrace = await page.evaluate(() => {
    const r = window.__ronda;
    return [1956, 1974, 1993, 1994, 2026, 1960, 1793].map(year => {
      r.view(year, 'tajo');
      return ['Antiguo Ayuntamiento', 'Mercado de abastos', 'Parador de Ronda']
        .map(name => r.dbg.scene.getObjectByName(name).visible);
    });
  });
  assert.deepEqual(terrace, [[true, true, false], [true, false, false], [true, false, false],
    [true, false, true], [true, false, true], [true, true, false], [false, false, false]],
  'The hotel wing replaces the market, keeping the town hall facade');
  const gates = await page.evaluate(() => {
    const r = window.__ronda, portal = r.dbg.scene.getObjectByName('Portada de la Maestranza');
    return [1785, 1788, 1922, 1923, 2026, 1793].map(year => {
      r.view(year, 'toros');
      return { year, visible: portal.visible, x: portal.position.x, n: -portal.position.z, yaw: portal.rotation.y };
    });
  });
  for (const { year, visible, x, n, yaw } of gates) {
    assert.equal(visible, year >= 1788, `Portal completion in ${year}`);
    const angle = year < 1923 ? Math.atan2(-25.9 - 158, 5.8 + 98) : 25 * Math.PI / 180;
    assert.ok(Math.abs(Math.PI / 2 + angle - yaw) < 0.0001, `Portal bearing in ${year}`);
    assert.ok(Math.hypot(x + 98 - 41 * Math.cos(angle), n - 158 - 41 * Math.sin(angle)) < 0.001,
      `Portal location in ${year}`);
  }
  for(const view of ['ciudad','mercadillo','estacion','fuerte','deportes','sanfrancisco','cijara','noreste']) {
    await page.evaluate(view=>{window.__ronda.view(2026,view);window.__ronda.resume();document.body.classList.add('ui-hidden');},view);
    await page.waitForTimeout(1100);
    await page.evaluate(view=>window.__ronda.view(2026,view),view);
    await page.screenshot({path:`/tmp/ronda-modern-${view}.png`});
  }
  await page.evaluate(()=>window.__ronda.view(1793,'ciudad'));
  const restored=await page.evaluate(()=>{
    const scene=window.__ronda.dbg.scene;
    return {visible:scene.getObjectByName('Present-day mapped detail').visible,
      wall:scene.getObjectByName('Schematic medieval enclosure').visible,
      sameTrees:scene.getObjectByName('Woodland tiles').children.every((m,j)=>m.instanceMatrix.array.every((v,i)=>v===window.__oldTrees[j][i]))};
  });
  assert.deepEqual(restored,{visible:false,wall:true,sameTrees:true});
  for(const year of [1999,2000,2021,2022,2026,1956]) {
    await page.evaluate(year=>window.__ronda.view(year,'deportes'),year);
    assert.equal(await page.evaluate(()=>window.__ronda.dbg.scene.getObjectByName('Present-day mapped detail').visible),year>=2022,`${year} layer gate`);
    assert.equal(await page.locator('[data-view="deportes"]').evaluate(e=>e.hidden),year<2022,`${year} preset gate`);
  }
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{document.body.classList.remove('ui-hidden');window.__ronda.view(2026,'deportes');});
  await page.locator('.cam-views-title').click();
  await page.locator('[data-view="sanfrancisco"]').click();
  assert.equal(await page.locator('.cam-views-title').getAttribute('aria-expanded'),'false');
  await page.screenshot({path:'/tmp/ronda-modern-mobile.png'});
  assert.deepEqual(errors,[]);
  const result={stats,restored,errors,checks:'Eight sectors, lazy loading, historical tree restoration, period gates, mobile camera menu'};
  await fs.writeFile('/tmp/ronda-modern-check.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
} finally {await browser.close();}
