'use strict';
// Builds a single HTML file that runs the real game rules and the real room/server logic
// inside the page (a fake WebSocket talks to it), so the game can be tried without a server.
// three.js is loaded from the jsDelivr CDN.
// Usage: node tools/build-offline.js out.html
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

let game = read('game.js').replace(/module\.exports[\s\S]*$/, '');
const server = read('server.js');
const a = server.indexOf('// LUDO_FAST');
const b = server.indexOf('/* ---------- server ---------- */');
if (a < 0 || b < 0) throw new Error('markers not found in server.js');
const logic = server.slice(a, b).replace('process.env.LUDO_FAST', 'false');

const shim = `
(() => {
  'use strict';
  const crypto = { randomInt: (n) => Math.floor(Math.random() * n) };
  ${game}
  ${logic}
  // Fake WebSocket: the "server" lives in this page.
  window.WebSocket = class {
    constructor() {
      this.readyState = 0;
      const client = this;
      const srv = {
        readyState: 1, sid: null, room: null, budget: 1e9,
        send: (s) => setTimeout(() => client.onmessage && client.onmessage({ data: s }), 0),
      };
      this._srv = srv;
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 30);
    }
    send(data) { const m = JSON.parse(data); setTimeout(() => handle(this._srv, m), 0); }
    close() { onClose(this._srv); this.readyState = 3; }
  };
})();`;

const CDN = 'https://cdn.jsdelivr.net/npm/three@' + require('../package.json').dependencies.three;
let html = read('public/index.html')
  .replace('<link rel="icon" href="favicon.svg" type="image/svg+xml">', '')
  .replace(/<script type="importmap">[\s\S]*?<\/script>/,
    `<script type="importmap">{"imports":{"three":"${CDN}/build/three.module.js","three/addons/":"${CDN}/examples/jsm/"}}</script>`)
  .replace('<link rel="stylesheet" href="style.css">', `<style>${read('public/style.css')}</style>`)
  .replace('<script type="module" src="app.js"></script>', () => `<script>${shim}</script>\n<script type="module">${read('public/app.js')}</script>`);
fs.writeFileSync(process.argv[2] || 'ludo-offline.html', html);
console.log('wrote', process.argv[2] || 'ludo-offline.html', html.length, 'bytes');
