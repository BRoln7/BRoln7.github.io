/**
 * Interactive 3D Indoor Humanoid Navigation & Human-Robot Interaction
 * Route B Visual Refinement:
 * - Self-contained procedural Studio IBL (PMREMGenerator) for realistic PBR metal/ceramic/visor reflections
 * - Procedural wood grain, woven linen bump maps, Bauhaus wall prints, monitor UI & contact AO
 * - High-detail articulated humanoid robot (layered armor, waist actuators, heatsink pack, sculpted hands)
 * - 3 distinct indoor residents (1 walking, 1 working at the computer desk, 1 reading a newspaper in the lounge chair)
 */

const THREE_SOURCES = [
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
  'https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js',
  'https://unpkg.com/three@0.160.0/build/three.module.js'
];

async function loadThree() {
  let lastErr = null;
  for (const url of THREE_SOURCES) {
    try {
      const mod = await import(url);
      if (mod && mod.Scene) return mod;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Unable to load Three.js module');
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function damp(a, b, lambda, dt) {
  return lerp(a, b, 1 - Math.exp(-lambda * dt));
}

function wrapAngle(a) {
  let r = (a + Math.PI) % (Math.PI * 2);
  if (r < 0) r += Math.PI * 2;
  return r - Math.PI;
}

function dampAngle(a, b, lambda, dt) {
  const diff = wrapAngle(b - a);
  return a + diff * (1 - Math.exp(-lambda * dt));
}

function randRange(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

// ============================================================================
// Procedural Studio IBL (PMREM) + Geometry & Micro-Texture Builders
// ============================================================================

function createStudioEnvironment(THREE, renderer) {
  if (!THREE.PMREMGenerator) return null;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x8c9cb0);

    // Focused overhead studio softbox for crisp specular highlights without washing out shadows
    const ceilingPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(6.5, 6.5),
      new THREE.MeshBasicMaterial({ color: 0xf4f7fb, side: THREE.DoubleSide })
    );
    ceilingPanel.position.set(0.5, 6.2, 0.5);
    ceilingPanel.rotation.x = Math.PI / 2;
    envScene.add(ceilingPanel);

    // Warm afternoon sun-side specular softbox
    const keyPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(5.2, 3.8),
      new THREE.MeshBasicMaterial({ color: 0xffe8c8, side: THREE.DoubleSide })
    );
    keyPanel.position.set(6.8, 3.4, 4.4);
    keyPanel.lookAt(0, 0, 0);
    envScene.add(keyPanel);

    // Cool sky fill card on opposite side for subtle metallic edge contrast
    const coolPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(5.0, 3.4),
      new THREE.MeshBasicMaterial({ color: 0xc2ddf5, side: THREE.DoubleSide })
    );
    coolPanel.position.set(-6.2, 2.8, 3.8);
    coolPanel.lookAt(0, 0, 0);
    envScene.add(coolPanel);

    // Subtle rim strip behind room
    const rimPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(6.0, 2.6),
      new THREE.MeshBasicMaterial({ color: 0xd4e5f7, side: THREE.DoubleSide })
    );
    rimPanel.position.set(-1.5, 4.2, -6.5);
    rimPanel.lookAt(0, 0, 0);
    envScene.add(rimPanel);

    // Grounded warm-wood lower hemisphere bounce
    const floorBounce = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshBasicMaterial({ color: 0xa69480, side: THREE.DoubleSide })
    );
    floorBounce.position.set(0, -3.5, 0);
    floorBounce.rotation.x = -Math.PI / 2;
    envScene.add(floorBounce);

    const envRT = pmrem.fromScene(envScene, 0.05);
    pmrem.dispose();
    return envRT.texture;
  } catch (err) {
    return null;
  }
}

