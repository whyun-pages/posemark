'use strict';
// Capture the README screenshots (docs/screenshots/*.png) from the real app.
//
//   pnpm build && pnpm exec electron docs/tools/readme-shots.cjs              all shots
//   pnpm build && pnpm exec electron docs/tools/readme-shots.cjs prefs code   only these
//
// Uses its own temporary profile and a temporary copy of the sample notes, so a running Posemark
// and its settings are left alone. Every state is reached the way a user gets there (real mouse
// clicks and key presses, app commands); no CSS is injected.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const out = path.join(root, 'docs', 'screenshots');
// Chromium keeps the profile locked until the process is gone, so a run cannot delete its own
// temporary folder; clear the ones earlier runs left behind instead
for (const name of fs.readdirSync(os.tmpdir())) {
  if (name.startsWith('posemark-readme-shots-')) {
    try { fs.rmSync(path.join(os.tmpdir(), name), { recursive: true, force: true }); } catch {}
  }
}
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'posemark-readme-shots-'));
const profile = path.join(work, 'profile');
const folder = path.join(work, 'Notes');
fs.mkdirSync(profile, { recursive: true });
fs.cpSync(path.join(root, 'website', 'tools', 'Notes'), folder, { recursive: true });
fs.cpSync(path.join(root, 'samples', 'demo.md'), path.join(folder, 'demo.md'));
fs.cpSync(path.join(root, 'samples', 'assets'), path.join(folder, 'assets'), { recursive: true });
const demo = path.join(folder, 'demo.md');
const notes = path.join(folder, 'Release notes.md');

