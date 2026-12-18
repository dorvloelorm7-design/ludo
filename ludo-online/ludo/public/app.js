import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);

  /* ---------------- board geometry (must match game.js) ----------------
     World units: one board cell = 1. The board is centred on the origin,
     cell (row, col) has its centre at x = col - 7, z = row - 7. y is up. */
  const COLORS = ['#e5483f', '#2fa84f', '#f2b705', '#2f7de1'];
  const LIGHT = ['#f6b3ae', '#a9dcb8', '#f8dd86', '#a9c9f2'];
  const START = [0, 13, 26, 39];
  const STARS = [8, 21, 34, 47];
  const YARD = [[0, 0], [0, 9], [9, 9], [9, 0]]; // [row, col] of each yard's top-left cell
  const HOMECOL = [(k) => [7, 1 + k], (k) => [1 + k, 7], (k) => [7, 13 - k], (k) => [13 - k, 7]];

  const TRACK = [];
  const seg = (r, c, dr, dc, n) => { for (let k = 0; k < n; k++) TRACK.push([r + dr * k, c + dc * k]); };
  seg(6, 1, 0, 1, 5);
  seg(5, 6, -1, 0, 6);
  seg(0, 7, 0, 1, 2);
  seg(1, 8, 1, 0, 5);
  seg(6, 9, 0, 1, 6);
  seg(7, 14, 1, 0, 2);
  seg(8, 13, 0, -1, 5);
  seg(9, 8, 1, 0, 6);
  seg(14, 7, 0, -1, 2);
  seg(13, 6, -1, 0, 5);
  seg(8, 5, 0, -1, 6);
  seg(7, 0, -1, 0, 2);

  // Where a token with progress p sits on the board: [x, z].
  function basePos(color, i, p) {
    if (p === -1) {
      const [oy, ox] = YARD[color];
      return [ox + (i % 2 ? 4 : 2) - 7.5, oy + (i < 2 ? 2 : 4) - 7.5];
    }
    if (p <= 50) {
      const [r, c] = TRACK[(START[color] + p) % 52];
      return [c - 7, r - 7];
    }
    if (p <= 55) {
      const [r, c] = HOMECOL[color](p - 51);
      return [c - 7, r - 7];
    }
    // finished: resting on the faces of the centre pyramid
    const off = [[-0.62, 0], [0, -0.62], [0.62, 0], [0, 0.62]][color];
    const spread = (i - 1.5) * 0.5;
    return [off[0] + (color % 2 ? spread : 0), off[1] + (color % 2 ? 0 : spread)];
  }
  const SURF = 0.12;                 // top of the board surface
  const TILE_H = 0.14;               // track tiles stand this high
  const TILE_TOP = SURF + TILE_H;
  const YARD_TOP = SURF + 0.3;
  const baseY = (p) => (p === -1 ? YARD_TOP + 0.03 : p >= 56 ? 0.5 : TILE_TOP);

  /* ---------------- 3D scene ---------------- */
  const FACE_N = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]; // box material order
  const FACE_V = [3, 4, 1, 6, 2, 5]; // value printed on each face (opposites sum to 7)
  const UP = new THREE.Vector3(0, 1, 0);
  const TABLE_Y = -0.5;
  const DIE_SIZE = 1.1;
  const DIE_Y = TABLE_Y + DIE_SIZE / 2;
  const DIE_DIST = 10.0;
  const GOLD = '#e8b84a';

  let R = null; // renderer state, created lazily on the first game

  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.02, ...o });
  const gold = () => new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.28, metalness: 1 });

  function woodTexture(base, grain, rx, ry) {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = base;
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 170; i++) {
      const y = Math.random() * 512;
      g.strokeStyle = `rgba(${grain},${0.05 + Math.random() * 0.16})`;
      g.lineWidth = 0.6 + Math.random() * 3;
      g.beginPath();
      g.moveTo(0, y);
      const ph = Math.random() * 6, amp = 1 + Math.random() * 5;
      for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x * 0.015 + ph) * amp);
      g.stroke();
    }
    for (let i = 0; i < 2200; i++) {
      g.fillStyle = `rgba(${grain},${Math.random() * 0.12})`;
      g.fillRect(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 2, 1);
    }
    g.fillStyle = `rgba(${grain},0.35)`;
    for (const x of [0, 256]) g.fillRect(x, 0, 2, 512); // plank seams
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  function starShape(r1, r2) {
    const s = new THREE.Shape();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const r = k % 2 ? r2 : r1;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (k) s.lineTo(x, y); else s.moveTo(x, y);
    }
    s.closePath();
    return s;
  }

  function faceTexture(v) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 128, 128);
    grad.addColorStop(0, '#fffefa');
    grad.addColorStop(1, '#efe6d2');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const P = {
      1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]], 4: [[0, 0], [2, 0], [0, 2], [2, 2]],
      5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], 6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
    };
    for (const [x, y] of P[v]) {
      const r = v === 1 ? 17 : 11;
      const px = 30 + x * 34, py = 30 + y * 34;
      const pg = g.createRadialGradient(px - 3, py - 3, 1, px, py, r);
      pg.addColorStop(0, v === 1 ? '#ff6a5f' : '#4a4036');
      pg.addColorStop(1, v === 1 ? '#c2281f' : '#14100c');
      g.fillStyle = pg;
      g.beginPath(); g.arc(px, py, r, 0, Math.PI * 2); g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  function makePawn(colorHex) {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: colorHex, roughness: 0.28, metalness: 0.08, clearcoat: 1, clearcoatRoughness: 0.12,
      emissive: new THREE.Color(colorHex), emissiveIntensity: 0,
    });
    const goldMat = gold();
    const pts = [[0, 0], [0.4, 0], [0.43, 0.04], [0.43, 0.09], [0.36, 0.15], [0.24, 0.24], [0.17, 0.38], [0.14, 0.52], [0.2, 0.58], [0.24, 0.62], [0.2, 0.66], [0.14, 0.68], [0, 0.68]]
      .map(([x, y]) => new THREE.Vector2(x, y));
    const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 36), bodyMat);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 32, 20), bodyMat);
    head.position.y = 0.92;
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.045, 12, 32), goldMat);
    collar.rotation.x = Math.PI / 2; collar.position.y = 0.64;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.03, 10, 36), goldMat);
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.075;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), goldMat);
    tip.position.y = 1.24;
    for (const m of [body, head, collar, tip]) m.castShadow = true;
    group.add(body, head, collar, rim, tip);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.58, 0.07, 12, 40),
      new THREE.MeshBasicMaterial({ color: 0xffe27a }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.04;
    ring.visible = false;
    group.add(ring);

    // Invisible, generous tap target.
    const hit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.62, 1.4, 10),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    hit.position.y = 0.7;
    group.add(hit);
    return { group, ring, hit, mat: bodyMat };
  }

  function buildBoard(scene) {
    const world = new THREE.Group();
    scene.add(world);
    const add = (geo, material, x, y, z, { cast = false, receive = true } = {}) => {
      const m = new THREE.Mesh(geo, material);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = receive;
      world.add(m);
      return m;
    };

    // wooden frame: base slab + four rails + gold corner caps
    const wood = new THREE.MeshStandardMaterial({ map: woodTexture('#9a6a3a', '60,36,14', 2, 1), roughness: 0.5, metalness: 0.02 });
    add(new RoundedBoxGeometry(17.6, 0.62, 17.6, 4, 0.2), wood, 0, -0.19, 0, { cast: true });
    const rail = (w, d, x, z) => add(new RoundedBoxGeometry(w, 0.95, d, 4, 0.22), wood, x, -0.025, z, { cast: true });
    rail(0.9, 17.6, -8.35, 0); rail(0.9, 17.6, 8.35, 0);
    rail(16, 0.9, 0, -8.35); rail(16, 0.9, 0, 8.35);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      add(new THREE.SphereGeometry(0.34, 24, 16), gold(), sx * 8.35, 0.5, sz * 8.35, { cast: true });
    }
    // playing surface
    add(new THREE.BoxGeometry(15.8, 0.04, 15.8), std('#f3e6c9', { roughness: 0.7 }), 0, SURF - 0.02, 0);

    // yards: coloured plate, cream inset, gold-ringed token cups
    YARD.forEach(([oy, ox], c) => {
      const cx = ox + 3 - 7.5, cz = oy + 3 - 7.5;
      add(new RoundedBoxGeometry(6, 0.3, 6, 4, 0.1), std(COLORS[c], { roughness: 0.38 }), cx, SURF + 0.15, cz);
      add(new RoundedBoxGeometry(4.1, 0.08, 4.1, 3, 0.04), std('#fff7e6', { roughness: 0.55 }), cx, YARD_TOP + 0.0, cz);
      for (let i = 0; i < 4; i++) {
        const [x, z] = basePos(c, i, -1);
        add(new THREE.CylinderGeometry(0.5, 0.5, 0.05, 40), std(LIGHT[c], { roughness: 0.4 }), x, YARD_TOP + 0.04, z);
        const r = add(new THREE.TorusGeometry(0.5, 0.045, 10, 40), gold(), x, YARD_TOP + 0.065, z, { receive: false });
        r.rotation.x = Math.PI / 2;
      }
    });

    // shared track: raised tiles
    const tileGeo = new RoundedBoxGeometry(0.92, TILE_H, 0.92, 3, 0.05);
    const tileY = SURF + TILE_H / 2;
    const pearl = std('#fff9ec', { roughness: 0.33 });
    const colored = COLORS.map((c) => std(c, { roughness: 0.34 }));
    const starGeo = new THREE.ExtrudeGeometry(starShape(0.34, 0.15), {
      depth: 0.03, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2,
    });
    starGeo.rotateX(-Math.PI / 2);
    const goldMat = gold();
    TRACK.forEach(([r, c], idx) => {
      const owner = START.indexOf(idx);
      add(tileGeo, owner >= 0 ? colored[owner] : pearl, c - 7, tileY, r - 7);
      if (STARS.includes(idx) || owner >= 0) add(starGeo, goldMat, c - 7, TILE_TOP, r - 7, { receive: false });
    });

    // home columns: coloured tiles fading towards the centre
    for (let c = 0; c < 4; c++) {
      for (let k = 0; k < 5; k++) {
        const [r, cc] = HOMECOL[c](k);
        const col = new THREE.Color(COLORS[c]).lerp(new THREE.Color('#ffffff'), 0.38 - k * 0.07);
        add(tileGeo, std(col, { roughness: 0.34 }), cc - 7, tileY, r - 7);
      }
    }

    // centre: four-sided pyramid, one colour per side
    const H = 0.62, B = 1.5;
    const apex = new THREE.Vector3(0, SURF + H, 0);
    const corner = (x, z) => new THREE.Vector3(x, SURF, z);
    const faces = [
      [corner(-B, -B), corner(-B, B), 0],   // west  = red
      [corner(-B, -B), corner(B, -B), 1],   // north = green
      [corner(B, -B), corner(B, B), 2],     // east  = yellow
      [corner(-B, B), corner(B, B), 3],     // south = blue
    ];
    for (const [a, b, c] of faces) {
      const geo = new THREE.BufferGeometry().setFromPoints([a, b, apex]);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: COLORS[c], roughness: 0.3, metalness: 0.05, side: THREE.DoubleSide }));
      m.castShadow = true; m.receiveShadow = true;
      world.add(m);
    }
    add(new THREE.SphereGeometry(0.16, 20, 14), gold(), 0, SURF + H + 0.02, 0, { cast: true });
    return world;
  }

  function backdrop() {
    const c = document.createElement('canvas');
    c.width = 16; c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#2a1b11');
    grad.addColorStop(1, '#120c08');
    g.fillStyle = grad;
    g.fillRect(0, 0, 16, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  function ensureRenderer() {
    if (R) return R;
    const canvas = $('#board');
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    } catch (e) {
      toast("This device can't show the 3D board (WebGL is unavailable)");
      throw e;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.95;

    const scene = new THREE.Scene();
    scene.background = backdrop();
    scene.fog = new THREE.Fog(0x120c08, 30, 64);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.42;

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 140);
    // registered before OrbitControls so grabbing a pawn can stop the camera from orbiting
    canvas.addEventListener('pointerdown', onPointerDown);
    const controls = new OrbitControls(camera, canvas);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.minPolarAngle = 0.08;
    controls.maxPolarAngle = 1.3;
    controls.minDistance = 9;
    controls.maxDistance = 44;
    controls.rotateSpeed = 0.7;

    scene.add(new THREE.HemisphereLight(0xfff0d8, 0x4a3320, 0.45));
    const sun = new THREE.DirectionalLight(0xfff0d6, 2.9);
    sun.position.set(6, 18, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -14; sc.right = 14; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 45;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0x9db8ff, 0.9);
    fill.position.set(-9, 7, -7);
    scene.add(fill);

    // wooden table
    const table = new THREE.Mesh(
      new THREE.PlaneGeometry(90, 90),
      new THREE.MeshStandardMaterial({ map: woodTexture('#5b3d24', '30,17,8', 8, 8), roughness: 0.55 }),
    );
    table.rotation.x = -Math.PI / 2;
    table.position.y = TABLE_Y;
    table.receiveShadow = true;
    scene.add(table);

    buildBoard(scene);

    // dice
    const dieMats = FACE_V.map((v) => new THREE.MeshPhysicalMaterial({ map: faceTexture(v), roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1 }));
    const dieMesh = new THREE.Mesh(new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 6, 0.17), dieMats);
    dieMesh.castShadow = true;
    dieMesh.userData.die = true;
    scene.add(dieMesh);
    const dieRing = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.06, 10, 44), new THREE.MeshBasicMaterial({ color: 0xffe27a }));
    dieRing.rotation.x = Math.PI / 2;
    dieRing.visible = false;
    scene.add(dieRing);

    const tokenGroup = new THREE.Group();
    scene.add(tokenGroup);

    R = {
      canvas, renderer, scene, camera, controls, tokenGroup,
      tokens: [], hits: [], dests: [], confetti: null, intro: null,
      die: { mesh: dieMesh, ring: dieRing, anim: null, lift: 0, liftTarget: 0, pos: new THREE.Vector3(0, DIE_Y, DIE_DIST), q: new THREE.Quaternion() },
      view: 'tilt', theta: 0,
    };

    const resize = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (R.fitted !== `${w}x${h}`) {
        R.fitted = `${w}x${h}`;
        setView(R.view === 'top' ? 0.12 : TILT, controls.getAzimuthalAngle());
      }
    };
    new ResizeObserver(resize).observe(canvas);
    R.resize = resize;

    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', cancelDrag);
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());

    requestAnimationFrame(frame);
    return R;
  }

  const TILT = 0.92; // default camera angle from straight down

  // Camera distance that keeps the whole board (and the die in front of it) in view.
  function fitDistance(phi) {
    const { camera } = R;
    const tanV = Math.tan((camera.fov * Math.PI) / 360);
    const tanH = tanV * camera.aspect;
    const elev = Math.PI / 2 - phi;
    const needW = 21.8 / (2 * tanH);
    const needH = (21.4 * Math.sin(elev) + 3.6) / (2 * tanV);
    return Math.max(needW, needH, 11);
  }
  function camPose(phi, theta, d) {
    const tx = Math.sin(theta) * 1.6, tz = Math.cos(theta) * 1.6;
    return {
      target: new THREE.Vector3(tx, 0, tz),
      pos: new THREE.Vector3(tx + d * Math.sin(phi) * Math.sin(theta), d * Math.cos(phi), tz + d * Math.sin(phi) * Math.cos(theta)),
    };
  }
  function setView(phi, theta, intro = false) {
    if (!R) return;
    const { camera, controls } = R;
    const d = fitDistance(phi);
    const end = camPose(phi, theta, d);
    controls.target.copy(end.target);
    if (intro) {
      // fly in from higher up and further round
      const start = camPose(0.35, theta + 1.1, d * 1.5);
      R.intro = { t0: performance.now() / 1000, dur: 1.8, start, end };
      controls.enabled = false;
      camera.position.copy(start.pos);
      camera.lookAt(start.target);
    } else {
      camera.position.copy(end.pos);
      controls.update();
    }
    placeDie(theta);
  }
  function placeDie(theta) {
    const { die } = R;
    R.theta = theta;
    die.pos.set(Math.sin(theta) * DIE_DIST, DIE_Y, Math.cos(theta) * DIE_DIST);
  }

  function dieTarget(v) {
    const n = FACE_N[FACE_V.indexOf(v)];
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...n), UP);
    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, Math.random() * Math.PI * 2);
    return yaw.multiply(q);
  }
  function rollDie(v) {
    const { die } = R;
    const h0 = die.lift;           // thrown from the height it was held at
    die.lift = 0; die.liftTarget = 0;
    die.anim = {
      h0, t0: performance.now() / 1000, dur: 0.85, q1: dieTarget(v),
      axis: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
      spin: Math.PI * (4 + Math.random() * 2),
    };
  }
  function setDieInstant(v) {
    const { die } = R;
    die.anim = null;
    die.q.copy(dieTarget(v || 1));
    die.mesh.quaternion.copy(die.q);
  }

  // Confetti burst for the winner.
  function burstConfetti() {
    if (!R) return;
    if (R.confetti) { R.scene.remove(R.confetti.mesh); R.confetti = null; }
    const n = 220;
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.03, 0.14), new THREE.MeshStandardMaterial({ roughness: 0.5 }), n);
    const items = [];
    const cols = COLORS.concat(['#ffffff', GOLD]).map((c) => new THREE.Color(c));
    for (let i = 0; i < n; i++) {
      mesh.setColorAt(i, cols[i % cols.length]);
      const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 5;
      items.push({
        p: new THREE.Vector3((Math.random() - 0.5) * 3, 2 + Math.random(), (Math.random() - 0.5) * 3),
        v: new THREE.Vector3(Math.cos(a) * sp, 7 + Math.random() * 6, Math.sin(a) * sp),
        r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        s: new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12),
      });
    }
    mesh.frustumCulled = false;
    R.scene.add(mesh);
    R.confetti = { mesh, items, t0: performance.now() / 1000 };
  }

  const ndc = new THREE.Vector2();
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.2);
  const hitPoint = new THREE.Vector3();
  const skipWalk = new Set();   // pawns the player already carried to their square
  let drag = null;              // pawn currently held: { pi, i, tk, x, y, id, moved, pos }
  let selected = null;          // [pi, i] pawn picked by tapping
  let tapStart = null;

  function setRay(ev) {
    const rect = R.canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, R.camera);
  }
  // Where the pawn will land with the current roll.
  function destOf(pi, i) {
    const p = S_.tokens[pi][i];
    const to = p === -1 ? 0 : p + S_.dice;
    const [x, z] = basePos(colorOf(pi), i, to);
    return { x, y: baseY(to), z, to };
  }

  function onPointerDown(ev) {
    if (!R || !S_ || S_.status !== 'playing' || R.intro) return;
    tapStart = { x: ev.clientX, y: ev.clientY, t: performance.now() };
    setRay(ev);
    const hits = ray.intersectObjects(R.hits, false).filter((h) => tokenMovable(h.object.userData.pi, h.object.userData.i));
    if (!hits.length) return;
    const { pi, i } = hits[0].object.userData;
    drag = { pi, i, tk: R.tokens[pi][i], x: ev.clientX, y: ev.clientY, id: ev.pointerId, moved: false, pos: new THREE.Vector3() };
    tapStart = null;
    R.controls.enabled = false;   // stop the camera orbiting while a pawn is held
    try { R.canvas.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
    updateDest();
  }
  function onPointerMove(ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    if (!drag.moved && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 7) return;
    drag.moved = true;
    setRay(ev);
    if (ray.ray.intersectPlane(plane, hitPoint)) {
      drag.pos.set(THREE.MathUtils.clamp(hitPoint.x, -9, 9), 0, THREE.MathUtils.clamp(hitPoint.z, -9, 9));
      drag.tk.drag = drag.pos;
    }
  }
  function releaseDrag() {
    const d = drag;
    drag = null;
    if (d) {
      d.tk.drag = null;
      try { R.canvas.releasePointerCapture(d.id); } catch { /* ignore */ }
      R.controls.enabled = !R.intro;
    }
    return d;
  }
  function cancelDrag() {
    const d = releaseDrag();
    if (d && d.moved) glideTo(d.tk, d.pos, d.tk.to, 0.25);
    updateDest();
  }
  // Slide a pawn from where it was let go to a spot.
  function glideTo(tk, from, to, dur) {
    tk.from.set(from.x, 0.95, from.z);
    if (to !== tk.to) tk.to.copy(to);
    tk.t0 = performance.now() / 1000;
    tk.dur = dur;
    tk.h = 0.15;
  }
  function onPointerUp(ev) {
    if (drag && ev.pointerId === drag.id) {
      const d = releaseDrag();
      if (!d.moved) { selectToken(d.pi, d.i); return; }          // a tap on a pawn
      const dest = destOf(d.pi, d.i);
      if (Math.hypot(d.pos.x - dest.x, d.pos.z - dest.z) < 0.95) {
        // dropped on its square: set it down there and tell the server
        skipWalk.add(`${d.pi}-${d.i}`);
        glideTo(d.tk, d.pos, new THREE.Vector3(dest.x, dest.y, dest.z), 0.14);
        selected = null;
        send({ t: 'move', token: d.i });
      } else {
        glideTo(d.tk, d.pos, d.tk.to, 0.25);                       // not on its square: back it goes
        toast('Drop the pawn on the gold square');
      }
      updateDest();
      paintStatus();
      return;
    }
    const t = tapStart;
    tapStart = null;
    if (t && Math.hypot(ev.clientX - t.x, ev.clientY - t.y) < 8 && performance.now() - t.t < 600) pick(ev);
  }

  // Tapping a pawn selects it; tapping it again (or its gold square) walks it there.
  function selectToken(pi, i) {
    if (!tokenMovable(pi, i)) return;
    if (selected && selected[0] === pi && selected[1] === i) { selected = null; send({ t: 'move', token: i }); }
    else selected = [pi, i];
    updateDest();
    paintStatus();
  }

  // Taps on the die or a gold square.
  function pick(ev) {
    if (!R || !S_ || S_.status !== 'playing') return;
    setRay(ev);
    const hits = ray.intersectObjects([R.die.mesh, ...R.dests.filter((m) => m.visible)], false);
    if (!hits.length) return;
    const o = hits[0].object;
    if (o.userData.die) return dieTap();
    const [pi, i] = o.userData.token;
    selected = null;
    send({ t: 'move', token: i });
  }

  // Rolling is two steps: tap the die to pick it up, tap again to throw it.
  let held = false;
  function pickUpDie() {
    if (!R || held || !canRoll() || !diceReady) return;
    held = true;
    R.die.liftTarget = 2.4;
    $('#die').classList.add('held');
    paintStatus();
  }
  function dropDie() {
    if (!held) return;
    held = false;
    if (R) { R.die.liftTarget = 0; R.die.mesh.quaternion.copy(R.die.q); }
    $('#die').classList.remove('held');
  }
  function dieTap() {
    if (!canRoll()) return;
    if (!held) return pickUpDie();
    held = false;
    $('#die').classList.remove('held');
    send({ t: 'roll' });
  }

  const dummy = new THREE.Object3D();
  let lastT = 0;
  function frame(ms) {
    requestAnimationFrame(frame);
    if (!R || view !== 'game') return;
    const t = ms / 1000;
    const dt = Math.min(0.1, t - lastT);
    lastT = t;

    // camera fly-in
    if (R.intro) {
      const u = Math.min(1, (t - R.intro.t0) / R.intro.dur);
      const e = 1 - Math.pow(1 - u, 3);
      R.camera.position.lerpVectors(R.intro.start.pos, R.intro.end.pos, e);
      R.camera.lookAt(R.controls.target);
      if (u >= 1) { R.intro = null; R.controls.enabled = true; R.controls.update(); }
    }

    for (const arr of R.tokens) for (const tk of arr) {
      const u = Math.min(1, (t - tk.t0) / tk.dur);
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      tk.cur.lerpVectors(tk.from, tk.to, e);
      let y = tk.cur.y + 4 * tk.h * u * (1 - u);
      if (tk.movable) y += 0.14 + 0.14 * Math.sin(t * 7 + tk.phase);
      tk.sc += ((tk.drag ? tk.scTo * 1.15 : tk.scTo) - tk.sc) * Math.min(1, dt * 12);
      tk.group.position.set(tk.cur.x, y, tk.cur.z);
      if (tk.drag) tk.group.position.set(tk.drag.x, 0.95 + 0.05 * Math.sin(t * 10), tk.drag.z);
      tk.group.scale.setScalar(tk.sc);
      tk.mat.emissiveIntensity = tk.movable ? 0.3 + 0.25 * Math.sin(t * 7 + tk.phase) : 0;
      if (tk.movable) {
        tk.ring.position.y = 0.04 - (y - tk.cur.y);
        tk.ring.scale.setScalar(1 + 0.1 * Math.sin(t * 8));
      }
    }

    for (const m of R.dests) {
      if (!m.visible) continue;
      m.material.opacity = m.userData.hot ? 0.9 : 0.35 + 0.15 * Math.sin(t * 5);
      m.scale.setScalar(m.userData.hot ? 1.1 + 0.08 * Math.sin(t * 8) : 1);
    }

    const d = R.die;
    d.lift += (d.liftTarget - d.lift) * Math.min(1, dt * 9);
    let y = d.pos.y + d.lift;
    if (d.anim) {
      const u = Math.min(1, (t - d.anim.t0) / d.anim.dur);
      const e = 1 - Math.pow(1 - u, 3);
      const spin = new THREE.Quaternion().setFromAxisAngle(d.anim.axis, d.anim.spin * (1 - e));
      d.mesh.quaternion.copy(d.anim.q1).multiply(spin);
      y += Math.abs(Math.sin(u * Math.PI * 2.2)) * (1 - u) * 1.3 + d.anim.h0 * Math.pow(1 - u, 2);
      if (u >= 1) { d.q.copy(d.anim.q1); d.mesh.quaternion.copy(d.q); d.anim = null; }
    } else if (held) {
      // in the player's hand: hovering and turning slowly
      y += 0.12 * Math.sin(t * 5);
      d.mesh.rotateOnWorldAxis(UP, dt * 1.6);
      d.mesh.rotateX(dt * 1.1);
    } else if (canRoll() && diceReady) {
      y += 0.1 + 0.1 * Math.sin(t * 4);
    }
    d.mesh.position.set(d.pos.x, y, d.pos.z);
    d.ring.position.set(d.pos.x, TABLE_Y + 0.03, d.pos.z);
    d.ring.scale.setScalar(1 + 0.08 * Math.sin(t * 6));

    if (R.confetti) {
      const c = R.confetti;
      const age = t - c.t0;
      c.items.forEach((it, i) => {
        it.v.y -= 14 * dt;
        it.p.addScaledVector(it.v, dt);
        if (it.p.y < TABLE_Y + 0.05) { it.p.y = TABLE_Y + 0.05; it.v.multiplyScalar(0); it.s.multiplyScalar(0); }
        it.r.x += it.s.x * dt; it.r.y += it.s.y * dt; it.r.z += it.s.z * dt;
        dummy.position.copy(it.p);
        dummy.rotation.copy(it.r);
        dummy.scale.setScalar(age > 6 ? Math.max(0, 1 - (age - 6)) : 1);
        dummy.updateMatrix();
        c.mesh.setMatrixAt(i, dummy.matrix);
      });
      c.mesh.instanceMatrix.needsUpdate = true;
      if (age > 7) { R.scene.remove(c.mesh); R.confetti = null; }
    }

    if (!R.intro) R.controls.update();
    R.renderer.render(R.scene, R.camera);
  }

  /* ---------------- connection ---------------- */
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };
  const rand = () =>
    (window.crypto && crypto.randomUUID && crypto.randomUUID()) ||
    Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join('');

  let sid = store.get('ludoSid');
  if (!sid) { sid = rand(); store.set('ludoSid', sid); }

  let ws = null;
  let pending = [];
  let backoff = 500;
  let quick = 0;       // computer opponents to add right after creating a "vs computer" room
  let everConnected = false;

  function send(m) {
    m.sid = sid;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
    else pending.push(m);
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}`);
    ws.onopen = () => {
      backoff = 500;
      everConnected = true;
      $('#conn').classList.add('hidden');
      const saved = store.get('ludoRoom');
      const hasJoin = pending.some((m) => m.t === 'join' || m.t === 'create');
      if (saved && !hasJoin) ws.send(JSON.stringify({ t: 'join', code: saved, name: myName(), sid }));
      const q = pending; pending = [];
      q.forEach((m) => ws.send(JSON.stringify(m)));
    };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'state') onState(m);
      else if (m.t === 'error') onError(m.msg);
      else if (m.t === 'left') {
        // Another tab took over this seat: show the home screen without forgetting the room.
        const room = store.get('ludoRoom');
        goHome();
        if (m.replaced && room) store.set('ludoRoom', room);
      }
    };
    ws.onclose = () => {
      if (everConnected) $('#conn').classList.remove('hidden');
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 5000);
    };
  }

  /* ---------------- screens ---------------- */
  let S_ = null;       // latest server state
  let view = 'home';
  function show(name) {
    view = name;
    for (const id of ['home', 'lobby', 'game']) $('#' + id).classList.toggle('hidden', id !== name);
    document.documentElement.classList.toggle('dark', name === 'game');
  }
  function goHome() {
    store.del('ludoRoom');
    S_ = null; disp = null; quick = 0; overShown = false;
    $('#over').classList.add('hidden');
    show('home');
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.add('hidden'), 2800);
  }
  function onError(msg) {
    if (view === 'home') $('#homeErr').textContent = msg;
    else toast(msg);
    if (msg === 'Room not found' || msg === 'That game has already started') {
      store.del('ludoRoom');
      if (view !== 'home') goHome();
    }
  }

  const myName = () => ($('#name').value.trim() || store.get('ludoName') || 'Player');
  function rememberName() { store.set('ludoName', $('#name').value.trim()); }

  /* ---------------- state handling ---------------- */
  let disp = null;            // positions currently drawn: disp[player][token]
  let lastRollSeq = 0;
  let diceReady = true;
  let overShown = false;
  const timers = {};
  const STEP = 150;

  function onState(s) {
    const prev = S_;
    S_ = s;
    store.set('ludoRoom', s.code);
    $('#homeErr').textContent = '';

    if (s.status === 'lobby') {
      disp = null; overShown = false;
      $('#over').classList.add('hidden');
      show('lobby');
      renderLobby();
      if (quick > 0 && s.host === s.you && s.players.length === 1) {
        for (let i = 0; i < quick; i++) send({ t: 'addBot' });
        send({ t: 'start' });
        quick = 0;
      }
      return;
    }

    show('game');
    if (!disp || !prev || prev.status === 'lobby' || prev.code !== s.code) {
      initGame();
      lastRollSeq = s.rollSeq;
      diceReady = true;
    } else {
      syncTokens();
      if (s.rollSeq !== lastRollSeq) {
        lastRollSeq = s.rollSeq;
        diceReady = false;
        held = false;
        $('#die').classList.remove('held');
        rollDie(s.dice);
        const die = $('#die');
        die.classList.remove('rolling'); void die.offsetWidth; die.classList.add('rolling');
        setTimeout(() => { diceReady = true; if (S_) renderGame(); }, 900);
      }
    }
    renderGame();
  }

  /* ---------------- lobby ---------------- */
  function renderLobby() {
    const s = S_;
    const isHost = s.host === s.you;
    $('#lobbyCode').textContent = s.code;
    const ul = $('#seats');
    ul.innerHTML = '';
    s.players.forEach((p, i) => {
      const li = document.createElement('li');
      const nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = p.name + (i === s.you ? ' (you)' : '');
      li.appendChild(nm);
      const tags = [];
      if (i === s.host) tags.push('host');
      if (p.bot) tags.push('computer');
      if (p.local) tags.push('this screen');
      tags.forEach((t) => { const b = document.createElement('span'); b.className = 'tag'; b.textContent = t; li.appendChild(b); });
      if (isHost && i !== s.host) {
        const k = document.createElement('button');
        k.className = 'kick'; k.textContent = '\u2715'; k.title = 'Remove';
        k.onclick = () => send({ t: 'kick', seat: i });
        li.appendChild(k);
      }
      ul.appendChild(li);
    });
    for (let i = s.players.length; i < 4; i++) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Open seat';
      ul.appendChild(li);
    }
    $('#hostTools').classList.toggle('hidden', !(isHost && s.players.length < 4));
    $('#btnStart').classList.toggle('hidden', !isHost);
    $('#btnStart').disabled = s.players.length < 2;
    $('#lobbyHint').textContent = isHost
      ? (s.players.length < 2 ? 'Add a friend, a computer or a same-screen player to start.' : '')
      : 'Waiting for the host to start the game\u2026';
    $('#btnShare').classList.toggle('hidden', !navigator.share);
  }
  const inviteLink = () => `${location.origin}/?room=${S_.code}`;

  /* ---------------- game ---------------- */
  const colorOf = (pi) => S_.players[pi].color;

  function initGame() {
    ensureRenderer();
    const { tokenGroup } = R;
    tokenGroup.clear();
    R.tokens = []; R.hits = []; R.dests = [];
    drag = null; selected = null; skipWalk.clear();
    S_.tokens.forEach((arr, pi) => {
      const row = [];
      arr.forEach((_, i) => {
        const pawn = makePawn(COLORS[colorOf(pi)]);
        pawn.hit.userData = { pi, i };
        tokenGroup.add(pawn.group);
        R.hits.push(pawn.hit);
        const dest = new THREE.Mesh(
          new THREE.CylinderGeometry(0.5, 0.5, 0.06, 36),
          new THREE.MeshBasicMaterial({ color: 0xffe27a, transparent: true, opacity: 0.5, depthWrite: false }),
        );
        dest.visible = false;
        dest.userData = { token: [pi, i], hot: false };
        tokenGroup.add(dest);
        R.dests.push(dest);
        row.push({
          group: pawn.group, ring: pawn.ring, mat: pawn.mat, dest, drag: null, movable: false, phase: Math.random() * 6,
          cur: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(),
          t0: 0, dur: 0.15, h: 0.3, sc: 1, scTo: 1,
        });
      });
      R.tokens.push(row);
    });
    held = false;
    $('#die').classList.remove('held');
    disp = S_.tokens.map((a) => a.slice());
    layout(true);

    // Face the player's own side of the board.
    const mine = S_.players[S_.you] ? S_.players[S_.you].color : S_.players[S_.controls[0] ?? 0].color;
    R.view = 'tilt';
    $('#btnView').textContent = 'Top view';
    R.fitted = null;
    R.resize();
    setView(TILT, mine === 0 || mine === 1 ? Math.PI : 0, true);
    setDieInstant(S_.dice);
  }

  const OFFS = {
    2: [[-0.3, 0], [0.3, 0]],
    3: [[-0.3, -0.22], [0.3, -0.22], [0, 0.3]],
    4: [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]],
  };

  function setTarget(tk, x, y, z, sc, initial) {
    tk.scTo = sc;
    if (initial) {
      tk.cur.set(x, y, z); tk.from.copy(tk.cur); tk.to.copy(tk.cur); tk.t0 = 0; tk.sc = sc;
      tk.group.position.copy(tk.cur); tk.group.scale.setScalar(sc);
      return;
    }
    if (tk.to.distanceToSquared(new THREE.Vector3(x, y, z)) < 1e-6) return;
    tk.from.copy(tk.cur);
    tk.to.set(x, y, z);
    const D = Math.hypot(x - tk.cur.x, z - tk.cur.z);
    tk.t0 = performance.now() / 1000;
    tk.dur = D < 1.4 ? 0.15 : 0.3 + Math.min(D, 14) * 0.03;
    tk.h = D < 1.4 ? 0.3 : Math.min(0.6 + D * 0.1, 1.8);
  }

  function layout(initial = false) {
    if (!R) return;
    const groups = new Map();
    S_.tokens.forEach((arr, pi) => arr.forEach((_, i) => {
      const p = disp[pi][i];
      const [x, z] = basePos(colorOf(pi), i, p);
      const key = p >= 0 && p < 56 ? `${x.toFixed(2)},${z.toFixed(2)}` : `u${pi}-${i}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push([pi, i, x, z, p]);
    }));
    groups.forEach((list) => list.forEach(([pi, i, x, z, p], k) => {
      const n = Math.min(list.length, 4);
      const [dx, dz] = list.length > 1 ? OFFS[n][k % 4] : [0, 0];
      const sc = p >= 56 ? 0.55 : list.length > 1 ? 0.72 : 1;
      setTarget(R.tokens[pi][i], x + dx, baseY(p), z + dz, sc, initial);
    }));
    updateMovable();
  }

  function syncTokens() {
    // How long the longest walking move takes, so captured tokens leave after the capturer arrives.
    let maxSteps = 0;
    S_.tokens.forEach((arr, pi) => arr.forEach((t, i) => {
      if (disp[pi][i] >= 0 && t > disp[pi][i] && !skipWalk.has(`${pi}-${i}`)) maxSteps = Math.max(maxSteps, t - disp[pi][i]);
    }));
    S_.tokens.forEach((arr, pi) => arr.forEach((target, i) => {
      const cur = disp[pi][i];
      if (cur === target) return;
      const key = `${pi}-${i}`;
      clearTimeout(timers[key]);
      if (skipWalk.has(key)) {          // the player already carried it to its square
        disp[pi][i] = target;
        layout();
      } else if (cur >= 0 && target > cur) {
        const tick = () => {
          if (disp[pi][i] >= target) return;
          disp[pi][i]++;
          layout();
          timers[key] = setTimeout(tick, STEP);
        };
        tick();
      } else if (target === -1 && cur >= 0) {
        timers[key] = setTimeout(() => { disp[pi][i] = -1; layout(); }, maxSteps * STEP + 150);
      } else {
        disp[pi][i] = target;
        layout();
      }
    }));
    skipWalk.clear();
  }

  const canRoll = () =>
    !!S_ && S_.status === 'playing' && S_.phase === 'roll' && S_.controls.includes(S_.turn);
  const canMove = () =>
    !!S_ && S_.status === 'playing' && S_.phase === 'move' && S_.controls.includes(S_.turn) && diceReady;
  const tokenMovable = (pi, i) => canMove() && S_.turn === pi && S_.moves.includes(i);

  function updateMovable() {
    if (!R) return;
    R.tokens.forEach((arr, pi) => arr.forEach((tk, i) => {
      tk.movable = tokenMovable(pi, i);
      tk.ring.visible = tk.movable;
    }));
    R.die.ring.visible = canRoll() && diceReady;
    if (held && !canRoll()) dropDie();
    if (drag && !tokenMovable(drag.pi, drag.i)) cancelDrag();
    if (selected && !tokenMovable(selected[0], selected[1])) selected = null;
    updateDest();
  }
  // Gold squares show where each movable pawn would land.
  function updateDest() {
    if (!R) return;
    R.tokens.forEach((arr, pi) => arr.forEach((tk, i) => {
      const m = tk.dest;
      if (!tk.movable) { m.visible = false; return; }
      const d = destOf(pi, i);
      m.position.set(d.x, d.y + 0.035 + i * 0.002, d.z);
      m.visible = true;
      m.userData.hot = !!((selected && selected[0] === pi && selected[1] === i) || (drag && drag.pi === pi && drag.i === i));
    }));
  }

  function setDie(v) {
    const faces = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
    const on = faces[v] || [];
    $('#die').querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', on.includes(k)));
  }

  function renderGame() {
    const s = S_;
    $('#gameCode').textContent = s.code;

    const bar = $('#players');
    bar.innerHTML = '';
    s.players.forEach((p, i) => {
      const chip = document.createElement('div');
      chip.className = 'chip' + (s.status === 'playing' && s.turn === i ? ' turn' : '') + (p.connected ? '' : ' off');
      const dot = document.createElement('span');
      dot.className = 'dot'; dot.style.background = COLORS[p.color];
      const nm = document.createElement('span');
      nm.textContent = p.name + (i === s.you ? ' (you)' : '') + (p.bot ? ' \u2699' : '') + (p.connected ? '' : ' \u2022 offline');
      const home = document.createElement('span');
      home.className = 'home';
      home.textContent = `${s.tokens[i].filter((t) => t === 56).length}/4`;
      chip.append(dot, nm, home);
      bar.appendChild(chip);
    });

    const die = $('#die');
    setDie(s.dice);
    die.disabled = !canRoll();
    die.classList.toggle('ready', canRoll());
    die.style.borderColor = !canRoll() && s.diceBy != null ? COLORS[s.players[s.diceBy].color] : '';

    updateMovable();
    renderStatus();
    $('#logline').textContent = s.log.length ? s.log[s.log.length - 1] : '';

    if (s.status === 'finished' && !overShown) {
      overShown = true;
      setTimeout(burstConfetti, 700);
      setTimeout(showOver, 2200);
    }
  }

  let deadlineAt = null;
  function renderStatus() {
    const s = S_;
    if (!s || s.status === 'lobby') return;
    deadlineAt = s.remainingMs != null ? Date.now() + s.remainingMs : null;
    paintStatus();
  }
  function paintStatus() {
    const s = S_;
    if (!s || s.status === 'lobby') return;
    let txt;
    if (s.status === 'finished') {
      txt = `${s.players[s.winner].name} wins!`;
    } else {
      const cur = s.players[s.turn];
      const mine = s.controls.includes(s.turn);
      const who = s.turn === s.you ? 'Your' : `${cur.name}'s`;
      if (mine && s.phase === 'roll') txt = held ? 'Tap again to throw' : `${who} turn \u2013 tap the dice to pick it up`;
      else if (mine && s.phase === 'move') txt = !diceReady ? 'Rolling\u2026' : selected ? 'Tap the gold square, or drag the pawn there' : 'Drag a glowing pawn onto its gold square';
      else if (s.phase === 'pass') txt = `${cur.name} can't move`;
      else txt = cur.connected ? `${cur.name}'s turn\u2026` : `${cur.name} is offline, computer playing\u2026`;
      if (deadlineAt && mine) {
        const sec = Math.max(0, Math.ceil((deadlineAt - Date.now()) / 1000));
        if (sec <= 20) txt += ` (${sec}s)`;
      }
    }
    $('#status').textContent = txt;
  }
  setInterval(paintStatus, 500);

  function showOver() {
    if (!S_ || S_.status !== 'finished') return;
    const w = S_.players[S_.winner];
    const iWon = S_.winner === S_.you;
    $('#overTitle').textContent = iWon ? '\uD83C\uDF89 You win!' : `${w.name} wins!`;
    $('#overSub').textContent = iWon ? 'All four tokens made it home.' : 'Better luck next round.';
    $('#btnAgain').classList.toggle('hidden', S_.host !== S_.you);
    $('#over').classList.remove('hidden');
  }

  /* ---------------- wiring ---------------- */
  $('#name').value = store.get('ludoName') || '';
  const urlRoom = new URLSearchParams(location.search).get('room');
  if (urlRoom) $('#joinCode').value = urlRoom.toUpperCase().slice(0, 4);

  $('#btnVsCpu').onclick = () => {
    rememberName();
    quick = +$('#botCount').value;
    send({ t: 'create', name: myName() });
  };
  $('#btnCreate').onclick = () => { rememberName(); quick = 0; send({ t: 'create', name: myName() }); };
  const join = () => {
    const code = $('#joinCode').value.trim().toUpperCase();
    if (code.length !== 4) { $('#homeErr').textContent = 'Enter the 4-letter room code'; return; }
    rememberName(); quick = 0;
    send({ t: 'join', code, name: myName() });
  };
  $('#btnJoin').onclick = join;
  $('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  $('#joinCode').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''); });

  $('#btnAddBot').onclick = () => send({ t: 'addBot' });
  $('#btnAddLocal').onclick = () => send({ t: 'addLocal' });
  $('#btnStart').onclick = () => send({ t: 'start' });
  $('#btnCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(inviteLink()); toast('Invite link copied'); }
    catch { window.prompt('Copy this link:', inviteLink()); }
  };
  $('#btnShare').onclick = () => { navigator.share({ title: 'Join my Ludo game', text: `Room ${S_.code}`, url: inviteLink() }).catch(() => {}); };
  for (const id of ['#btnLeave', '#btnLeave2', '#btnLeave3']) $(id).onclick = () => { send({ t: 'leave' }); goHome(); };
  $('#btnAgain').onclick = () => { $('#over').classList.add('hidden'); send({ t: 'restart' }); };
  $('#die').onclick = dieTap;
  $('#btnView').onclick = () => {
    if (!R) return;
    R.view = R.view === 'tilt' ? 'top' : 'tilt';
    $('#btnView').textContent = R.view === 'tilt' ? 'Top view' : '3D view';
    setView(R.view === 'tilt' ? TILT : 0.12, R.controls.getAzimuthalAngle());
  };

  if (location.search.includes('debug')) window.__ludo = { get R() { return R; }, get S() { return S_; }, THREE, FACE_N, FACE_V, burst: () => burstConfetti(), poke: (pi, i, p) => { disp[pi][i] = p; layout(); } };

  show('home');
  connect();
})();