function roundedBoxGeo(THREE, w, h, d, radius = 0.04, bevel = 0.018) {
  const bSize = Math.min(bevel, radius * 0.75, w * 0.25, d * 0.25);
  const hw = Math.max(0.004, w * 0.5 - bSize);
  const hd = Math.max(0.004, d * 0.5 - bSize);
  const r = Math.min(radius, hw * 0.9, hd * 0.9);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const coreH = Math.max(0.004, h - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: coreH,
    bevelEnabled: bevel > 0.001,
    bevelThickness: bevel,
    bevelSize: bSize,
    bevelSegments: 3,
    curveSegments: 6
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

function enableShadows(obj, cast = true, receive = true) {
  if (obj.isMesh) {
    obj.castShadow = cast;
    obj.receiveShadow = receive;
  }
  if (obj.children) {
    for (let i = 0; i < obj.children.length; i++) {
      enableShadows(obj.children[i], cast, receive);
    }
  }
  return obj;
}

function makeCanvas(w, h) {
  if (typeof document === 'undefined' || !document.createElement) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  return ctx ? { c, ctx } : null;
}

function createFloorWoodTexture(THREE) {
  const cv = makeCanvas(512, 512);
  if (!cv) return null;
  const { c, ctx } = cv;

  ctx.fillStyle = '#f3ede3';
  ctx.fillRect(0, 0, 512, 512);

  const plankH = 64;
  const tones = ['#f5efe6', '#efe8dc', '#f7f2e9', '#ece4d7', '#f2ebe0'];
  for (let row = 0; row < 8; row++) {
    const y = row * plankH;
    const offset = (row % 2) * 128 + (row % 3) * 44;
    for (let col = -1; col < 3; col++) {
      const x = col * 256 + offset;
      ctx.fillStyle = tones[(row * 3 + col + 5) % tones.length];
      ctx.fillRect(x, y, 256, plankH);

      ctx.strokeStyle = 'rgba(170, 144, 114, 0.1)';
      ctx.lineWidth = 1;
      for (let g = 5; g < plankH; g += 7) {
        ctx.beginPath();
        ctx.moveTo(x, y + g);
        ctx.bezierCurveTo(x + 82, y + g + 2, x + 172, y + g - 2, x + 256, y + g);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(178, 160, 138, 0.28)';
      ctx.strokeRect(x, y, 256, plankH);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.2, 1.8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createOakBumpTexture(THREE) {
  const cv = makeCanvas(256, 256);
  if (!cv) return null;
  const { c, ctx } = cv;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    const shade = 112 + ((y * 19) % 34);
    ctx.strokeStyle = `rgb(${shade},${shade},${shade})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(85, y + 3, 170, y - 3, 256, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

function createFabricBumpTexture(THREE) {
  const cv = makeCanvas(128, 128);
  if (!cv) return null;
  const { c, ctx } = cv;
  ctx.fillStyle = '#787878';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 4) {
    for (let x = 0; x < 128; x += 4) {
      const hi = ((x + y) / 4) % 2 === 0;
      ctx.fillStyle = hi ? '#9e9e9e' : '#5e5e5e';
      ctx.fillRect(x, y, 2, 3);
      ctx.fillStyle = hi ? '#6c6c6c' : '#949494';
      ctx.fillRect(x + 2, y + 1, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  return tex;
}

function createRugTexture(THREE) {
  const cv = makeCanvas(256, 256);
  if (!cv) return null;
  const { c, ctx } = cv;

  ctx.fillStyle = '#eaedf2';
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = 'rgba(145, 164, 184, 0.16)';
  for (let y = 0; y < 256; y += 4) {
    for (let x = (y % 8 === 0 ? 0 : 2); x < 256; x += 6) {
      ctx.fillRect(x, y, 3, 2);
    }
  }
  // Subtle architectural woven bands
  ctx.fillStyle = 'rgba(116, 142, 168, 0.36)';
  ctx.fillRect(0, 16, 256, 10);
  ctx.fillRect(0, 230, 256, 10);
  ctx.fillStyle = 'rgba(217, 135, 106, 0.28)';
  ctx.fillRect(0, 30, 256, 4);
  ctx.fillRect(0, 222, 256, 4);

  // Delicate center geometric diamond line
  ctx.strokeStyle = 'rgba(120, 144, 168, 0.18)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(128, 66);
  ctx.lineTo(188, 128);
  ctx.lineTo(128, 190);
  ctx.lineTo(68, 128);
  ctx.closePath();
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createArtTexture(THREE, variant) {
  const cv = makeCanvas(160, 180);
  if (!cv) return null;
  const { c, ctx } = cv;
  ctx.fillStyle = '#faf7f1';
  ctx.fillRect(0, 0, 160, 180);

  if (variant === 0) {
    // Bauhaus cobalt & ochre balance
    ctx.fillStyle = '#dce8f4';
    ctx.fillRect(22, 24, 116, 132);
    ctx.fillStyle = '#2b7bb9';
    ctx.beginPath();
    ctx.arc(70, 82, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d8a35a';
    ctx.fillRect(72, 92, 50, 48);
    ctx.strokeStyle = '#253242';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(32, 124);
    ctx.lineTo(128, 52);
    ctx.stroke();
  } else {
    // Warm terracotta arch & botanical minimal print
    ctx.fillStyle = '#f3ebe0';
    ctx.fillRect(22, 24, 116, 132);
    ctx.fillStyle = '#d47c5d';
    ctx.beginPath();
    ctx.arc(80, 92, 36, Math.PI, 0);
    ctx.lineTo(116, 142);
    ctx.lineTo(44, 142);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#5c8773';
    ctx.beginPath();
    ctx.arc(102, 62, 16, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createScreenTexture(THREE) {
  const cv = makeCanvas(256, 144);
  if (!cv) return null;
  const { c, ctx } = cv;

  ctx.fillStyle = '#141f30';
  ctx.fillRect(0, 0, 256, 144);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
  ctx.lineWidth = 1;
  for (let x = 16; x < 160; x += 24) {
    ctx.beginPath(); ctx.moveTo(x, 12); ctx.lineTo(x, 132); ctx.stroke();
  }
  for (let y = 20; y < 132; y += 24) {
    ctx.beginPath(); ctx.moveTo(12, y); ctx.lineTo(156, y); ctx.stroke();
  }
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(22, 114);
  ctx.bezierCurveTo(64, 96, 86, 42, 142, 34);
  ctx.stroke();

  ctx.fillStyle = '#34d399';
  ctx.beginPath(); ctx.arc(142, 34, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fb923c';
  ctx.beginPath(); ctx.arc(92, 82, 5, 0, Math.PI * 2); ctx.fill();

  const widths = [62, 48, 70, 40, 56, 66, 36];
  widths.forEach((w, idx) => {
    ctx.fillStyle = idx % 3 === 0 ? '#60a5fa' : '#94a3b8';
    ctx.fillRect(172, 22 + idx * 14, w, 5);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createNewspaperTexture(THREE) {
  const cv = makeCanvas(256, 256);
  if (!cv) return null;
  const { c, ctx } = cv;

  ctx.fillStyle = '#f4efe4';
  ctx.fillRect(0, 0, 256, 256);

  // Subtle folded paper crease & border rule
  ctx.strokeStyle = '#d8d0c0';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 240, 240);

  // Newspaper masthead banner
  ctx.fillStyle = '#243040';
  ctx.fillRect(20, 20, 216, 22);
  ctx.fillStyle = '#f4efe4';
  ctx.fillRect(46, 27, 164, 8);
  ctx.fillStyle = '#5a6573';
  ctx.fillRect(20, 48, 216, 3);

  // Featured photo thumbnail on top-left column
  ctx.fillStyle = '#9aa7b8';
  ctx.fillRect(22, 60, 96, 62);
  ctx.fillStyle = '#c97b5d';
  ctx.fillRect(30, 72, 34, 40);
  ctx.fillStyle = '#5d8a7a';
  ctx.fillRect(70, 82, 40, 30);

  // Crisp newspaper text columns
  ctx.fillStyle = '#475569';
  for (let y = 62; y <= 118; y += 10) {
    ctx.fillRect(130, y, 102 - ((y * 7) % 18), 4);
  }
  for (let y = 134; y <= 228; y += 10) {
    ctx.fillRect(22, y, 96 - ((y * 5) % 16), 4);
    ctx.fillRect(130, y, 102 - ((y * 11) % 20), 4);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLinearAoTexture(THREE) {
  const cv = makeCanvas(64, 64);
  if (!cv) return null;
  const { c, ctx } = cv;
  const grad = ctx.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0.0, 'rgba(30, 41, 59, 0.24)');
  grad.addColorStop(0.45, 'rgba(30, 41, 59, 0.08)');
  grad.addColorStop(1.0, 'rgba(30, 41, 59, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function createRadialAoTexture(THREE) {
  const cv = makeCanvas(128, 128);
  if (!cv) return null;
  const { c, ctx } = cv;
  const grad = ctx.createRadialGradient(64, 64, 12, 64, 64, 64);
  grad.addColorStop(0.0, 'rgba(26, 36, 52, 0.28)');
  grad.addColorStop(0.55, 'rgba(26, 36, 52, 0.12)');
  grad.addColorStop(1.0, 'rgba(26, 36, 52, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// ============================================================================
// Indoor Room Geometry & Furniture Collision Map
// ============================================================================

const ROOM = {
  halfX: 4.2,
  halfZ: 3.3,
  cellSize: 0.25
};

const ARMCHAIR_POSE = {
  x: 0.58,
  z: -1.48,
  yaw: -0.36
};

const DESK_CHAIR_POSE = {
  x: -3.12,
  z: 0.62,
  yaw: -Math.PI * 0.5
};

// Clean table stations for Unitree G1 single-hand (mug) and two-hand (box) mobile manipulation
const TABLE_SPOTS = {
  sideboard: {
    id: 'sideboard',
    x: 1.54,
    z: -2.68,
    surfaceY: 0.69,
    standX: 1.54,
    standZ: -2.11,
    faceYaw: Math.PI,
    height: 'high'
  },
  coffee_table: {
    id: 'coffee_table',
    x: -0.84,
    z: -0.96,
    surfaceY: 0.415,
    standX: -0.84,
    standZ: -0.40,
    faceYaw: Math.PI,
    height: 'low'
  },
  bistro: {
    id: 'bistro',
    x: 2.60,
    z: 1.60,
    surfaceY: 0.70,
    standX: 2.22,
    standZ: 1.22,
    faceYaw: Math.PI * 0.25,
    height: 'high'
  }
};
const TABLE_SPOT_IDS = ['sideboard', 'coffee_table', 'bistro'];

const FURNITURE_OBSTACLES = [
  { kind: 'box', x: -1.15, z: -2.62, hx: 1.24, hz: 0.48, type: 'sofa' },
  { kind: 'box', x: -1.15, z: -1.16, hx: 0.62, hz: 0.34, type: 'coffee_table' },
  { kind: 'circle', x: ARMCHAIR_POSE.x, z: ARMCHAIR_POSE.z, r: 0.5, type: 'armchair' },
  { kind: 'box', x: -3.48, z: 0.68, hx: 0.62, hz: 0.92, type: 'desk' },
  { kind: 'circle', x: -3.55, z: -2.55, r: 0.42, type: 'plant' },
  { kind: 'circle', x: -3.55, z: 2.55, r: 0.34, type: 'plant_stand' },
  { kind: 'box', x: 1.94, z: -2.86, hx: 0.84, hz: 0.34, type: 'sideboard' },
  { kind: 'box', x: 3.45, z: -2.86, hx: 0.52, hz: 0.34, type: 'bookcase' },
  { kind: 'circle', x: 2.86, z: 1.86, r: 0.5, type: 'bistro' }
];

const ROBOT_SPOTS = [
  { x: -2.2, z: -0.45 },
  { x: 0.2, z: 0.1 },
  { x: 2.1, z: -1.55 },
  { x: 2.3, z: 0.15 },
  { x: 0.75, z: 1.95 },
  { x: -1.55, z: 2.05 },
  { x: -2.2, z: 0.95 }
];

const HUMAN_STATIONS = [
  [
    { x: -1.85, z: 1.45, lookX: -3.1, lookZ: 0.65 },
    { x: 2.1, z: -1.65, lookX: 2.0, lookZ: -2.9 },
    { x: 1.25, z: 1.55, lookX: -1.1, lookZ: -1.2 },
    { x: -0.45, z: 2.05, lookX: 0.58, lookZ: -1.48 }
  ]
];

function obstacleSignedDist(x, z, obs) {
  if (obs.kind === 'circle') {
    const dx = x - obs.x;
    const dz = z - obs.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-5) return { dist: -obs.r, nx: 1, nz: 0 };
    return { dist: dist - obs.r, nx: dx / dist, nz: dz / dist };
  }
  const dx = x - obs.x;
  const dz = z - obs.z;
  const qx = Math.abs(dx) - obs.hx;
  const qz = Math.abs(dz) - obs.hz;
  if (qx > 0 || qz > 0) {
    const ox = Math.max(qx, 0);
    const oz = Math.max(qz, 0);
    const dist = Math.hypot(ox, oz);
    const nx = dist > 1e-5 ? (ox / dist) * (dx >= 0 ? 1 : -1) : (dx >= 0 ? 1 : -1);
    const nz = dist > 1e-5 ? (oz / dist) * (dz >= 0 ? 1 : -1) : (dz >= 0 ? 1 : -1);
    return { dist, nx, nz };
  }
  if (qx > qz) return { dist: qx, nx: dx >= 0 ? 1 : -1, nz: 0 };
  return { dist: qz, nx: 0, nz: dz >= 0 ? 1 : -1 };
}

function minRoomClearance(x, z) {
  let minD = Infinity;
  let bestNx = 0;
  let bestNz = 0;
  for (let i = 0; i < FURNITURE_OBSTACLES.length; i++) {
    const r = obstacleSignedDist(x, z, FURNITURE_OBSTACLES[i]);
    if (r.dist < minD) {
      minD = r.dist;
      bestNx = r.nx;
      bestNz = r.nz;
    }
  }
  const wallX = ROOM.halfX - Math.abs(x);
  if (wallX < minD) {
    minD = wallX;
    bestNx = x > 0 ? -1 : 1;
    bestNz = 0;
  }
  const wallZ = ROOM.halfZ - Math.abs(z);
  if (wallZ < minD) {
    minD = wallZ;
    bestNx = 0;
    bestNz = z > 0 ? -1 : 1;
  }
  return { dist: minD, nx: bestNx, nz: bestNz };
}

function projectToFreeFloor(x, z, margin) {
  let px = clamp(x, -ROOM.halfX + margin, ROOM.halfX - margin);
  let pz = clamp(z, -ROOM.halfZ + margin, ROOM.halfZ - margin);
  for (let iter = 0; iter < 6; iter++) {
    let pushed = false;
    for (let i = 0; i < FURNITURE_OBSTACLES.length; i++) {
      const r = obstacleSignedDist(px, pz, FURNITURE_OBSTACLES[i]);
      if (r.dist < margin) {
        const push = margin - r.dist + 0.02;
        px += r.nx * push;
        pz += r.nz * push;
        pushed = true;
      }
    }
    px = clamp(px, -ROOM.halfX + margin, ROOM.halfX - margin);
    pz = clamp(pz, -ROOM.halfZ + margin, ROOM.halfZ - margin);
    if (!pushed) break;
  }
  return { x: px, z: pz };
}

// ============================================================================
// 2D Indoor Grid A* Planner + Line-of-Sight Smoothing
// ============================================================================

class RoomPlanner {
  constructor(inflation = 0.38) {
    this.cell = ROOM.cellSize;
    this.cols = Math.floor((ROOM.halfX * 2) / this.cell) + 1;
    this.rows = Math.floor((ROOM.halfZ * 2) / this.cell) + 1;
    this.blocked = new Uint8Array(this.cols * this.rows);

    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const pt = this.gridToWorld(c, r);
        if (minRoomClearance(pt.x, pt.z).dist < inflation) {
          this.blocked[r * this.cols + c] = 1;
        }
      }
    }
  }

  worldToGrid(x, z) {
    return {
      c: clamp(Math.round((x + ROOM.halfX) / this.cell), 0, this.cols - 1),
      r: clamp(Math.round((z + ROOM.halfZ) / this.cell), 0, this.rows - 1)
    };
  }

  gridToWorld(c, r) {
    return {
      x: -ROOM.halfX + c * this.cell,
      z: -ROOM.halfZ + r * this.cell
    };
  }

  nearestOpenCell(c0, r0) {
    if (!this.blocked[r0 * this.cols + c0]) return { c: c0, r: r0 };
    for (let rad = 1; rad <= 6; rad++) {
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          const c = c0 + dc;
          const r = r0 + dr;
          if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) continue;
          if (!this.blocked[r * this.cols + c]) return { c, r };
        }
      }
    }
    return { c: c0, r: r0 };
  }

  hasLineOfSight(a, b, clearance = 0.35) {
    const dist = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(2, Math.ceil(dist / 0.16));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (minRoomClearance(lerp(a.x, b.x, t), lerp(a.z, b.z, t)).dist < clearance) {
        return false;
      }
    }
    return true;
  }

  plan(startX, startZ, goalX, goalZ) {
    const startPt = { x: startX, z: startZ };
    const safeGoal = projectToFreeFloor(goalX, goalZ, 0.42);

    if (this.hasLineOfSight(startPt, safeGoal, 0.36)) {
      return [startPt, safeGoal];
    }

    const sRaw = this.worldToGrid(startX, startZ);
    const gRaw = this.worldToGrid(safeGoal.x, safeGoal.z);
    const s = this.nearestOpenCell(sRaw.c, sRaw.r);
    const g = this.nearestOpenCell(gRaw.c, gRaw.r);

    const N = this.cols * this.rows;
    const gScore = new Float32Array(N);
    const fScore = new Float32Array(N);
    const cameFrom = new Int32Array(N);
    const closed = new Uint8Array(N);
    gScore.fill(Infinity);
    fScore.fill(Infinity);
    cameFrom.fill(-1);

    const startIdx = s.r * this.cols + s.c;
    const goalIdx = g.r * this.cols + g.c;
    gScore[startIdx] = 0;
    fScore[startIdx] = Math.hypot(g.c - s.c, g.r - s.r);

    const open = [startIdx];
    const dirs = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142]
    ];

    let found = false;
    while (open.length > 0) {
      let bestPos = 0;
      let bestF = fScore[open[0]];
      for (let i = 1; i < open.length; i++) {
        if (fScore[open[i]] < bestF) {
          bestF = fScore[open[i]];
          bestPos = i;
        }
      }
      const cur = open[bestPos];
      open[bestPos] = open[open.length - 1];
      open.pop();

      if (cur === goalIdx) {
        found = true;
        break;
      }
      if (closed[cur]) continue;
      closed[cur] = 1;

      const cr = Math.floor(cur / this.cols);
      const cc = cur - cr * this.cols;

      for (let d = 0; d < dirs.length; d++) {
        const dc = dirs[d][0];
        const dr = dirs[d][1];
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
        const nIdx = nr * this.cols + nc;
        if (closed[nIdx] || this.blocked[nIdx]) continue;
        if (dc !== 0 && dr !== 0) {
          if (this.blocked[cr * this.cols + nc] || this.blocked[nr * this.cols + cc]) continue;
        }
        const tentG = gScore[cur] + dirs[d][2];
        if (tentG < gScore[nIdx]) {
          cameFrom[nIdx] = cur;
          gScore[nIdx] = tentG;
          fScore[nIdx] = tentG + Math.hypot(g.c - nc, g.r - nr);
          open.push(nIdx);
        }
      }
    }

    if (!found) return [startPt, safeGoal];

    const raw = [];
    let cur = goalIdx;
    while (cur !== -1) {
      const r = Math.floor(cur / this.cols);
      const c = cur - r * this.cols;
      raw.push(this.gridToWorld(c, r));
      cur = cameFrom[cur];
    }
    raw.reverse();
    raw[0] = startPt;
    raw[raw.length - 1] = safeGoal;

    const pruned = [raw[0]];
    let anchor = 0;
    while (anchor < raw.length - 1) {
      let far = raw.length - 1;
      while (far > anchor + 1 && !this.hasLineOfSight(raw[anchor], raw[far], 0.36)) {
        far--;
      }
      pruned.push(raw[far]);
      anchor = far;
    }
    return pruned;
  }
}

// ============================================================================
// High-Detail Sculpted Humanoid Robot (PBR Ceramic + Anodized Titanium + Visor)
// ============================================================================

function buildHumanoid(THREE) {
  const root = new THREE.Group();

  const armorMat = new THREE.MeshStandardMaterial({
    color: 0xf9fbfd,
    roughness: 0.22,
    metalness: 0.16,
    envMapIntensity: 1.15
  });
  const satinMat = new THREE.MeshStandardMaterial({
    color: 0xe4ebf2,
    roughness: 0.3,
    metalness: 0.22,
    envMapIntensity: 1.05
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x263344,
    roughness: 0.32,
    metalness: 0.68,
    envMapIntensity: 1.35
  });
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xb8c5d4,
    roughness: 0.18,
    metalness: 0.88,
    envMapIntensity: 1.4
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x2b7bb9,
    roughness: 0.24,
    metalness: 0.34,
    emissive: 0x164b75,
    emissiveIntensity: 0.28
  });
  const visorMat = new THREE.MeshStandardMaterial({
    color: 0x09111f,
    roughness: 0.05,
    metalness: 0.92,
    envMapIntensity: 1.7
  });
  const eyeGlowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const chestGlowMat = new THREE.MeshBasicMaterial({ color: 0x2b7bb9 });

  // Pelvis assembly with metallic side actuators
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.855;
  root.add(pelvis);

  pelvis.add(new THREE.Mesh(roundedBoxGeo(THREE, 0.25, 0.11, 0.17, 0.04, 0.014), titaniumMat));
  const pelvisShell = new THREE.Mesh(roundedBoxGeo(THREE, 0.285, 0.088, 0.2, 0.048, 0.016), armorMat);
  pelvisShell.position.y = 0.022;
  pelvis.add(pelvisShell);

  // Articulated legs with actuator rings, metallic linkage pistons, knee shields & split feet
  function makeLeg(side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.112, -0.02, 0);
    pelvis.add(hip);

    hip.add(new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 14), titaniumMat));
    const hipRing = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.022, 16), chromeMat);
    hipRing.rotation.z = Math.PI / 2;
    hipRing.position.set(side * 0.042, 0, 0);
    hip.add(hipRing);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.255, 6, 16), armorMat);
    thigh.position.y = -0.2;
    hip.add(thigh);

    // Outer thigh armor seam + cobalt accent
    const thighGuard = new THREE.Mesh(roundedBoxGeo(THREE, 0.024, 0.22, 0.072, 0.01, 0.004), satinMat);
    thighGuard.position.set(side * 0.042, -0.19, 0);
    const stripe = new THREE.Mesh(roundedBoxGeo(THREE, 0.014, 0.16, 0.02, 0.004, 0.002), accentMat);
    stripe.position.set(side * 0.053, -0.19, 0.008);
    hip.add(thighGuard, stripe);

    const knee = new THREE.Group();
    knee.position.y = -0.4;
    hip.add(knee);

    const kneeCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.092, 16), titaniumMat);
    kneeCyl.rotation.z = Math.PI / 2;
    const kneeCap = new THREE.Mesh(roundedBoxGeo(THREE, 0.068, 0.088, 0.045, 0.022, 0.01), satinMat);
    kneeCap.position.set(0, 0.008, 0.036);
    const kneeBolt = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.098, 12), chromeMat);
    kneeBolt.rotation.z = Math.PI / 2;
    knee.add(kneeCyl, kneeCap, kneeBolt);

    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.265, 6, 16), armorMat);
    shin.position.y = -0.2;
    const calfPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.24, 10), chromeMat);
    calfPiston.position.set(0, -0.19, -0.042);
    knee.add(shin, calfPiston);

    const foot = new THREE.Group();
    foot.position.y = -0.4;
    knee.add(foot);

    const ankleCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.075, 14), titaniumMat);
    ankleCyl.rotation.z = Math.PI / 2;
    const sole = new THREE.Mesh(roundedBoxGeo(THREE, 0.106, 0.042, 0.218, 0.038, 0.01), titaniumMat);
    sole.position.set(0, -0.022, 0.036);
    const toeCap = new THREE.Mesh(roundedBoxGeo(THREE, 0.094, 0.032, 0.118, 0.03, 0.008), armorMat);
    toeCap.position.set(0, -0.005, 0.074);
    const heelPad = new THREE.Mesh(roundedBoxGeo(THREE, 0.082, 0.028, 0.068, 0.02, 0.006), satinMat);
    heelPad.position.set(0, -0.006, -0.038);
    foot.add(ankleCyl, sole, toeCap, heelPad);

    return { hip, knee, foot };
  }

  const leftLeg = makeLeg(1);
  const rightLeg = makeLeg(-1);

  // Layered Sculpted Torso with Dual Waist Pistons & Compute Backpack
  const torso = new THREE.Group();
  torso.position.y = 0.07;
  pelvis.add(torso);

  const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.092, 0.145, 18), titaniumMat);
  spine.position.y = 0.068;
  torso.add(spine);
  for (const px of [-0.075, 0.075]) {
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.135, 10), chromeMat);
    piston.position.set(px, 0.07, 0.032);
    torso.add(piston);
  }

  const chestLower = new THREE.Mesh(roundedBoxGeo(THREE, 0.275, 0.16, 0.19, 0.056, 0.018), satinMat);
  chestLower.position.y = 0.19;
  const chestUpper = new THREE.Mesh(roundedBoxGeo(THREE, 0.365, 0.218, 0.225, 0.068, 0.024), armorMat);
  chestUpper.position.y = 0.33;
  // Sculpted front sternum plate
  const sternum = new THREE.Mesh(roundedBoxGeo(THREE, 0.22, 0.16, 0.03, 0.04, 0.01), satinMat);
  sternum.position.set(0, 0.33, 0.104);
  const yoke = new THREE.Mesh(roundedBoxGeo(THREE, 0.38, 0.055, 0.18, 0.042, 0.012), titaniumMat);
  yoke.position.y = 0.436;
  torso.add(chestLower, chestUpper, sternum, yoke);

  // Glowing chest HRI ring with recessed titanium bezel
  const chestBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.022, 24), titaniumMat);
  chestBezel.rotation.x = Math.PI / 2;
  chestBezel.position.set(0, 0.33, 0.114);
  const chestCore = new THREE.Mesh(new THREE.TorusGeometry(0.031, 0.0085, 10, 24), chestGlowMat);
  chestCore.position.set(0, 0.33, 0.126);
  torso.add(chestBezel, chestCore);

  // Compute backpack with heatsink fins & status strip
  const backpack = new THREE.Mesh(roundedBoxGeo(THREE, 0.215, 0.235, 0.09, 0.036, 0.014), titaniumMat);
  backpack.position.set(0, 0.31, -0.136);
  torso.add(backpack);
  for (let fin = 0; fin < 3; fin++) {
    const finMesh = new THREE.Mesh(roundedBoxGeo(THREE, 0.15, 0.014, 0.014, 0.004, 0.002), chromeMat);
    finMesh.position.set(0, 0.25 + fin * 0.038, -0.182);
    torso.add(finMesh);
  }
  const packStrip = new THREE.Mesh(roundedBoxGeo(THREE, 0.13, 0.02, 0.016, 0.006, 0.003), accentMat);
  packStrip.position.set(0, 0.386, -0.182);
  torso.add(packStrip);

  // Sculpted Helmet Head + Metallic Visor Bezel + Spinning Optics LiDAR
  const headPivot = new THREE.Group();
  headPivot.position.y = 0.48;
  torso.add(headPivot);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.052, 0.085, 16), titaniumMat);
  neck.position.y = 0.022;
  const neckCollar = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.01, 8, 18), chromeMat);
  neckCollar.rotation.x = Math.PI / 2;
  neckCollar.position.y = 0.002;
  const headShell = new THREE.Mesh(roundedBoxGeo(THREE, 0.18, 0.192, 0.194, 0.072, 0.026), armorMat);
  headShell.position.y = 0.15;
  headPivot.add(neck, neckCollar, headShell);

  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.026, 16), titaniumMat);
    ear.rotation.z = Math.PI / 2;
    ear.position.set(side * 0.092, 0.15, 0.0);
    const earRing = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 14), chromeMat);
    earRing.rotation.z = Math.PI / 2;
    earRing.position.set(side * 0.094, 0.15, 0.0);
    headPivot.add(ear, earRing);
  }

  const visorFrame = new THREE.Mesh(roundedBoxGeo(THREE, 0.16, 0.114, 0.036, 0.04, 0.01), chromeMat);
  visorFrame.position.set(0, 0.15, 0.082);
  const visor = new THREE.Mesh(roundedBoxGeo(THREE, 0.148, 0.102, 0.042, 0.036, 0.012), visorMat);
  visor.position.set(0, 0.15, 0.088);
  headPivot.add(visorFrame, visor);

  const eyeGeo = new THREE.CapsuleGeometry(0.0085, 0.019, 4, 10);
  eyeGeo.rotateZ(Math.PI / 2);
  const eyeL = new THREE.Mesh(eyeGeo, eyeGlowMat);
  eyeL.position.set(0.036, 0.154, 0.109);
  const eyeR = new THREE.Mesh(eyeGeo, eyeGlowMat);
  eyeR.position.set(-0.036, 0.154, 0.109);
  headPivot.add(eyeL, eyeR);

  const lidarSpinner = new THREE.Group();
  lidarSpinner.position.y = 0.27;
  headPivot.add(lidarSpinner);
  lidarSpinner.add(new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.042, 22), titaniumMat));
  const lidarGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.018, 22), visorMat);
  lidarGlass.position.y = 0.002;
  const lidarRing = new THREE.Mesh(new THREE.CylinderGeometry(0.0485, 0.0485, 0.007, 22), accentMat);
  lidarRing.position.y = 0.014;
  lidarSpinner.add(lidarGlass, lidarRing);

  // Articulated Arms with Pauldrons, Rotary Rings & Sculpted Palm + Thumb
  function makeArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.224, 0.38, 0);
    torso.add(shoulder);

    shoulder.add(new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 14), titaniumMat));
    const pauldron = new THREE.Mesh(new THREE.SphereGeometry(0.064, 16, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), armorMat);
    pauldron.position.set(side * 0.008, 0.012, 0);
    pauldron.rotation.z = -side * 0.34;
    shoulder.add(pauldron);

    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.165, 6, 14), armorMat);
    upperArm.position.y = -0.132;
    const bicepRing = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.039, 0.02, 14), titaniumMat);
    bicepRing.position.y = -0.11;
    shoulder.add(upperArm, bicepRing);

    const elbow = new THREE.Group();
    elbow.position.y = -0.255;
    shoulder.add(elbow);

    const elbowCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.064, 14), titaniumMat);
    elbowCyl.rotation.z = Math.PI / 2;
    const elbowCap = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.068, 12), chromeMat);
    elbowCap.rotation.z = Math.PI / 2;
    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.155, 6, 14), armorMat);
    forearm.position.y = -0.122;
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.022, 14), accentMat);
    cuff.position.y = -0.205;
    const palm = new THREE.Mesh(roundedBoxGeo(THREE, 0.036, 0.076, 0.058, 0.014, 0.007), titaniumMat);
    palm.position.y = -0.258;
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.026, 4, 8), satinMat);
    thumb.position.set(0, -0.246, 0.034);
    thumb.rotation.x = 0.55;
    elbow.add(elbowCyl, elbowCap, forearm, cuff, palm, thumb);

    return { shoulder, elbow };
  }

  const leftArm = makeArm(1);
  const rightArm = makeArm(-1);

  const leftPalmGrip = new THREE.Object3D();
  leftPalmGrip.position.set(0, -0.26, 0.04);
  leftArm.elbow.add(leftPalmGrip);

  const rightPalmGrip = new THREE.Object3D();
  rightPalmGrip.position.set(0, -0.26, 0.04);
  rightArm.elbow.add(rightPalmGrip);

  enableShadows(root, true, true);

  // Subtle floor perception cues
  const socialRing = new THREE.Mesh(
    new THREE.RingGeometry(0.44, 0.49, 40),
    new THREE.MeshBasicMaterial({
      color: 0x2b7bb9,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  socialRing.rotation.x = -Math.PI / 2;
  socialRing.position.y = 0.016;
  root.add(socialRing);

  const fovShape = new THREE.Shape();
  const fovAngle = 0.66;
  const fovRange = 2.3;
  fovShape.moveTo(0, 0);
  for (let i = 0; i <= 18; i++) {
    const a = -fovAngle + (2 * fovAngle * i) / 18;
    fovShape.lineTo(Math.sin(a) * fovRange, Math.cos(a) * fovRange);
  }
  fovShape.closePath();
  const fovGeo = new THREE.ShapeGeometry(fovShape);
  fovGeo.rotateX(Math.PI / 2);
  const fovMesh = new THREE.Mesh(
    fovGeo,
    new THREE.MeshBasicMaterial({
      color: 0x2b7bb9,
      transparent: true,
      opacity: 0.075,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  fovMesh.position.y = 0.014;
  root.add(fovMesh);

  return {
    isG1: false,
    root,
    pelvis,
    torso,
    headPivot,
    lidarSpinner,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    leftPalmGrip,
    rightPalmGrip,
    eyeL,
    eyeR,
    eyeGlowMat,
    chestGlowMat,
    socialRing,
    fovMesh
  };
}

// ============================================================================
// Zero-Dependency glTF 2.0 Binary (.glb) Loader for Official Unitree G1
// ============================================================================

async function loadUnitreeG1(THREE, url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const buf = await resp.arrayBuffer();
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67 || dv.getUint32(4, true) !== 2) {
    throw new Error('Invalid GLB header');
  }

  let offset = 12;
  let gltf = null;
  let binOffset = 0;
  while (offset < buf.byteLength) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    offset += 8;
    if (chunkType === 0x4e4f534a) {
      const jsonStr = new TextDecoder('utf-8').decode(new Uint8Array(buf, offset, chunkLen));
      gltf = JSON.parse(jsonStr);
    } else if (chunkType === 0x004e4942) {
      binOffset = offset;
    }
    offset += chunkLen;
  }
  if (!gltf || !binOffset) throw new Error('Incomplete GLB chunks');

  // Construct Unitree G1 PBR materials tuned for balanced Studio Softbox IBL
  const materials = (gltf.materials || []).map((m, idx) => {
    const pbr = m.pbrMetallicRoughness || {};
    const c = pbr.baseColorFactor || [0.85, 0.87, 0.9, 1];
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(c[0], c[1], c[2]),
      metalness: idx === 2 ? 0.86 : idx === 1 ? 0.62 : 0.36,
      roughness: idx === 2 ? 0.09 : idx === 1 ? 0.34 : 0.28,
      envMapIntensity: idx === 2 ? 1.8 : idx === 1 ? 1.25 : 1.05
    });
  });

  function readAccessor(accIdx) {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const byteOff = binOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const itemSize = acc.type === 'VEC3' ? 3 : acc.type === 'VEC2' ? 2 : 1;
    const total = acc.count * itemSize;
    if (acc.componentType === 5126) {
      return { array: new Float32Array(buf, byteOff, total), itemSize };
    }
    if (acc.componentType === 5123) {
      return { array: new Uint16Array(buf, byteOff, total), itemSize };
    }
    if (acc.componentType === 5125) {
      return { array: new Uint32Array(buf, byteOff, total), itemSize };
    }
    throw new Error(`Unsupported accessor type ${acc.componentType}`);
  }

  const nodeGroups = (gltf.nodes || []).map((nd) => {
    const g = new THREE.Group();
    g.name = nd.name || '';
    if (nd.translation) {
      g.position.set(nd.translation[0], nd.translation[1], nd.translation[2]);
    }
    if (nd.mesh !== undefined) {
      const mDef = gltf.meshes[nd.mesh];
      for (const prim of mDef.primitives) {
        const geo = new THREE.BufferGeometry();
        const pos = readAccessor(prim.attributes.POSITION);
        geo.setAttribute('position', new THREE.BufferAttribute(pos.array, pos.itemSize));
        if (prim.attributes.NORMAL !== undefined) {
          const nrm = readAccessor(prim.attributes.NORMAL);
          geo.setAttribute('normal', new THREE.BufferAttribute(nrm.array, nrm.itemSize));
        }
        if (prim.indices !== undefined) {
          const idx = readAccessor(prim.indices);
          geo.setIndex(new THREE.BufferAttribute(idx.array, 1));
        }
        const mat = materials[prim.material || 0] || materials[0];
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        g.add(mesh);
      }
    }
    return g;
  });

  const nodesByName = {};
  (gltf.nodes || []).forEach((nd, i) => {
    nodesByName[nd.name] = nodeGroups[i];
    if (nd.children) {
      for (const ci of nd.children) {
        nodeGroups[i].add(nodeGroups[ci]);
      }
    }
  });

  const root = new THREE.Group();
  const pelvis = nodesByName.pelvis || nodeGroups[0];
  pelvis.position.y = 0.792; // Official URDF foot-sole offset places G1 soles flat on y = 0
  root.add(pelvis);

  // Iconic subtle Unitree G1 glowing face-visor LED arc
  const faceGlowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const faceArc = new THREE.Mesh(
    new THREE.TorusGeometry(0.036, 0.0045, 8, 24, Math.PI * 1.15),
    faceGlowMat
  );
  faceArc.position.set(0, 0.088, 0.072);
  faceArc.rotation.z = Math.PI * 0.925;
  if (nodesByName.head) {
    nodesByName.head.add(faceArc);
  }

  // Exact palm-center grip markers inside G1 elbow frames (official rubber hand palm = +0.285m along +Z)
  const leftPalmGrip = new THREE.Object3D();
  leftPalmGrip.position.set(0, 0, 0.285);
  if (nodesByName.left_elbow) nodesByName.left_elbow.add(leftPalmGrip);

  const rightPalmGrip = new THREE.Object3D();
  rightPalmGrip.position.set(0, 0, 0.285);
  if (nodesByName.right_elbow) nodesByName.right_elbow.add(rightPalmGrip);

  // Subtle floor perception cues + soft contact shadow disc
  const g1ContactShadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.38, 28),
    new THREE.MeshBasicMaterial({
      color: 0x1e293b,
      transparent: true,
      opacity: 0.16,
      depthWrite: false
    })
  );
  g1ContactShadow.rotation.x = -Math.PI / 2;
  g1ContactShadow.position.y = 0.008;
  root.add(g1ContactShadow);

  const socialRing = new THREE.Mesh(
    new THREE.RingGeometry(0.44, 0.49, 40),
    new THREE.MeshBasicMaterial({
      color: 0x2b7bb9,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  socialRing.rotation.x = -Math.PI / 2;
  socialRing.position.y = 0.016;
  root.add(socialRing);

  const fovShape = new THREE.Shape();
  const fovAngle = 0.66;
  const fovRange = 2.3;
  fovShape.moveTo(0, 0);
  for (let i = 0; i <= 18; i++) {
    const a = -fovAngle + (2 * fovAngle * i) / 18;
    fovShape.lineTo(Math.sin(a) * fovRange, Math.cos(a) * fovRange);
  }
  fovShape.closePath();
  const fovGeo = new THREE.ShapeGeometry(fovShape);
  fovGeo.rotateX(Math.PI / 2);
  const fovMesh = new THREE.Mesh(
    fovGeo,
    new THREE.MeshBasicMaterial({
      color: 0x2b7bb9,
      transparent: true,
      opacity: 0.075,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  fovMesh.position.y = 0.014;
  root.add(fovMesh);

  return {
    isG1: true,
    root,
    pelvis,
    torso: nodesByName.torso,
    headPivot: nodesByName.head,
    leftLeg: {
      hip: nodesByName.left_hip,
      knee: nodesByName.left_knee,
      foot: nodesByName.left_ankle
    },
    rightLeg: {
      hip: nodesByName.right_hip,
      knee: nodesByName.right_knee,
      foot: nodesByName.right_ankle
    },
    leftArm: {
      shoulder: nodesByName.left_shoulder,
      elbow: nodesByName.left_elbow
    },
    rightArm: {
      shoulder: nodesByName.right_shoulder,
      elbow: nodesByName.right_elbow
    },
    leftPalmGrip,
    rightPalmGrip,
    faceGlowMat,
    socialRing,
    fovMesh
  };
}

// ============================================================================
// Distinct Indoor Characters (Unique Hairstyles, Glasses, Clothing Layers & Props)
// ============================================================================

function buildHuman(THREE, id, spec, fabricBump, newspaperTex) {
  const { sweater, pants, hairColor, scaleY, seated, seatType, hairStyle, hasGlasses, prop } = spec;
  const root = new THREE.Group();

  const sweaterMat = new THREE.MeshStandardMaterial({
    color: sweater,
    bumpMap: fabricBump || null,
    bumpScale: 0.008,
    roughness: 0.78,
    metalness: 0.02
  });
  const innerShirtMat = new THREE.MeshStandardMaterial({ color: 0xf6f3ec, roughness: 0.84 });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: pants,
    bumpMap: fabricBump || null,
    bumpScale: 0.005,
    roughness: 0.82
  });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x2b333d, roughness: 0.65 });
  const soleWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.7 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xf2d5bf, roughness: 0.6 });
  const hairMat = new THREE.MeshStandardMaterial({ color: hairColor, roughness: 0.76 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x24303f, roughness: 0.3, metalness: 0.65 });

  const body = new THREE.Group();
  body.scale.set(1, scaleY, 1);
  root.add(body);

  const pelvis = new THREE.Group();
  pelvis.position.y = seated ? (seatType === 'desk' ? 0.49 : 0.44) : 0.84;
  body.add(pelvis);

  pelvis.add(new THREE.Mesh(roundedBoxGeo(THREE, 0.25, 0.14, 0.19, 0.06, 0.02), pantsMat));

  const torsoGroup = new THREE.Group();
  torsoGroup.position.y = 0.05;
  pelvis.add(torsoGroup);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.138, 0.31, 6, 16), sweaterMat);
  torso.scale.set(1.06, 1.0, 0.78);
  torso.position.y = 0.24;
  torsoGroup.add(torso);

  // Layered shirt collar / cardigan inner tee
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.017, 8, 18), innerShirtMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.505;
  torsoGroup.add(collar);

  if (id === 1) {
    // Open sage cardigan showing cream tee placket in front
    const teeStrip = new THREE.Mesh(roundedBoxGeo(THREE, 0.095, 0.38, 0.03, 0.015, 0.005), innerShirtMat);
    teeStrip.position.set(0, 0.27, 0.096);
    torsoGroup.add(teeStrip);
  }

  // Head + Unique Hairstyles + Optional Minimalist Glasses
  const headGroup = new THREE.Group();
  headGroup.position.y = 0.56;
  torsoGroup.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.048, 0.08, 12), skinMat);
  neck.position.y = 0.01;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.118, 18, 16), skinMat);
  head.position.y = 0.11;
  headGroup.add(neck, head);

  // Base hair dome
  const hairCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.125, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairMat
  );
  hairCap.position.set(0, 0.126, -0.012);
  headGroup.add(hairCap);

  if (hairStyle === 'bun') {
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.062, 14, 12), hairMat);
    bun.position.set(0, 0.155, -0.13);
    headGroup.add(bun);
  } else if (hairStyle === 'swept') {
    const tuft = new THREE.Mesh(roundedBoxGeo(THREE, 0.11, 0.045, 0.075, 0.02, 0.01), hairMat);
    tuft.position.set(0.025, 0.215, 0.042);
    tuft.rotation.z = -0.18;
    headGroup.add(tuft);
  } else if (hairStyle === 'wavy') {
    const backHair = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.08, 5, 12), hairMat);
    backHair.position.set(0, 0.095, -0.055);
    headGroup.add(backHair);
  }

  if (hasGlasses) {
    for (const gx of [-0.042, 0.042]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.005, 8, 16), frameMat);
      rim.position.set(gx, 0.116, 0.112);
      headGroup.add(rim);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.006, 0.006), frameMat);
    bridge.position.set(0, 0.118, 0.113);
    headGroup.add(bridge);
  }

  // Articulated Legs with Two-Tone Sneakers
  function makeLeg(side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.092, -0.02, 0);
    pelvis.add(hip);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.054, 0.31, 6, 12), pantsMat);
    thigh.position.y = -0.2;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.4;
    hip.add(knee);

    const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.3, 6, 12), pantsMat);
    calf.position.y = -0.19;
    knee.add(calf);

    const shoe = new THREE.Mesh(roundedBoxGeo(THREE, 0.088, 0.04, 0.178, 0.032, 0.01), shoeMat);
    shoe.position.set(0, -0.382, 0.032);
    const shoeSole = new THREE.Mesh(roundedBoxGeo(THREE, 0.092, 0.016, 0.184, 0.032, 0.004), soleWhiteMat);
    shoeSole.position.set(0, -0.405, 0.032);
    knee.add(shoe, shoeSole);

    return { hip, knee };
  }
  const leftLeg = makeLeg(1);
  const rightLeg = makeLeg(-1);

  // Articulated Arms + Optional Lifestyle Prop in Left Hand
  function makeArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.2, 0.45, 0);
    torsoGroup.add(shoulder);

    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.21, 5, 12), sweaterMat);
    upper.position.y = -0.135;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.275;
    shoulder.add(elbow);

    const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.033, 0.18, 5, 12), skinMat);
    lower.position.y = -0.115;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 10), skinMat);
    hand.position.y = -0.235;
    elbow.add(lower, hand);

    let handGrip = null;
    if (side === -1) {
      handGrip = new THREE.Object3D();
      handGrip.position.set(0, -0.235, 0.035);
      elbow.add(handGrip);
    }

    // Attach personal lifestyle props cleanly to left hand (+1)
    if (side === 1 && prop === 'notebook') {
      const nb = new THREE.Mesh(
        roundedBoxGeo(THREE, 0.025, 0.22, 0.16, 0.008, 0.004),
        new THREE.MeshStandardMaterial({ color: 0x2b7bb9, roughness: 0.7 })
      );
      nb.position.set(0.015, -0.24, 0.03);
      elbow.add(nb);
    } else if (side === 1 && prop === 'mug') {
      const mug = new THREE.Mesh(
        new THREE.CylinderGeometry(0.036, 0.032, 0.072, 14),
        new THREE.MeshStandardMaterial({ color: 0xf7f4ef, roughness: 0.35 })
      );
      mug.position.set(0, -0.25, 0.045);
      mug.rotation.x = Math.PI * 0.45;
      elbow.add(mug);
    }

    return { shoulder, elbow, handGrip };
  }
  const leftArm = makeArm(1);
  const rightArm = makeArm(-1);

  // Seated armchair resident holds an open V-folded newspaper
  let newspaperGroup = null;
  if (seated && prop === 'newspaper') {
    newspaperGroup = new THREE.Group();
    const paperMat = new THREE.MeshStandardMaterial({
      color: newspaperTex ? 0xffffff : 0xf4efe4,
      map: newspaperTex || null,
      roughness: 0.88,
      metalness: 0.0
    });
    const leftPage = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.25, 0.005), paperMat);
    leftPage.position.set(0.088, 0, 0.022);
    leftPage.rotation.y = -0.26;
    const rightPage = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.25, 0.005), paperMat);
    rightPage.position.set(-0.088, 0, 0.022);
    rightPage.rotation.y = 0.26;
    newspaperGroup.add(leftPage, rightPage);
    newspaperGroup.position.set(0, 0.3, 0.36);
    newspaperGroup.rotation.x = -0.3;
    torsoGroup.add(newspaperGroup);
  }

  enableShadows(body, true, true);

  const spaceRingMat = new THREE.MeshBasicMaterial({
    color: seated ? 0x5b7699 : 0xd97757,
    transparent: true,
    opacity: seated ? 0.09 : 0.15,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const spaceRing = new THREE.Mesh(
    new THREE.RingGeometry(seated ? 0.54 : 0.44, seated ? 0.59 : 0.49, 36),
    spaceRingMat
  );
  spaceRing.rotation.x = -Math.PI / 2;
  spaceRing.position.y = 0.013;
  root.add(spaceRing);

  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.54, 0.54, seated ? 1.45 : 1.9, 10),
    new THREE.MeshBasicMaterial({ visible: false })
  );
  hitMesh.position.y = seated ? 0.72 : 0.94;
  hitMesh.userData.humanId = id;
  root.add(hitMesh);

  return {
    root,
    body,
    pelvis,
    torsoGroup,
    headGroup,
    leftLeg,
    rightLeg,
    leftArm,
    rightArm,
    rightHandGrip: rightArm.handGrip,
    newspaperGroup,
    spaceRing,
    spaceRingMat,
    hitMesh
  };
}

function buildBotanicalTree(THREE, potMat, stemMat, leafMat, leafDarkMat) {
  const tree = new THREE.Group();

  const potProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.18, 0.0),
    new THREE.Vector2(0.24, 0.14),
    new THREE.Vector2(0.26, 0.38),
    new THREE.Vector2(0.24, 0.44),
    new THREE.Vector2(0.21, 0.44),
    new THREE.Vector2(0.2, 0.36)
  ];
  tree.add(new THREE.Mesh(new THREE.LatheGeometry(potProfile, 24), potMat));

  const soil = new THREE.Mesh(
    new THREE.CircleGeometry(0.21, 20),
    new THREE.MeshStandardMaterial({ color: 0x6b5a4d, roughness: 0.95 })
  );
  soil.rotation.x = -Math.PI / 2;
  soil.position.y = 0.38;
  tree.add(soil);

  const mainStem = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.042, 0.86, 12), stemMat);
  mainStem.position.y = 0.74;
  tree.add(mainStem);

  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.bezierCurveTo(0.11, 0.06, 0.14, 0.22, 0, 0.32);
  leafShape.bezierCurveTo(-0.14, 0.22, -0.11, 0.06, 0, 0);
  const leafGeo = new THREE.ShapeGeometry(leafShape, 8);
  leafGeo.rotateX(-Math.PI * 0.35);

  const leafDoubleMat = leafMat.clone();
  leafDoubleMat.side = THREE.DoubleSide;
  const leafDarkDoubleMat = leafDarkMat.clone();
  leafDarkDoubleMat.side = THREE.DoubleSide;

  const tiers = [
    { y: 0.68, count: 5, scale: 0.92, tilt: 0.35, offset: 0.2 },
    { y: 0.92, count: 6, scale: 1.0, tilt: 0.2, offset: 0.7 },
    { y: 1.12, count: 5, scale: 0.82, tilt: -0.05, offset: 1.3 }
  ];
  for (const tier of tiers) {
    for (let i = 0; i < tier.count; i++) {
      const a = tier.offset + (i * Math.PI * 2) / tier.count;
      const blade = new THREE.Mesh(leafGeo, i % 2 === 0 ? leafDoubleMat : leafDarkDoubleMat);
      blade.position.set(Math.cos(a) * 0.03, tier.y, Math.sin(a) * 0.03);
      blade.rotation.y = -a + Math.PI * 0.5;
      blade.rotation.x = tier.tilt;
      blade.scale.setScalar(tier.scale);
      tree.add(blade);
    }
  }

  return enableShadows(tree, true, true);
}

// ============================================================================
// Furnished Architectural Studio Room (Tactile Materials + Soft Contact AO)
// ============================================================================

function buildFurnishedRoom(THREE, scene, fabricBump) {
  const group = new THREE.Group();
  scene.add(group);

  const halfX = ROOM.halfX;
  const halfZ = ROOM.halfZ;
  const wallH = 1.98;
  const wallT = 0.12;

  const floorTex = createFloorWoodTexture(THREE);
  const oakBump = createOakBumpTexture(THREE);
  const rugTex = createRugTexture(THREE);
  const screenTex = createScreenTexture(THREE);
  const artTex0 = createArtTexture(THREE, 0);
  const artTex1 = createArtTexture(THREE, 1);
  const linearAoTex = createLinearAoTexture(THREE);
  const radialAoTex = createRadialAoTexture(THREE);

  const floorMat = new THREE.MeshStandardMaterial({
    color: floorTex ? 0xffffff : 0xf4efe6,
    map: floorTex || null,
    roughness: 0.78,
    metalness: 0.03
  });
  const slabSideMat = new THREE.MeshStandardMaterial({ color: 0xd9cfc1, roughness: 0.84 });
  const wallMatBack = new THREE.MeshStandardMaterial({ color: 0xeeece7, roughness: 0.9 });
  const wallMatLeft = new THREE.MeshStandardMaterial({ color: 0xe3e7ed, roughness: 0.9 });
  const wallTrimMat = new THREE.MeshStandardMaterial({ color: 0xcfd7e2, roughness: 0.78 });

  const oakMat = new THREE.MeshStandardMaterial({
    color: 0xcda378,
    bumpMap: oakBump || null,
    bumpScale: 0.006,
    roughness: 0.62,
    metalness: 0.03
  });
  const lightOakMat = new THREE.MeshStandardMaterial({
    color: 0xdcb890,
    bumpMap: oakBump || null,
    bumpScale: 0.005,
    roughness: 0.68
  });
  const darkOakMat = new THREE.MeshStandardMaterial({ color: 0x99704a, roughness: 0.7 });

  const sofaMat = new THREE.MeshStandardMaterial({
    color: 0x73889e,
    bumpMap: fabricBump || null,
    bumpScale: 0.011,
    roughness: 0.88
  });
  const sofaDarkMat = new THREE.MeshStandardMaterial({
    color: 0x62778c,
    bumpMap: fabricBump || null,
    bumpScale: 0.011,
    roughness: 0.9
  });
  const armchairMat = new THREE.MeshStandardMaterial({
    color: 0xd9a45b,
    bumpMap: fabricBump || null,
    bumpScale: 0.011,
    roughness: 0.86
  });
  const cushionMat = new THREE.MeshStandardMaterial({
    color: 0xede7de,
    bumpMap: fabricBump || null,
    bumpScale: 0.009,
    roughness: 0.9
  });
  const blanketMat = new THREE.MeshStandardMaterial({
    color: 0xd9876a,
    bumpMap: fabricBump || null,
    bumpScale: 0.012,
    roughness: 0.9
  });
  const sageFabricMat = new THREE.MeshStandardMaterial({
    color: 0x88a898,
    bumpMap: fabricBump || null,
    bumpScale: 0.01,
    roughness: 0.88
  });
  const ceramicMat = new THREE.MeshStandardMaterial({
    color: 0xf8f5f0,
    roughness: 0.22,
    metalness: 0.06,
    envMapIntensity: 1.3
  });
  const terracottaMat = new THREE.MeshStandardMaterial({ color: 0xc97b5d, roughness: 0.7 });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x354252,
    roughness: 0.3,
    metalness: 0.62,
    envMapIntensity: 1.3
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd4ae68,
    roughness: 0.22,
    metalness: 0.84,
    envMapIntensity: 1.45
  });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x6b9a80, roughness: 0.72 });
  const leafDarkMat = new THREE.MeshStandardMaterial({ color: 0x4f7b63, roughness: 0.76 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xd8ecfa,
    roughness: 0.06,
    metalness: 0.2,
    transparent: true,
    opacity: 0.72,
    envMapIntensity: 1.6
  });
  const curtainMat = new THREE.MeshStandardMaterial({
    color: 0xf8f5f0,
    roughness: 0.9,
    transparent: true,
    opacity: 0.88
  });

  // Floating shadow under room slab
  const underShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(halfX * 2 + 0.85, halfZ * 2 + 0.85),
    new THREE.MeshBasicMaterial({
      color: 0xc0ccd9,
      transparent: true,
      opacity: 0.17,
      depthWrite: false
    })
  );
  underShadow.rotation.x = -Math.PI / 2;
  underShadow.position.y = -0.145;
  group.add(underShadow);

  const slab = new THREE.Mesh(
    roundedBoxGeo(THREE, halfX * 2 + 0.12, 0.13, halfZ * 2 + 0.12, 0.06, 0.015),
    slabSideMat
  );
  slab.position.y = -0.068;
  slab.receiveShadow = true;
  group.add(slab);

  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(halfX * 2, halfZ * 2), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = 0;
  floorMesh.receiveShadow = true;
  floorMesh.name = 'floor';
  group.add(floorMesh);

  // Subtle architectural wall-floor & vertical corner Ambient Occlusion strips
  if (linearAoTex) {
    const aoMat = new THREE.MeshBasicMaterial({
      map: linearAoTex,
      transparent: true,
      opacity: 1.15,
      depthWrite: false
    });
    const backFloorAo = new THREE.Mesh(new THREE.PlaneGeometry(halfX * 2, 0.62), aoMat);
    backFloorAo.rotation.x = -Math.PI / 2;
    backFloorAo.position.set(0, 0.002, -halfZ + 0.31);
    group.add(backFloorAo);

    const leftFloorAo = new THREE.Mesh(new THREE.PlaneGeometry(halfZ * 2, 0.62), aoMat);
    leftFloorAo.rotation.x = -Math.PI / 2;
    leftFloorAo.rotation.z = -Math.PI / 2;
    leftFloorAo.position.set(-halfX + 0.31, 0.002, 0);
    group.add(leftFloorAo);
  }

  // Helper to place soft grounding contact AO beneath furniture
  function addContactAo(x, z, sx, sz, y = 0.003) {
    if (!radialAoTex) return;
    const decal = new THREE.Mesh(
      new THREE.PlaneGeometry(sx, sz),
      new THREE.MeshBasicMaterial({
        map: radialAoTex,
        transparent: true,
        opacity: 0.88,
        depthWrite: false
      })
    );
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(x, y, z);
    group.add(decal);
  }

  // Woven Scandinavian rug
  const rugMesh = new THREE.Mesh(
    roundedBoxGeo(THREE, 3.82, 0.016, 2.52, 0.08, 0.005),
    new THREE.MeshStandardMaterial({
      color: rugTex ? 0xffffff : 0xe9eef4,
      map: rugTex || null,
      bumpMap: fabricBump || null,
      bumpScale: 0.009,
      roughness: 0.94
    })
  );
  rugMesh.position.set(-0.8, 0.008, -1.6);
  rugMesh.receiveShadow = true;
  group.add(rugMesh);

  // Soft furniture contact AO pads
  addContactAo(-1.15, -2.62, 2.6, 1.15, 0.017);
  addContactAo(-1.15, -1.16, 1.38, 0.82, 0.017);
  addContactAo(ARMCHAIR_POSE.x, ARMCHAIR_POSE.z, 1.05, 1.05, 0.017);
  addContactAo(-3.65, 0.68, 1.15, 1.9, 0.003);
  addContactAo(1.76, -2.86, 1.65, 0.72, 0.003);
  addContactAo(3.45, -2.86, 1.15, 0.62, 0.003);
  addContactAo(2.86, 1.86, 1.45, 1.45, 0.003);

  // ========================================================================
  // Cutaway Back Wall (-Z)
  // ========================================================================
  const backWallGroup = new THREE.Group();
  group.add(backWallGroup);

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(halfX * 2 + wallT, wallH, wallT), wallMatBack);
  backWall.position.set(-wallT * 0.5, wallH * 0.5, -halfZ - wallT * 0.5);
  backWall.receiveShadow = true;
  const backTopTrim = new THREE.Mesh(new THREE.BoxGeometry(halfX * 2 + wallT + 0.02, 0.04, wallT + 0.02), wallTrimMat);
  backTopTrim.position.set(-wallT * 0.5, wallH + 0.01, -halfZ - wallT * 0.5);
  const backBaseboard = new THREE.Mesh(new THREE.BoxGeometry(halfX * 2, 0.09, 0.025), slabSideMat);
  backBaseboard.position.set(0, 0.045, -halfZ + 0.012);
  backBaseboard.receiveShadow = true;
  backWallGroup.add(backWall, backTopTrim, backBaseboard);

  // Vertical corner AO along the -X/-Z wall intersection for crisp architectural depth
  if (linearAoTex) {
    const vCornerBack = new THREE.Mesh(
      new THREE.PlaneGeometry(wallH, 0.45),
      new THREE.MeshBasicMaterial({ map: linearAoTex, transparent: true, opacity: 0.85, depthWrite: false })
    );
    vCornerBack.rotation.z = -Math.PI / 2;
    vCornerBack.position.set(-halfX + 0.225, wallH * 0.5, -halfZ + 0.004);
    backWallGroup.add(vCornerBack);
  }

  // Window with sheer curtains & sill
  const winX = 1.65;
  const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.94, 0.045), metalMat);
  winFrame.position.set(winX, 1.28, -halfZ + 0.015);
  const winPane = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.82), glassMat);
  winPane.position.set(winX, 1.28, -halfZ + 0.04);
  const winVBar = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.84, 0.04), metalMat);
  winVBar.position.set(winX, 1.28, -halfZ + 0.03);
  const winHBar = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.026, 0.04), metalMat);
  winHBar.position.set(winX, 1.38, -halfZ + 0.03);
  const winSill = new THREE.Mesh(roundedBoxGeo(THREE, 1.74, 0.04, 0.1, 0.015, 0.006), lightOakMat);
  winSill.position.set(winX, 0.8, -halfZ + 0.045);
  backWallGroup.add(winFrame, winPane, winVBar, winHBar, winSill);

  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.02, 10), brassMat);
  rod.rotation.z = Math.PI / 2;
  rod.position.set(winX, 1.82, -halfZ + 0.065);
  backWallGroup.add(rod);
  for (const side of [-1, 1]) {
    const curtain = new THREE.Mesh(roundedBoxGeo(THREE, 0.24, 1.12, 0.04, 0.015, 0.006), curtainMat);
    curtain.position.set(winX + side * 0.82, 1.25, -halfZ + 0.06);
    backWallGroup.add(curtain);
  }

  // Bauhaus art diptych with rich procedural canvas art
  const artSpecs = [
    { x: -1.52, tex: artTex0 },
    { x: -0.78, tex: artTex1 }
  ];
  for (const art of artSpecs) {
    const frame = new THREE.Mesh(roundedBoxGeo(THREE, 0.56, 0.62, 0.028, 0.015, 0.005), darkOakMat);
    frame.position.set(art.x, 1.36, -halfZ + 0.014);
    const canvasPrint = new THREE.Mesh(
      new THREE.PlaneGeometry(0.48, 0.54),
      new THREE.MeshStandardMaterial({ color: 0xffffff, map: art.tex || null, roughness: 0.85 })
    );
    canvasPrint.position.set(art.x, 1.36, -halfZ + 0.031);
    backWallGroup.add(frame, canvasPrint);
  }

  // Brass-rimmed wall clock
  const clockRim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.025, 24), brassMat);
  clockRim.rotation.x = Math.PI / 2;
  clockRim.position.set(0.32, 1.48, -halfZ + 0.016);
  const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.132, 24), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  clockFace.position.set(0.32, 1.48, -halfZ + 0.031);
  const handH = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.07, 0.01), metalMat);
  handH.position.set(0.32, 1.5, -halfZ + 0.034);
  const handM = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.012, 0.01), metalMat);
  handM.position.set(0.35, 1.48, -halfZ + 0.034);
  backWallGroup.add(clockRim, clockFace, handH, handM);

  // ========================================================================
  // Cutaway Left Wall (-X)
  // ========================================================================
  const leftWallGroup = new THREE.Group();
  group.add(leftWallGroup);

  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, wallH, halfZ * 2), wallMatLeft);
  leftWall.position.set(-halfX - wallT * 0.5, wallH * 0.5, 0);
  leftWall.receiveShadow = true;
  const leftTopTrim = new THREE.Mesh(new THREE.BoxGeometry(wallT + 0.02, 0.04, halfZ * 2 + 0.02), wallTrimMat);
  leftTopTrim.position.set(-halfX - wallT * 0.5, wallH + 0.01, 0);
  const leftBaseboard = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.09, halfZ * 2), slabSideMat);
  leftBaseboard.position.set(-halfX + 0.012, 0.045, 0);
  leftBaseboard.receiveShadow = true;
  leftWallGroup.add(leftWall, leftTopTrim, leftBaseboard);

  const shelf1 = new THREE.Mesh(roundedBoxGeo(THREE, 0.22, 0.035, 1.38, 0.012, 0.005), oakMat);
  shelf1.position.set(-halfX + 0.11, 1.36, 0.68);
  const shelf2 = new THREE.Mesh(roundedBoxGeo(THREE, 0.2, 0.035, 0.96, 0.012, 0.005), oakMat);
  shelf2.position.set(-halfX + 0.1, 1.66, 0.45);
  leftWallGroup.add(shelf1, shelf2);

  const shelfBooks = [0x2b7bb9, 0xd9876a, 0x6b9a80, 0xd8a35a, 0x5c7188];
  for (let b = 0; b < 5; b++) {
    const bk = new THREE.Mesh(
      roundedBoxGeo(THREE, 0.14, 0.17 + (b % 2) * 0.04, 0.046, 0.006, 0.003),
      new THREE.MeshStandardMaterial({ color: shelfBooks[b], roughness: 0.76 })
    );
    bk.position.set(-halfX + 0.11, 1.46 + (b % 2) * 0.02, 0.18 + b * 0.058);
    leftWallGroup.add(bk);
  }
  const miniPot = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.08, 14), terracottaMat);
  miniPot.position.set(-halfX + 0.1, 1.72, 0.74);
  const miniLeaf = new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 10), leafMat);
  miniLeaf.position.set(-halfX + 0.1, 1.8, 0.74);
  const miniSphere = new THREE.Mesh(new THREE.SphereGeometry(0.062, 16, 14), ceramicMat);
  miniSphere.position.set(-halfX + 0.1, 1.74, 0.26);
  leftWallGroup.add(miniPot, miniLeaf, miniSphere);

  // ========================================================================
  // Furniture 1: Sculpted Beveled Sofa with Throw Blanket & Pillows
  // ========================================================================
  const sofa = new THREE.Group();
  sofa.position.set(-1.15, 0, -2.62);

  const sofaBase = new THREE.Mesh(roundedBoxGeo(THREE, 2.38, 0.1, 0.88, 0.04, 0.012), oakMat);
  sofaBase.position.y = 0.18;
  sofa.add(sofaBase);
  for (const lx of [-1.06, 1.06]) {
    for (const lz of [-0.34, 0.34]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.016, 0.14, 12), darkOakMat);
      leg.position.set(lx, 0.07, lz);
      leg.rotation.z = lx > 0 ? 0.08 : -0.08;
      sofa.add(leg);
    }
  }
  for (const sx of [-0.52, 0.52]) {
    const seat = new THREE.Mesh(roundedBoxGeo(THREE, 1.01, 0.18, 0.78, 0.08, 0.03), sofaMat);
    seat.position.set(sx, 0.31, 0.04);
    const back = new THREE.Mesh(roundedBoxGeo(THREE, 1.01, 0.43, 0.2, 0.07, 0.03), sofaDarkMat);
    back.position.set(sx, 0.57, -0.3);
    sofa.add(seat, back);
  }
  for (const ax of [-1.11, 1.11]) {
    const arm = new THREE.Mesh(roundedBoxGeo(THREE, 0.165, 0.37, 0.88, 0.06, 0.025), sofaDarkMat);
    arm.position.set(ax, 0.41, 0);
    sofa.add(arm);
  }
  const throwTop = new THREE.Mesh(roundedBoxGeo(THREE, 0.22, 0.045, 0.52, 0.02, 0.01), blanketMat);
  throwTop.position.set(-1.11, 0.6, 0.06);
  const throwSide = new THREE.Mesh(roundedBoxGeo(THREE, 0.045, 0.34, 0.48, 0.02, 0.01), blanketMat);
  throwSide.position.set(-1.2, 0.43, 0.06);
  sofa.add(throwTop, throwSide);

  const p1 = new THREE.Mesh(roundedBoxGeo(THREE, 0.32, 0.26, 0.11, 0.06, 0.028), blanketMat);
  p1.position.set(-0.78, 0.51, -0.14);
  p1.rotation.set(-0.12, 0.22, 0.08);
  const p2 = new THREE.Mesh(roundedBoxGeo(THREE, 0.3, 0.25, 0.11, 0.06, 0.028), cushionMat);
  p2.position.set(0.76, 0.5, -0.14);
  p2.rotation.set(-0.12, -0.2, -0.06);
  const p3 = new THREE.Mesh(roundedBoxGeo(THREE, 0.25, 0.22, 0.1, 0.055, 0.024), sageFabricMat);
  p3.position.set(0.44, 0.49, -0.12);
  p3.rotation.set(-0.14, -0.1, 0.05);
  sofa.add(p1, p2, p3);
  enableShadows(sofa, true, true);
  group.add(sofa);

  // ========================================================================
  // Furniture 2: Rounded Oak Coffee Table with Books, Ceramic Mug & Succulent
  // ========================================================================
  const coffeeTable = new THREE.Group();
  coffeeTable.position.set(-1.15, 0, -1.16);

  const ctTop = new THREE.Mesh(roundedBoxGeo(THREE, 1.18, 0.05, 0.62, 0.14, 0.012), oakMat);
  ctTop.position.y = 0.39;
  const ctShelf = new THREE.Mesh(roundedBoxGeo(THREE, 1.0, 0.028, 0.46, 0.1, 0.008), lightOakMat);
  ctShelf.position.y = 0.16;
  coffeeTable.add(ctTop, ctShelf);
  for (const lx of [-0.46, 0.46]) {
    for (const lz of [-0.21, 0.21]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.014, 0.38, 12), metalMat);
      leg.position.set(lx, 0.19, lz);
      coffeeTable.add(leg);
    }
  }
  const b1 = new THREE.Mesh(
    roundedBoxGeo(THREE, 0.28, 0.026, 0.2, 0.01, 0.004),
    new THREE.MeshStandardMaterial({ color: 0x2b7bb9, roughness: 0.72 })
  );
  b1.position.set(-0.34, 0.428, -0.03);
  b1.rotation.y = 0.14;
  const b2 = new THREE.Mesh(
    roundedBoxGeo(THREE, 0.23, 0.022, 0.16, 0.01, 0.004),
    new THREE.MeshStandardMaterial({ color: 0xe8dfd3, roughness: 0.78 })
  );
  b2.position.set(-0.33, 0.452, -0.02);
  b2.rotation.y = -0.08;
  const sucPot = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.044, 0.055, 16), terracottaMat);
  sucPot.position.set(-0.08, 0.442, -0.12);
  const sucLeaf = new THREE.Mesh(new THREE.SphereGeometry(0.054, 12, 10), leafMat);
  sucLeaf.scale.set(1.0, 0.72, 1.0);
  sucLeaf.position.set(-0.08, 0.485, -0.12);
  coffeeTable.add(b1, b2, sucPot, sucLeaf);
  enableShadows(coffeeTable, true, true);
  group.add(coffeeTable);

  // ========================================================================
  // Furniture 3: Sculpted Lounge Armchair (Houses Seated Resident #3)
  // ========================================================================
  const armchair = new THREE.Group();
  armchair.position.set(ARMCHAIR_POSE.x, 0, ARMCHAIR_POSE.z);
  armchair.rotation.y = ARMCHAIR_POSE.yaw;

  for (const lx of [-0.26, 0.26]) {
    for (const lz of [-0.24, 0.24]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.014, 0.24, 12), darkOakMat);
      leg.position.set(lx, 0.12, lz);
      leg.rotation.z = lx > 0 ? 0.08 : -0.08;
      armchair.add(leg);
    }
  }
  const acBase = new THREE.Mesh(roundedBoxGeo(THREE, 0.66, 0.06, 0.62, 0.08, 0.012), oakMat);
  acBase.position.y = 0.24;
  const acSeat = new THREE.Mesh(roundedBoxGeo(THREE, 0.64, 0.15, 0.6, 0.1, 0.032), armchairMat);
  acSeat.position.y = 0.34;
  const acBack = new THREE.Mesh(roundedBoxGeo(THREE, 0.66, 0.46, 0.14, 0.09, 0.03), armchairMat);
  acBack.position.set(0, 0.6, -0.24);
  acBack.rotation.x = -0.12;
  for (const ax of [-0.3, 0.3]) {
    const acArm = new THREE.Mesh(roundedBoxGeo(THREE, 0.1, 0.28, 0.56, 0.04, 0.02), armchairMat);
    acArm.position.set(ax, 0.47, -0.02);
    armchair.add(acArm);
  }
  armchair.add(acBase, acSeat, acBack);
  enableShadows(armchair, true, true);
  group.add(armchair);

  // ========================================================================
  // Furniture 4: Study Desk, Drawer Cabinet, Monitor, Lamp & Ergonomic Chair
  // ========================================================================
  const desk = new THREE.Group();
  desk.position.set(-3.68, 0, 0.68);

  const deskTop = new THREE.Mesh(roundedBoxGeo(THREE, 0.76, 0.048, 1.66, 0.035, 0.01), oakMat);
  deskTop.position.y = 0.74;
  const legFrame = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.72, 0.045), metalMat);
  legFrame.position.set(0, 0.36, -0.74);
  const drawerUnit = new THREE.Mesh(roundedBoxGeo(THREE, 0.64, 0.71, 0.44, 0.02, 0.008), lightOakMat);
  drawerUnit.position.set(0, 0.355, 0.54);
  desk.add(deskTop, legFrame, drawerUnit);
  for (const dy of [0.22, 0.44, 0.62]) {
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.018, 0.14), brassMat);
    handle.position.set(0.325, dy, 0.54);
    desk.add(handle);
  }
  const monStand = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.06), metalMat);
  monStand.position.set(-0.18, 0.84, -0.06);
  const monFrame = new THREE.Mesh(roundedBoxGeo(THREE, 0.032, 0.36, 0.64, 0.012, 0.005), metalMat);
  monFrame.position.set(-0.16, 1.06, -0.06);
  const monScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.6, 0.32),
    new THREE.MeshBasicMaterial({ color: screenTex ? 0xffffff : 0xe0f2fe, map: screenTex || null })
  );
  monScreen.rotation.y = Math.PI / 2;
  monScreen.position.set(-0.142, 1.06, -0.06);
  const kb = new THREE.Mesh(roundedBoxGeo(THREE, 0.14, 0.014, 0.34, 0.01, 0.003), metalMat);
  kb.position.set(0.1, 0.77, -0.06);
  const mouse = new THREE.Mesh(roundedBoxGeo(THREE, 0.072, 0.018, 0.046, 0.016, 0.004), metalMat);
  mouse.position.set(0.11, 0.772, -0.32);
  const dLampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.02, 16), brassMat);
  dLampBase.position.set(-0.14, 0.775, -0.58);
  const dLampStem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 10), brassMat);
  dLampStem.position.set(-0.14, 0.95, -0.58);
  const dLampHead = new THREE.Mesh(
    new THREE.ConeGeometry(0.07, 0.12, 16),
    new THREE.MeshStandardMaterial({ color: 0x3b4757, emissive: 0xffd79a, emissiveIntensity: 0.42, metalness: 0.4, roughness: 0.35 })
  );
  dLampHead.position.set(-0.06, 1.12, -0.52);
  dLampHead.rotation.z = -0.45;
  const dLampGlow = new THREE.PointLight(0xffd79a, 0.68, 3.2, 1.8);
  dLampGlow.position.set(-0.02, 1.02, -0.48);
  desk.add(monStand, monFrame, monScreen, kb, mouse, dLampBase, dLampStem, dLampHead, dLampGlow);

  const chair = new THREE.Group();
  chair.position.set(0.56, 0, -0.06);
  const cSeat = new THREE.Mesh(roundedBoxGeo(THREE, 0.42, 0.058, 0.42, 0.08, 0.014), cushionMat);
  cSeat.position.y = 0.45;
  const cBack = new THREE.Mesh(roundedBoxGeo(THREE, 0.055, 0.38, 0.4, 0.02, 0.014), cushionMat);
  cBack.position.set(0.19, 0.66, 0);
  const cStem = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.42, 12), metalMat);
  cStem.position.y = 0.22;
  const cBase = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.23, 0.028, 16), metalMat);
  cBase.position.y = 0.02;
  chair.add(cSeat, cBack, cStem, cBase);
  desk.add(chair);
  enableShadows(desk, true, true);
  group.add(desk);

  // ========================================================================
  // Furniture 5 & 6: Botanical Fiddle-Leaf Tree & Corner Plant Stand
  // ========================================================================
  const fiddleTree = buildBotanicalTree(THREE, ceramicMat, darkOakMat, leafMat, leafDarkMat);
  fiddleTree.position.set(-3.55, 0, -2.55);
  group.add(fiddleTree);

  const pStand = new THREE.Group();
  pStand.position.set(-3.55, 0, 2.55);
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.014, 0.36, 10), darkOakMat);
    leg.position.set(Math.cos(a) * 0.16, 0.18, Math.sin(a) * 0.16);
    pStand.add(leg);
  }
  const sPot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.145, 0.28, 18), terracottaMat);
  sPot.position.y = 0.38;
  pStand.add(sPot);
  for (let b = 0; b < 6; b++) {
    const a = (b * Math.PI * 2) / 6;
    const blade = new THREE.Mesh(
      roundedBoxGeo(THREE, 0.052, 0.36 + (b % 2) * 0.11, 0.012, 0.005, 0.002),
      b % 2 ? leafMat : leafDarkMat
    );
    blade.position.set(Math.cos(a) * 0.06, 0.64, Math.sin(a) * 0.06);
    blade.rotation.y = a;
    blade.rotation.z = 0.09;
    pStand.add(blade);
  }
  enableShadows(pStand, true, true);
  group.add(pStand);

  // ========================================================================
  // Furniture 7: Oak Credenza, Lathe Ceramic Vase, Turntable & Arched Lamp
  // ========================================================================
  const sideboard = new THREE.Group();
  sideboard.position.set(1.76, 0, -2.86);

  const sbBody = new THREE.Mesh(roundedBoxGeo(THREE, 1.42, 0.54, 0.46, 0.025, 0.01), oakMat);
  sbBody.position.y = 0.42;
  sideboard.add(sbBody);
  for (const lx of [-0.6, 0.6]) {
    for (const lz of [-0.16, 0.16]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.015, 0.15, 10), metalMat);
      leg.position.set(lx, 0.075, lz);
      sideboard.add(leg);
    }
  }
  for (const hx of [-0.14, 0.14]) {
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 10), brassMat);
    knob.position.set(hx, 0.46, 0.238);
    sideboard.add(knob);
  }
  const ttBase = new THREE.Mesh(roundedBoxGeo(THREE, 0.36, 0.05, 0.28, 0.015, 0.005), darkOakMat);
  ttBase.position.set(0.28, 0.715, 0);
  const ttDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.012, 22), metalMat);
  ttDisc.position.set(0.26, 0.745, 0);

  const vasePts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.055, 0.0),
    new THREE.Vector2(0.088, 0.08),
    new THREE.Vector2(0.072, 0.17),
    new THREE.Vector2(0.042, 0.23),
    new THREE.Vector2(0.052, 0.27)
  ];
  const vase = new THREE.Mesh(new THREE.LatheGeometry(vasePts, 20), ceramicMat);
  vase.position.set(-0.56, 0.69, 0.02);
  sideboard.add(ttBase, ttDisc, vase);
  enableShadows(sideboard, true, true);
  group.add(sideboard);

  const lamp = new THREE.Group();
  lamp.position.set(2.64, 0, -2.84);
  const lBase = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.03, 20), metalMat);
  lBase.position.y = 0.015;
  const lPole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.017, 1.56, 12), brassMat);
  lPole.position.y = 0.79;
  const lArm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.42, 10), brassMat);
  lArm.position.set(-0.14, 1.58, 0.14);
  lArm.rotation.z = 0.85;
  lArm.rotation.x = 0.45;
  const shadePts = [
    new THREE.Vector2(0.08, 0.22),
    new THREE.Vector2(0.14, 0.14),
    new THREE.Vector2(0.2, 0.0)
  ];
  const lShade = new THREE.Mesh(
    new THREE.LatheGeometry(shadePts, 22),
    new THREE.MeshStandardMaterial({
      color: 0xfbf7ef,
      emissive: 0xffd496,
      emissiveIntensity: 0.65,
      roughness: 0.8,
      side: THREE.DoubleSide
    })
  );
  lShade.position.set(-0.26, 1.38, 0.24);
  const lampGlow = new THREE.PointLight(0xffcf8b, 1.35, 5.8, 1.7);
  lampGlow.position.set(-0.26, 1.32, 0.24);
  lamp.add(lBase, lPole, lArm, lShade, lampGlow);
  enableShadows(lamp, true, false);
  group.add(lamp);

  // ========================================================================
  // Furniture 8: Open 4-Shelf Oak Bookcase (3.45, -2.86)
  // ========================================================================
  const bookcase = new THREE.Group();
  bookcase.position.set(3.45, 0, -2.86);

  for (const sx of [-0.46, 0.46]) {
    const sidePost = new THREE.Mesh(roundedBoxGeo(THREE, 0.04, 1.62, 0.38, 0.01, 0.004), oakMat);
    sidePost.position.set(sx, 0.81, 0);
    bookcase.add(sidePost);
  }
  for (const sy of [0.12, 0.56, 1.0, 1.44, 1.6]) {
    const plank = new THREE.Mesh(roundedBoxGeo(THREE, 0.94, 0.036, 0.38, 0.01, 0.004), oakMat);
    plank.position.y = sy;
    bookcase.add(plank);
  }
  const basket = new THREE.Mesh(roundedBoxGeo(THREE, 0.34, 0.24, 0.28, 0.03, 0.008), cushionMat);
  basket.position.set(-0.2, 0.26, 0);
  bookcase.add(basket);
  const bcColors = [0x2b7bb9, 0xd9876a, 0x6b9a80, 0xd8a35a, 0x73889e, 0x8b6c9c];
  for (let row = 0; row < 2; row++) {
    const baseY = row === 0 ? 0.58 : 1.02;
    for (let i = 0; i < 6; i++) {
      const bh = 0.2 + ((i + row) % 3) * 0.04;
      const bk = new THREE.Mesh(
        roundedBoxGeo(THREE, 0.052, bh, 0.22, 0.006, 0.003),
        new THREE.MeshStandardMaterial({ color: bcColors[(i + row * 2) % bcColors.length], roughness: 0.75 })
      );
      bk.position.set(-0.34 + i * 0.068 + row * 0.26, baseY + bh * 0.5, 0);
      bookcase.add(bk);
    }
  }
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.06, 0.09, 18), ceramicMat);
  bowl.position.set(0.22, 1.5, 0);
  bookcase.add(bowl);
  enableShadows(bookcase, true, true);
  group.add(bookcase);

  // ========================================================================
  // Furniture 9: Compact Bistro Table + 2 Tucked Chairs (2.86, 1.86)
  // ========================================================================
  const bistro = new THREE.Group();
  bistro.position.set(2.86, 0, 1.86);

  const btTop = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.04, 28), oakMat);
  btTop.position.y = 0.68;
  const btStem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.66, 14), metalMat);
  btStem.position.y = 0.33;
  const btBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.27, 0.028, 22), metalMat);
  btBase.position.y = 0.014;
  const teapot = new THREE.Mesh(new THREE.SphereGeometry(0.074, 16, 14), ceramicMat);
  teapot.scale.set(1, 0.84, 1);
  teapot.position.set(0.14, 0.76, 0.14);
  const cup1 = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.028, 0.055, 14), terracottaMat);
  cup1.position.set(0.22, 0.73, -0.04);
  bistro.add(btTop, btStem, btBase, teapot, cup1);

  for (const ang of [Math.PI * 0.75, -Math.PI * 0.25]) {
    const ch = new THREE.Group();
    ch.position.set(Math.cos(ang) * 0.44, 0, Math.sin(ang) * 0.44);
    ch.rotation.y = -ang + Math.PI * 0.5;

    const chSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.17, 0.036, 20), lightOakMat);
    chSeat.position.y = 0.44;
    const chBack = new THREE.Mesh(roundedBoxGeo(THREE, 0.32, 0.28, 0.035, 0.04, 0.008), lightOakMat);
    chBack.position.set(0, 0.61, 0.16);
    ch.add(chSeat, chBack);
    for (const lx of [-0.11, 0.11]) {
      for (const lz of [-0.11, 0.11]) {
        const lg = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.011, 0.43, 10), darkOakMat);
        lg.position.set(lx, 0.215, lz);
        ch.add(lg);
      }
    }
    bistro.add(ch);
  }
  enableShadows(bistro, true, true);
  group.add(bistro);

  // Subtle LiDAR perception shimmer along room & furniture contours
  const cloudPositions = [];
  for (let x = -halfX + 0.1; x <= halfX - 0.1; x += 0.34) {
    cloudPositions.push(x, 0.16, -halfZ + 0.04, x, 0.86, -halfZ + 0.04);
  }
  for (let z = -halfZ + 0.1; z <= halfZ - 0.1; z += 0.34) {
    cloudPositions.push(-halfX + 0.04, 0.16, z, -halfX + 0.04, 0.86, z);
  }
  for (const obs of FURNITURE_OBSTACLES) {
    if (obs.kind === 'circle') {
      for (let a = 0; a < Math.PI * 2; a += 0.4) {
        cloudPositions.push(obs.x + Math.cos(a) * (obs.r + 0.02), 0.38, obs.z + Math.sin(a) * (obs.r + 0.02));
      }
    } else {
      for (let x = -obs.hx; x <= obs.hx; x += 0.28) {
        cloudPositions.push(obs.x + x, 0.38, obs.z - obs.hz, obs.x + x, 0.38, obs.z + obs.hz);
      }
      for (let z = -obs.hz; z <= obs.hz; z += 0.28) {
        cloudPositions.push(obs.x - obs.hx, 0.38, obs.z + z, obs.x + obs.hx, 0.38, obs.z + z);
      }
    }
  }

  const cloudGeo = new THREE.BufferGeometry();
  cloudGeo.setAttribute('position', new THREE.Float32BufferAttribute(cloudPositions, 3));

  const cloudUniforms = {
    uRobot: { value: new THREE.Vector3() },
    uScan: { value: 0 },
    uBaseColor: { value: new THREE.Color(0x9fb3c8) },
    uScanColor: { value: new THREE.Color(0x2b7bb9) },
    uSize: { value: 18.0 }
  };

  const cloudMat = new THREE.ShaderMaterial({
    uniforms: cloudUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform vec3 uRobot;
      uniform float uScan;
      uniform float uSize;
      uniform vec3 uBaseColor;
      uniform vec3 uScanColor;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float d = distance(position.xz, uRobot.xz);
        float ring = smoothstep(0.45, 0.0, abs(d - uScan)) * (1.0 - smoothstep(3.2, 5.4, uScan));
        vColor = mix(uBaseColor, uScanColor, ring * 0.9);
        vAlpha = mix(0.04, 0.68, ring);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(uSize * (1.0 + ring * 0.8) / max(1.0, -mvPos.z), 1.3, 5.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        if (dot(c, c) > 0.25) discard;
        gl_FragColor = vec4(vColor, vAlpha);
      }
    `
  });

  group.add(new THREE.Points(cloudGeo, cloudMat));

  return {
    floorMesh,
    cloudUniforms,
    backWallGroup,
    leftWallGroup,
    deskChair: chair
  };
}

// ============================================================================
// Main Simulation Controller
// ============================================================================

async function initIndoorHriDemo() {
  const rootEl = document.getElementById('cnav-root');
  const stageEl = document.getElementById('cnav-stage');
  const canvasEl = document.getElementById('cnav-canvas');
  const fallbackEl = document.getElementById('cnav-fallback');
  if (!rootEl || !stageEl || !canvasEl) return;

  let THREE;
  try {
    THREE = await loadThree();
  } catch (err) {
    if (fallbackEl) {
      fallbackEl.textContent = 'Interactive 3D scene requires WebGL and network access to load Three.js.';
    }
    return;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: canvasEl,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
  } catch (err) {
    if (fallbackEl) {
      fallbackEl.textContent = 'WebGL is unavailable on this browser.';
    }
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0xffffff, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xffffff, 18, 34);

  // Attach balanced Studio Softbox IBL for rich shadow contrast & metallic reflections
  const envTex = createStudioEnvironment(THREE, renderer);
  if (envTex) scene.environment = envTex;

  const camera = new THREE.PerspectiveCamera(34, 1.38, 0.1, 60);

  // Restrained ambient fill so cast shadows & warm lamps read with architectural depth
  scene.add(new THREE.HemisphereLight(0xdce7f5, 0x9e8d7a, 0.44));

  const sunLight = new THREE.DirectionalLight(0xfff0d8, 1.36);
  sunLight.position.set(7.4, 8.8, 4.4);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 2048;
  sunLight.shadow.mapSize.height = 2048;
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 25;
  sunLight.shadow.camera.left = -5.2;
  sunLight.shadow.camera.right = 5.2;
  sunLight.shadow.camera.top = 4.8;
  sunLight.shadow.camera.bottom = -4.8;
  sunLight.shadow.bias = -0.0003;
  sunLight.shadow.normalBias = 0.024;
  sunLight.shadow.radius = 3.0;
  scene.add(sunLight);

  const fillLight = new THREE.DirectionalLight(0xc2dbf5, 0.18);
  fillLight.position.set(-6.0, 5.0, -4.0);
  scene.add(fillLight);

  const fabricBump = createFabricBumpTexture(THREE);
  const newspaperTex = createNewspaperTexture(THREE);
  const { floorMesh, cloudUniforms, backWallGroup, leftWallGroup, deskChair } = buildFurnishedRoom(
    THREE,
    scene,
    fabricBump
  );
  const planner = new RoomPlanner(0.38);

  const g1Url = (rootEl.dataset && rootEl.dataset.g1Url) || '/assets/models/unitree_g1.glb';
  let humanoid;
  try {
    humanoid = await loadUnitreeG1(THREE, g1Url);
  } catch (err) {
    humanoid = buildHumanoid(THREE);
  }
  scene.add(humanoid.root);

  // Planned trajectory line
  const PATH_SAMPLES = 40;
  const pathPositions = new Float32Array(PATH_SAMPLES * 3);
  const pathGeo = new THREE.BufferGeometry();
  pathGeo.setAttribute('position', new THREE.BufferAttribute(pathPositions, 3));
  const pathLine = new THREE.Line(
    pathGeo,
    new THREE.LineBasicMaterial({ color: 0x2b7bb9, transparent: true, opacity: 0.74 })
  );
  scene.add(pathLine);

  // Minimal pulsing floor goal beacon
  const goalBeacon = new THREE.Group();
  const goalInner = new THREE.Mesh(
    new THREE.RingGeometry(0.14, 0.19, 32),
    new THREE.MeshBasicMaterial({
      color: 0x2b7bb9,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  goalInner.rotation.x = -Math.PI / 2;
  goalInner.position.y = 0.018;

  const goalPulse = new THREE.Mesh(
    new THREE.RingGeometry(0.2, 0.24, 32),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  goalPulse.rotation.x = -Math.PI / 2;
  goalPulse.position.y = 0.016;
  goalBeacon.add(goalInner, goalPulse);
  scene.add(goalBeacon);

  // Curved HRI interaction arc
  const ARC_PTS = 24;
  const hriArcPositions = new Float32Array(ARC_PTS * 3);
  const hriArcGeo = new THREE.BufferGeometry();
  hriArcGeo.setAttribute('position', new THREE.BufferAttribute(hriArcPositions, 3));
  const hriArcMat = new THREE.LineBasicMaterial({
    color: 0x10b981,
    transparent: true,
    opacity: 0.84
  });
  const hriArcLine = new THREE.Line(hriArcGeo, hriArcMat);
  hriArcLine.visible = false;
  scene.add(hriArcLine);

  const hriPulseDot = new THREE.Mesh(
    new THREE.SphereGeometry(0.052, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0x10b981 })
  );
  hriPulseDot.visible = false;
  scene.add(hriPulseDot);

  // Hover highlight ring
  const hoverRing = new THREE.Mesh(
    new THREE.RingGeometry(0.5, 0.57, 32),
    new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  hoverRing.rotation.x = -Math.PI / 2;
  hoverRing.position.y = 0.018;
  hoverRing.visible = false;
  scene.add(hoverRing);

  // ==========================================================================
  // Spawn 3 Distinct Residents:
  //   #0 Walking across the room (with notebook)
  //   #1 Seated at the study desk using the computer (swivels to receive/pass mug)
  //   #2 Seated in the lounge armchair reading a newspaper
  // ==========================================================================

  const humans = [];
  const hitMeshes = [];

  // Resident #0: Single walking resident strolling through the studio
  const walkerSpec = {
    sweater: 0xd27254,
    pants: 0x354352,
    hairColor: 0x262c34,
    scaleY: 1.0,
    speed: 0.72,
    seated: false,
    seatType: null,
    hairStyle: 'swept',
    hasGlasses: true,
    prop: 'notebook'
  };
  const walkerStations = HUMAN_STATIONS[0];
  const st0 = walkerStations[0];
  const walkerMesh = buildHuman(THREE, 0, walkerSpec, fabricBump, newspaperTex);
  scene.add(walkerMesh.root);
  hitMeshes.push(walkerMesh.hitMesh);
  humans.push({
    id: 0,
    role: 'walker',
    seated: false,
    x: st0.x,
    z: st0.z,
    vx: 0,
    vz: 0,
    yaw: Math.atan2(st0.lookX - st0.x, st0.lookZ - st0.z),
    headYaw: 0,
    prefSpeed: walkerSpec.speed,
    stations: walkerStations,
    stationIdx: 0,
    dwellTimer: 1.8,
    path: [],
    gaitPhase: 0.4,
    handoverBlend: 0,
    holdMugBlend: 0,
    interacting: false,
    mesh: walkerMesh
  });

  // Resident #1: Seated on the ergonomic swivel chair working on the computer
  const computerSpec = {
    sweater: 0x5d8a7a,
    pants: 0x3d4957,
    hairColor: 0x342a26,
    scaleY: 0.96,
    seated: true,
    seatType: 'desk',
    hairStyle: 'bun',
    hasGlasses: false,
    prop: null
  };
  const computerMesh = buildHuman(THREE, 1, computerSpec, fabricBump, newspaperTex);
  scene.add(computerMesh.root);
  hitMeshes.push(computerMesh.hitMesh);
  humans.push({
    id: 1,
    role: 'computer',
    seated: true,
    x: DESK_CHAIR_POSE.x,
    z: DESK_CHAIR_POSE.z,
    vx: 0,
    vz: 0,
    yaw: DESK_CHAIR_POSE.yaw,
    headYaw: 0,
    prefSpeed: 0,
    stations: [],
    stationIdx: 0,
    dwellTimer: 0,
    path: [],
    gaitPhase: 0,
    handoverBlend: 0,
    holdMugBlend: 0,
    interacting: false,
    mesh: computerMesh
  });

  // Resident #2: Seated in the mustard lounge armchair reading a newspaper
  const newspaperSpec = {
    sweater: 0x5a7699,
    pants: 0xc4b8a4,
    hairColor: 0x3b2f2a,
    scaleY: 0.98,
    seated: true,
    seatType: 'armchair',
    hairStyle: 'wavy',
    hasGlasses: false,
    prop: 'newspaper'
  };
  const newspaperMesh = buildHuman(THREE, 2, newspaperSpec, fabricBump, newspaperTex);
  scene.add(newspaperMesh.root);
  hitMeshes.push(newspaperMesh.hitMesh);
  const seatOffsetFwd = 0.04;
  humans.push({
    id: 2,
    role: 'newspaper',
    seated: true,
    x: ARMCHAIR_POSE.x + Math.sin(ARMCHAIR_POSE.yaw) * seatOffsetFwd,
    z: ARMCHAIR_POSE.z + Math.cos(ARMCHAIR_POSE.yaw) * seatOffsetFwd,
    vx: 0,
    vz: 0,
    yaw: ARMCHAIR_POSE.yaw,
    headYaw: 0,
    prefSpeed: 0,
    stations: [],
    stationIdx: 0,
    dwellTimer: 0,
    path: [],
    gaitPhase: 0,
    handoverBlend: 0,
    holdMugBlend: 0,
    interacting: false,
    mesh: newspaperMesh
  });

  // ==========================================================================
  // Interactive Manipulable Objects: Kraft Parcel Box (2-Hand) & Coffee Mug (1-Hand)
  // ==========================================================================

  function buildParcelBox() {
    const g = new THREE.Group();
    const boxMat = new THREE.MeshStandardMaterial({
      color: 0xc59767,
      roughness: 0.84,
      metalness: 0.02
    });
    const tapeMat = new THREE.MeshStandardMaterial({
      color: 0xe3d1ae,
      roughness: 0.62,
      metalness: 0.04
    });
    const labelMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.72
    });
    const inkMat = new THREE.MeshBasicMaterial({ color: 0x334155 });

    // Dimensions 0.24 x 0.18 x 0.20 match Unitree G1's exact bimanual palm span (0.248m)!
    const body = new THREE.Mesh(roundedBoxGeo(THREE, 0.24, 0.18, 0.2, 0.012, 0.005), boxMat);
    const tapeTop = new THREE.Mesh(new THREE.BoxGeometry(0.242, 0.004, 0.042), tapeMat);
    tapeTop.position.y = 0.091;
    const tapeLeft = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.046, 0.042), tapeMat);
    tapeLeft.position.set(-0.121, 0.068, 0);
    const tapeRight = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.046, 0.042), tapeMat);
    tapeRight.position.set(0.121, 0.068, 0);

    // Shipping barcode label on front & back faces
    for (const sz of [0.102, -0.102]) {
      const lbl = new THREE.Mesh(new THREE.PlaneGeometry(0.088, 0.056), labelMat);
      lbl.position.set(0.036, 0.02, sz);
      if (sz < 0) lbl.rotation.y = Math.PI;
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.062, 0.014), inkMat);
      bar.position.set(0.036, 0.012, sz + (sz > 0 ? 0.001 : -0.001));
      if (sz < 0) bar.rotation.y = Math.PI;
      g.add(lbl, bar);
    }

    g.add(body, tapeTop, tapeLeft, tapeRight);
    enableShadows(g, true, true);

    const hitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.34, 0.4),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.userData.itemId = 'box';
    g.add(hitMesh);

    return { root: g, hitMesh };
  }

  function buildCoffeeMug() {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xf7f3ec,
      roughness: 0.24,
      metalness: 0.06,
      envMapIntensity: 1.3
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x2b7bb9,
      roughness: 0.28,
      metalness: 0.1
    });
    const coffeeMat = new THREE.MeshStandardMaterial({
      color: 0x3b2316,
      roughness: 0.14,
      metalness: 0.12
    });

    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.04, 0.094, 20), bodyMat);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.0475, 0.047, 0.014, 20), rimMat);
    rim.position.y = 0.039;
    const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.041, 18), coffeeMat);
    coffee.rotation.x = -Math.PI / 2;
    coffee.position.y = 0.042;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0075, 8, 18, Math.PI * 1.15), bodyMat);
    handle.position.set(0.043, 0.0, 0);
    handle.rotation.z = -Math.PI * 0.58;

    g.add(cup, rim, coffee, handle);
    enableShadows(g, true, true);

    const hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.34, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.userData.itemId = 'mug';
    g.add(hitMesh);

    return { root: g, hitMesh };
  }

  const boxVisual = buildParcelBox();
  const mugVisual = buildCoffeeMug();
  scene.add(boxVisual.root, mugVisual.root);

  const items = [
    {
      id: 'box',
      mode: 'two_hand',
      halfH: 0.09,
      spotId: 'sideboard',
      ownerHumanId: null,
      held: false,
      gripBlend: 0,
      x: TABLE_SPOTS.sideboard.x,
      y: TABLE_SPOTS.sideboard.surfaceY + 0.09,
      z: TABLE_SPOTS.sideboard.z,
      yaw: 0,
      root: boxVisual.root,
      hitMesh: boxVisual.hitMesh
    },
    {
      id: 'mug',
      mode: 'one_hand',
      halfH: 0.047,
      spotId: 'coffee_table',
      ownerHumanId: null,
      held: false,
      gripBlend: 0,
      x: TABLE_SPOTS.coffee_table.x,
      y: TABLE_SPOTS.coffee_table.surfaceY + 0.047,
      z: TABLE_SPOTS.coffee_table.z,
      yaw: 0.4,
      root: mugVisual.root,
      hitMesh: mugVisual.hitMesh
    }
  ];
  const itemHitMeshes = items.map((it) => it.hitMesh);
  for (const it of items) {
    it.root.position.set(it.x, it.y, it.z);
    it.root.rotation.y = it.yaw;
  }

  // Dedicated highlight ring for hovered table item (mug / box)
  const itemHoverRing = new THREE.Mesh(
    new THREE.RingGeometry(0.18, 0.22, 28),
    new THREE.MeshBasicMaterial({
      color: 0x2b7bb9,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  itemHoverRing.rotation.x = -Math.PI / 2;
  itemHoverRing.visible = false;
  scene.add(itemHoverRing);

  // ==========================================================================
  // Robot & Aspect-Responsive Camera State
  // ==========================================================================

  const camState = {
    az: 0.64,
    el: 0.56,
    dist: 12.2,
    targetAz: 0.64,
    targetEl: 0.56,
    targetDist: 12.2
  };

  const robot = {
    x: -1.55,
    z: 1.35,
    vx: 0,
    vz: 0,
    yaw: 0.9,
    headYaw: 0,
    headPitch: 0,
    gaitPhase: 0,
    scanRadius: 0,
    maxSpeed: 0.96,
    goalX: 1.1,
    goalZ: -0.1,
    globalPath: [],
    spotIdx: 1,
    state: 'NAVIGATING',
    pauseTimer: 0,
    yieldBlend: 0,
    autoSeqIdx: 0,
    userGoalActive: false,
    manip: null, // Active mobile manipulation task (box 2-hand / mug 1-hand handover)
    reachBlend: 0,
    carryBlend: 0,
    handoverBlend: 0,
    handoverSeated: false,
    carryMode: null, // 'two_hand' | 'one_hand' | null
    reachLow: false,
    nextMugHumanIdx: 0
  };

  let inViewport = true;

  const MUG_HUMAN_ORDER = [2, 1, 0];

  function chooseNextMugHuman() {
    const id = MUG_HUMAN_ORDER[robot.nextMugHumanIdx % MUG_HUMAN_ORDER.length];
    robot.nextMugHumanIdx += 1;
    return id;
  }

  function getHandoverStandPose(targetHuman) {
    if (targetHuman.role === 'computer') {
      const safe = projectToFreeFloor(-2.24, 0.34, 0.36);
      return { x: safe.x, z: safe.z };
    }
    if (targetHuman.seated) {
      const safe = projectToFreeFloor(
        ARMCHAIR_POSE.x + Math.sin(ARMCHAIR_POSE.yaw) * 0.98,
        ARMCHAIR_POSE.z + Math.cos(ARMCHAIR_POSE.yaw) * 0.98,
        0.36
      );
      return { x: safe.x, z: safe.z };
    }
    const dx = robot.x - targetHuman.x;
    const dz = robot.z - targetHuman.z;
    const baseAng = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : targetHuman.yaw;
    const offsets = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4, 2.0, -2.0, Math.PI];
    for (let i = 0; i < offsets.length; i++) {
      const a = baseAng + offsets[i];
      const cx = targetHuman.x + Math.sin(a) * 0.88;
      const cz = targetHuman.z + Math.cos(a) * 0.88;
      if (minRoomClearance(cx, cz).dist >= 0.37) {
        return { x: cx, z: cz };
      }
    }
    const safe = projectToFreeFloor(
      targetHuman.x + Math.sin(baseAng) * 0.9,
      targetHuman.z + Math.cos(baseAng) * 0.9,
      0.36
    );
    return { x: safe.x, z: safe.z };
  }

  function getStandPoseForSpot(spot, mode) {
    // For single-hand right-arm pickup, offset slightly to robot's left so right hand aligns dead-center on mug
    if (mode === 'one_hand') {
      const off = 0.12;
      const sx = spot.standX + Math.cos(spot.faceYaw) * off;
      const sz = spot.standZ - Math.sin(spot.faceYaw) * off;
      const safe = projectToFreeFloor(sx, sz, 0.36);
      return { x: safe.x, z: safe.z, yaw: spot.faceYaw };
    }
    return { x: spot.standX, z: spot.standZ, yaw: spot.faceYaw };
  }

  function chooseFreeDestSpot(excludeSpotId) {
    const occupied = new Set(items.filter((it) => !it.held && it.spotId).map((it) => it.spotId));
    if (excludeSpotId) occupied.add(excludeSpotId);
    const free = TABLE_SPOT_IDS.filter((id) => !occupied.has(id));
    if (free.length > 0) return free[Math.floor(Math.random() * free.length)];
    const others = TABLE_SPOT_IDS.filter((id) => id !== excludeSpotId);
    return others[0];
  }

  function isManipBusy() {
    if (!robot.manip) return false;
    return robot.manip.phase !== 'approach_pick' && robot.manip.phase !== 'approach_handover_take';
  }

  function startManipulationTask(itemId, preferredHumanId = null) {
    const item = items.find((it) => it.id === itemId);
    if (!item || item.held) return;
    // If already mid-grasp, carrying, or handing over an item, let current delivery finish cleanly
    if (isManipBusy()) return;

    for (const h of humans) h.interacting = false;
    robot.userGoalActive = false;
    goalBeacon.visible = false;

    // Direction B (Human -> G1 -> Table): human holds the mug, G1 collects it and places it on a table
    if (item.id === 'mug' && item.ownerHumanId !== null) {
      const holder = humans.find((h) => h.id === item.ownerHumanId);
      if (!holder) return;
      const destSpotId = chooseFreeDestSpot(null);
      const stand = getHandoverStandPose(holder);
      robot.manip = {
        itemId: item.id,
        mode: 'one_hand',
        phase: 'approach_handover_take',
        srcType: 'human',
        destType: 'table',
        srcSpotId: null,
        destSpotId,
        targetHumanId: holder.id,
        standX: stand.x,
        standZ: stand.z,
        faceYaw: Math.atan2(holder.x - stand.x, holder.z - stand.z),
        isLow: false,
        timer: 0,
        detourGoal: null
      };
      robot.goalX = stand.x;
      robot.goalZ = stand.z;
      robot.globalPath = planner.plan(robot.x, robot.z, stand.x, stand.z);
      return;
    }

    const srcSpot = TABLE_SPOTS[item.spotId];
    if (!srcSpot) return;
    const stand = getStandPoseForSpot(srcSpot, item.mode);

    // Direction A (Table -> G1 -> Human) for mug; Table -> G1 -> Table (2-hand) for parcel box
    if (item.id === 'mug') {
      const targetHumanId = preferredHumanId !== null ? preferredHumanId : chooseNextMugHuman();
      robot.manip = {
        itemId: item.id,
        mode: 'one_hand',
        phase: 'approach_pick',
        srcType: 'table',
        destType: 'human',
        srcSpotId: item.spotId,
        destSpotId: null,
        targetHumanId,
        standX: stand.x,
        standZ: stand.z,
        faceYaw: stand.yaw,
        isLow: srcSpot.height === 'low',
        timer: 0,
        detourGoal: null
      };
    } else {
      const destSpotId = chooseFreeDestSpot(item.spotId);
      robot.manip = {
        itemId: item.id,
        mode: item.mode,
        phase: 'approach_pick',
        srcType: 'table',
        destType: 'table',
        srcSpotId: item.spotId,
        destSpotId,
        targetHumanId: null,
        standX: stand.x,
        standZ: stand.z,
        faceYaw: stand.yaw,
        isLow: srcSpot.height === 'low',
        timer: 0,
        detourGoal: null
      };
    }
    robot.goalX = stand.x;
    robot.goalZ = stand.z;
    robot.globalPath = planner.plan(robot.x, robot.z, stand.x, stand.z);
  }

  function setRobotGoal(gx, gz, fromUser = false) {
    const safe = projectToFreeFloor(gx, gz, 0.42);
    // If currently carrying an object, let user steer G1 to the clicked floor spot while holding it!
    if (robot.manip && (robot.manip.phase === 'approach_place' || robot.manip.phase === 'approach_handover_give')) {
      robot.manip.detourGoal = { x: safe.x, z: safe.z };
      robot.goalX = safe.x;
      robot.goalZ = safe.z;
      robot.globalPath = planner.plan(robot.x, robot.z, safe.x, safe.z);
      goalBeacon.position.set(safe.x, 0, safe.z);
      goalBeacon.visible = true;
      return;
    }
    // Don't interrupt mid-grasp/handover/place animation
    if (isManipBusy()) return;

    robot.manip = null;
    robot.goalX = safe.x;
    robot.goalZ = safe.z;
    robot.globalPath = planner.plan(robot.x, robot.z, safe.x, safe.z);
    robot.userGoalActive = fromUser;
    goalBeacon.position.set(safe.x, 0, safe.z);
    goalBeacon.visible = true;
    for (const h of humans) h.interacting = false;
  }

  function interactWithHuman(humanId) {
    const target = humans.find((h) => h.id === humanId);
    if (!target) return;
    // If G1 is currently carrying the mug to a person, redirect delivery straight to the clicked person!
    if (robot.manip && robot.manip.phase === 'approach_handover_give') {
      for (const h of humans) h.interacting = false;
      robot.manip.targetHumanId = target.id;
      robot.manip.detourGoal = null;
      goalBeacon.visible = false;
      return;
    }
    // Don't interrupt mid-grasp/handover/place or while carrying the box
    if (isManipBusy()) return;

    const mugItem = items.find((it) => it.id === 'mug');
    if (!mugItem) return;
    if (mugItem.ownerHumanId !== null) {
      // Mug is held by a person: walk over to receive it and place it back on a table
      startManipulationTask('mug');
    } else if (mugItem.spotId !== null) {
      // Mug is on a table: pick it up and bring it directly to the clicked person!
      startManipulationTask('mug', target.id);
    }
  }

  function pickNextRobotSpot() {
    robot.spotIdx = (robot.spotIdx + 1 + Math.floor(Math.random() * 2)) % ROBOT_SPOTS.length;
    const spot = ROBOT_SPOTS[robot.spotIdx];
    setRobotGoal(spot.x + randRange(-0.2, 0.2), spot.z + randRange(-0.2, 0.2), false);
  }

  function triggerNextAutoBehavior() {
    // Pure human-centered service loop: bidirectional mug handover & 2-hand parcel box carrying
    const step = robot.autoSeqIdx % 3;
    robot.autoSeqIdx += 1;
    if (step === 1) {
      startManipulationTask('box');
    } else {
      startManipulationTask('mug');
    }
  }

  // ==========================================================================
  // Pointer Interaction (Floor, Mug, Box, or Person)
  // ==========================================================================

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pointer = {
    down: false,
    moved: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    hoveredHumanId: null,
    hoveredItemId: null
  };

  function setNdc(ev) {
    const rect = canvasEl.getBoundingClientRect();
    ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  canvasEl.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    pointer.down = true;
    pointer.moved = false;
    pointer.startX = ev.clientX;
    pointer.startY = ev.clientY;
    pointer.lastX = ev.clientX;
    pointer.lastY = ev.clientY;
    stageEl.classList.add('is-dragging');
    canvasEl.setPointerCapture(ev.pointerId);
  });

  canvasEl.addEventListener('pointermove', (ev) => {
    if (pointer.down) {
      const dx = ev.clientX - pointer.lastX;
      const dy = ev.clientY - pointer.lastY;
      pointer.lastX = ev.clientX;
      pointer.lastY = ev.clientY;
      if (Math.hypot(ev.clientX - pointer.startX, ev.clientY - pointer.startY) > 5) {
        pointer.moved = true;
        camState.targetAz -= dx * 0.0085;
        camState.targetEl = clamp(camState.targetEl + dy * 0.006, 0.24, 1.38);
      }
      return;
    }

    if (ev.pointerType === 'mouse') {
      setNdc(ev);
      raycaster.setFromCamera(ndc, camera);

      const iHits = raycaster.intersectObjects(itemHitMeshes, false);
      if (iHits.length > 0) {
        pointer.hoveredItemId = iHits[0].object.userData.itemId;
        pointer.hoveredHumanId = null;
        stageEl.classList.add('is-hover-human');
        return;
      }

      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        pointer.hoveredHumanId = hits[0].object.userData.humanId;
        pointer.hoveredItemId = null;
        stageEl.classList.add('is-hover-human');
      } else {
        pointer.hoveredHumanId = null;
        pointer.hoveredItemId = null;
        stageEl.classList.remove('is-hover-human');
      }
    }
  });

  function onPointerRelease(ev) {
    if (!pointer.down) return;
    pointer.down = false;
    stageEl.classList.remove('is-dragging');
    if (canvasEl.hasPointerCapture(ev.pointerId)) {
      canvasEl.releasePointerCapture(ev.pointerId);
    }

    if (!pointer.moved) {
      setNdc(ev);
      raycaster.setFromCamera(ndc, camera);

      const iHits = raycaster.intersectObjects(itemHitMeshes, false);
      if (iHits.length > 0) {
        startManipulationTask(iHits[0].object.userData.itemId);
        return;
      }

      const hHits = raycaster.intersectObjects(hitMeshes, false);
      if (hHits.length > 0) {
        interactWithHuman(hHits[0].object.userData.humanId);
        return;
      }

      const fHits = raycaster.intersectObject(floorMesh, false);
      if (fHits.length > 0) {
        const pt = fHits[0].point;
        if (Math.abs(pt.x) <= ROOM.halfX && Math.abs(pt.z) <= ROOM.halfZ) {
          setRobotGoal(pt.x, pt.z, true);
        }
      }
    }
  }

  canvasEl.addEventListener('pointerup', onPointerRelease);
  canvasEl.addEventListener('pointercancel', onPointerRelease);

  // ==========================================================================
  // Resident Movement, Seated Animation & HRI Step
  // ==========================================================================

  function updateHumans(dt, elapsed) {
    const mugItem = items.find((it) => it.id === 'mug');
    const activeManip = robot.manip;

    for (let i = 0; i < humans.length; i++) {
      const h = humans[i];
      const hasMug = !!(mugItem && mugItem.ownerHumanId === h.id);
      h.holdMugBlend = damp(h.holdMugBlend, hasMug ? 1.0 : 0.0, 5.5, dt);

      const isHandoverTarget = !!(
        activeManip &&
        activeManip.targetHumanId === h.id &&
        (activeManip.phase === 'approach_handover_give' ||
          activeManip.phase === 'handover_give' ||
          activeManip.phase === 'approach_handover_take' ||
          activeManip.phase === 'handover_take')
      );
      const isActiveExchange = !!(
        activeManip &&
        activeManip.targetHumanId === h.id &&
        (activeManip.phase === 'handover_give' || activeManip.phase === 'handover_take') &&
        activeManip.timer < 1.32
      );

      if (h.seated) {
        const dxR = robot.x - h.x;
        const dzR = robot.z - h.z;
        const distR = Math.hypot(dxR, dzR);
        const isHandoverNear = isHandoverTarget && distR < (h.role === 'computer' ? 2.65 : 2.35);
        h.interacting = isHandoverNear;
        h.handoverBlend = damp(h.handoverBlend, isActiveExchange ? 1.0 : 0.0, 6.2, dt);

        const toRobotYaw = Math.atan2(dxR, dzR);
        if (h.role === 'computer') {
          // Swivel office chair toward G1 during coffee handover, then smoothly back to the monitor
          const desiredYaw = isHandoverNear || isActiveExchange ? toRobotYaw : DESK_CHAIR_POSE.yaw;
          h.yaw = dampAngle(h.yaw, desiredYaw, isActiveExchange ? 6.8 : 4.8, dt);
          const targetHead = isHandoverNear || isActiveExchange
            ? clamp(wrapAngle(toRobotYaw - h.yaw), -0.85, 0.85)
            : Math.sin(elapsed * 0.65) * 0.14;
          h.headYaw = damp(h.headYaw, targetHead, 5.0, dt);
        } else {
          // Armchair newspaper reader glances up when G1 approaches with/for coffee
          const targetHead = isHandoverNear || distR < 2.2
            ? clamp(wrapAngle(toRobotYaw - h.yaw), -0.95, 0.95)
            : Math.sin(elapsed * 0.55) * 0.14;
          h.headYaw = damp(h.headYaw, targetHead, 4.5, dt);
        }

        animateSeatedHuman(h, dt, elapsed);
        continue;
      }

      if (isHandoverTarget) {
        const dxR = robot.x - h.x;
        const dzR = robot.z - h.z;
        const distR = Math.hypot(dxR, dzR);
        if (distR < 2.25 || isActiveExchange) {
          h.interacting = true;
          h.vx = damp(h.vx, 0, 7.5, dt);
          h.vz = damp(h.vz, 0, 7.5, dt);
          h.yaw = dampAngle(h.yaw, Math.atan2(dxR, dzR), 6.8, dt);
          h.headYaw = damp(h.headYaw, 0, 6.0, dt);
          h.handoverBlend = damp(h.handoverBlend, isActiveExchange ? 1.0 : 0.0, 6.2, dt);
          animateStandingHuman(h, dt, elapsed);
          continue;
        }
      }

      h.interacting = false;
      h.handoverBlend = damp(h.handoverBlend, 0, 6.0, dt);

      const curStation = h.stations[h.stationIdx];
      if (h.dwellTimer > 0) {
        h.dwellTimer -= dt;
        h.vx = damp(h.vx, 0, 6.5, dt);
        h.vz = damp(h.vz, 0, 6.5, dt);

        const dRob = Math.hypot(robot.x - h.x, robot.z - h.z);
        const lookYaw = dRob < 2.2
          ? Math.atan2(robot.x - h.x, robot.z - h.z)
          : Math.atan2(curStation.lookX - h.x, curStation.lookZ - h.z);
        h.yaw = dampAngle(h.yaw, lookYaw, 3.8, dt);
        h.headYaw = damp(h.headYaw, 0, 5.0, dt);

        if (h.dwellTimer <= 0) {
          h.stationIdx = (h.stationIdx + 1) % h.stations.length;
          const nextSt = h.stations[h.stationIdx];
          h.path = planner.plan(h.x, h.z, nextSt.x, nextSt.z);
        }
        animateStandingHuman(h, dt, elapsed);
        continue;
      }

      const targetSt = h.stations[h.stationIdx];
      while (h.path.length > 2 && Math.hypot(h.path[1].x - h.x, h.path[1].z - h.z) < 0.45) {
        h.path.shift();
      }
      const wp = h.path.length > 1 ? h.path[1] : targetSt;
      if (Math.hypot(targetSt.x - h.x, targetSt.z - h.z) < 0.32) {
        h.dwellTimer = randRange(3.2, 5.5);
        animateStandingHuman(h, dt, elapsed);
        continue;
      }

      const dxW = wp.x - h.x;
      const dzW = wp.z - h.z;
      const dW = Math.hypot(dxW, dzW);
      let desVx = (dxW / Math.max(dW, 1e-4)) * h.prefSpeed;
      let desVz = (dzW / Math.max(dW, 1e-4)) * h.prefSpeed;

      let fx = 0;
      let fz = 0;
      for (let j = 0; j < humans.length; j++) {
        if (i === j || humans[j].seated) continue;
        const o = humans[j];
        const dx = h.x - o.x;
        const dz = h.z - o.z;
        const d = Math.hypot(dx, dz);
        if (d < 1.3 && d > 1e-4) {
          const s = Math.pow((1.3 - d) / 1.3, 2) * 1.45;
          fx += (dx / d) * s;
          fz += (dz / d) * s;
        }
      }
      const rdx = h.x - robot.x;
      const rdz = h.z - robot.z;
      const rd = Math.hypot(rdx, rdz);
      if (rd < 1.35 && rd > 1e-4) {
        const s = Math.pow((1.35 - rd) / 1.35, 2) * 1.35;
        fx += (rdx / rd) * s - (rdz / rd) * 0.2 * s;
        fz += (rdz / rd) * s + (rdx / rd) * 0.2 * s;
      }

      const tvx = desVx + fx;
      const tvz = desVz + fz;
      const sp = Math.hypot(tvx, tvz);
      const cap = h.prefSpeed * 1.1;
      h.vx = damp(h.vx, sp > cap ? (tvx / sp) * cap : tvx, 4.5, dt);
      h.vz = damp(h.vz, sp > cap ? (tvz / sp) * cap : tvz, 4.5, dt);
      h.x += h.vx * dt;
      h.z += h.vz * dt;

      const safe = projectToFreeFloor(h.x, h.z, 0.34);
      h.x = safe.x;
      h.z = safe.z;

      if (Math.hypot(h.vx, h.vz) > 0.08) {
        h.yaw = dampAngle(h.yaw, Math.atan2(h.vx, h.vz), 6.0, dt);
      }
      h.headYaw = damp(h.headYaw, 0, 5.0, dt);

      animateStandingHuman(h, dt, elapsed);
    }
  }

  function animateSeatedHuman(h, dt, elapsed) {
    h.mesh.root.position.set(h.x, 0, h.z);
    h.mesh.root.rotation.y = h.yaw;

    h.mesh.leftLeg.hip.rotation.x = -1.48;
    h.mesh.leftLeg.hip.rotation.z = 0.08;
    h.mesh.leftLeg.knee.rotation.x = 1.42;

    h.mesh.rightLeg.hip.rotation.x = -1.48;
    h.mesh.rightLeg.hip.rotation.z = -0.08;
    h.mesh.rightLeg.knee.rotation.x = 1.42;

    const breath = Math.sin(elapsed * 1.8 + h.id) * 0.015;
    h.mesh.headGroup.rotation.y = h.headYaw;

    if (h.role === 'computer') {
      // Sync swivel office chair rotation directly with seated computer user
      if (deskChair) {
        deskChair.rotation.y = h.yaw - DESK_CHAIR_POSE.yaw;
      }
      const swivelAmt = clamp(Math.abs(wrapAngle(h.yaw - DESK_CHAIR_POSE.yaw)) / 1.4, 0, 1);
      const typingActive = 1 - swivelAmt;

      const torsoTarget = lerp(0.08 + breath, 0.14, h.handoverBlend);
      h.mesh.torsoGroup.rotation.x = damp(h.mesh.torsoGroup.rotation.x, torsoTarget, 6.0, dt);
      h.mesh.headGroup.rotation.x = damp(h.mesh.headGroup.rotation.x, lerp(0.06, -0.04, Math.max(swivelAmt, h.handoverBlend)), 5.5, dt);

      // Left arm: types gently on keyboard when facing desk; relaxes neatly when swiveled toward G1
      const typeL = Math.sin(elapsed * 8.5) * 0.038 * typingActive;
      const lShX = lerp(-0.58 + typeL, -0.32, swivelAmt);
      const lShZ = lerp(-0.22, 0.06, swivelAmt);
      const lElX = lerp(-1.28 - typeL * 0.8, -0.92, swivelAmt);
      h.mesh.leftArm.shoulder.rotation.x = damp(h.mesh.leftArm.shoulder.rotation.x, lShX, 9.0, dt);
      h.mesh.leftArm.shoulder.rotation.z = damp(h.mesh.leftArm.shoulder.rotation.z, lShZ, 9.0, dt);
      h.mesh.leftArm.elbow.rotation.x = damp(h.mesh.leftArm.elbow.rotation.x, lElX, 9.0, dt);

      // Right arm: uses mouse/keyboard | holds coffee mug clear above desk | reaches out to G1 during handover
      const mouseR = Math.sin(elapsed * 6.4 + 1.1) * 0.032 * typingActive;
      const mouseZ = Math.cos(elapsed * 3.1) * 0.045 * typingActive;
      const workShX = lerp(-0.56 + mouseR, -0.32, swivelAmt);
      const workShZ = lerp(0.02 + mouseZ, -0.08, swivelAmt);
      const workElX = lerp(-1.28 - mouseR * 0.6, -0.92, swivelAmt);

      const rShXBase = lerp(workShX, -0.58, h.holdMugBlend);
      const rShZBase = lerp(workShZ, -0.04, h.holdMugBlend);
      const rElXBase = lerp(workElX, -1.24, h.holdMugBlend);

      h.mesh.rightArm.shoulder.rotation.x = damp(h.mesh.rightArm.shoulder.rotation.x, lerp(rShXBase, -1.42, h.handoverBlend), 8.5, dt);
      h.mesh.rightArm.shoulder.rotation.z = damp(h.mesh.rightArm.shoulder.rotation.z, lerp(rShZBase, 0.38, h.handoverBlend), 8.5, dt);
      h.mesh.rightArm.elbow.rotation.x = damp(h.mesh.rightArm.elbow.rotation.x, lerp(rElXBase, -0.22, h.handoverBlend), 8.5, dt);
      h.mesh.rightArm.elbow.rotation.z = damp(h.mesh.rightArm.elbow.rotation.z, 0, 8.5, dt);
    } else {
      // Lounge armchair newspaper reader
      const shiftAmt = Math.max(h.holdMugBlend, h.handoverBlend);
      const torsoTarget = lerp(lerp(0.02 + breath, -0.02 + breath, h.holdMugBlend), 0.16, h.handoverBlend);
      h.mesh.torsoGroup.rotation.x = damp(h.mesh.torsoGroup.rotation.x, torsoTarget, 5.5, dt);
      h.mesh.headGroup.rotation.x = damp(h.mesh.headGroup.rotation.x, lerp(0.18, -0.06, h.handoverBlend), 5.5, dt);

      // Left arm steadily holds the open newspaper
      h.mesh.leftArm.shoulder.rotation.x = damp(h.mesh.leftArm.shoulder.rotation.x, lerp(-0.78, -0.68, shiftAmt), 8.0, dt);
      h.mesh.leftArm.shoulder.rotation.z = damp(h.mesh.leftArm.shoulder.rotation.z, lerp(-0.1, 0.04, shiftAmt), 8.0, dt);
      h.mesh.leftArm.elbow.rotation.x = damp(h.mesh.leftArm.elbow.rotation.x, lerp(-0.96, -1.04, shiftAmt), 8.0, dt);

      // Slide newspaper smoothly toward left hand when right hand receives or holds coffee mug
      if (h.mesh.newspaperGroup) {
        h.mesh.newspaperGroup.position.x = damp(h.mesh.newspaperGroup.position.x, lerp(0, 0.15, shiftAmt), 7.5, dt);
        h.mesh.newspaperGroup.position.z = damp(h.mesh.newspaperGroup.position.z, lerp(0.36, 0.31, shiftAmt), 7.5, dt);
        h.mesh.newspaperGroup.rotation.y = damp(h.mesh.newspaperGroup.rotation.y, lerp(0, 0.36, shiftAmt), 7.5, dt);
      }

      // Right arm: holds right edge of newspaper | holds coffee mug | reaches out to G1 during handover
      const rShXBase = lerp(-0.78, -0.62, h.holdMugBlend);
      const rShZBase = lerp(0.1, 0.04, h.holdMugBlend);
      const rElXBase = lerp(-0.96, -1.16, h.holdMugBlend);
      h.mesh.rightArm.shoulder.rotation.x = damp(h.mesh.rightArm.shoulder.rotation.x, lerp(rShXBase, -1.48, h.handoverBlend), 8.5, dt);
      h.mesh.rightArm.shoulder.rotation.z = damp(h.mesh.rightArm.shoulder.rotation.z, lerp(rShZBase, 0.38, h.handoverBlend), 8.5, dt);
      h.mesh.rightArm.elbow.rotation.x = damp(h.mesh.rightArm.elbow.rotation.x, lerp(rElXBase, -0.22, h.handoverBlend), 8.5, dt);
      h.mesh.rightArm.elbow.rotation.z = damp(h.mesh.rightArm.elbow.rotation.z, 0, 8.5, dt);
    }

    const isHandoverActive = !!(robot.manip && robot.manip.targetHumanId === h.id);
    if (h.interacting || isHandoverActive) {
      h.mesh.spaceRingMat.color.setHex(0x10b981);
      h.mesh.spaceRingMat.opacity = 0.52;
    } else {
      h.mesh.spaceRingMat.color.setHex(0x5b7699);
      h.mesh.spaceRingMat.opacity = 0.09;
    }
  }

  function animateStandingHuman(h, dt, elapsed) {
    const speed = Math.hypot(h.vx, h.vz);
    h.mesh.root.position.set(h.x, 0, h.z);
    h.mesh.root.rotation.y = h.yaw;

    h.gaitPhase += dt * 5.8 * clamp(speed / 0.72, 0, 1.25);
    const speedNorm = clamp(speed / 0.72, 0, 1);
    const swing = speedNorm * 0.44;
    const s = Math.sin(h.gaitPhase) * swing;

    h.mesh.leftLeg.hip.rotation.x = damp(h.mesh.leftLeg.hip.rotation.x, s, 10, dt);
    h.mesh.rightLeg.hip.rotation.x = damp(h.mesh.rightLeg.hip.rotation.x, -s, 10, dt);
    h.mesh.leftLeg.knee.rotation.x = damp(h.mesh.leftLeg.knee.rotation.x, Math.max(0, -Math.cos(h.gaitPhase)) * speedNorm * 0.45, 10, dt);
    h.mesh.rightLeg.knee.rotation.x = damp(h.mesh.rightLeg.knee.rotation.x, Math.max(0, -Math.cos(h.gaitPhase + Math.PI)) * speedNorm * 0.45, 10, dt);

    // Left arm carries notebook steadily
    h.mesh.leftArm.shoulder.rotation.x = damp(h.mesh.leftArm.shoulder.rotation.x, -s * 0.35 - 0.14, 10, dt);
    h.mesh.leftArm.elbow.rotation.x = damp(h.mesh.leftArm.elbow.rotation.x, -0.42, 10, dt);

    h.mesh.torsoGroup.rotation.x = damp(h.mesh.torsoGroup.rotation.x, lerp(0, 0.06, h.handoverBlend), 6.0, dt);

    const rShXBase = lerp(s * 0.7, -0.34 + s * 0.08, h.holdMugBlend);
    const rShZBase = lerp(0, 0.04, h.holdMugBlend);
    const rElXBase = lerp(-0.16 - Math.max(0, -s) * 0.2, -1.24, h.holdMugBlend);
    h.mesh.rightArm.shoulder.rotation.x = damp(h.mesh.rightArm.shoulder.rotation.x, lerp(rShXBase, -0.9, h.handoverBlend), 9, dt);
    h.mesh.rightArm.shoulder.rotation.z = damp(h.mesh.rightArm.shoulder.rotation.z, lerp(rShZBase, 0.38, h.handoverBlend), 9, dt);
    h.mesh.rightArm.elbow.rotation.x = damp(h.mesh.rightArm.elbow.rotation.x, lerp(rElXBase, -0.34, h.handoverBlend), 9, dt);
    h.mesh.rightArm.elbow.rotation.z = damp(h.mesh.rightArm.elbow.rotation.z, 0, 9, dt);

    h.mesh.headGroup.rotation.y = h.headYaw;

    const walkBob = Math.abs(Math.cos(h.gaitPhase)) * 0.022 * speedNorm;
    const idleBob = Math.sin(elapsed * 2.0 + h.id) * 0.006 * (1 - clamp(speed / 0.4, 0, 1));
    h.mesh.body.position.y = walkBob + idleBob;

    const dRob = Math.hypot(h.x - robot.x, h.z - robot.z);
    const isHandoverActive = !!(robot.manip && robot.manip.targetHumanId === h.id);
    if (h.interacting || isHandoverActive) {
      h.mesh.spaceRingMat.color.setHex(0x10b981);
      h.mesh.spaceRingMat.opacity = 0.58;
    } else if (dRob < 1.8) {
      h.mesh.spaceRingMat.color.setHex(0xd97706);
      h.mesh.spaceRingMat.opacity = 0.36;
    } else {
      h.mesh.spaceRingMat.color.setHex(0xd97757);
      h.mesh.spaceRingMat.opacity = 0.14;
    }
  }

  function findLookaheadPoint() {
    if (!robot.globalPath || robot.globalPath.length === 0) {
      return { x: robot.goalX, z: robot.goalZ };
    }
    while (robot.globalPath.length > 2) {
      const next = robot.globalPath[1];
      if (Math.hypot(next.x - robot.x, next.z - robot.z) < 0.52) {
        robot.globalPath.shift();
      } else {
        break;
      }
    }
    let remain = 1.6;
    let curX = robot.x;
    let curZ = robot.z;
    for (let i = 1; i < robot.globalPath.length; i++) {
      const wp = robot.globalPath[i];
      const seg = Math.hypot(wp.x - curX, wp.z - curZ);
      if (seg >= remain && seg > 1e-4) {
        const f = remain / seg;
        return { x: lerp(curX, wp.x, f), z: lerp(curZ, wp.z, f) };
      }
      remain -= seg;
      curX = wp.x;
      curZ = wp.z;
    }
    return robot.globalPath[robot.globalPath.length - 1];
  }

  function updateRobot(dt, elapsed) {
    let nearestHuman = null;
    let minHumanDist = Infinity;
    for (const h of humans) {
      const d = Math.hypot(h.x - robot.x, h.z - robot.z);
      if (d < minHumanDist) {
        minHumanDist = d;
        nearestHuman = h;
      }
    }

    // ========================================================================
    // Active Mobile Manipulation Phases (1-Hand Mug Handover / 2-Hand Box)
    // ========================================================================
    let handoverApproachHuman = null;

    if (robot.manip) {
      const m = robot.manip;
      const item = items.find((it) => it.id === m.itemId);
      if (!item) {
        robot.manip = null;
      } else if (m.phase === 'handover_give' || m.phase === 'handover_take') {
        const partner = humans.find((h) => h.id === m.targetHumanId);
        if (!partner) {
          robot.manip = null;
        } else {
          robot.state = 'HANDOVER';
          robot.vx = damp(robot.vx, 0, 9.0, dt);
          robot.vz = damp(robot.vz, 0, 9.0, dt);

          if (partner.seated) {
            robot.x = damp(robot.x, m.standX, 5.5, dt);
            robot.z = damp(robot.z, m.standZ, 5.5, dt);
          } else {
            const dxP = robot.x - partner.x;
            const dzP = robot.z - partner.z;
            const dP = Math.hypot(dxP, dzP);
            const nx = dP > 1e-4 ? dxP / dP : Math.sin(partner.yaw);
            const nz = dP > 1e-4 ? dzP / dP : Math.cos(partner.yaw);
            const idealPos = projectToFreeFloor(partner.x + nx * 0.86, partner.z + nz * 0.86, 0.35);
            robot.x = damp(robot.x, idealPos.x, 5.5, dt);
            robot.z = damp(robot.z, idealPos.z, 5.5, dt);
          }

          const faceYaw = Math.atan2(partner.x - robot.x, partner.z - robot.z);
          robot.yaw = dampAngle(robot.yaw, faceYaw, 7.5, dt);
          robot.headYaw = damp(robot.headYaw, 0, 7.5, dt);
          const hoPitch = humanoid.isG1
            ? (partner.seated ? 0.14 : -0.06)
            : (partner.seated ? 0.2 : 0.0);
          robot.headPitch = damp(robot.headPitch, hoPitch, 6.5, dt);
          robot.yieldBlend = damp(robot.yieldBlend, 0, 7.0, dt);
          robot.reachBlend = damp(robot.reachBlend, 0, 7.0, dt);
          robot.carryMode = 'one_hand';
          robot.handoverSeated = partner.seated;

          m.timer += dt;
          const extending = m.timer < 1.32;
          if (m.phase === 'handover_give') {
            robot.handoverBlend = damp(robot.handoverBlend, extending ? 1.0 : 0.0, 6.2, dt);
            robot.carryBlend = damp(robot.carryBlend, 0.0, 6.5, dt);
            if (m.timer >= 0.96 && item.held) {
              item.held = false;
              item.ownerHumanId = partner.id;
              item.spotId = null;
              item.gripBlend = 0;
            }
            if (m.timer >= 1.95) {
              partner.interacting = false;
              robot.manip = null;
              robot.carryMode = null;
              robot.pauseTimer = 0;
              pickNextRobotSpot();
            }
          } else {
            robot.handoverBlend = damp(robot.handoverBlend, extending ? 1.0 : 0.0, 6.2, dt);
            robot.carryBlend = damp(robot.carryBlend, extending ? 0.0 : 1.0, 6.0, dt);
            if (m.timer >= 0.96 && !item.held) {
              item.ownerHumanId = null;
              item.held = true;
              item.spotId = null;
              item.gripBlend = 0;
            }
            if (m.timer >= 1.95) {
              const spotTaken = items.some((it) => it.id !== item.id && !it.held && it.spotId === m.destSpotId);
              if (!m.destSpotId || spotTaken) {
                m.destSpotId = chooseFreeDestSpot(null);
              }
              const destSpot = TABLE_SPOTS[m.destSpotId];
              const destStand = getStandPoseForSpot(destSpot, m.mode);
              m.standX = destStand.x;
              m.standZ = destStand.z;
              m.faceYaw = destStand.yaw;
              m.isLow = destSpot.height === 'low';
              m.phase = 'approach_place';
              m.timer = 0;
              partner.interacting = false;
              robot.goalX = destStand.x;
              robot.goalZ = destStand.z;
              robot.globalPath = planner.plan(robot.x, robot.z, destStand.x, destStand.z);
            }
          }

          animateHumanoid(dt, elapsed);
          updateManipulatedItems(dt);
          updatePathVisuals(false);
          updateHriArc(partner, 0x10b981, elapsed);
          return;
        }
      } else if (m.phase === 'pick_reach' || m.phase === 'pick_lift' || m.phase === 'place_reach' || m.phase === 'place_retract') {
        robot.state = 'MANIP';
        robot.vx = damp(robot.vx, 0, 9.0, dt);
        robot.vz = damp(robot.vz, 0, 9.0, dt);
        // Settle gently onto exact stand coordinates while aligning body cleanly to table
        robot.x = damp(robot.x, m.standX, 5.5, dt);
        robot.z = damp(robot.z, m.standZ, 5.5, dt);
        robot.yaw = dampAngle(robot.yaw, m.faceYaw, 7.2, dt);
        robot.headYaw = damp(robot.headYaw, 0, 7.0, dt);
        robot.headPitch = damp(robot.headPitch, m.isLow ? 0.34 : 0.16, 6.5, dt);
        robot.yieldBlend = damp(robot.yieldBlend, 0, 7.0, dt);
        robot.handoverBlend = damp(robot.handoverBlend, 0, 7.0, dt);
        robot.carryMode = m.mode;
        robot.reachLow = m.isLow;

        m.timer += dt;
        if (m.phase === 'pick_reach') {
          robot.reachBlend = damp(robot.reachBlend, 1.0, 5.8, dt);
          robot.carryBlend = damp(robot.carryBlend, 0.0, 6.0, dt);
          if (m.timer >= 0.78 && !item.held) {
            item.held = true;
            item.spotId = null;
            item.ownerHumanId = null;
            item.gripBlend = 0;
          }
          if (m.timer >= 1.05) {
            m.phase = 'pick_lift';
            m.timer = 0;
          }
        } else if (m.phase === 'pick_lift') {
          robot.reachBlend = damp(robot.reachBlend, 0.0, 5.2, dt);
          robot.carryBlend = damp(robot.carryBlend, 1.0, 5.8, dt);
          if (m.timer >= 0.8) {
            if (m.destType === 'human') {
              const targetH = humans.find((h) => h.id === m.targetHumanId) || humans[2];
              const stand = getHandoverStandPose(targetH);
              m.targetHumanId = targetH.id;
              m.standX = stand.x;
              m.standZ = stand.z;
              m.isLow = false;
              m.phase = 'approach_handover_give';
              m.timer = 0;
              m.detourGoal = null;
              robot.goalX = stand.x;
              robot.goalZ = stand.z;
              robot.globalPath = planner.plan(robot.x, robot.z, stand.x, stand.z);
            } else {
              const destSpot = TABLE_SPOTS[m.destSpotId];
              const destStand = getStandPoseForSpot(destSpot, m.mode);
              m.standX = destStand.x;
              m.standZ = destStand.z;
              m.faceYaw = destStand.yaw;
              m.isLow = destSpot.height === 'low';
              m.phase = 'approach_place';
              m.timer = 0;
              robot.goalX = destStand.x;
              robot.goalZ = destStand.z;
              robot.globalPath = planner.plan(robot.x, robot.z, destStand.x, destStand.z);
            }
          }
        } else if (m.phase === 'place_reach') {
          robot.reachBlend = damp(robot.reachBlend, 1.0, 5.6, dt);
          robot.carryBlend = damp(robot.carryBlend, 0.0, 6.0, dt);
          if (m.timer >= 0.78 && item.held) {
            item.held = false;
            item.ownerHumanId = null;
            item.spotId = m.destSpotId;
            const dSpot = TABLE_SPOTS[m.destSpotId];
            item.x = dSpot.x;
            item.y = dSpot.surfaceY + item.halfH;
            item.z = dSpot.z;
            item.yaw = m.faceYaw;
          }
          if (m.timer >= 1.05) {
            m.phase = 'place_retract';
            m.timer = 0;
          }
        } else if (m.phase === 'place_retract') {
          robot.reachBlend = damp(robot.reachBlend, 0.0, 5.6, dt);
          robot.carryBlend = damp(robot.carryBlend, 0.0, 6.0, dt);
          if (m.timer >= 0.72) {
            robot.manip = null;
            robot.carryMode = null;
            robot.pauseTimer = 0;
            pickNextRobotSpot();
          }
        }

        animateHumanoid(dt, elapsed);
        updateManipulatedItems(dt);
        updatePathVisuals(false);
        hideHriArc();
        return;
      } else {
        // Walking to pickup spot, approaching person for handover, or carrying object to table
        robot.carryMode = m.mode;
        robot.reachLow = m.isLow;
        robot.reachBlend = damp(robot.reachBlend, 0.0, 6.5, dt);
        robot.handoverBlend = damp(robot.handoverBlend, 0.0, 6.5, dt);
        robot.carryBlend = damp(
          robot.carryBlend,
          m.phase === 'approach_place' || m.phase === 'approach_handover_give' ? 1.0 : 0.0,
          6.0,
          dt
        );

        if (m.phase === 'approach_pick') {
          const distPick = Math.hypot(m.standX - robot.x, m.standZ - robot.z);
          if (distPick < 0.24) {
            m.phase = 'pick_reach';
            m.timer = 0;
            animateHumanoid(dt, elapsed);
            updateManipulatedItems(dt);
            updatePathVisuals(false);
            hideHriArc();
            return;
          }
        } else if (m.phase === 'approach_place') {
          if (m.detourGoal) {
            const dDetour = Math.hypot(m.detourGoal.x - robot.x, m.detourGoal.z - robot.z);
            if (dDetour < 0.34) {
              m.detourGoal = null;
              goalBeacon.visible = false;
              robot.goalX = m.standX;
              robot.goalZ = m.standZ;
              robot.globalPath = planner.plan(robot.x, robot.z, m.standX, m.standZ);
            }
          } else {
            const distPlace = Math.hypot(m.standX - robot.x, m.standZ - robot.z);
            if (distPlace < 0.24) {
              m.phase = 'place_reach';
              m.timer = 0;
              animateHumanoid(dt, elapsed);
              updateManipulatedItems(dt);
              updatePathVisuals(false);
              hideHriArc();
              return;
            }
          }
        } else if (m.phase === 'approach_handover_give' || m.phase === 'approach_handover_take') {
          const partner = humans.find((h) => h.id === m.targetHumanId);
          if (!partner) {
            robot.manip = null;
          } else if (m.detourGoal) {
            const dDetour = Math.hypot(m.detourGoal.x - robot.x, m.detourGoal.z - robot.z);
            if (dDetour < 0.34) {
              m.detourGoal = null;
              goalBeacon.visible = false;
            }
          } else {
            handoverApproachHuman = partner;
            const stand = getHandoverStandPose(partner);
            m.standX = stand.x;
            m.standZ = stand.z;
            robot.goalX = stand.x;
            robot.goalZ = stand.z;
            robot.globalPath = planner.plan(robot.x, robot.z, stand.x, stand.z);

            const dPartner = Math.hypot(partner.x - robot.x, partner.z - robot.z);
            const dStand = Math.hypot(stand.x - robot.x, stand.z - robot.z);
            const stopDist = partner.seated ? 1.15 : 1.04;
            if (dPartner <= stopDist || dStand < 0.24) {
              m.phase = m.phase === 'approach_handover_give' ? 'handover_give' : 'handover_take';
              m.timer = 0;
              animateHumanoid(dt, elapsed);
              updateManipulatedItems(dt);
              updatePathVisuals(false);
              updateHriArc(partner, 0x10b981, elapsed);
              return;
            }
          }
        }
      }
    } else {
      robot.reachBlend = damp(robot.reachBlend, 0.0, 6.5, dt);
      robot.carryBlend = damp(robot.carryBlend, 0.0, 6.5, dt);
      robot.handoverBlend = damp(robot.handoverBlend, 0.0, 6.5, dt);
      if (robot.reachBlend < 0.01 && robot.carryBlend < 0.01 && robot.handoverBlend < 0.01) {
        robot.carryMode = null;
      }
    }

    const targetGoalX = robot.goalX;
    const targetGoalZ = robot.goalZ;

    if (!robot.manip) {
      const distToGoal = Math.hypot(targetGoalX - robot.x, targetGoalZ - robot.z);
      if (distToGoal < 0.34) {
        robot.state = 'IDLE';
        robot.vx = damp(robot.vx, 0, 8.0, dt);
        robot.vz = damp(robot.vz, 0, 8.0, dt);
        robot.yieldBlend = damp(robot.yieldBlend, 0, 6.0, dt);

        if (nearestHuman && minHumanDist < 2.8) {
          const toH = Math.atan2(nearestHuman.x - robot.x, nearestHuman.z - robot.z);
          robot.headYaw = damp(robot.headYaw, clamp(wrapAngle(toH - robot.yaw), -0.85, 0.85), 6.0, dt);
          robot.headPitch = damp(robot.headPitch, nearestHuman.seated ? 0.1 : 0, 5.0, dt);
        } else {
          robot.headYaw = damp(robot.headYaw, 0, 5.0, dt);
          robot.headPitch = damp(robot.headPitch, 0, 5.0, dt);
        }

        robot.pauseTimer += dt;
        if (robot.pauseTimer > 0.85) {
          robot.pauseTimer = 0;
          if (!robot.userGoalActive) {
            triggerNextAutoBehavior();
          } else {
            robot.userGoalActive = false;
            pickNextRobotSpot();
          }
        }
        animateHumanoid(dt, elapsed);
        updateManipulatedItems(dt);
        updatePathVisuals(false);
        hideHriArc();
        return;
      }
    }

    const look = findLookaheadPoint();
    const prefHeading = Math.atan2(look.x - robot.x, look.z - robot.z);
    const distFinal = Math.hypot(targetGoalX - robot.x, targetGoalZ - robot.z);
    const goalSpeedCap = clamp(distFinal * 0.95, 0.24, robot.maxSpeed);

    const relAngles = [0, -0.2, 0.2, -0.42, 0.42, -0.68, 0.68, -0.98, 0.98, -1.35, 1.35];
    const speedScales = [1.0, 0.6, 0.25];
    const candidates = [{ vx: 0, vz: 0, angOff: 0, spScale: 0 }];

    for (let a = 0; a < relAngles.length; a++) {
      const angOff = relAngles[a];
      const h = prefHeading + angOff;
      const sx = Math.sin(h);
      const sz = Math.cos(h);
      for (let s = 0; s < speedScales.length; s++) {
        const sp = goalSpeedCap * speedScales[s];
        candidates.push({ vx: sx * sp, vz: sz * sp, angOff, spScale: speedScales[s] });
      }
    }

    let bestCost = Infinity;
    let bestVx = 0;
    let bestVz = 0;
    let bestSpeedScale = 1.0;
    const horizon = [0.35, 0.75, 1.2, 1.7];

    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      let cost = 0;

      const endX = robot.x + cand.vx * 1.25;
      const endZ = robot.z + cand.vz * 1.25;
      cost += Math.hypot(look.x - endX, look.z - endZ) * 1.4;
      cost += Math.abs(cand.angOff) * 0.35;
      cost += (1.0 - cand.spScale) * 0.58;
      cost += Math.hypot(cand.vx - robot.vx, cand.vz - robot.vz) * 0.45;

      for (let tIdx = 0; tIdx < horizon.length; tIdx++) {
        const t = horizon[tIdx];
        const rx = robot.x + cand.vx * t;
        const rz = robot.z + cand.vz * t;
        const w = 1.0 / (1.0 + 0.35 * t);

        const clr = minRoomClearance(rx, rz).dist;
        if (clr < 0.36) {
          cost += (42.0 + (0.36 - clr) * 65.0) * w;
        } else if (clr < 0.55) {
          cost += (0.55 - clr) * 5.0 * w;
        }

        for (let hIdx = 0; hIdx < humans.length; hIdx++) {
          const hum = humans[hIdx];
          if (hum.seated) continue;
          if (handoverApproachHuman && hum.id === handoverApproachHuman.id) {
            const dg = Math.hypot(rx - hum.x, rz - hum.z);
            if (dg < 0.78) cost += (0.78 - dg) * 18.0;
            continue;
          }

          const px = hum.x + hum.vx * t;
          const pz = hum.z + hum.vz * t;
          const dx = rx - px;
          const dz = rz - pz;
          const hSpeed = Math.hypot(hum.vx, hum.vz);

          let effDist = Math.hypot(dx, dz);
          if (hSpeed > 0.14) {
            const ux = hum.vx / hSpeed;
            const uz = hum.vz / hSpeed;
            const along = dx * ux + dz * uz;
            const perp = -dx * uz + dz * ux;
            effDist = Math.hypot(along / (along > 0 ? 1.2 : 0.85), perp / 0.88);
          }

          if (effDist < 0.64) {
            cost += (34.0 + (0.64 - effDist) * 55.0) * w;
          } else if (effDist < 1.26) {
            const pen = (1.26 - effDist) / 0.62;
            cost += pen * pen * 5.5 * w;
          }
        }
      }

      if (cost < bestCost) {
        bestCost = cost;
        bestVx = cand.vx;
        bestVz = cand.vz;
        bestSpeedScale = cand.spScale;
      }
    }

    robot.vx = damp(robot.vx, bestVx, 5.2, dt);
    robot.vz = damp(robot.vz, bestVz, 5.2, dt);
    robot.x += robot.vx * dt;
    robot.z += robot.vz * dt;

    const safePos = projectToFreeFloor(robot.x, robot.z, 0.35);
    robot.x = safePos.x;
    robot.z = safePos.z;

    if (Math.hypot(robot.vx, robot.vz) > 0.07) {
      robot.yaw = dampAngle(robot.yaw, Math.atan2(robot.vx, robot.vz), 6.2, dt);
    }

    let gazeYaw = 0;
    let gazePitch = 0;
    let yieldingHuman = null;
    if (handoverApproachHuman) {
      robot.state = 'HANDOVER';
      const toH = Math.atan2(handoverApproachHuman.x - robot.x, handoverApproachHuman.z - robot.z);
      gazeYaw = clamp(wrapAngle(toH - robot.yaw), -0.9, 0.9);
      gazePitch = handoverApproachHuman.seated ? 0.12 : 0;
      robot.yieldBlend = damp(robot.yieldBlend, 0, 5.5, dt);
    } else if (bestSpeedScale <= 0.3 && nearestHuman && !nearestHuman.seated && minHumanDist < 2.0) {
      robot.state = 'YIELDING';
      yieldingHuman = nearestHuman;
      const toH = Math.atan2(nearestHuman.x - robot.x, nearestHuman.z - robot.z);
      gazeYaw = clamp(wrapAngle(toH - robot.yaw), -0.9, 0.9);
      robot.yieldBlend = damp(robot.yieldBlend, 1.0, 5.5, dt);
    } else {
      robot.state = 'NAVIGATING';
      if (nearestHuman && minHumanDist < 2.5) {
        const toH = Math.atan2(nearestHuman.x - robot.x, nearestHuman.z - robot.z);
        gazeYaw = clamp(wrapAngle(toH - robot.yaw), -0.82, 0.82);
        gazePitch = nearestHuman.seated ? 0.1 : 0;
      } else {
        gazeYaw = clamp(wrapAngle(prefHeading - robot.yaw), -0.55, 0.55);
      }
      robot.yieldBlend = damp(robot.yieldBlend, 0, 5.5, dt);
    }

    robot.headYaw = damp(robot.headYaw, gazeYaw, 6.8, dt);
    robot.headPitch = damp(robot.headPitch, gazePitch, 6.0, dt);

    animateHumanoid(dt, elapsed);
    updateManipulatedItems(dt);
    updatePathVisuals(true, bestVx, bestVz);

    if (handoverApproachHuman && Math.hypot(handoverApproachHuman.x - robot.x, handoverApproachHuman.z - robot.z) < 2.8) {
      updateHriArc(handoverApproachHuman, 0x10b981, elapsed);
    } else if (yieldingHuman) {
      updateHriArc(yieldingHuman, 0xd97706, elapsed);
    } else {
      hideHriArc();
    }
  }

  function animateHumanoid(dt, elapsed) {
    const speed = Math.hypot(robot.vx, robot.vz);
    const speedNorm = clamp(speed / robot.maxSpeed, 0, 1);

    humanoid.root.position.set(robot.x, 0, robot.z);
    humanoid.root.rotation.y = robot.yaw;

    robot.gaitPhase += dt * 6.8 * (0.25 + 0.82 * speedNorm) * (speed > 0.04 ? 1 : 0);
    const p = robot.gaitPhase;
    const stride = speedNorm * 0.52;

    // Whole-body knee squat when reaching down to pick/place on tables, plus gentle dip for seated handover
    const squatAmt = Math.max(
      robot.reachBlend * (robot.reachLow ? 1.0 : 0.28),
      robot.handoverBlend * (robot.handoverSeated ? 0.14 : 0.0)
    );
    const hipLTarget = lerp(Math.sin(p) * stride, -0.68, squatAmt);
    const hipRTarget = lerp(Math.sin(p + Math.PI) * stride, -0.68, squatAmt);
    const kneeLTarget = lerp(Math.max(0, -Math.cos(p)) * speedNorm * 0.58, 1.28, squatAmt);
    const kneeRTarget = lerp(Math.max(0, -Math.cos(p + Math.PI)) * speedNorm * 0.58, 1.28, squatAmt);

    humanoid.leftLeg.hip.rotation.x = damp(humanoid.leftLeg.hip.rotation.x, hipLTarget, 11, dt);
    humanoid.rightLeg.hip.rotation.x = damp(humanoid.rightLeg.hip.rotation.x, hipRTarget, 11, dt);
    humanoid.leftLeg.knee.rotation.x = damp(humanoid.leftLeg.knee.rotation.x, kneeLTarget, 11, dt);
    humanoid.rightLeg.knee.rotation.x = damp(humanoid.rightLeg.knee.rotation.x, kneeRTarget, 11, dt);

    const footCompL = lerp(-humanoid.leftLeg.hip.rotation.x * 0.35 - humanoid.leftLeg.knee.rotation.x * 0.45, -0.6, squatAmt);
    const footCompR = lerp(-humanoid.rightLeg.hip.rotation.x * 0.35 - humanoid.rightLeg.knee.rotation.x * 0.45, -0.6, squatAmt);
    humanoid.leftLeg.foot.rotation.x = footCompL;
    humanoid.rightLeg.foot.rotation.x = footCompR;

    const walkBob = Math.abs(Math.cos(p)) * 0.024 * speedNorm * (1 - squatAmt);
    const idleBreath = Math.sin(elapsed * 2.1) * 0.006 * (1 - speedNorm) * (1 - squatAmt);
    const basePelvisY = humanoid.isG1 ? 0.792 : 0.855;
    const squatDrop = robot.reachBlend * (robot.reachLow ? 0.215 : 0.068) + robot.handoverBlend * (robot.handoverSeated ? 0.025 : 0.0);
    humanoid.pelvis.position.y = basePelvisY - squatDrop + walkBob + idleBreath;

    const reachTorsoPitch = robot.reachLow ? 0.52 : 0.3;
    const carryTorsoPitch = robot.carryMode === 'two_hand' ? 0.04 : 0.03;
    const handoverTorsoPitch = robot.handoverSeated ? 0.16 : 0.05;
    const targetTorsoPitch = lerp(
      lerp(lerp(speedNorm * 0.075, carryTorsoPitch, robot.carryBlend), reachTorsoPitch, robot.reachBlend),
      handoverTorsoPitch,
      robot.handoverBlend
    );
    humanoid.torso.rotation.x = damp(humanoid.torso.rotation.x, targetTorsoPitch, 8, dt);

    const isTwoHand = robot.carryMode === 'two_hand';
    const isOneHand = robot.carryMode === 'one_hand';

    if (humanoid.isG1) {
      // Official Unitree G1 whole-body articulation (gait + gaze + 1-hand mug handover + 2-hand box)
      const manipMask = Math.max(robot.reachBlend, robot.handoverBlend, isTwoHand ? robot.carryBlend : 0);
      const torsoYawTarget = (-Math.sin(p) * 0.07 * speedNorm) * (1 - manipMask) + robot.headYaw * (1 - Math.max(robot.reachBlend, robot.handoverBlend)) * 0.45;
      humanoid.torso.rotation.y = damp(humanoid.torso.rotation.y, torsoYawTarget, 8, dt);

      // Left arm: swings naturally normally & during 1-hand mug carry; clamps box symmetrically in 2-hand mode
      const lSwing = -Math.sin(p) * stride * 0.72 + 0.1;
      let targetLShX = lSwing;
      let targetLShZ = 0.16;
      let targetLElX = 1.05 - Math.max(0, -lSwing) * 0.32;
      let targetLElY = 0;
      if (isTwoHand) {
        const reachShX = robot.reachLow ? -0.5 : -0.55;
        const reachElX = robot.reachLow ? 0.65 : 0.38;
        targetLShX = lerp(lerp(lSwing, -0.3, robot.carryBlend), reachShX, robot.reachBlend);
        targetLShZ = lerp(lerp(0.16, -0.02, robot.carryBlend), -0.02, robot.reachBlend);
        targetLElX = lerp(lerp(targetLElX, -0.08, robot.carryBlend), reachElX, robot.reachBlend);
        targetLElY = lerp(lerp(0, -0.06, robot.carryBlend), -0.06, robot.reachBlend);
      }
      humanoid.leftArm.shoulder.rotation.x = damp(humanoid.leftArm.shoulder.rotation.x, targetLShX, 10, dt);
      humanoid.leftArm.shoulder.rotation.z = damp(humanoid.leftArm.shoulder.rotation.z, targetLShZ, 10, dt);
      humanoid.leftArm.elbow.rotation.x = damp(humanoid.leftArm.elbow.rotation.x, targetLElX, 10, dt);
      humanoid.leftArm.elbow.rotation.y = damp(humanoid.leftArm.elbow.rotation.y, targetLElY, 10, dt);

      // Right arm: swings naturally | yields | carries/hands mug (1-hand) | carries box (2-hand)
      const rSwing = Math.sin(p) * stride * 0.72 + 0.1;
      let targetRShX = lerp(rSwing, -0.55, robot.yieldBlend);
      let targetRShZ = lerp(-0.16, -0.12, robot.yieldBlend);
      let targetRElX = lerp(1.05 - Math.max(0, -rSwing) * 0.32, 0.15, robot.yieldBlend);
      let targetRElY = 0;

      if (isTwoHand) {
        const reachShX = robot.reachLow ? -0.5 : -0.55;
        const reachElX = robot.reachLow ? 0.65 : 0.38;
        targetRShX = lerp(lerp(targetRShX, -0.3, robot.carryBlend), reachShX, robot.reachBlend);
        targetRShZ = lerp(lerp(targetRShZ, 0.02, robot.carryBlend), 0.02, robot.reachBlend);
        targetRElX = lerp(lerp(targetRElX, -0.08, robot.carryBlend), reachElX, robot.reachBlend);
        targetRElY = lerp(lerp(targetRElY, 0.06, robot.carryBlend), 0.06, robot.reachBlend);
      } else if (isOneHand || robot.handoverBlend > 0.001) {
        const reachShX = robot.reachLow ? -0.52 : -0.58;
        const reachElX = robot.reachLow ? 0.72 : 0.44;
        const hoShX = robot.handoverSeated ? -0.58 : -0.78;
        const hoElX = robot.handoverSeated ? 0.34 : 0.2;
        targetRShX = lerp(lerp(lerp(targetRShX, -0.22, robot.carryBlend), reachShX, robot.reachBlend), hoShX, robot.handoverBlend);
        targetRShZ = lerp(lerp(lerp(targetRShZ, -0.08, robot.carryBlend), -0.03, robot.reachBlend), 0.08, robot.handoverBlend);
        targetRElX = lerp(lerp(lerp(targetRElX, 0.08, robot.carryBlend), reachElX, robot.reachBlend), hoElX, robot.handoverBlend);
        targetRElY = lerp(lerp(lerp(targetRElY, 0.08, robot.carryBlend), 0.1, robot.reachBlend), 0.44, robot.handoverBlend);
      }

      humanoid.rightArm.shoulder.rotation.x = damp(humanoid.rightArm.shoulder.rotation.x, targetRShX, 10, dt);
      humanoid.rightArm.shoulder.rotation.z = damp(humanoid.rightArm.shoulder.rotation.z, targetRShZ, 10, dt);
      humanoid.rightArm.elbow.rotation.x = damp(humanoid.rightArm.elbow.rotation.x, targetRElX, 10, dt);
      humanoid.rightArm.elbow.rotation.y = damp(humanoid.rightArm.elbow.rotation.y, targetRElY, 10, dt);

      humanoid.headPivot.rotation.y = robot.headYaw * (1 - Math.max(robot.reachBlend, robot.handoverBlend) * 0.85) * 0.55;
      humanoid.headPivot.rotation.x = robot.headPitch;
      humanoid.headPivot.rotation.z = damp(humanoid.headPivot.rotation.z, 0, 6, dt);
    } else {
      humanoid.torso.rotation.y = damp(humanoid.torso.rotation.y, -Math.sin(p) * 0.07 * speedNorm, 10, dt);

      const lSwing = -Math.sin(p) * stride * 0.76;
      const lCarryX = isTwoHand ? lerp(lerp(lSwing, -0.68, robot.carryBlend), -1.15, robot.reachBlend) : lSwing;
      const lCarryEl = isTwoHand ? lerp(lerp(-0.2, -0.95, robot.carryBlend), -0.4, robot.reachBlend) : -0.2 - Math.max(0, -lSwing) * 0.42;
      humanoid.leftArm.shoulder.rotation.x = damp(humanoid.leftArm.shoulder.rotation.x, lCarryX, 10, dt);
      humanoid.leftArm.elbow.rotation.x = damp(humanoid.leftArm.elbow.rotation.x, lCarryEl, 10, dt);

      const rSwing = Math.sin(p) * stride * 0.76;
      let targetShoulderX = lerp(rSwing, -0.76, robot.yieldBlend);
      let targetShoulderZ = lerp(0, 0.14, robot.yieldBlend);
      let targetElbowX = lerp(-0.2 - Math.max(0, -rSwing) * 0.42, -0.56, robot.yieldBlend);
      const targetElbowZ = 0;
      if (isTwoHand || isOneHand || robot.handoverBlend > 0.001) {
        const hoShX = robot.handoverSeated ? -1.18 : -1.32;
        targetShoulderX = lerp(lerp(lerp(targetShoulderX, -0.68, robot.carryBlend), -1.15, robot.reachBlend), hoShX, robot.handoverBlend);
        targetShoulderZ = lerp(targetShoulderZ, 0.2, robot.handoverBlend);
        targetElbowX = lerp(lerp(lerp(targetElbowX, -0.95, robot.carryBlend), -0.4, robot.reachBlend), -0.25, robot.handoverBlend);
      }

      humanoid.rightArm.shoulder.rotation.x = damp(humanoid.rightArm.shoulder.rotation.x, targetShoulderX, 9, dt);
      humanoid.rightArm.shoulder.rotation.z = damp(humanoid.rightArm.shoulder.rotation.z, targetShoulderZ, 9, dt);
      humanoid.rightArm.elbow.rotation.x = damp(humanoid.rightArm.elbow.rotation.x, targetElbowX, 9, dt);
      humanoid.rightArm.elbow.rotation.z = damp(humanoid.rightArm.elbow.rotation.z, targetElbowZ, 9, dt);

      humanoid.headPivot.rotation.y = robot.headYaw;
      humanoid.headPivot.rotation.x = robot.headPitch;
      humanoid.headPivot.rotation.z = damp(humanoid.headPivot.rotation.z, 0, 6, dt);
      humanoid.lidarSpinner.rotation.y += dt * 4.4;
    }

    robot.scanRadius = (robot.scanRadius + dt * 2.0) % 5.4;
    cloudUniforms.uRobot.value.set(robot.x, 0, robot.z);
    cloudUniforms.uScan.value = robot.scanRadius;
    humanoid.fovMesh.rotation.y = robot.headYaw * 0.65;

    let stateHex = 0x2b7bb9;
    let eyeHex = 0x38bdf8;
    if (robot.state === 'HANDOVER') {
      stateHex = 0x10b981;
      eyeHex = 0x34d399;
    } else if (robot.state === 'YIELDING') {
      stateHex = 0xd97706;
      eyeHex = 0xfbbf24;
    } else if (robot.state === 'MANIP' || robot.carryBlend > 0.2) {
      stateHex = 0x3b82f6;
      eyeHex = 0x60a5fa;
    }
    humanoid.socialRing.material.color.setHex(stateHex);
    if (humanoid.isG1) {
      humanoid.faceGlowMat.color.setHex(eyeHex);
    } else {
      humanoid.chestGlowMat.color.setHex(stateHex);
      humanoid.eyeGlowMat.color.setHex(eyeHex);
      humanoid.eyeL.scale.set(1, 1, 1);
      humanoid.eyeR.scale.set(1, 1, 1);
    }
  }

  const tmpLeftPalm = new THREE.Vector3();
  const tmpRightPalm = new THREE.Vector3();
  const tmpHumanHand = new THREE.Vector3();

  function updateManipulatedItems(dt) {
    if (humanoid.root.updateMatrixWorld) {
      humanoid.root.updateMatrixWorld(true);
    }
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.held && humanoid.rightPalmGrip) {
        it.gripBlend = damp(it.gripBlend, 1.0, 14.0, dt);
        let tx = it.x;
        let ty = it.y;
        let tz = it.z;
        if (it.mode === 'two_hand' && humanoid.leftPalmGrip && humanoid.leftPalmGrip.getWorldPosition) {
          humanoid.leftPalmGrip.getWorldPosition(tmpLeftPalm);
          humanoid.rightPalmGrip.getWorldPosition(tmpRightPalm);
          tx = 0.5 * (tmpLeftPalm.x + tmpRightPalm.x);
          ty = 0.5 * (tmpLeftPalm.y + tmpRightPalm.y);
          tz = 0.5 * (tmpLeftPalm.z + tmpRightPalm.z);
        } else if (humanoid.rightPalmGrip.getWorldPosition) {
          humanoid.rightPalmGrip.getWorldPosition(tmpRightPalm);
          tx = tmpRightPalm.x;
          ty = tmpRightPalm.y - 0.01;
          tz = tmpRightPalm.z;
        }
        it.x = lerp(it.x, tx, it.gripBlend);
        it.y = lerp(it.y, ty, it.gripBlend);
        it.z = lerp(it.z, tz, it.gripBlend);
        it.root.position.set(it.x, it.y, it.z);

        const bodyYaw = robot.yaw + (humanoid.torso ? humanoid.torso.rotation.y : 0);
        it.yaw = dampAngle(it.yaw, bodyYaw, 12.0, dt);
        it.root.rotation.y = it.yaw;
        // Box gently follows torso pitch while coffee mug stays strictly upright so it never spills!
        it.root.rotation.x = it.mode === 'two_hand' && humanoid.torso ? humanoid.torso.rotation.x * 0.35 : 0;
        it.root.rotation.z = 0;
      } else if (it.ownerHumanId !== null) {
        const owner = humans.find((h) => h.id === it.ownerHumanId);
        if (owner && owner.mesh && owner.mesh.rightHandGrip) {
          if (owner.mesh.root.updateMatrixWorld) {
            owner.mesh.root.updateMatrixWorld(true);
          }
          it.gripBlend = damp(it.gripBlend, 1.0, 14.0, dt);
          if (owner.mesh.rightHandGrip.getWorldPosition) {
            owner.mesh.rightHandGrip.getWorldPosition(tmpHumanHand);
            it.x = lerp(it.x, tmpHumanHand.x, it.gripBlend);
            it.y = lerp(it.y, tmpHumanHand.y + 0.01, it.gripBlend);
            it.z = lerp(it.z, tmpHumanHand.z, it.gripBlend);
          }
          it.root.position.set(it.x, it.y, it.z);
          it.yaw = dampAngle(it.yaw, owner.yaw, 12.0, dt);
          it.root.rotation.y = it.yaw;
          it.root.rotation.x = 0;
          it.root.rotation.z = 0;
        }
      } else {
        it.gripBlend = 0;
        const sp = it.spotId ? TABLE_SPOTS[it.spotId] : null;
        if (sp) {
          it.x = damp(it.x, sp.x, 12.0, dt);
          it.y = damp(it.y, sp.surfaceY + it.halfH, 12.0, dt);
          it.z = damp(it.z, sp.z, 12.0, dt);
        }
        it.root.position.set(it.x, it.y, it.z);
        it.root.rotation.y = it.yaw;
        it.root.rotation.x = damp(it.root.rotation.x, 0, 10.0, dt);
        it.root.rotation.z = damp(it.root.rotation.z, 0, 10.0, dt);
      }
    }
  }

  function updatePathVisuals(visible, localVx = 0, localVz = 0) {
    pathLine.visible = visible;
    if (!visible || !robot.globalPath || robot.globalPath.length < 2) return;

    const pts = [new THREE.Vector3(robot.x, 0.032, robot.z)];
    if (Math.hypot(localVx, localVz) > 0.1) {
      pts.push(new THREE.Vector3(robot.x + localVx * 0.52, 0.032, robot.z + localVz * 0.52));
    }
    for (let i = 1; i < robot.globalPath.length; i++) {
      const wp = robot.globalPath[i];
      if (Math.hypot(wp.x - pts[pts.length - 1].x, wp.z - pts[pts.length - 1].z) > 0.25) {
        pts.push(new THREE.Vector3(wp.x, 0.032, wp.z));
      }
    }
    if (pts.length < 2) {
      pts.push(new THREE.Vector3(robot.goalX, 0.032, robot.goalZ));
    }

    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const sampled = curve.getPoints(PATH_SAMPLES - 1);
    const posAttr = pathGeo.attributes.position;
    for (let i = 0; i < PATH_SAMPLES; i++) {
      posAttr.setXYZ(i, sampled[i].x, sampled[i].y, sampled[i].z);
    }
    posAttr.needsUpdate = true;
  }

  function updateHriArc(human, colorHex, elapsed) {
    hriArcLine.visible = true;
    hriPulseDot.visible = true;
    hriArcMat.color.setHex(colorHex);
    hriPulseDot.material.color.setHex(colorHex);

    const sx = robot.x;
    const sy = humanoid.isG1 ? 1.24 : 1.46;
    const sz = robot.z;
    const ex = human.x;
    const ey = human.seated ? 1.18 : 1.54;
    const ez = human.z;
    const dist = Math.hypot(ex - sx, ez - sz);
    const archH = clamp(0.32 + dist * 0.14, 0.36, 0.85);

    const posAttr = hriArcGeo.attributes.position;
    for (let i = 0; i < ARC_PTS; i++) {
      const t = i / (ARC_PTS - 1);
      posAttr.setXYZ(
        i,
        lerp(sx, ex, t),
        lerp(sy, ey, t) + Math.sin(t * Math.PI) * archH,
        lerp(sz, ez, t)
      );
    }
    posAttr.needsUpdate = true;

    const pulseT = 0.5 - 0.5 * Math.cos(elapsed * 3.4);
    hriPulseDot.position.set(
      lerp(sx, ex, pulseT),
      lerp(sy, ey, pulseT) + Math.sin(pulseT * Math.PI) * archH,
      lerp(sz, ez, pulseT)
    );
  }

  function hideHriArc() {
    hriArcLine.visible = false;
    hriPulseDot.visible = false;
  }

  // ==========================================================================
  // Camera & Cutaway Wall Visibility
  // ==========================================================================

  function updateCamera(dt, elapsed) {
    const idleSway = !pointer.down ? Math.sin(elapsed * 0.22) * 0.045 : 0;
    camState.az = damp(camState.az, camState.targetAz + idleSway, 5.0, dt);
    camState.el = damp(camState.el, camState.targetEl, 5.0, dt);
    camState.dist = damp(camState.dist, camState.targetDist, 5.0, dt);

    const rHoriz = Math.cos(camState.el) * camState.dist;
    const cx = -0.1 + Math.sin(camState.az) * rHoriz;
    const cy = 0.68 + Math.sin(camState.el) * camState.dist;
    const cz = -0.1 + Math.cos(camState.az) * rHoriz;

    camera.position.set(cx, cy, cz);
    camera.lookAt(-0.1, 0.68, -0.1);

    backWallGroup.visible = cz > -ROOM.halfZ + 0.2;
    leftWallGroup.visible = cx > -ROOM.halfX + 0.2;
  }

  // ==========================================================================
  // Aspect-Responsive Resize, Visibility Observer & Animation Loop
  // ==========================================================================

  let simElapsed = 0;

  function resize() {
    const w = stageEl.clientWidth || 285;
    const h = stageEl.clientHeight || 205;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    const idealDist = clamp(16.2 / Math.max(camera.aspect, 0.95), 11.4, 15.2);
    camState.targetDist = idealDist;
    if (simElapsed === 0) camState.dist = idealDist;

    cloudUniforms.uSize.value = clamp(h * 0.08 * Math.min(window.devicePixelRatio || 1, 2), 14, 28);
  }

  resize();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(resize);
    ro.observe(stageEl);
  } else {
    window.addEventListener('resize', resize);
  }

  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        inViewport = entries[0] ? entries[0].isIntersecting : true;
      },
      { threshold: 0.05 }
    );
    io.observe(rootEl);
  }

  // Start immediately with a live single-hand coffee mug pickup so mobile manipulation shines right away!
  startManipulationTask('mug');
  robot.autoSeqIdx = 1;

  if (fallbackEl) {
    fallbackEl.classList.add('is-hidden');
  }

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let prevTime = performance.now();

  function tick(now) {
    requestAnimationFrame(tick);
    const rawDt = (now - prevTime) / 1000;
    prevTime = now;
    if (!inViewport) return;

    const dt = Math.min(rawDt, 0.05);

    if (!reducedMotion) {
      simElapsed += dt;
      updateHumans(dt, simElapsed);
      updateRobot(dt, simElapsed);

      if (goalBeacon.visible) {
        const pulse = (simElapsed * 1.1) % 1;
        goalPulse.scale.setScalar(1 + pulse * 1.45);
        goalPulse.material.opacity = (1 - pulse) * 0.5;
      }
    }

    if (pointer.hoveredItemId !== null) {
      const hi = items.find((it) => it.id === pointer.hoveredItemId);
      if (hi && !hi.held && hi.spotId) {
        const sp = TABLE_SPOTS[hi.spotId];
        itemHoverRing.position.set(sp.x, sp.surfaceY + 0.008, sp.z);
        itemHoverRing.scale.setScalar(hi.id === 'box' ? 1.15 : 0.72);
        itemHoverRing.visible = true;
      } else if (hi && !hi.held && hi.ownerHumanId !== null) {
        itemHoverRing.position.set(hi.x, hi.y - hi.halfH - 0.005, hi.z);
        itemHoverRing.scale.setScalar(0.66);
        itemHoverRing.visible = true;
      } else {
        itemHoverRing.visible = false;
      }
      hoverRing.visible = false;
    } else if (pointer.hoveredHumanId !== null) {
      itemHoverRing.visible = false;
      const hh = humans.find((h) => h.id === pointer.hoveredHumanId);
      if (hh) {
        hoverRing.position.set(hh.x, 0.018, hh.z);
        hoverRing.visible = true;
      } else {
        hoverRing.visible = false;
      }
    } else {
      hoverRing.visible = false;
      itemHoverRing.visible = false;
    }

    updateCamera(dt, simElapsed);
    renderer.render(scene, camera);
  }

  updateHumans(0.016, 0);
  updateRobot(0.016, 0);
  updateCamera(0.016, 0);
  renderer.render(scene, camera);

  requestAnimationFrame(tick);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initIndoorHriDemo);
} else {
  initIndoorHriDemo();
}