fs.writeFileSync(path.join(profile, 'config.json'), JSON.stringify({
  language: 'en', theme: 'default', themeFollowSystem: false,
  launchAction: 'file', activeFile: demo, lastFolder: folder, recordRecent: false,
  sidebarWidth: 240, showSidebar: true, sidebarTab: 'files', filesView: 'tree', fontSize: 17, lineWidth: 690,
  windowBounds: { width: 1120, height: 740 },
}));
app.setPath('userData', profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('force-device-scale-factor', '2');
app.on('browser-window-created', (_, win) => { win.show = () => {}; });
// shot names on the command line are ours; take them out so the app does not open them as files
const only = process.argv.slice(2).filter((a) => /^[a-z-]+$/.test(a));
process.argv = process.argv.filter((a) => !only.includes(a));
require('../../src/main/main.js');

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const deadline = setTimeout(() => { console.error('Screenshot deadline exceeded'); app.exit(1); }, 240_000);
  let failed = false;
  try {
    const win = BrowserWindow.getAllWindows()[0];
    const wc = win.webContents;
    const js = (code) => wc.executeJavaScript(code);
    const until = async (code, label) => {
      for (let i = 0; i < 160; i++) { try { if (await js(code)) return; } catch {} await pause(100); }
      throw Error('Not ready: ' + label);
    };
    const mouse = async (x, y, button = 'left', clickCount = 1) => {
      wc.sendInputEvent({ type: 'mouseMove', x, y });
      wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount });
      await pause(30);
      wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount });
      if (button === 'right') wc.sendInputEvent({ type: 'contextMenu', x, y, button });
      await pause(250);
    };
    const key = async (keyCode) => {
      wc.sendInputEvent({ type: 'keyDown', keyCode });
      wc.sendInputEvent({ type: 'keyUp', keyCode });
      await pause(150);
    };
    // centre (or a point at fx/fy inside) of an element, in CSS px
    const pointOf = async (expr, fx = 0.5, fy = 0.5) => {
      const p = await js(`(()=>{const el=${expr};if(!el)return null;const r=el.getBoundingClientRect();return {x:Math.round(r.left+r.width*${fx}),y:Math.round(r.top+r.height*${fy})}})()`);
      if (!p) throw Error('No element: ' + expr);
      return p;
    };
    await until('!!window.__ink && document.querySelectorAll(".tree-item").length > 0', 'editor');
    win.setContentSize(1120, 740);
    wc.focus();

    // renderer helpers: caret / scrolling by document text
    await js(`window.__shot = {
      v: () => window.__ink.view(),
      pos(text, nth = 0) { const s = this.v().state.doc.toString(); let i = -1; for (let k = 0; k <= nth; k++) { i = s.indexOf(text, i + 1); if (i < 0) throw Error('not in doc: ' + text); } return i; },
      // block widgets get their real height only once drawn, so re-measure until it holds still
      async scrollTo(text, margin = 24) {
        const v = this.v(); const sc = document.querySelector('.cm-scroller');
        for (let i = 0; i < 8; i++) {
          const delta = v.lineBlockAt(this.pos(text)).top + v.documentTop - sc.getBoundingClientRect().top - margin;
          if (Math.abs(delta) < 2) break;
          sc.scrollTop += delta;
          await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 80)));
        }
      },
      caretAt(text, offset = 0) { const v = this.v(); v.dispatch({ selection: { anchor: this.pos(text) + offset } }); },
      park() {
        const v = this.v(); v.dispatch({ selection: { anchor: 0 } }); v.contentDOM.blur();
        document.querySelector('#filetree')?.blur();
        // a right-click leaves a navigation selection on a tree row; keep only the open file marked
        document.querySelectorAll('#filetree .tree-item.sel').forEach((e) => e.classList.remove('sel'));
        window.__ink.state.treeSel = null;
      },
    }; true`);

    const open = async (file) => {
      // a table click can normalise the table's Markdown; save the temporary copy so switching
      // files does not stop at the "save changes?" dialog
      await js(`window.__ink.state.dirty && window.__ink.run('file:save')`);
      await until(`!window.__ink.state.dirty`, 'saved');
      await js(`window.__ink.openPath(${JSON.stringify(file)})`);
      await until(`document.querySelector('.cm-content')?.textContent.length > 0 && document.title.includes(${JSON.stringify(path.basename(file))})`, 'open ' + path.basename(file));
      await pause(400);
    };
    const reset = async () => {
      await js(`document.querySelectorAll('.ctx-menu,.md-tbl-menu').forEach(e=>e.remove());document.querySelector('#prefs:not([hidden]) #prefs-close')?.click();`);
      await key('Escape');
      wc.sendInputEvent({ type: 'mouseMove', x: 1110, y: 730 }); // no stray hover highlight
      await js('window.__shot.park(); document.querySelector(".cm-scroller").scrollTop = 0; true');
      await pause(200);
    };
    const settle = async (ms = 400) => { await js('document.fonts.ready'); await pause(ms); };
    const shot = async (name, region) => {
      const clip = region ? await js(region) : undefined;
      await wc.capturePage(clip, { stayHidden: true, stayAwake: true });
      await pause(180);
      const image = await wc.capturePage(clip, { stayHidden: true, stayAwake: true });
      if (image.isEmpty()) throw Error('Empty image: ' + name);
      fs.writeFileSync(path.join(out, name + '.png'), image.toPNG());
      const size = image.getSize();
      console.log(`${name}.png ${size.width}x${size.height}`);
    };
    const region = (selector, pad = 0) => `(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.max(0,Math.round(r.x-${pad})),y:Math.max(0,Math.round(r.y-${pad})),width:Math.round(r.width+${pad * 2}),height:Math.round(r.height+${pad * 2})}})()`;

    const cell = (text) => `[...document.querySelectorAll('.cm-content td')].find(td=>td.textContent.trim()===${JSON.stringify(text)})`;
    const steps = {
      async light() {
        await open(demo); await reset(); await settle(); await shot('light');
      },
      async 'table-edit'() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Table')`); await settle(300);
        const p = await pointOf(cell('Outline panel'), 0.85);
        await mouse(p.x, p.y);
        await until(`!!document.querySelector('.md-table-hint')`, 'table editing');
        await js(`window.__shot.scrollTo('## Table')`); await settle();
        await shot('table-edit');
      },
      async 'table-menu'() {
        // continues from table-edit: right-click a cell in the row being edited
        const p = await pointOf(`${cell('Outline panel')}.parentElement.lastElementChild`, 0.5);
        await mouse(p.x, p.y, 'right');
        await until(`!!document.querySelector('.md-tbl-menu')`, 'table menu');
        await settle(); await shot('table-menu');
        await key('Escape');
      },
      async 'table-cells'() {
        await open(notes); await reset();
        await js(`window.__shot.scrollTo('| Feature |', 80)`); await settle(300);
        const p = await pointOf(cell('Ctrl+P'), 0.9);
        await mouse(p.x, p.y);
        await until(`!!document.querySelector('.md-table-hint')`, 'table editing');
        await js(`window.__shot.scrollTo('| Feature |', 80)`); await settle();
        await shot('table-cells');
      },
      async 'code-edit'() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Code')`); await settle(300);
        await js(`window.__shot.v().focus(); window.__shot.caretAt("const parts", 6)`);
        await js(`window.__shot.scrollTo('## Code')`); await settle();
        await shot('code-edit');
      },
      async 'math-field'() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Math')`); await settle(300);
        const p = await pointOf(`document.querySelector('.cm-content .katex-display')`, 0.5);
        await mouse(p.x, p.y);
        await until(`!!document.querySelector('.md-math-input')`, 'math field');
        await js(`window.__shot.scrollTo('## Math')`); await settle();
        await shot('math-field');
      },
      async 'diagram-live'() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Diagram')`); await settle(300);
        await until(`!!document.querySelector('.md-diagram-holder svg')`, 'mermaid');
        await js(`window.__shot.v().focus(); window.__shot.caretAt('B(Lezer parser)', 4)`);
        await js(`window.__shot.scrollTo('## Diagram')`);
        await until(`!!document.querySelector('.md-live-body svg')`, 'live diagram'); await settle(600);
        await js(`window.__shot.scrollTo('## Diagram')`); await settle();
        await shot('diagram-live');
      },
      async 'image-live'() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Image')`); await settle(300);
        await js(`window.__shot.v().focus(); window.__shot.caretAt('![Posemark image test]', 2)`);
        await js(`window.__shot.scrollTo('## Image')`); await settle(600);
        await shot('image-live');
      },
      async 'drop-hint'() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Lists')`); await settle(300);
        // a real dragover carrying a file, like dragging a picture in from Explorer
        await js(`(()=>{const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(8)],'photo.png',{type:'image/png'}));const host=document.querySelector('#editor');const r=host.getBoundingClientRect();host.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:dt,clientX:r.left+r.width/2,clientY:r.top+r.height/2}));})()`);
        await until(`!document.querySelector('.drop-hint').hidden`, 'drop hint'); await settle();
        await shot('drop-hint');
        await js(`document.querySelector('.drop-hint').hidden = true`);
      },
      async 'image-resize'() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Image')`); await settle(300);
        const p = await pointOf(`document.querySelector('.cm-content .md-inline-image img')`, 0.5);
        await mouse(p.x, p.y);
        await until(`!!document.querySelector('.md-img-handle')`, 'image frame'); await settle();
        await shot('image-resize');
      },
      async toc() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('[toc]', 120)`); await settle();
        await shot('toc');
      },
      async footnotes() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Footnotes and links')`); await settle();
        await shot('footnotes');
      },
      async 'tree-menu'() {
        await open(demo); await reset();
        const p = await pointOf(`[...document.querySelectorAll('#filetree .tree-item')].find(e=>e.textContent.trim()==='Release notes.md')`, 0.85);
        await mouse(p.x, p.y, 'right');
        await until(`!!document.querySelector('.ctx-menu')`, 'tree menu'); await settle();
        await shot('tree-menu');
        await key('Escape');
      },
      async code() {
        await open(demo); await reset();
        await js(`window.__shot.scrollTo('## Code')`); await settle();
        await shot('code');
      },
      async 'night-code'() {
        await open(demo); await reset();
        await js(`window.__ink.setTheme('night')`); await settle(300);
        await js(`window.__shot.scrollTo('## Code')`); await settle(600);
        await shot('night-code');
        await js(`window.__ink.setTheme('default')`); await pause(300);
      },
      async prefs() {
        await open(demo); await reset();
        await js(`window.__ink.run('app:preferences','appearance')`);
        await until(`!document.querySelector('#prefs').hidden && document.querySelector('.prefs-nav-item.active')?.textContent.trim()==='Appearance'`, 'appearance preferences');
        await settle(500);
        await shot('prefs', region('#prefs .modal-box'));
        await js(`document.querySelector('#prefs-close').click()`);
      },
      async wechat() {
        await open(notes); await reset();
        await js(`window.__ink.run('app:preferences','wechat')`);
        await until(`!!document.querySelector('.wx-preview')?.textContent && !/updating|更新中/i.test(document.querySelector('.wx-preview').textContent)`, 'WeChat preview');
        await settle(900);
        await shot('wechat', region('#prefs .modal-box'));
        await js(`document.querySelector('#prefs-close').click()`);
      },
    };
    for (const [name, step] of Object.entries(steps)) {
      if (only.length && !only.includes(name)) continue;
      try {
        await Promise.race([step(), pause(30_000).then(() => { throw Error('step timed out'); })]);
      } catch (e) { failed = true; console.error(`${name}: ${e.message}`); }
    }
    clearTimeout(deadline);
  } catch (error) { failed = true; console.error(error); }
  app.exit(failed ? 1 : 0);
});
