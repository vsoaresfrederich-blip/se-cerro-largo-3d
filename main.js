// Visualizador 3D fotorrealista – SE Cerro Largo 69 kV
// Three.js (módulos ES via CDN / Vite). Carrega public/models/projeto.glb (ou .obj + .mtl) exportado pelo
// botão "Enviar para Viewer" do pyRevit; sem modelo, gera uma subestação demonstrativa.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

// ---------------------------------------------------------------- utilidades
const $ = (id) => document.getElementById(id);
const status = (t) => { $('status').textContent = t || ''; };
const BASES = ['public/', ''];            // python http.server serve a raiz; o Vite serve public/ na raiz
let BASE = 'public/';
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);   // fora do PC: página publicada
// aplicativo desktop offline (Tauri v2 / WebView2): arquivos locais na própria pasta do app
const APP = !!(window.__TAURI__ || window.__TAURI_INTERNALS__) || location.hostname === 'tauri.localhost' || location.protocol === 'tauri:';
async function existe(url) {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    // o Vite devolve o index.html (200) para arquivos que não existem: descarta respostas HTML
    if (r.ok && !(r.headers.get('content-type') || '').includes('text/html')) return r;
    if (LOCAL) return null;
  } catch { if (LOCAL) return null; }
  try {   // servidor sem HEAD: pede só 1 byte
    const r = await fetch(url, { headers: { Range: 'bytes=0-0' } });
    const ok = r.ok && !(r.headers.get('content-type') || '').includes('text/html');
    try { r.body && r.body.cancel(); } catch {}
    return ok ? r : null;
  } catch { return null; }
}
// página publicada: GLB e HDR vêm como assets (/_blob/…), listados em public/assets.json
let MAPA = {};
const urlDe = (rel) => MAPA[rel] || `${BASE}${rel}`;
async function carregaMapa() {
  if (LOCAL) return;
  try { const r = await fetch('public/assets.json', { cache: 'no-store' }); if (r.ok) MAPA = await r.json(); } catch {}
}
async function acharBase() {
  for (const b of BASES) { if (await existe(b + 'models/.keep') || await existe(b + 'textures/.keep')) return b; }
  return 'public/';
}

// ---------------------------------------------------------------- cena
const app = $('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let PR_MAX = 1.5;   // limite de resolução (desempenho)
renderer.setPixelRatio(Math.min(window.devicePixelRatio, PR_MAX));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;              // ACES filmic, exposição 1,1 (Etapa 3)
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const css2d = new CSS2DRenderer();
css2d.setSize(innerWidth, innerHeight);
css2d.domElement.style.position = 'fixed';
css2d.domElement.style.inset = '0';
css2d.domElement.style.pointerEvents = 'none';
app.appendChild(css2d.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xd9c3a6, 0.0016);   // névoa atmosférica na cor do horizonte
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.05, 5000);
camera.position.set(60, 40, 60);

const hemi = new THREE.HemisphereLight(0x4a78a8, 0x3d352e, 0.9);     // preenchimento celeste azulado
scene.add(hemi);
// sol baixo de fim de tarde (~15° de elevação, vindo de oeste-sudoeste): sombras longas
const SOL_DIR = new THREE.Vector3(-Math.cos(THREE.MathUtils.degToRad(15)) * 0.94, Math.sin(THREE.MathUtils.degToRad(15)), -Math.cos(THREE.MathUtils.degToRad(15)) * 0.34).normalize();
const sol = new THREE.DirectionalLight(0xffcf96, 3.2);
sol.position.copy(SOL_DIR).multiplyScalar(150);
sol.castShadow = true;
sol.shadow.mapSize.set(2048, 2048);
sol.shadow.bias = -0.0004;
sol.shadow.normalBias = 0.02;
scene.add(sol, sol.target);

// céu (Etapa 3): cúpula de fim de tarde; o HDRI/sky.jpg não é mais carregado
// céu de fim de tarde (cúpula própria: gradiente atmosférico + brilho do sol; sem valores inválidos para o bloom)
const sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { sol: { value: SOL_DIR.clone() }, zenite: { value: new THREE.Color(0x2f5f9a) }, meio: { value: new THREE.Color(0x8fb0cf) },
    horizonteSol: { value: new THREE.Color(0xffc489) }, horizonteOposto: { value: new THREE.Color(0xc9c3c4) }, chao: { value: new THREE.Color(0x77735f) },
    nuvens: { value: 0.3 }, tempoC: { value: 0 } },
  vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
  fragmentShader: `uniform vec3 sol, zenite, meio, horizonteSol, horizonteOposto, chao; uniform float nuvens, tempoC; varying vec3 vDir;
  float hashC(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float ruidoC(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hashC(i), hashC(i + vec2(1.0, 0.0)), f.x), mix(hashC(i + vec2(0.0, 1.0)), hashC(i + vec2(1.0, 1.0)), f.x), f.y); }
  float fbmC(vec2 p){ float s = 0.0, a = 0.5; for (int k = 0; k < 5; k++) { s += a * ruidoC(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return s; }
  void main(){
    vec3 d = normalize(vDir); float h = d.y, cs = max(dot(d, normalize(sol)), 0.0);
    vec3 hor = mix(horizonteOposto, horizonteSol, pow(cs, 2.0));
    vec3 c = h > 0.0 ? mix(hor, mix(meio, zenite, smoothstep(0.15, 0.9, h)), smoothstep(0.0, 0.35, h)) : mix(hor, chao, smoothstep(0.0, 0.08, -h));
    float cob = 0.0;
    if (h > 0.0 && nuvens > 0.01) {                                                     // nuvens: camada plana projetada no céu
      vec2 q = d.xz / (h + 0.08) * 1.6 + vec2(tempoC * 0.010, tempoC * 0.004);
      float n = fbmC(q) * 0.85 + fbmC(q * 3.1 + 4.0) * 0.15;
      cob = smoothstep(1.02 - nuvens, 1.02 - nuvens + 0.28, n) * smoothstep(0.0, 0.10, h) * 0.92;
      vec3 base = mix(vec3(0.66, 0.69, 0.75), vec3(0.94, 0.94, 0.95), smoothstep(0.35, 0.95, n));
      vec3 lit = mix(base, vec3(1.0, 0.86, 0.68), pow(cs, 6.0) * 0.6 * (1.0 - smoothstep(0.25, 0.6, sol.y)));
      c = mix(c, lit * (0.8 + 0.35 * max(sol.y, 0.15)), cob);
    }
    c += vec3(1.0, 0.78, 0.5) * (pow(cs, 40.0) * 0.6 + pow(cs, 600.0) * 1.6) * (1.0 - cob * 0.85);   // halo e disco solar
    gl_FragColor = vec4(min(c, vec3(3.0)), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }` }));
sky.frustumCulled = false;
scene.add(sky);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(sky).texture;            // reflexos do horizonte no aço, alumínio e buchas
scene.environmentIntensity = 0.85;
// iluminação de ambiente por foto de céu real (HDRI quarry_01 – Poly Haven, CC0); a cúpula continua sendo o céu visível
function carregaAmbienteHDRI() {
  new RGBELoader().setDataType(THREE.FloatType).load(`${BASE}textures/ceu_quarry_1k.hdr`, (hdr) => {
    // o disco do sol da foto (até ~170.000) duplicaria o sol da cena e "estouraria" metais e porcelanas: limita a 24
    const d = hdr.image.data; for (let i = 0; i < d.length; i++) if (d[i] > 24) d[i] = 24;
    hdr.needsUpdate = true;
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const env = pmrem.fromEquirectangular(hdr).texture; hdr.dispose();
    scene.environment = env; scene.environmentIntensity = 0.55;
    scene.environmentRotation.y = THREE.MathUtils.degToRad(196);   // gira o HDRI p/ o sol da foto coincidir com o sol da cena (OSO, 15°)
    if (salvoDia) salvoDia.env = 0.55;
    marcaSombra();
  }, undefined, () => console.warn('HDRI de ambiente indisponível – mantido o céu procedural'));
}

// pós-processamento: bloom seletivo (só pontos de alta emissividade) + saída ACES
// alvo de renderização com MSAA (antisserrilhado real também no pós-processamento; o "antialias" do canvas só vale sem composer)
const rtMSAA = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rtMSAA);
composer.addPass(new RenderPass(scene, camera));
// oclusão ambiente (GTAO): sombreado de contato entre peças, fundações e cantos – só nos perfis Alto/Ultra
const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
gtao.enabled = false;
gtao.blendIntensity = 0.9;
gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12, distanceFallOff: 1.0, screenSpaceRadius: false });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1, rings: 2, samples: 12 });
composer.addPass(gtao);
// limita valores HDR extremos (perto das lentes à noite o buffer half-float estoura → infinito/NaN apagaria a imagem no bloom)
composer.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 r = c.rgb;
      if (!(r.r == r.r) || !(r.g == r.g) || !(r.b == r.b)) r = vec3(0.0);
      gl_FragColor = vec4(clamp(r, 0.0, 12.0), c.a); }` }));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.45, 0.3, 2.2);   // limiar 2,2: só lâmpadas, LEDs e arcos brilham (superfícies ao sol não "estouram")
composer.addPass(bloom);
composer.addPass(new OutputPass());

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
orbit.dampingFactor = 0.08;
orbit.maxPolarAngle = Math.PI * 0.495;
const walk = new PointerLockControls(camera, document.body);

// ---------------------------------------------------------------- texturas PBR procedurais (Canvas, sem arquivos externos)
// Voronoi e ruído de valor periódicos → as texturas repetem sem emenda (RepeatWrapping).
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function voronoi(N, cel, seed) {               // N px, cel células por lado → { f1, f2, id } por pixel
  const r = rng(seed), pts = new Float32Array(cel * cel * 2);
  for (let i = 0; i < cel * cel; i++) { pts[i * 2] = r(); pts[i * 2 + 1] = r(); }
  const f1 = new Float32Array(N * N), f2 = new Float32Array(N * N), id = new Int32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const gx = (x / N) * cel, gy = (y / N) * cel, cx = Math.floor(gx), cy = Math.floor(gy);
    let d1 = 9, d2 = 9, k1 = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const ix = (cx + i + cel) % cel, iy = (cy + j + cel) % cel, k = iy * cel + ix;
      const px = cx + i + pts[k * 2], py = cy + j + pts[k * 2 + 1], d = (px - gx) ** 2 + (py - gy) ** 2;
      if (d < d1) { d2 = d1; d1 = d; k1 = k; } else if (d < d2) d2 = d;
    }
    const p = y * N + x; f1[p] = Math.sqrt(d1); f2[p] = Math.sqrt(d2); id[p] = k1;
  }
  return { f1, f2, id };
}
function ruidoValor(N, per, seed) {             // ruído de valor periódico (per células), suavizado
  const r = rng(seed), g = new Float32Array(per * per); for (let i = 0; i < g.length; i++) g[i] = r();
  const out = new Float32Array(N * N), s = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const gx = (x / N) * per, gy = (y / N) * per, x0 = Math.floor(gx), y0 = Math.floor(gy), fx = s(gx - x0), fy = s(gy - y0);
    const a = g[(y0 % per) * per + (x0 % per)], b = g[(y0 % per) * per + ((x0 + 1) % per)], c = g[((y0 + 1) % per) * per + (x0 % per)], d = g[((y0 + 1) % per) * per + ((x0 + 1) % per)];
    out[y * N + x] = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }
  return out;
}
function fbm(N, seed, oitavas = [[4, 0.5], [8, 0.25], [16, 0.15], [32, 0.1]]) {
  const out = new Float32Array(N * N);
  oitavas.forEach(([p, a], i) => { const n = ruidoValor(N, p, seed + i * 77); for (let k = 0; k < out.length; k++) out[k] += n[k] * a; });
  return out;
}
function texCanvas(N, preenche, srgb) {
  const c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'), im = g.createImageData(N, N);
  preenche(im.data); g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
function texturasProcedurais() {
  const N = 512, out = {};
  // ---- brita nº 2 cinza (basalto/granito): pedras irregulares, frestas escuras, relevo acentuado
  {
    const v = voronoi(N, 36, 11), n = fbm(N, 5, [[64, 0.6], [128, 0.4]]), rr = rng(3), tons = [];
    for (let i = 0; i < 36 * 36; i++) { const b = 92 + rr() * 72, q = (rr() - 0.5) * 10; tons.push([b + q * 0.6, b, b - q * 0.4 + 4]); }
    const alt = new Float32Array(N * N);
    for (let p = 0; p < N * N; p++) { const e = v.f2[p] - v.f1[p]; alt[p] = Math.min(1, e * 3.2) ** 0.7 * (0.75 + 0.25 * n[p]); }
    out.brita = {
      map: texCanvas(N, (d) => { for (let p = 0; p < N * N; p++) { const t = tons[v.id[p]], s = 0.45 + 0.55 * alt[p] + (n[p] - 0.5) * 0.18;
        d[p * 4] = t[0] * s; d[p * 4 + 1] = t[1] * s; d[p * 4 + 2] = t[2] * s; d[p * 4 + 3] = 255; } }, true),
      bump: texCanvas(N, (d) => { for (let p = 0; p < N * N; p++) { const h = 255 * alt[p]; d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = h; d[p * 4 + 3] = 255; } }),
      rough: texCanvas(N, (d) => { for (let p = 0; p < N * N; p++) { const h = 255 * (0.82 + 0.18 * (1 - alt[p] * 0.5)); d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = h; d[p * 4 + 3] = 255; } }),
    };
  }
  // ---- concreto: poros, manchas de intempérie e junta de dilatação na borda do ladrilho
  {
    const n = fbm(N, 21), mancha = ruidoValor(N, 3, 99), rr = rng(7), poro = new Float32Array(N * N);
    for (let k = 0; k < 2600; k++) { const x = Math.floor(rr() * N), y = Math.floor(rr() * N), r = 1 + Math.floor(rr() * 2);
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) poro[((y + j + N) % N) * N + ((x + i + N) % N)] = 1; }
    const junta = (x, y) => (x < 3 || y < 3 ? 1 : 0);
    out.concreto = {
      map: texCanvas(N, (d) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const p = y * N + x;
        let b = 178 + (n[p] - 0.5) * 34 - Math.max(0, mancha[p] - 0.62) * 90 - poro[p] * 38 - junta(x, y) * 70;
        d[p * 4] = b + 4; d[p * 4 + 1] = b + 2; d[p * 4 + 2] = b - 4; d[p * 4 + 3] = 255; } }, true),
      bump: texCanvas(N, (d) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const p = y * N + x;
        const h = 200 + (n[p] - 0.5) * 40 - poro[p] * 120 - junta(x, y) * 150; d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = h; d[p * 4 + 3] = 255; } }),
      rough: texCanvas(N, (d) => { for (let p = 0; p < N * N; p++) { const h = 255 * (0.8 + 0.1 * n[p] + poro[p] * 0.08); d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = h; d[p * 4 + 3] = 255; } }),
    };
  }
  // ---- aço galvanizado: "spangles" (cristais de zinco) e rugosidade sutil
  {
    const v = voronoi(256, 14, 31), n = fbm(256, 41, [[16, 0.6], [32, 0.4]]), rr = rng(8), tom = []; for (let i = 0; i < 196; i++) tom.push(0.9 + rr() * 0.1);
    out.metal = {
      map: texCanvas(256, (d) => { for (let p = 0; p < 256 * 256; p++) { const b = 255 * tom[v.id[p]] * (0.96 + 0.04 * n[p]); d[p * 4] = b; d[p * 4 + 1] = b; d[p * 4 + 2] = b; d[p * 4 + 3] = 255; } }, true),
      rough: texCanvas(256, (d) => { for (let p = 0; p < 256 * 256; p++) { const h = 255 * (0.8 + 0.2 * n[p] * tom[v.id[p]]); d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = h; d[p * 4 + 3] = 255; } }),
    };
  }
  return out;
}

// ---------------------------------------------------------------- texturas PBR
const texLoader = new THREE.TextureLoader();
const PBR = {};   // nome -> {map, normalMap, roughnessMap}
const KITS = {
  brita:    { rep: 0.9, cor: 0x8e8f92, rough: 0.9,  metal: 0.0, bump: 0.035 },   // brita n.2 cinza (basalto/granito)
  concreto: { rep: 2.0, cor: 0xb9b6ae, rough: 0.85, metal: 0.0, bump: 0.012 },
  metal:    { rep: 1.0, cor: 0xb8bec4, rough: 0.32, metal: 0.85, bump: 0 },      // aço galvanizado
};
function carregaTex(url, srgb) {
  return new Promise((ok) => texLoader.load(url, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; ok(t);
  }, undefined, () => ok(null)));
}
async function carregaKits() {        // Etapa 3: texturas geradas no navegador (sem baixar JPG)
  const t = texturasProcedurais();
  for (const k of Object.keys(KITS)) PBR[k] = { map: t[k].map, bumpMap: t[k].bump || null, roughnessMap: t[k].rough || null };
}
async function carregaHDRI() {
  const url = LOCAL ? urlDe('textures/sky.hdr') : `${BASE}textures/sky.jpg`;   // publicado: céu em JPG
  if (!(await existe(url))) return false;
  const loader = LOCAL ? new RGBELoader() : texLoader;
  return new Promise((ok) => loader.load(url, (hdr) => {
    if (!LOCAL) hdr.colorSpace = THREE.SRGBColorSpace;
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = pmrem.fromEquirectangular(hdr).texture;
    scene.background = hdr; scene.backgroundBlurriness = 0.0; scene.backgroundIntensity = 1.0;
    scene.environmentIntensity = 0.9;
    sky.visible = false; ok(true);
  }, undefined, () => ok(false)));
}

// classificação por palavras-chave no nome do material do Revit
const REGRAS = [
  ['concreto', /tijolo|alvenaria|reboco/i],          // parede corta-fogo (tijolo rebocado) – antes da regra 'ceram' da porcelana
  ['brita',    /brita|gravel|cascalho|pedra/i],
  ['grama',    /grama|grass|gramado|vegeta/i],
  ['solo',     /solo|terreno|terra|topo|soil|ground|aterro/i],
  ['concreto', /concreto|concrete|cimento|argamassa|bloco|funda|canaleta|piso|laje|radier|cal[cç]ada/i],
  ['metal',    /a[cç]o|steel|metal|galv|ferr|perfil|cantoneira|inox|alum|cobre|copper/i],
  ['vidro',    /vidro|glass/i],
  ['porcelana',/porcelana|isolador|ceram|polim/i],
  ['pvc',      /pvc|eletroduto|flex/i],
];
function classifica(nome) { for (const [k, re] of REGRAS) if (re.test(nome || '')) return k; return null; }

// coordenadas de textura por projeção em caixa (o OBJ do Revit normalmente não traz UV)
function uvCaixa(geo, escala) {
  geo.computeVertexNormals();
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
    else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
    else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / escala; uv[i * 2 + 1] = v / escala;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function materialPBR(origem) {
  const nome = origem?.name || '';
  const tipo = classifica(nome);
  const cor = origem?.color ? origem.color.clone() : new THREE.Color(0xbbbbbb);
  const opacidade = origem?.opacity ?? 1;
  let m;
  if (tipo === 'brita' || tipo === 'concreto' || tipo === 'metal') {
    const k = KITS[tipo], t = PBR[tipo] || {};
    m = new THREE.MeshStandardMaterial({
      name: nome, color: t.map ? (tipo === 'metal' ? k.cor : 0xffffff) : k.cor, map: t.map || null,
      bumpMap: t.bumpMap || null, bumpScale: k.bump, roughnessMap: t.roughnessMap || null, roughness: k.rough, metalness: k.metal });
    if (tipo === 'metal' && !/galv|zinc/i.test(nome) && cor.getHSL({}).s > 0.25) { m.color = cor; m.map = null; }
    m.userData.escalaUV = k.rep;
  } else if (tipo === 'grama' || tipo === 'solo') {
    m = new THREE.MeshStandardMaterial({ name: nome, color: tipo === 'grama' ? 0x5d7a3a : 0x7b6a52, roughness: 1 });
  } else if (tipo === 'vidro') {
    // vidro sem 'transmission': a transmissão obrigava a redesenhar toda a cena a cada quadro (dobrava o custo da GPU)
    m = new THREE.MeshPhysicalMaterial({ name: nome, color: cor, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.32, specularIntensity: 1, clearcoat: 0.6, clearcoatRoughness: 0.05 });
  } else if (tipo === 'porcelana') {
    m = new THREE.MeshPhysicalMaterial({ name: nome, color: cor, roughness: 0.15, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.1 });   // porcelana/vidro: reflexo especular nítido do horizonte
  } else {
    m = new THREE.MeshStandardMaterial({ name: nome, color: cor, roughness: tipo === 'pvc' ? 0.55 : 0.6, metalness: 0.05 });
  }
  if (opacidade < 0.99) { m.transparent = true; m.opacity = opacidade; m.depthWrite = false; }
  m.userData.tipo = tipo;
  return m;
}

// ---------------------------------------------------------------- modelo
let modelo = null, props = {}, objetos = [], pecas = [], chao = [], fontesHum = [], centro = new THREE.Vector3(), raio = 50;
let origemCarga = '', carimbo = '';
const gltfLoader = new GLTFLoader();

async function carregaModelo() {
  $('carregando').classList.remove('oculto');
  const glb = (MAPA['models/projeto.glb'] || APP) ? new Response('') : await existe(urlDe('models/projeto.glb'));
  const obj = APP ? null : await existe(`${BASE}models/projeto.obj`);
  try {
    const pj = await fetch(`${BASE}models/projeto_props.json`, { cache: 'no-store' });
    props = pj.ok ? await pj.json() : {};
  } catch { props = {}; }
  let raiz;
  if (glb) {
    origemCarga = 'projeto.glb'; carimbo = glb.headers.get('last-modified') || '';
    raiz = (await carregaComProgresso((on, pr, er) => gltfLoader.load(LOCAL ? `${BASE}models/projeto.glb?t=${Date.now()}` : urlDe('models/projeto.glb'), on, pr, er))).scene;
  } else if (obj) {
    origemCarga = 'projeto.obj'; carimbo = obj.headers.get('last-modified') || '';
    const objL = new OBJLoader();
    if (await existe(`${BASE}models/projeto.mtl`)) {
      const mtl = await new Promise((ok) => new MTLLoader().load(`${BASE}models/projeto.mtl?t=${Date.now()}`, ok, undefined, () => ok(null)));
      if (mtl) { mtl.preload(); objL.setMaterials(mtl); }
    }
    raiz = await carregaComProgresso((on, pr, er) => objL.load(`${BASE}models/projeto.obj?t=${Date.now()}`, on, pr, er));
    raiz.rotation.x = -Math.PI / 2;   // Revit: Z para cima -> Three.js: Y para cima
  } else {
    origemCarga = 'cena demonstrativa (nenhum modelo exportado ainda)';
    raiz = cenaDemo();
  }
  montaModelo(raiz);
  $('carregando').classList.add('oculto');
  $('origem').textContent = origemCarga;
}
function carregaComProgresso(fn) {
  return new Promise((ok, erro) => fn(ok, (e) => {
    if (e.lengthComputable) { $('progresso').style.width = `${(100 * e.loaded / e.total).toFixed(0)}%`;
      $('msgCarga').textContent = `Carregando modelo… ${(e.loaded / 1048576).toFixed(1)} / ${(e.total / 1048576).toFixed(1)} MB`; }
  }, erro));
}

function montaModelo(raiz) {
  if (typeof luzesNoite !== 'undefined' && luzesNoite) { luzesNoite.parent?.remove(luzesNoite); luzesNoite = null; if (noite) { noite = false; } }
  if (modelo) { scene.remove(modelo); modelo.traverse((o) => { if (o.isMesh) { o.geometry.disposeBoundsTree?.(); o.geometry.dispose(); } }); }
  chaves = []; mesclados = new Map();
  modelo = raiz; objetos = []; pecas = []; chao = []; fontesHum = [];
  scene.add(modelo);
  modelo.updateMatrixWorld(true);
  const caixa = new THREE.Box3().setFromObject(modelo);
  // apoia o modelo no plano y = 0 e centraliza em x/z
  const c = caixa.getCenter(new THREE.Vector3());
  modelo.position.x -= c.x; modelo.position.z -= c.z; modelo.position.y -= caixa.min.y;
  modelo.updateMatrixWorld(true);
  caixa.setFromObject(modelo);
  caixa.getCenter(centro); raio = caixa.getSize(new THREE.Vector3()).length() / 2;
  const cache = new Map();
  modelo.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    o.userData.matNome = mats[0]?.name || '';
    const novos = mats.map((m) => {
      const k = (m?.name || '') + '|' + (m?.color?.getHexString?.() || '') + '|' + (m?.opacity ?? 1);
      if (!cache.has(k)) cache.set(k, materialPBR(m));
      return cache.get(k);
    });
    o.material = Array.isArray(o.material) ? novos : novos[0];
    const escala = novos.find((m) => m.userData.escalaUV)?.userData.escalaUV;
    if (escala && !o.geometry.attributes.uv) uvCaixa(o.geometry, escala);
    else if (escala) uvCaixa(o.geometry, escala);
    o.geometry.computeBoundsTree();
    // peça = nó do elemento do Revit (o GLB tem 1 nó por elemento; com vários materiais o nó vira um grupo)
    const peca = (o.userData && o.userData.id !== undefined) ? o : (o.parent && o.parent.userData && o.parent.userData.id !== undefined ? o.parent : o);
    if (!peca.userData.info) { peca.userData.info = infoDe(o, peca); pecas.push(peca); }
    o.userData.peca = peca;
    const info = peca.userData.info;
    objetos.push(o);
    const tipo = novos[0].userData.tipo;
    if (tipo === 'brita' || tipo === 'solo' || tipo === 'grama' || tipo === 'concreto') chao.push(o);
    if (/^TR-0\d$|transformador|trafo|^TSA-01$/i.test(info.nome) && !fontesHum.includes(peca)) fontesHum.push(peca);
  });
  if (!chao.length) chao = objetos;
  // sol e sombras cobrindo o modelo
  const s = sol.shadow.camera, r = Math.max(raio, 30);
  s.left = -r; s.right = r; s.top = r; s.bottom = -r; s.near = 1; s.far = r * 4; s.updateProjectionMatrix();
  sol.position.copy(centro).add(SOL_DIR.clone().multiplyScalar(r * 1.8));
  sol.target.position.copy(centro);
  orbit.target.copy(centro); orbit.maxDistance = raio * 8;
  if (!vistaInicialFeita) { vista('geral'); vistaInicialFeita = true; }
  iniciaSim();
  preparaChaves();
  preparaDisjuntores();
  criaGrama(caixa);
  preparaVento();
  mesclaEstaticos();
  preparaSimulador();
  preparaEtapa6();
  preparaDrenagem();
  preparaOperador();
  montaArvore();
  montaAudioHum();
  status(`${pecas.length} peças · ${origemCarga}`);
  ajustaSombraAoPatio();
  aplicaQualidade(qualidadeEscolhida());
  marcaSombra(); iniciaMedicaoFps();
  preparaRealismo();
  modeloPronto = true; renderMenu();
}
let vistaInicialFeita = false;

function infoDe(o, peca) {
  // GLB do botão do Revit: extras do nó (id, marca, comentarios, categoria, familia).
  // OBJ: tenta casar o nome do grupo com o projeto_props.json (Id do elemento ou Marca).
  const ex = peca.userData || {};
  const nomeBruto = peca.name || o.name || '';
  const id = ex.id !== undefined ? String(ex.id) : ((nomeBruto.match(/\[(\d+)\]/) || [])[1] || '');
  const p = ex.id !== undefined ? ex : ((id && props[id]) || props[nomeBruto] || {});
  const mats = [];
  peca.traverse((m) => { if (m.isMesh) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x?.name && mats.push(x.name)); });
  if (!mats.length) (Array.isArray(o.material) ? o.material : [o.material]).forEach((x) => x?.name && mats.push(x.name));
  return {
    nome: p.marca || nomeBruto || '(sem nome)', id, categoria: p.categoria || '', familia: p.familia || '',
    comentario: p.comentarios || '', descricao: p.descricao || '', material: [...new Set(mats)].join(', '),
  };
}

// ---------------------------------------------------------------- cena demonstrativa
function cenaDemo() {
  const g = new THREE.Group(); g.name = 'Demo';
  const mat = (n, c) => { const m = new THREE.MeshStandardMaterial({ color: c }); m.name = n; return m; };
  const caixa = (n, w, h, d, x, y, z, m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.name = n; o.position.set(x, y + h / 2, z); g.add(o); return o; };
  const cil = (n, r, h, x, y, z, m) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), m); o.name = n; o.position.set(x, y + h / 2, z); g.add(o); return o; };
  const brita = mat('Brita (gravel)', 0x9a958c), conc = mat('Concreto', 0xb9b6ae), aco = mat('Aço galvanizado', 0xb8bec4),
    porc = mat('Isolador porcelana', 0x8b5a3c), tanque = mat('Aço pintado cinza ANSI 70', 0x8d949b), solo = mat('Solo terreno', 0x7b6a52);
  caixa('Terreno', 160, 0.2, 120, 0, -0.2, 0, solo);
  caixa('Pátio de brita', 70, 0.1, 50, 0, 0, 0, brita);
  for (let i = -1; i <= 1; i++) {   // pórticos
    const x = i * 20;
    for (const z of [-15, 15]) { caixa(`Base pórtico ${i},${z}`, 1.2, 0.4, 1.2, x, 0, z, conc); caixa(`Coluna pórtico ${i},${z}`, 0.45, 12, 0.45, x, 0.4, z, aco); }
    caixa(`Viga pórtico ${i}`, 0.5, 0.6, 30.5, x, 12, 0, aco);
    for (const z of [-5, 0, 5]) { caixa(`Isolador ${i},${z}`, 0.2, 1.2, 0.2, x, 10.8, z, porc); }
  }
  for (const [n, x] of [['TR-01', -12], ['TR-03', 12]]) {   // transformadores
    caixa(`F-${n} base`, 6, 0.5, 5, x, 0, 0, conc);
    caixa(n, 4, 3.2, 3, x, 0.5, 0, tanque);
    for (let k = 0; k < 6; k++) caixa(`${n} radiador ${k}`, 0.12, 2.4, 1.2, x - 2.3, 0.8, -1.5 + k * 0.6, tanque);
    for (const z of [-1, 0, 1]) cil(`${n} bucha AT ${z}`, 0.12, 1.6, x + 0.8, 3.7, z, porc);
  }
  caixa('Casa de comando', 14, 4, 8, 0, 0, -34, conc);
  return g;
}

// ---------------------------------------------------------------- grama 3D instanciada
let grama = null;
const gramaU = { tempo: { value: 0 } };
function criaGrama(caixa) {
  if (grama) { scene.remove(grama); grama.geometry.dispose(); }
  const lam = new THREE.PlaneGeometry(0.06, 0.42, 1, 4); lam.translate(0, 0.21, 0);
  const p = lam.attributes.position;   // afina a ponta
  for (let i = 0; i < p.count; i++) { const t = p.getY(i) / 0.42; p.setX(i, p.getX(i) * (1 - t * 0.9)); }
  const mat = new THREE.MeshStandardMaterial({ color: 0x6f9a3a, roughness: 0.9, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tempo = gramaU.tempo;
    sh.vertexShader = 'uniform float tempo;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec4 wp = instanceMatrix * vec4(0.0,0.0,0.0,1.0);
      float h = position.y / 0.42;
      float v = sin(tempo*1.7 + wp.x*0.35 + wp.z*0.22)*0.5 + sin(tempo*3.1 + wp.x*1.3)*0.18;
      transformed.x += v * 0.09 * h * h; transformed.z += v * 0.05 * h * h;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      diffuseColor.rgb *= mix(0.45, 1.15, vUv.y);`);
  };
  mat.defines = { USE_UV: '' };
  const N = 40000;
  grama = new THREE.InstancedMesh(lam, mat, N);
  grama.name = 'Grama 3D';
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), pos = new THREE.Vector3(), cor = new THREE.Color();
  const ext = caixa.clone().expandByScalar(1.5), anel = 45;
  const ray = new THREE.Raycaster(); ray.firstHitOnly = true; ray.layers.enableAll();
  const sup = chao.filter((o) => ['grama', 'solo'].includes(o.material?.userData?.tipo));
  let i = 0, tent = 0, raios = 0;
  const RAIOS_MAX = 15000;   // limite de raycasts (só contra as superfícies de grama/solo)
  while (i < N && tent < N * 4) {
    tent++;
    const x = THREE.MathUtils.lerp(ext.min.x - anel, ext.max.x + anel, Math.random());
    const z = THREE.MathUtils.lerp(ext.min.z - anel, ext.max.z + anel, Math.random());
    const dentro = x > ext.min.x && x < ext.max.x && z > ext.min.z && z < ext.max.z;
    let y = 0;
    if (dentro) {   // dentro do terreno do projeto: só sobre superfícies de grama/solo
      if (!sup.length || raios >= RAIOS_MAX) continue;
      raios++;
      ray.set(new THREE.Vector3(x, ext.max.y + 5, z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObjects(sup, false)[0];
      if (!hit) continue;
      y = hit.point.y;
    } else y = caixa.min.y;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * Math.PI);
    const e = 0.6 + Math.random() * 0.9; s.set(e, e * (0.7 + Math.random() * 0.6), e);
    pos.set(x, y, z); m4.compose(pos, q, s); grama.setMatrixAt(i, m4);
    cor.setHSL(0.22 + Math.random() * 0.05, 0.45 + Math.random() * 0.2, 0.28 + Math.random() * 0.12);
    grama.setColorAt(i, cor); i++;
  }
  grama.count = i; grama.userData.nTotal = i;
  grama.receiveShadow = true;
  scene.add(grama);
  // gramado de base (plano) por baixo das lâminas, fora do pátio
  const base = new THREE.Mesh(new THREE.PlaneGeometry(ext.max.x - ext.min.x + anel * 2.2, ext.max.z - ext.min.z + anel * 2.2),
    new THREE.MeshStandardMaterial({ color: 0x4f6b2c, roughness: 1 }));
  base.rotation.x = -Math.PI / 2; base.position.set(centro.x, caixa.min.y - 0.02, centro.z); base.receiveShadow = true;
  base.name = 'Gramado base'; grama.add(base); base.position.sub(grama.position);
}

// ---------------------------------------------------------------- navegação
let modo = 'orbita', emCena = false;
let bloqueioNR10 = null;   // definido na Etapa 4 (barreira da zona de risco)
const teclas = {};
let velY = 0;
const OLHO = 1.70;
function alternaModo() {
  if (modo === 'orbita') {
    modo = 'caminhada';
    const p = pontoNoChao(camera.position.x, camera.position.z) ?? centro.y;
    if (camera.position.y > p + 30) camera.position.set(centro.x, p + OLHO, centro.z + raio * 0.6);
    baseY = null; colisores = null;
    orbit.enabled = false; try { walk.lock(); } catch { status('Clique na cena para andar'); }
  } else { modo = 'orbita'; walk.unlock(); orbit.enabled = true; orbit.target.copy(pontoFrente(20)); }
  atualizaUIModo();
}
function atualizaUIModo() {
  $('btModo').querySelector('span:last-child').textContent = modo === 'orbita' ? 'Órbita' : 'Caminhada';
  $('btModo').querySelector('.ic').textContent = modo === 'orbita' ? '🛰️' : '🚶';
  $('btModo').classList.toggle('ativo', modo === 'caminhada');
  $('mira').classList.toggle('oculto', modo !== 'caminhada');
  $('dicaCaminhada').classList.toggle('oculto', modo !== 'caminhada');
}
walk.addEventListener('unlock', () => { if (emCena) return; if (modo === 'caminhada') { modo = 'orbita'; orbit.enabled = true; orbit.target.copy(pontoFrente(20)); atualizaUIModo(); } });
addEventListener('keydown', (e) => { teclas[e.code] = true; });
addEventListener('keyup', (e) => { teclas[e.code] = false; });
const rayChao = new THREE.Raycaster(); rayChao.firstHitOnly = true; rayChao.layers.enableAll();
function pontoNoChao(x, z, deY = null) {
  rayChao.set(new THREE.Vector3(x, deY ?? 500, z), new THREE.Vector3(0, -1, 0));
  rayChao.far = deY != null ? 3 : 1000;
  const h = rayChao.intersectObjects(chao.length ? chao : objetos, false)[0];
  return h ? h.point.y : null;
}
function pontoFrente(d) { const v = new THREE.Vector3(); camera.getWorldDirection(v); return camera.position.clone().addScaledVector(v, d); }
let passoAcum = 0;
// modo pedestre: balanço de cabeça, passos na brita sincronizados com o passo e colisão com bases, cercas e estruturas
let baseY = null, faseBob = 0, ampBob = 0;
const rayCol = new THREE.Raycaster(); rayCol.layers.enableAll();
let colisores = null;
function colide(orig, dir, dist) {
  if (!colisores) colisores = objetos.filter((o) => o.isMesh);
  const d = dir.clone().normalize();
  for (const h of [0.45, 1.15]) {
    rayCol.set(new THREE.Vector3(orig.x, baseY - OLHO + h, orig.z), d); rayCol.far = dist + 0.35;
    const hit = rayCol.intersectObjects(colisores.filter((o) => o.visible && (o.userData.peca || o).visible), false)[0];
    if (hit) return true;
  }
  return bloqueioNR10?.(orig, dir, dist) || false;
}
function atualizaCaminhada(dt) {
  const correr = teclas.ShiftLeft || teclas.ShiftRight, vel = (correr ? 4.2 : 1.6) * dt;
  const p = camera.position;
  if (baseY === null) baseY = p.y;
  const antes = p.clone();
  if (teclas.KeyW) walk.moveForward(vel); if (teclas.KeyS) walk.moveForward(-vel);
  if (teclas.KeyA) walk.moveRight(-vel); if (teclas.KeyD) walk.moveRight(vel);
  const mov = p.clone().sub(antes); mov.y = 0; const d = mov.length();
  if (d > 1e-5 && colide(antes, mov, d)) {          // bateu: tenta deslizar ao longo do obstáculo
    p.x = antes.x; p.z = antes.z;
    if (Math.abs(mov.x) > 1e-5 && !colide(antes, new THREE.Vector3(mov.x, 0, 0), Math.abs(mov.x))) p.x += mov.x;
    if (Math.abs(mov.z) > 1e-5 && !colide(p, new THREE.Vector3(0, 0, mov.z), Math.abs(mov.z))) p.z += mov.z;
  }
  const andou = Math.hypot(p.x - antes.x, p.z - antes.z);
  const piso = pontoNoChao(p.x, p.z, baseY - OLHO + 0.6);           // degraus de até 0,6 m
  const alvo = (piso ?? (baseY - OLHO)) + OLHO;
  if (baseY > alvo + 0.02) { velY -= 9.8 * dt; baseY = Math.max(alvo, baseY + velY * dt); } else { velY = 0; baseY = THREE.MathUtils.lerp(baseY, alvo, 0.35); }
  // balanço da cabeça (head bobbing) e passos: 1 passo a cada meio ciclo
  const passada = correr ? 0.95 : 0.7;
  ampBob = THREE.MathUtils.lerp(ampBob, andou > 1e-4 ? (correr ? 0.055 : 0.032) : 0, 0.15);
  const f0 = Math.floor(faseBob / Math.PI);
  faseBob += (andou / passada) * Math.PI;
  if (Math.floor(faseBob / Math.PI) !== f0) tocaPasso(correr);
  p.y = baseY + ampBob * (Math.abs(Math.sin(faseBob)) - 0.5);
}

// ---------------------------------------------------------------- vistas
const vistasSalvas = JSON.parse(localStorageSeguro('vistasSE69') || '[]');
function localStorageSeguro(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } }
function vista(n) {
  if (modo === 'caminhada') alternaModo();
  const r = Math.max(raio, 20), c = centro;
  const pos = {
    geral: [c.x + r * 0.9, c.y + r * 0.65, c.z + r * 0.9], topo: [c.x, c.y + r * 2.2, c.z + 0.01],
    norte: [c.x, c.y + r * 0.25, c.z - r * 1.6], sul: [c.x, c.y + r * 0.25, c.z + r * 1.6],
    leste: [c.x + r * 1.6, c.y + r * 0.25, c.z], oeste: [c.x - r * 1.6, c.y + r * 0.25, c.z],
    patio: [c.x - r * 0.25, (pontoNoChao(c.x - r * 0.25, c.z + r * 0.2) ?? 0) + OLHO, c.z + r * 0.2],
  }[n];
  if (pos) { voa(new THREE.Vector3(...pos), n === 'patio' ? new THREE.Vector3(c.x + r * 0.2, OLHO, c.z - r * 0.1) : c.clone()); return; }
  const s = vistasSalvas.find((v) => v.nome === n);
  if (s) voa(new THREE.Vector3(...s.p), new THREE.Vector3(...s.t));
}
function voa(p, t) {
  if (menuAberto) return;
  const p0 = camera.position.clone(), t0 = orbit.target.clone(); let k = 0;
  const passo = () => { k = Math.min(1, k + 0.04); const e = k * k * (3 - 2 * k);
    camera.position.lerpVectors(p0, p, e); orbit.target.lerpVectors(t0, t, e); if (k < 1) requestAnimationFrame(passo); };
  passo();
}
function preencheVistas() {
  const sel = $('selVista');
  [...sel.querySelectorAll('option[data-salva]')].forEach((o) => o.remove());
  for (const v of vistasSalvas) { const o = document.createElement('option'); o.value = v.nome; o.textContent = '★ ' + v.nome; o.dataset.salva = 1; sel.insertBefore(o, sel.lastElementChild); }
}
$('selVista').addEventListener('change', (e) => {
  const v = e.target.value; e.target.value = '';
  if (v === 'salvar') {
    const nome = prompt('Nome da vista:', `Vista ${vistasSalvas.length + 1}`); if (!nome) return;
    vistasSalvas.push({ nome, p: camera.position.toArray(), t: orbit.target.toArray() });
    localStorageSeguro('vistasSE69', JSON.stringify(vistasSalvas)); preencheVistas();
  } else if (v) vista(v);
});

// ---------------------------------------------------------------- seleção, propriedades e medição
const ray = new THREE.Raycaster(); ray.firstHitOnly = true; ray.layers.enableAll();
const mouse = new THREE.Vector2();
let selecionado = null, corSel = null, medindo = false, pontosMed = [];
const grupoMed = new THREE.Group(); scene.add(grupoMed);
function pick(ev) {
  if (modo === 'caminhada') { ray.setFromCamera(new THREE.Vector2(0, 0), camera); }
  else { mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1); ray.setFromCamera(mouse, camera); }
  return ray.intersectObjects(objetos.filter((o) => o.visible && (o.userData.peca || o).visible), false)[0];
}
let arrastou = false, xDown = 0, yDown = 0;
renderer.domElement.addEventListener('pointerdown', (e) => { arrastou = false; xDown = e.clientX; yDown = e.clientY; });
renderer.domElement.addEventListener('pointermove', (e) => { if (Math.abs(e.clientX - xDown) + Math.abs(e.clientY - yDown) > 5) arrastou = true; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (arrastou || e.button !== 0) return;
  const h = pick(e);
  if (medindo) { if (h) adicionaPontoMedida(h.point); return; }
  seleciona(h ? h.object : null);
});
document.addEventListener('click', (e) => { if (modo === 'caminhada' && walk.isLocked) { const h = pick(e); if (medindo && h) adicionaPontoMedida(h.point); else seleciona(h ? h.object : null); } });

function seleciona(o) {
  if (selecionado) { corSel.forEach(([m, mat]) => { m.material = mat; if (m.userData.mesclado && !grupoSolto(m)) m.layers.set(1); }); selecionado = null; corSel = null; }
  document.querySelectorAll('#arvore .item.sel').forEach((x) => x.classList.remove('sel'));
  if (!o) { mostraProps(null); return; }
  const peca = o.userData.peca || o;
  selecionado = peca; corSel = [];
  peca.traverse((m) => {
    if (!m.isMesh) return;
    corSel.push([m, m.material]);
    const realce = (x) => { const c = x.clone(); c.emissive = new THREE.Color(0x2f9bff); c.emissiveIntensity = 0.55;
      c.polygonOffset = true; c.polygonOffsetFactor = -2; c.polygonOffsetUnits = -2; return c; };
    m.layers.set(0);
    m.material = Array.isArray(m.material) ? m.material.map(realce) : realce(m.material);
  });
  document.querySelector(`#arvore .item[data-uuid="${peca.uuid}"]`)?.classList.add('sel');
  mostraProps(peca);
  if (peca.userData.elem && ELEM[peca.userData.elem]) selecionaVao(ELEM[peca.userData.elem].vao);
}
function mostraProps(o) {
  const el = $('props');
  if (!o) { el.innerHTML = '<p class="vazio">Clique em uma peça do modelo.</p>'; return; }
  const i = o.userData.info || {};
  const b = new THREE.Box3().setFromObject(o), d = b.getSize(new THREE.Vector3());
  const f = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const linhas = [['Nome / Marca', i.nome], ['Id do elemento', i.id], ['Categoria', i.categoria], ['Família / tipo', i.familia],
    ['Grupo (Comentários)', i.comentario], ['Material', i.material], ['Descrição', i.descricao],
    ['Dimensões (C × L × A)', `${f(d.x)} × ${f(d.z)} × ${f(d.y)} m`],
    ['Cota base / topo', `${f(b.min.y)} / ${f(b.max.y)} m`]].filter((l) => l[1]);
  el.innerHTML = '<table>' + linhas.map(([k, v]) => `<tr><td>${k}</td><td>${String(v).replace(/</g, '&lt;')}</td></tr>`).join('') + '</table>';
  $('painelProps').classList.remove('oculto'); $('btProps').classList.add('ativo');
}
function adicionaPontoMedida(p) {
  const bola = new THREE.Mesh(new THREE.SphereGeometry(Math.max(raio, 20) * 0.003, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffc400, depthTest: false }));
  bola.position.copy(p); bola.renderOrder = 10; grupoMed.add(bola); pontosMed.push(p.clone());
  if (pontosMed.length === 2) {
    const [a, b] = pontosMed;
    const linha = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xffc400, depthTest: false }));
    linha.renderOrder = 10; grupoMed.add(linha);
    const div = document.createElement('div'); div.className = 'rotuloMedida';
    const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y), dz = Math.abs(a.z - b.z);
    div.textContent = `${a.distanceTo(b).toFixed(3)} m  (ΔH ${Math.hypot(dx, dz).toFixed(2)} · ΔV ${dy.toFixed(2)})`;
    const rot = new CSS2DObject(div); rot.position.copy(a).lerp(b, 0.5); grupoMed.add(rot);
    pontosMed = [];
  }
}
$('btMedir').addEventListener('click', () => {
  medindo = !medindo; $('btMedir').classList.toggle('ativo', medindo);
  if (!medindo) { grupoMed.children.slice().forEach((c) => { grupoMed.remove(c); if (c.element) c.element.remove(); }); pontosMed = []; }
  status(medindo ? 'Medição: clique em 2 pontos do modelo (clique em Medir de novo para limpar).' : `${pecas.length} peças · ${origemCarga}`);
});

// ---------------------------------------------------------------- árvore de camadas
function grupoDe(o) {
  const i = o.userData.info || {};
  const m = (i.nome || '').match(/^([A-Z]+)-/);
  if (i.categoria) return i.categoria + (m ? ` · ${m[1]}` : '');
  if (m) return m[1];
  return (o.material?.userData?.tipo || 'outros');
}
function montaArvore() {
  const arv = $('arvore'); arv.innerHTML = '';
  const grupos = new Map();
  for (const o of pecas) { const g = grupoDe(o); if (!grupos.has(g)) grupos.set(g, []); grupos.get(g).push(o); }
  const filtro = ($('filtroCamadas').value || '').toLowerCase();
  for (const [g, lista] of [...grupos].sort((a, b) => a[0].localeCompare(b[0]))) {
    const vis = lista.filter((o) => !filtro || (o.userData.info.nome + ' ' + o.userData.info.material + ' ' + g).toLowerCase().includes(filtro));
    if (!vis.length) continue;
    const det = document.createElement('details');
    const sum = document.createElement('summary');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = lista.some((o) => o.visible);
    cb.addEventListener('click', (e) => { e.stopPropagation(); lista.forEach((o) => (o.visible = cb.checked)); sincronizaMescla(); montaArvore(); });
    sum.append(cb, document.createTextNode(g)); const ct = document.createElement('span'); ct.className = 'cont'; ct.textContent = lista.length; sum.append(ct);
    det.append(sum);
    det.addEventListener('toggle', () => {
      if (!det.open || det.dataset.cheio) return; det.dataset.cheio = 1;
      for (const o of vis.slice(0, 600)) {
        const it = document.createElement('div'); it.className = 'item'; it.dataset.uuid = o.uuid;
        const c2 = document.createElement('input'); c2.type = 'checkbox'; c2.checked = o.visible;
        c2.addEventListener('click', (e) => { e.stopPropagation(); o.visible = c2.checked; sincronizaMescla(); });
        it.append(c2, document.createTextNode(o.userData.info.nome));
        it.addEventListener('click', () => { seleciona(o); const b = new THREE.Box3().setFromObject(o); const c = b.getCenter(new THREE.Vector3());
          const r = Math.max(b.getSize(new THREE.Vector3()).length(), 2); voa(c.clone().add(new THREE.Vector3(r, r * 0.7, r)), c); });
        det.append(it);
      }
      if (vis.length > 600) { const m = document.createElement('div'); m.className = 'item'; m.textContent = `… +${vis.length - 600} (use o filtro)`; det.append(m); }
    });
    arv.append(det);
  }
}
$('filtroCamadas').addEventListener('input', () => montaArvore());
$('mostrarTudo').addEventListener('click', () => { pecas.forEach((o) => (o.visible = true)); sincronizaMescla(); montaArvore(); });
$('ocultarTudo').addEventListener('click', () => { pecas.forEach((o) => (o.visible = false)); sincronizaMescla(); montaArvore(); });

// ---------------------------------------------------------------- áudio espacial
const listener = new THREE.AudioListener(); camera.add(listener);
let audioLigado = false, vento = null, passos = [], humSons = [];
const audioLoader = new THREE.AudioLoader();
function carregaAudio(nome) {
  return new Promise((ok) => audioLoader.load(`${BASE}sounds/${nome}`, ok, undefined, () => ok(null)));
}
function ruido(seg, cor = 'rosa') {   // buffers procedurais quando não há arquivos
  const ctx = listener.context, n = Math.floor(ctx.sampleRate * seg), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1;
    if (cor === 'rosa') { b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12; }
    else d[i] = w; }
  return b;
}
function humProcedural(seg = 4) {
  const ctx = listener.context, n = Math.floor(ctx.sampleRate * seg), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) { const t = i / ctx.sampleRate;
    d[i] = 0.5 * Math.sin(2 * Math.PI * 120 * t) + 0.25 * Math.sin(2 * Math.PI * 240 * t) + 0.12 * Math.sin(2 * Math.PI * 360 * t) + 0.05 * (Math.random() * 2 - 1); }
  return b;
}
function passoProcedural() {
  const ctx = listener.context, n = Math.floor(ctx.sampleRate * 0.22), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) { const env = Math.exp(-i / (ctx.sampleRate * 0.045)); d[i] = (Math.random() * 2 - 1) * env * (Math.random() < 0.3 ? 1 : 0.35); }
  return b;
}
let buffers = null;
async function preparaAudio() {
  if (buffers) return;
  const h = await carregaAudio(LOCAL ? 'hum.ogg' : 'hum.mp3');      // vento e passos agora são procedurais (Etapas 2 e 6)
  buffers = { hum: h || humProcedural() };
  montaAmbiente();
  montaAudioHum();
}
function montaAudioHum() {
  humSons.forEach((s) => { s.parent?.remove(s); if (s.isPlaying) s.stop(); }); humSons = [];
  if (!buffers) return;
  let fontes = fontesHum.slice(0, 6);
  if (!fontes.length && modelo) fontes = [modelo];
  for (const o of fontes) {
    const s = new THREE.PositionalAudio(listener); s.setBuffer(buffers.hum); s.setLoop(true); s.setRefDistance(3); s.setRolloffFactor(1.6); s.setMaxDistance(80); s.setVolume(0.8);
    const b = new THREE.Box3().setFromObject(o); const alvo = new THREE.Object3D(); b.getCenter(alvo.position); scene.add(alvo); alvo.add(s);
    humSons.push(s); if (audioLigado) s.play();
  }
}
const passosBrita = [];
function passoBrita() {     // pedra britada: ~70 grãos estalando em 140 ms + batida grave do calcanhar
  const ctx = listener.context, sr = ctx.sampleRate, n = Math.floor(sr * 0.22), b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
  const ru = new Float32Array(n);
  for (let k = 0; k < 70; k++) { const t0 = Math.floor(sr * (0.005 + Math.random() * 0.14 * Math.pow(Math.random(), 0.6))), a = 0.3 + Math.random();
    for (let i = 0; i < 90 && t0 + i < n; i++) ru[t0 + i] += (Math.random() * 2 - 1) * a * Math.exp(-i / 18); }
  const bp = passaFaixa(ru, sr, 2600, 0.8);
  for (let i = 0; i < n; i++) { const t = i / sr; d[i] = bp[i] * 1.6 + Math.sin(2 * Math.PI * 75 * t) * Math.exp(-t / 0.025) * 0.6; }
  let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(d[i])); for (let i = 0; i < n; i++) d[i] *= 0.9 / mx;
  return b;
}
function tocaPasso(correr = false) {
  if (!audioLigado) return;
  try {
    if (passosBrita.length < 6) passosBrita.push(passoBrita());
    const s = new THREE.Audio(listener); s.setBuffer(passosBrita[Math.floor(Math.random() * passosBrita.length)]);
    s.setVolume((correr ? 0.6 : 0.42) + Math.random() * 0.12); s.setPlaybackRate((correr ? 1.08 : 0.95) + Math.random() * 0.1); s.play();
  } catch (e) { /* sem áudio */ }
}
// sons de fundo conforme dia/noite: dia = vento; noite = só passos e zumbido dos equipamentos (coruja retirada a pedido)
function atualizaAmbiente() { atualizaAmbienteVivo(); }
$('btAudio').addEventListener('click', async () => {
  await listener.context.resume(); await preparaAudio();
  audioLigado = !audioLigado;
  if (audioLigado) { humSons.forEach((s) => s.play()); } else { humSons.forEach((s) => s.isPlaying && s.stop()); }
  atualizaAmbiente(); atualizaSomTR(true);
  $('btAudio').querySelector('.ic').textContent = audioLigado ? '🔊' : '🔇';
  $('btAudio').classList.toggle('ativo', audioLigado);
});

// ---------------------------------------------------------------- barra
$('btModo').addEventListener('click', alternaModo);
$('btCamadas').addEventListener('click', () => { $('painelCamadas').classList.toggle('oculto'); $('btCamadas').classList.toggle('ativo'); });
$('btProps').addEventListener('click', () => { $('painelProps').classList.toggle('oculto'); $('btProps').classList.toggle('ativo'); });
$('btGrama').addEventListener('click', () => { if (grama) { grama.visible = !grama.visible; $('btGrama').classList.toggle('ativo', grama.visible); } });
$('btTela').addEventListener('click', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch?.(() => status('Tela cheia bloqueada neste navegador')));
document.querySelectorAll('.fechar').forEach((b) => b.addEventListener('click', () => {
  if (!b.dataset.fecha) return;
  $(b.dataset.fecha).classList.add('oculto'); ({ painelCamadas: $('btCamadas'), painelProps: $('btProps') })[b.dataset.fecha]?.classList.remove('ativo'); }));
$('btGrama').classList.add('ativo');


// ---------------------------------------------------------------- modo noite (projetores ligados)
// Projetores do modelo (CLA-EM-017; famílias SE69_Projetor_LED_150W/250W): posição da lente e mira exportadas do Revit
// para public/models/luzes.json. Fluxo: LED 150 W ≈ 13.000 lm (12.000–13.500, catálogo do projeto); refletores
// 250 W existentes ≈ 20.000 lm (adotado). Facho 60°. Iluminância média de projeto (MC-016): MT 82,4 lx · AT 57,0 lx ·
// acessos 47,2 lx. A inclinação não está no projeto: projetores altos (casa, parede corta-fogo, pórticos) miram
// para o chão a ~3× a altura; projetores de solo miram 4 m acima do chão a 15 m.
let noite = false, luzesNoite = null, dadosLuz = null, salvoDia = null, ganho = 1.0;
const K_CD = 0.025;    // candela → unidade da cena (calibrado para o tone mapping ACES do visualizador)
async function montaLuzes() {
  if (luzesNoite || !modelo) return;
  try { const r = await fetch(urlDe('models/luzes.json'), { cache: 'no-store' }); dadosLuz = await r.json(); } catch { dadosLuz = null; }
  if (!dadosLuz) { status('luzes.json não encontrado'); return; }
  luzesNoite = new THREE.Group(); luzesNoite.name = 'Projetores (modo noite)';
  const brilho = new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 7.6, 6.6) });   // lente acesa (HDR → bloom)
  const geoLente = new THREE.SphereGeometry(0.12, 12, 8);
  const ang = Math.PI / 6;                                   // meio ângulo do facho (60°)
  const sr = 2 * Math.PI * (1 - Math.cos(ang));
  // desempenho: projetores a menos de 7 m entre si viram 1 luz (fluxo somado); lentes continuam todas acesas
  const grupos = [];
  for (const p of dadosLuz.projetores) {
    const g = grupos.find((q) => Math.hypot(q.p[0] - p.p[0], q.p[2] - p.p[2]) < 7 && Math.abs(q.p[1] - p.p[1]) < 2);
    if (g) { g.lentes.push(p); g.lm += p.lm; } else grupos.push({ ...p, lentes: [p] });
  }
  for (const p of dadosLuz.projetores) {
    const lente = new THREE.Mesh(geoLente, brilho); lente.position.set(p.p[0], p.p[1] + 0.05, -p.p[2]); luzesNoite.add(lente);
  }
  for (const p of grupos) {
    const pos = new THREE.Vector3(p.p[0], p.p[1] + 0.05, -p.p[2]);           // Revit (x,y,z) → glTF (x, z, -y)
    const dir = new THREE.Vector3(p.d[0], 0, -p.d[1]).normalize();
    const h = p.p[1];
    const alvo = h > 3 ? pos.clone().addScaledVector(dir, Math.max(8, h * 3)).setY(0)
                       : pos.clone().addScaledVector(dir, 15).setY(4);
    const L = new THREE.SpotLight(p.w >= 250 ? 0xffe7c4 : 0xfff4e6, (p.lm / sr) * K_CD, 0, ang, 0.55, 2);
    L.position.copy(pos); L.target.position.copy(alvo); L.userData.cd = (p.lm / sr) * K_CD;
    L.castShadow = false;                                     // sem sombras à noite (desempenho)
    luzesNoite.add(L, L.target);
  }
  modelo.add(luzesNoite);
  luzesNoite.visible = false;
}
function aplicaGanho() { luzesNoite?.children.forEach((o) => { if (o.isSpotLight) o.intensity = o.userData.cd * ganho; }); }
async function alternaNoite() {
  await montaLuzes(); if (!luzesNoite) return;
  criaConesLuz();
  noite = !noite;
  if (noite) {
    salvoDia = { bg: scene.background, env: scene.environmentIntensity ?? 1, sky: sky.visible, hemi: hemi.intensity, sol: sol.intensity,
                 fog: scene.fog.color.getHex(), exp: renderer.toneMappingExposure };
    scene.background = new THREE.Color(0x070b16); scene.environmentIntensity = 0.04; sky.visible = false;
    hemi.intensity = 0.035; sol.intensity = 0; sol.castShadow = false; scene.fog.color.set(0x070b16); renderer.toneMappingExposure = 1.15;
    luzesNoite.visible = true; aplicaGanho();
  } else if (salvoDia) {
    scene.background = salvoDia.bg; scene.environmentIntensity = salvoDia.env; sky.visible = salvoDia.sky; hemi.intensity = salvoDia.hemi;
    sol.intensity = salvoDia.sol; sol.castShadow = true; marcaSombra(); scene.fog.color.setHex(salvoDia.fog); renderer.toneMappingExposure = salvoDia.exp; luzesNoite.visible = false;
  }
  if (typeof atualizaAmbiente === 'function') atualizaAmbiente();
  atualizaAmbienteVivo();
  if (noite && !audioLigado) status('Modo noite: ligue o Áudio para ouvir os passos e os equipamentos');
  $('btNoite').classList.toggle('ativo', noite);
  $('btNoite').querySelector('.ic').textContent = noite ? '🌙' : '☀️';
  $('painelNoite').classList.toggle('oculto', !noite);
  if (noite) {
    const n = dadosLuz.projetores.length, n150 = dadosLuz.projetores.filter((p) => p.w < 250).length, e = dadosLuz.em;
    $('infoNoite').innerHTML = `${n} projetores ligados: ${n150} LED 150 W novos e ${n - n150} refletores 250 W existentes.<br>` +
      `Iluminância média de projeto (MC-016): MT ${String(e.MT).replace('.', ',')} lx · AT ${String(e.AT).replace('.', ',')} lx · acessos ${String(e.acessos).replace('.', ',')} lx.`;
  }
}
$('btNoite').addEventListener('click', alternaNoite);
$('ganhoNoite').addEventListener('input', (e) => { ganho = Number(e.target.value); $('ganhoTxt').textContent = `${Math.round(ganho * 100)}%`; aplicaGanho(); });


// ---------------------------------------------------------------- desempenho: mescla das peças estáticas
// O GLB tem 1 nó por elemento do Revit (~4.000 nós, ~6.000 malhas) = milhares de "draw calls" por quadro.
// Aqui as malhas de cada grupo da árvore (categoria · prefixo) com o mesmo material viram 1 malha só (camada 0).
// As originais ficam na camada 1: não são desenhadas, mas continuam servindo para clique, propriedades e medição.
// Se um grupo tiver peças ocultas e outras visíveis, ele volta a usar as originais (sincronizaMescla).
let mesclados = new Map();
function mesclaEstaticos() {
  if (!modelo) return;
  modelo.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(modelo.matrixWorld).invert();
  const lotes = new Map();
  for (const o of objetos) {
    if (!o.isMesh || o.userData.animado || Array.isArray(o.material) || !o.geometry.index) continue;
    const peca = o.userData.peca || o, g = grupoDe(peca);
    if (o.userData.semSombra === undefined) {
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      const nm = peca.userData.info?.nome || '';
      o.userData.semSombra = o.geometry.boundingSphere.radius < 0.35 || /^(J|T|CC|LUG|DT|C69|C25|B25|B69|CA0\d|ISO|SUP|EM|TAM|T90|TA|ATR|ELD|ENG|FUS)-/.test(nm);
    }
    const k = g + '|' + o.material.uuid + '|' + Object.keys(o.geometry.attributes).sort().join(',') + '|' + (o.userData.semSombra ? 's' : 'c');
    if (!lotes.has(k)) lotes.set(k, { g, mat: o.material, itens: [], semSombra: o.userData.semSombra });
    lotes.get(k).itens.push(o);
  }
  let n = 0, antes = 0;
  for (const L of lotes.values()) {
    antes += L.itens.length;
    if (L.itens.length < 2) continue;
    const geos = L.itens.map((o) => {
      const c = new THREE.BufferGeometry();
      for (const [nome, at] of Object.entries(o.geometry.attributes)) c.setAttribute(nome, at.clone());
      c.setIndex(o.geometry.index.clone());
      c.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      return c;
    });
    const mg = mergeGeometries(geos, false); geos.forEach((x) => x.dispose());
    if (!mg) continue;
    const m = new THREE.Mesh(mg, L.mat); m.castShadow = !L.semSombra; m.receiveShadow = true; m.name = 'mescla · ' + L.g;
    m.userData.mescla = true; modelo.add(m); n++;
    if (!mesclados.has(L.g)) mesclados.set(L.g, { malhas: [], itens: [], solto: false });
    const r = mesclados.get(L.g); r.malhas.push(m); r.itens.push(...L.itens);
    L.itens.forEach((o) => { o.userData.mesclado = true; o.layers.set(1); });
  }
  console.info(`mescla: ${antes} malhas -> ${n} malhas mescladas + ${antes - [...mesclados.values()].reduce((a, r) => a + r.itens.length, 0)} soltas`);
}
function grupoSolto(m) { const p = m.userData.peca || m; return !!mesclados.get(grupoDe(p))?.solto; }
function sincronizaMescla() {
  for (const r of mesclados.values()) {
    const vis = r.itens.map((o) => (o.userData.peca || o).visible && o.visible);
    const todos = vis.every(Boolean), nenhum = !vis.some(Boolean);
    r.solto = !todos && !nenhum;
    r.malhas.forEach((m) => (m.visible = todos));
    r.itens.forEach((o) => { if (!(selecionado && (o.userData.peca || o) === selecionado)) o.layers.set(r.solto ? 0 : 1); });
  }
}

// ---------------------------------------------------------------- PERFIS DE QUALIDADE (Automático / Baixo / Médio / Alto / Ultra)
// Baixo: sem pós-processamento (MSAA do canvas), sombra 2048 PCF, pouca grama, sem brisa/poeira.
// Médio: + bloom em 1/4 de resolução, MSAA 4×, sombra 4096 suave. Alto: + oclusão ambiente (GTAO). Ultra: resolução 1,5× e GTAO fino.
// Em todos: sombra do sol "parada" (só recalcula quando algo se move) e resolução dinâmica (segura o FPS sem travar).
const QUALIDADES = {
  baixo: { nome: 'Baixo', pr: 0.85, taa: false, composer: false, bloom: 0,    msaa: 0, ao: 0, sombra: 2048, suave: false, grama: 0.3,  efeitos: false },
  medio: { nome: 'Médio', pr: 1.0,  taa: true, composer: true,  bloom: 0.25, msaa: 4, ao: 0, sombra: 4096, suave: true,  grama: 0.65, efeitos: true },
  alto:  { nome: 'Alto',  pr: 1.25, taa: true, composer: true,  bloom: 0.5,  msaa: 4, ao: 12, sombra: 4096, suave: true, grama: 1,    efeitos: true },
  ultra: { nome: 'Ultra', pr: 1.5,  taa: true, composer: true,  bloom: 0.5,  msaa: 4, ao: 20, sombra: 8192, suave: true, grama: 1,    efeitos: true },
};
const ORDEM_Q = ['baixo', 'medio', 'alto', 'ultra'];
let leve = false, Q = QUALIDADES.alto, qualId = 'alto', escalaDin = 1;
const GPU = (() => {
  try { const gl = renderer.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info');
    return String(e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)); } catch { return '?'; }
})();
const GPU_CURTA = (GPU.match(/(GeForce[^,(]*|Quadro[^,(]*|RTX[^,(]*|Radeon[^,(]*|Intel\(R\)[^,(]*|Iris[^,(]*|UHD[^,(]*|Apple[^,(]*|Arc[^,(]*|SwiftShader)/i)?.[1] || GPU).replace(/\s+(Direct3D|vs_|D3D).*$/i, '').replace(/\s*\(0x[0-9a-f]+\)/i, '').trim().slice(0, 42);
const GPU_INTEL = /intel|uhd|iris|hd graphics/i.test(GPU) && !/arc/i.test(GPU);
function qualidadeAuto() {
  if (GPU_INTEL || /swiftshader|llvmpipe|basic render|mesa/i.test(GPU)) return 'baixo';
  if (/rtx|rx ?[67]\d{3}|radeon pro|arc a7|apple m[2-9]/i.test(GPU)) return 'ultra';
  if (/gtx|nvidia|geforce|quadro|radeon|rx ?\d|apple/i.test(GPU)) return 'alto';
  return 'medio';
}
function qualidadeEscolhida() { let q = 'auto'; try { q = localStorage.getItem('qualidade') || 'auto'; } catch {} return q; }
function salvaQualidade(q) { try { localStorage.setItem('qualidade', q); } catch {} }
function prAlvo() { return Math.min(window.devicePixelRatio || 1, Q.pr) * escalaDin; }
function redimensiona() {
  const pr = prAlvo();
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight); css2d.setSize(innerWidth, innerHeight);
  composer.setPixelRatio(pr); composer.setSize(innerWidth, innerHeight);
  // bloom com resolução própria (o UnrealBloomPass usa metade do que recebe)
  if (Q.bloom) bloom.setSize(Math.round(innerWidth * pr * Q.bloom * 2), Math.round(innerHeight * pr * Q.bloom * 2));
  if (poeira) poeira.material.uniforms.escala.value = innerHeight * 0.5;
}
// sombra do sol "parada": o pátio é estático, então o mapa só é refeito quando algo muda
let sombraPend = 3;
function marcaSombra(n = 2) { sombraPend = Math.max(sombraPend, n); }
function algoSeMove() {
  for (const c of chaves) if (c.t !== c.alvo || (c.terra && c.terra.t !== c.terra.alvo)) return true;
  for (const d of disjuntores) if (d.tranco > 0) return true;
  return false;
}
renderer.shadowMap.autoUpdate = false;
addEventListener('pointerup', () => marcaSombra(), true);
addEventListener('keyup', (e) => { if (!/^(Key[WASDQE]|Arrow|Shift|Space)/.test(e.code)) marcaSombra(); }, true);
function atualizaSombra() {
  if (!sol.castShadow) return;
  if (sombraPend > 0 || algoSeMove()) { renderer.shadowMap.needsUpdate = true; if (sombraPend > 0) sombraPend--; }
}
// enquadra a câmera de sombra só no pátio (sem o terreno em volta) → sombras ~3× mais nítidas
function ajustaSombraAoPatio() {
  const cx = new THREE.Box3(), b = new THREE.Box3();
  for (const o of objetos) {
    if (!o.isMesh || chao.includes(o)) continue;
    const t = o.material?.userData?.tipo; if (t === 'solo' || t === 'grama' || t === 'brita') continue;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); if (b.isEmpty()) continue;
    if (b.getSize(_vQ).length() > raio * 1.2) continue;          // descarta peças gigantes (terreno/platô)
    cx.union(b);
  }
  if (cx.isEmpty()) return;
  const sp = cx.getBoundingSphere(new THREE.Sphere()), r = Math.min(Math.max(sp.radius + 30, 25), Math.max(raio, 30));   // +30 m: mantém a sombra do platô/taludes
  const s = sol.shadow.camera; s.left = -r; s.right = r; s.top = r; s.bottom = -r; s.near = 1; s.far = r * 5; s.updateProjectionMatrix();
  sol.position.copy(sp.center).add(SOL_DIR.clone().multiplyScalar(r * 2)); sol.target.position.copy(sp.center);
  sol.target.updateMatrixWorld();
  console.info(`sombra: raio ${r.toFixed(1)} m`);
  marcaSombra();
}
const _vQ = new THREE.Vector3(), _prLer = new THREE.Vector3(0.052, -0.073, 0.065), _prIdle = new THREE.Vector3(0.02, -0.1, 0.03);
function aplicaQualidade(id) {
  const escolha = id;
  if (id === 'auto' || !QUALIDADES[id]) id = qualidadeAuto();
  qualId = id; Q = QUALIDADES[id]; leve = id === 'baixo'; escalaDin = 1;
  menuQual = escolha;
  renderer.shadowMap.type = Q.suave ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  if (sol.shadow.mapSize.x !== Q.sombra) { sol.shadow.mapSize.set(Q.sombra, Q.sombra); sol.shadow.map?.dispose(); sol.shadow.map = null; }
  sol.castShadow = !noite;
  for (const rt of [composer.renderTarget1, composer.renderTarget2]) if (rt.samples !== Q.msaa) { rt.samples = Q.msaa; rt.dispose(); }
  bloom.enabled = Q.bloom > 0;
  gtao.enabled = Q.ao > 0;
  if (Q.ao) gtao.updateGtaoMaterial({ samples: Q.ao });
  materiaisPorcelana().forEach((m) => { m.clearcoat = leve ? 0 : 1.0; });
  scene.traverse((o) => { if (o.material && !Array.isArray(o.material) && o.material.isMeshStandardMaterial) o.material.needsUpdate = true; });  // troca o tipo de sombra nos shaders
  aplicaLeveEtapa6();
  if (grama) { grama.count = Math.floor((grama.userData.nTotal || grama.count) * Q.grama); grama.visible = $('btGrama').classList.contains('ativo'); }
  redimensiona(); marcaSombra(3);
  $('btLeve').querySelector('span:last-child').textContent = Q.nome;
  $('btLeve').classList.toggle('ativo', leve);
  renderMenu?.(); atualizaHudDesemp();
}
function aplicaLeve(on) { aplicaQualidade(on ? 'baixo' : qualidadeEscolhida() === 'baixo' ? 'auto' : qualidadeEscolhida()); }
function materiaisPorcelana() { const l = new Set(); modelo?.traverse((o) => { if (o.isMesh && o.material?.isMeshPhysicalMaterial && o.material.userData.tipo === 'porcelana') l.add(o.material); }); return [...l]; }
$('btLeve').addEventListener('click', () => {
  const prox = ORDEM_Q[(ORDEM_Q.indexOf(qualId) + 1) % ORDEM_Q.length];
  salvaQualidade(prox); aplicaQualidade(prox);
  status(`Qualidade gráfica: ${Q.nome}${prox === qualidadeAuto() ? ' (recomendada para esta placa)' : ''}`);
});
// medição de FPS: resolução dinâmica + rebaixamento automático do perfil se a máquina não aguentar
let medeFps = null;
const din = { t: 0, q: 0, calmo: 0 };
function iniciaMedicaoFps() { medeFps = { t: 0, q: 0, ignora: 30 }; }
let fpsAtual = 0;
function contaFps(dt) {
  din.t += dt; din.q++;
  if (din.t >= 1) {
    fpsAtual = din.q / din.t; din.t = 0; din.q = 0;
    if (!menuAberto && !document.hidden) {
      if (fpsAtual < 48 && escalaDin > 0.6) { escalaDin = Math.max(0.6, +(escalaDin - 0.1).toFixed(2)); din.calmo = 0; redimensiona(); }
      else if (fpsAtual > 57 && escalaDin < 1 && ++din.calmo >= 3) { escalaDin = Math.min(1, +(escalaDin + 0.05).toFixed(2)); din.calmo = 0; redimensiona(); }
    }
    atualizaHudDesemp();
  }
  if (!medeFps) return;
  if (medeFps.ignora-- > 0) return;
  medeFps.t += dt; medeFps.q++;
  if (medeFps.t >= 4) {
    const fps = medeFps.q / medeFps.t; medeFps = null;
    console.info('FPS médio', fps.toFixed(1), Q.nome, GPU);
    const i = ORDEM_Q.indexOf(qualId);
    if (fps < 28 && i > 0 && qualidadeEscolhida() === 'auto') {
      aplicaQualidade(ORDEM_Q[i - 1]); menuQual = 'auto';
      status(`Qualidade reduzida automaticamente para ${Q.nome} (${fps.toFixed(0)} fps).`);
    }
  }
}
function atualizaHudDesemp() {
  const h = $('hudDesemp'); if (!h) return;
  h.textContent = `${fpsAtual ? Math.round(fpsAtual) + ' fps · ' : ''}${Q.nome}${escalaDin < 1 ? ' ' + Math.round(escalaDin * 100) + '%' : ''} · ${GPU_CURTA}`;
  h.classList.toggle('alerta', GPU_INTEL);
  h.title = GPU_INTEL ? (APP ? 'Rodando na placa Intel integrada. O aplicativo já pede a placa dedicada; se continuar assim: Painel de Controle NVIDIA → Gerenciar configurações 3D → Configurações do programa → Adicionar → msedgewebview2.exe → Processador NVIDIA de alto desempenho.' : 'Rodando na placa Intel integrada. Configurações do Windows → Sistema → Tela → Gráficos → adicione o navegador (Chrome/Edge) → Alto desempenho, e reabra o navegador.') : `Placa de vídeo em uso: ${GPU}`;
}

// ================================================================ SIMULADOR OPERATIVO (Etapa 1 do roteiro)
// Seletor de vãos AT/MT, motor de topologia (energizado / desenergizado / aterrado), intertravamentos,
// lâmina de terra automática, etiquetas 3D, tooltip dos condutores e sons procedurais (Web Audio).
// TOPOLOGIA: 69 kV confirmada pelo usuário em 08/12/2026; MT pelo unifilar de operação CLA-EL-086 (enviado em 08/12).
// Para corrigir, altere só a tabela "ELEMENTOS" e a função noDoCondutor().
const KV_AT = '69 kV', KV_MT = '23,1 kV';
const _v = new THREE.Vector3();

// ---------------------------------------------------------------- geometria: separar lâminas das chaves
function componentesTri(geo) {
  const pos = geo.attributes.position, idx = geo.index.array, nv = pos.count, pai = new Int32Array(nv);
  for (let i = 0; i < nv; i++) pai[i] = i;
  const raiz = (a) => { while (pai[a] !== a) { pai[a] = pai[pai[a]]; a = pai[a]; } return a; };
  const une = (a, b) => { a = raiz(a); b = raiz(b); if (a !== b) pai[b] = a; };
  const mapa = new Map();
  for (let i = 0; i < nv; i++) {
    const k = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
    if (mapa.has(k)) une(mapa.get(k), i); else mapa.set(k, i);
  }
  for (let t = 0; t < idx.length; t += 3) { une(idx[t], idx[t + 1]); une(idx[t], idx[t + 2]); }
  const comp = new Map();
  for (let t = 0; t < idx.length; t += 3) { const r = raiz(idx[t]); if (!comp.has(r)) comp.set(r, []); comp.get(r).push(t / 3); }
  return [...comp.values()];
}
function caixaTri(geo, tris) {
  const b = new THREE.Box3(), pos = geo.attributes.position, idx = geo.index.array;
  for (const t of tris) for (let k = 0; k < 3; k++) b.expandByPoint(_v.fromBufferAttribute(pos, idx[t * 3 + k]));
  return b;
}
function separaTri(geo, tris) {
  const sel = new Set(tris), idx = geo.index.array, nova = new THREE.BufferGeometry();
  for (const [nome, at] of Object.entries(geo.attributes)) {
    const arr = new Float32Array(tris.length * 3 * at.itemSize); let j = 0;
    for (const t of tris) for (let k = 0; k < 3; k++) { const v = idx[t * 3 + k]; for (let c = 0; c < at.itemSize; c++) arr[j++] = at.array[v * at.itemSize + c]; }
    nova.setAttribute(nome, new THREE.BufferAttribute(arr, at.itemSize));
  }
  const resto = []; for (let t = 0; t < idx.length / 3; t++) if (!sel.has(t)) resto.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
  geo.disposeBoundsTree?.(); geo.setIndex(resto); geo.computeBoundsTree();
  nova.computeBoundsTree();
  return nova;
}
const ehMat = (x, re) => re.test(x.userData.matNome || x.material?.name || '');

// Tipos de polo animado:
//  'rot'  – SC/SL 69 kV, abertura central: lâmina gira 90° na coluna do meio (2 contatos)
//  'vert' – CHT tripolares 23,1 kV, abertura vertical ~75° (invertidas abrem para baixo)
//  'faca' – CHMT (chave faca GTMS/CFSE) 23,1 kV: lâmina inclinada gira 65° na articulação de baixo
//  Lâmina de terra das SL: haste de aço vertical na ponta do polo (lado do DJ) – deita 90° quando aberta.
let chaves = [];
function preparaChaves() {
  chaves = [];
  const re = /^(S[CL]-\d+)\.F\d$|^(CHT-[A-Z0-9]+)\.[ABC]$|^(CHMT-[A-Z0-9]+-[LR])\.[ABC]$/;
  const up = new THREE.Vector3(0, 1, 0);
  for (const peca of pecas) {
    const nome = peca.userData.info?.nome || '', m = nome.match(re);
    if (!m) continue;
    const tipo = m[1] ? 'rot' : m[2] ? 'vert' : 'faca', grupo = m[1] || m[2] || m[3];
    const malhas = []; peca.traverse((x) => x.isMesh && malhas.push(x));
    const alu = malhas.find((x) => ehMat(x, /alumin/i));
    if (!alu || !alu.geometry.index) continue;
    const porc = malhas.find((x) => ehMat(x, /porcelana/i));
    let lam = null; const comps = [];
    for (const c of componentesTri(alu.geometry)) {
      const b = caixaTri(alu.geometry, c), s = b.getSize(new THREE.Vector3());
      const L = tipo === 'faca' ? s.length() : Math.max(s.x, s.z);
      comps.push({ c, b, L });
      if (!lam || L > lam.L) lam = { c, b, s, L };
    }
    if (!lam || lam.L < 0.25) continue;
    const caixaPolo = new THREE.Box3(); comps.forEach((k) => caixaPolo.union(k.b));
    const caixaLam = lam.b.clone().expandByScalar(0.015), tris = [];
    for (const k of comps) if (k === lam || caixaLam.containsBox(k.b)) tris.push(...k.c);
    const geoLam = separaTri(alu.geometry, tris);
    const cen = lam.b.getCenter(new THREE.Vector3());
    let piv, eixo, ang, contatos;
    if (tipo === 'faca') {
      const p = geoLam.attributes.position; let y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < p.count; i++) { y0 = Math.min(y0, p.getY(i)); y1 = Math.max(y1, p.getY(i)); }
      const baixo = new THREE.Vector3(), topo = new THREE.Vector3(); let nb = 0, nt = 0;
      for (let i = 0; i < p.count; i++) { _v.fromBufferAttribute(p, i);
        if (_v.y < y0 + 0.03) { baixo.add(_v); nb++; } if (_v.y > y1 - 0.03) { topo.add(_v); nt++; } }
      baixo.divideScalar(nb || 1); topo.divideScalar(nt || 1);
      const h = topo.clone().sub(baixo); h.y = 0;
      if (h.lengthSq() < 1e-4) h.set(1, 0, 0);
      h.normalize();
      piv = baixo; eixo = up.clone().cross(h).normalize(); ang = THREE.MathUtils.degToRad(65); contatos = [topo];
    } else {
      const eixoX = lam.s.x >= lam.s.z, d = new THREE.Vector3(eixoX ? 1 : 0, 0, eixoX ? 0 : 1);
      const ponta0 = cen.clone().addScaledVector(d, -lam.L / 2), ponta1 = cen.clone().addScaledVector(d, lam.L / 2);
      if (tipo === 'rot') { piv = cen; eixo = up.clone(); ang = Math.PI / 2; contatos = [ponta0, ponta1]; }
      else {
        piv = ponta0; eixo = new THREE.Vector3(-d.z, 0, d.x); ang = THREE.MathUtils.degToRad(75); contatos = [ponta1];
        let invertida = false;
        if (porc) { porc.geometry.computeBoundingBox(); invertida = porc.geometry.boundingBox.getCenter(new THREE.Vector3()).y > cen.y + 0.02; }
        const teste = d.clone().applyAxisAngle(eixo, 0.4);
        if ((teste.y > 0) === invertida) ang = -ang;
      }
    }
    const pivo = new THREE.Object3D(); pivo.position.copy(piv); alu.add(pivo);
    const lm = new THREE.Mesh(geoLam, alu.material); lm.position.copy(piv).negate(); pivo.add(lm);
    lm.castShadow = true; lm.receiveShadow = true;
    lm.userData = { peca, animado: true, matNome: alu.userData.matNome };
    objetos.push(lm);
    const ch = { grupo, nome, tipo, alu, pivo, eixo, ang, contatos, t: 0, alvo: 0, lam: lm, arcoForca: 0, arcoEm: -1, arco: 0, terra: null };
    // lâmina de terra (só nas SL): haste vertical de aço na ponta do polo
    if (grupo.startsWith('SL-')) {
      const aco = malhas.find((x) => ehMat(x, /a[cç]o/i));
      if (aco && aco.geometry.index) {
        let haste = null;
        for (const c of componentesTri(aco.geometry)) {
          const b = caixaTri(aco.geometry, c), s = b.getSize(new THREE.Vector3());
          if (s.y > 0.5 && s.x < 0.15 && s.z < 0.15 && (!haste || s.y > haste.s.y)) haste = { c, b, s };
        }
        if (haste) {
          const geoT = separaTri(aco.geometry, haste.c);
          const hc = haste.b.getCenter(new THREE.Vector3()), base = new THREE.Vector3(hc.x, haste.b.min.y, hc.z);
          const cp = caixaPolo.getCenter(new THREE.Vector3()), d = new THREE.Vector3(hc.x - cp.x, 0, hc.z - cp.z);
          if (Math.abs(d.x) >= Math.abs(d.z)) d.set(Math.sign(d.x) || 1, 0, 0); else d.set(0, 0, Math.sign(d.z) || 1);
          const pT = new THREE.Object3D(); pT.position.copy(base); aco.add(pT);
          const mT = new THREE.Mesh(geoT, aco.material); mT.position.copy(base).negate(); pT.add(mT);
          mT.castShadow = true; mT.userData = { peca, animado: true, matNome: aco.userData.matNome }; objetos.push(mT);
          ch.terra = { pivo: pT, eixo: up.clone().cross(d).normalize(), ang: Math.PI / 2, t: 1, alvo: 1 };
          pT.quaternion.setFromAxisAngle(ch.terra.eixo, ch.terra.ang);      // começa aberta (deitada)
        }
      }
    }
    chaves.push(ch);
  }
}

// ---------------------------------------------------------------- arco elétrico (visual)
const texBrilho = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(190,215,255,0.9)'); r.addColorStop(0.6, 'rgba(110,140,255,0.35)'); r.addColorStop(1, 'rgba(80,90,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c);
})();
const grupoArcos = new THREE.Group(); grupoArcos.name = 'Arcos elétricos'; scene.add(grupoArcos);
const luzesArco = [0, 1].map(() => { const l = new THREE.PointLight(0x9cb8ff, 0, 25, 2); scene.add(l); return l; });
const poolArco = [];
function pegaArco(i) {
  if (!poolArco[i]) {
    const N = 14, mk = (cor, op) => new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)),
      new THREE.LineBasicMaterial({ color: cor, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false }));
    const a = { l1: mk(new THREE.Color(6, 6.2, 7), 1), l2: mk(new THREE.Color(2.6, 3.4, 6), 0.8), sp: new THREE.Sprite(new THREE.SpriteMaterial({ map: texBrilho, color: new THREE.Color(3, 3.4, 4.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })) };
    a.l1.frustumCulled = a.l2.frustumCulled = false;
    grupoArcos.add(a.l1, a.l2, a.sp); poolArco[i] = a;
  }
  return poolArco[i];
}
function desenhaArco(a, p0, p1, forca) {
  for (const [ln, amp] of [[a.l1, 0.06], [a.l2, 0.12]]) {
    const arr = ln.geometry.attributes.position.array, N = arr.length / 3, d = p0.distanceTo(p1);
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1), bojo = Math.sin(Math.PI * t) * (0.15 + d * 0.35);
      const r = () => (i && i < N - 1 ? (Math.random() - 0.5) * amp * (1 + d) : 0);
      arr[i * 3] = p0.x + (p1.x - p0.x) * t + r();
      arr[i * 3 + 1] = p0.y + (p1.y - p0.y) * t + bojo + r();
      arr[i * 3 + 2] = p0.z + (p1.z - p0.z) * t + r();
    }
    ln.geometry.attributes.position.needsUpdate = true; ln.material.opacity = forca * (0.7 + Math.random() * 0.3); ln.visible = true;
  }
  a.sp.position.copy(p0).lerp(p1, 0.5); a.sp.position.y += 0.1;
  const e = (0.6 + p0.distanceTo(p1) * 1.5) * (0.7 + Math.random() * 0.6) * forca; a.sp.scale.set(e, e, e); a.sp.visible = true;
}

// ---------------------------------------------------------------- sons procedurais (Web Audio, sem arquivos)
function bufferDe(seg, fn) {
  const ctx = listener.context, sr = ctx.sampleRate, n = Math.floor(sr * seg), b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
  fn(d, sr);
  let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(d[i]));
  if (mx > 0) for (let i = 0; i < n; i++) d[i] *= 0.92 / mx;
  return b;
}
function passaFaixa(x, sr, f0, Q) {           // biquad passa-faixa (RBJ), em lote
  const w = 2 * Math.PI * f0 / sr, al = Math.sin(w) / (2 * Q), a0 = 1 + al;
  const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
const SONS = {};
function som(nome) {
  if (SONS[nome]) return SONS[nome];
  let b;
  if (nome === 'arco') {
    // arco: estalos de alta tensão modulados em 120 Hz, filtro passa-faixa ~1800 Hz + estouro inicial
    b = bufferDe(1.0, (d, sr) => {
      const n = d.length, ru = new Float32Array(n); let crep = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr; if (Math.random() < 0.004) crep = 1; crep *= 0.993;
        const mod = Math.pow(Math.abs(Math.sin(2 * Math.PI * 60 * t)), 3);          // 120 Hz
        ru[i] = (Math.random() * 2 - 1) * (0.35 + crep) * (0.25 + mod);
      }
      const bp = passaFaixa(ru, sr, 1800, 1.1);
      for (let i = 0; i < n; i++) {
        const t = i / sr, env = Math.exp(-t / 0.38);
        d[i] = bp[i] * env * 2.2 + (Math.random() * 2 - 1) * Math.exp(-t / 0.01) * 1.3 + Math.sin(2 * Math.PI * 120 * t) * env * 0.18;
      }
    });
  } else if (nome === 'djAbre' || nome === 'djFecha') {
    // disjuntor pesado, 3 camadas: (1) disparo da mola 18 ms; (2) "thump" 165→34 Hz saturado; (3) ressonância 310/575 Hz ~350 ms
    const k = nome === 'djFecha' ? 0.86 : 1;                  // fechamento um pouco mais grave
    b = bufferDe(0.75, (d, sr) => {
      const n = d.length, imp = new Float32Array(n); let prev = 0, fase = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr, w = Math.random() * 2 - 1;
        const c1 = t < 0.018 ? (w - prev) * (1 - t / 0.018) * 1.1 : 0; prev = w;
        const f = (34 + (165 - 34) * Math.exp(-t / 0.035)) * k; fase += 2 * Math.PI * f / sr;
        const c2 = Math.tanh(1.8 * Math.sin(fase) * Math.exp(-t / 0.13)) * 0.95;
        imp[i] = t < 0.006 ? w : 0;
        d[i] = c1 + c2;
      }
      const r1 = passaFaixa(imp, sr, 310 * k, 9), r2 = passaFaixa(imp, sr, 575 * k, 11);
      for (let i = 0; i < n; i++) { const t = i / sr, env = Math.exp(-t / 0.11); d[i] += (r1[i] * 3.2 + r2[i] * 2.4) * env; }
    });
  } else if (nome === 'molaDJ') {
    // motor de carregamento da mola do disjuntor (~8 s)
    b = bufferDe(8.0, (d, sr) => { let lp = 0; const dur = 8.0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr, w = Math.random() * 2 - 1; lp += 0.05 * (w - lp);
        const sobe = Math.min(1, t / 0.35), f = 95 + 25 * sobe, env = sobe * (t < dur - 0.6 ? 1 : Math.max(0, (dur - 0.45 - t) / 0.15));
        const cat = ((t * 14) % 1) < 0.08 ? w * 0.5 : 0;
        d[i] = env * ((((t * f) % 1) * 2 - 1) * 0.25 + Math.sin(2 * Math.PI * f * 2 * t) * 0.2 + lp * 0.8 + cat * 0.6);
        const tc = t - (dur - 0.42); if (tc > 0) d[i] += w * Math.exp(-tc / 0.01) * 0.9 + Math.sin(2 * Math.PI * 1900 * tc) * Math.exp(-tc / 0.06) * 0.4;
      } });
  } else if (nome === 'motorChave' || nome === 'motorTerra') {
    // acionamento motorizado da seccionadora: motor + engrenagens + estalo metálico no fim de curso
    const dur = nome === 'motorChave' ? 3.0 : 1.8;
    b = bufferDe(dur + 0.35, (d, sr) => { let lp = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr, w = Math.random() * 2 - 1; lp += 0.04 * (w - lp);
        const env = Math.min(1, t / 0.18) * (t < dur - 0.05 ? 1 : Math.max(0, 1 - (t - dur + 0.05) / 0.05));
        const f = 78 + 6 * Math.min(1, t / 0.4);
        const dente = 0.6 + 0.4 * Math.abs(Math.sin(Math.PI * 22 * t));
        d[i] = env * ((((t * f) % 1) * 2 - 1) * 0.22 * dente + Math.sin(2 * Math.PI * f * 4 * t) * 0.12 + lp * 0.5);
        const tc = t - dur; if (tc > 0) d[i] += w * Math.exp(-tc / 0.008) * 1.1 + (Math.sin(2 * Math.PI * 1320 * tc) + 0.6 * Math.sin(2 * Math.PI * 2650 * tc)) * Math.exp(-tc / 0.07) * 0.6;
      } });
  } else if (nome === 'bip') {
    b = bufferDe(0.42, (d, sr) => { for (let i = 0; i < d.length; i++) { const t = i / sr;
      const on = (t < 0.13) || (t > 0.21 && t < 0.34); d[i] = on ? Math.sin(2 * Math.PI * 1046 * t) * 0.8 + Math.sin(2 * Math.PI * 2092 * t) * 0.15 : 0; } });
  }
  return (SONS[nome] = b);
}
const fontesPos = new Map();
function tocaEm(nome, chave, onde, vol = 1, ref = 12) {
  try {
    listener.context.resume();
    const k = chave + '|' + nome;
    let s = fontesPos.get(k);
    if (!s) { s = new THREE.PositionalAudio(listener); s.setBuffer(som(nome)); s.setRefDistance(ref); s.setRolloffFactor(0.8);
      const o = new THREE.Object3D(); o.position.copy(onde); scene.add(o); o.add(s); fontesPos.set(k, s); }
    s.setVolume(vol);
    if (s.isPlaying) s.stop(); s.play();
  } catch (e) { console.warn('som', nome, e); }
}
function bip() {
  try { listener.context.resume(); const s = new THREE.Audio(listener); s.setBuffer(som('bip')); s.setVolume(0.5); s.play(); } catch (e) { /* sem áudio */ }
}

// ---------------------------------------------------------------- topologia
// Nós elétricos: LINHA (LT 69 kV remota) · B69 (barra 69 kV) · TR0nH/TR0nX (lados 69 / 23,1 kV dos trafos)
// BP / BT (barras principal e de transferência 23,1 kV) e trechos internos de cada vão.
// tipo: DJ = disjuntor · SC = seccionadora em série · SL = seccionadora com lâmina de terra · BY = chave de by-pass
// dj = disjuntor que precisa estar ABERTO para manobrar a chave (manobra sem carga); terra = nó aterrado pela LT.
const VAOS = [
  { id: 'LT', setor: 'AT', nome: 'Bay de LT 69 kV – S. Rosa (LT3)' },
  { id: 'AT2', setor: 'AT', nome: 'Módulo AT TR-1' },
  { id: 'AT1', setor: 'AT', nome: 'Módulo AT TR-2' },
  { id: 'MT2', setor: 'MT', nome: `Saída ${KV_MT} TR-1` },
  { id: 'MT1', setor: 'MT', nome: `Saída ${KV_MT} TR-2` },
  { id: 'TF1', setor: 'MT', nome: 'Transferência TRANSF-2 (GT2 – seção 1)' },
  { id: 'TF2', setor: 'MT', nome: 'Transferência TRANSF-1 (seção 2)' },
  { id: 'IB', setor: 'MT', nome: 'Interbarras IB_P2-P1' },
  { id: 'AL21', setor: 'MT', alim: true, nome: 'Alimentador CLA21 (AL21)' },
  { id: 'AL22', setor: 'MT', alim: true, nome: 'Alimentador CLA22 (AL22)' },
  { id: 'AL23', setor: 'MT', alim: true, nome: 'Alimentador CLA23 (AL23)' },
  { id: 'AL24', setor: 'MT', alim: true, nome: 'Alimentador CLA24 (AL24)' },
  { id: 'RL03', setor: 'MT', alim: true, nome: 'Alimentador CLA14 (RL-03)' },
  { id: 'RL04', setor: 'MT', alim: true, nome: 'Alimentador CLA13 (RL-04)' },
  { id: 'RL05', setor: 'MT', alim: true, nome: 'Alimentador CLA12 (RL-05)' },
  { id: 'RL06', setor: 'MT', alim: true, nome: 'Alimentador CLA11 (RL-06)' },
  { id: 'RL07', setor: 'MT', alim: true, nome: 'Banco de capacitores BC1 (RL-07)' },
];
const ELEMENTOS = [
  // ---- Bay de LT 69 kV (confirmado)
  ['SL-02', 'SL', 'LINHA', 'BL_A', 'LT', { dj: 'DJ-02', terra: 'BL_A', desc: 'Seccionadora de linha c/ lâmina de terra' }],
  ['DJ-02', 'DJ', 'BL_A', 'BL_B', 'LT', { desc: 'Disjuntor 69 kV Siemens 3AP1FG' }],
  ['SC-04', 'SC', 'BL_B', 'B69', 'LT', { dj: 'DJ-02', desc: 'Seccionadora de barra' }],
  ['SC-05', 'BY', 'LINHA', 'B69', 'LT', { aberta: true, desc: 'Seccionadora de by-pass' }],
  // ---- Módulo AT TR-2 (confirmado)
  ['SC-01', 'SC', 'B69', 'T1_B', 'AT1', { dj: 'DJ-01', desc: 'Seccionadora de barra' }],
  ['DJ-01', 'DJ', 'T1_B', 'T1_A', 'AT1', { desc: 'Disjuntor 69 kV Siemens 3AP1FG' }],
  ['SL-01', 'SL', 'T1_A', 'TR01H', 'AT1', { dj: 'DJ-01', terra: 'T1_A', desc: 'Seccionadora do trafo c/ lâmina de terra' }],
  ['SC-02', 'BY', 'B69', 'TR01H', 'AT1', { aberta: true, desc: 'Seccionadora de by-pass' }],
  // ---- Módulo AT TR-1 (sem DJ 69 kV no modelo: abre-se a saída 23,1 kV antes)
  ['SC-03', 'SC', 'B69', 'TR02H', 'AT2', { dj: 'DG-05', desc: 'Seccionadora do TR-1 (manobra com o trafo em vazio)' }],
  // ---- MT 23,1 kV – conforme o unifilar de operação CLA-EL-086 (barra principal P + transferência T, em 2 seções)
  //   Seção 1 (norte, barras novas do modelo): TR-2 (GTR1), AL21–AL24, TSA, transferência GT2.
  //   Seção 2 (sul, módulos do projeto antigo): TR-1 (GTR2), CLA14/13/12/11, BC1, transferência DG-04.
  //   Interbarras IB (24-3) liga P1–P2; a CHT-IB faz o papel da 29-102 (seccionamento da barra T).
  ['CHMT-GTR1-R', 'SC', 'TR01X', 'G1A', 'MT1', { dj: 'DG-02', desc: 'Seccionadora lado trafo (29-xx)' }],
  ['DG-02', 'DJ', 'G1A', 'G1B', 'MT1', { desc: 'Disjuntor geral TR-2 (52-xx, ABB)' }],
  ['CHMT-GTR1-L', 'SC', 'G1B', 'BP1', 'MT1', { dj: 'DG-02', desc: 'Seccionadora lado barra P (29-xx)' }],
  ['CHT-GTR1', 'BY', 'TR01X', 'BT1', 'MT1', { aberta: true, desc: 'By-pass p/ barra T (89-xx)' }],
  ['CHMT-GTR2-R', 'SC', 'TR02X', 'G2A', 'MT2', { dj: 'DG-05', desc: 'Seccionadora lado trafo (29-xx)' }],
  ['DG-05', 'DJ', 'G2A', 'G2B', 'MT2', { aberta: true, desc: 'Disjuntor geral TR-1 (52-xx, ABB)' }],
  ['CHMT-GTR2-L', 'SC', 'G2B', 'BP2', 'MT2', { dj: 'DG-05', desc: 'Seccionadora lado barra P (29-xx)' }],
  ['CHT-GTR2', 'BY', 'TR02X', 'BT2', 'MT2', { aberta: true, desc: 'By-pass p/ barra T (89-xx)' }],
  ['CHMT-GT2-R', 'SC', 'BP1', 'GT2A', 'TF1', { dj: 'DG-01', desc: 'Seccionadora lado barra P' }],
  ['DG-01', 'DJ', 'GT2A', 'GT2B', 'TF1', { aberta: true, desc: 'Disjuntor de transferência (24-x, ABB)' }],
  ['CHMT-GT2-L', 'SC', 'GT2B', 'BT1', 'TF1', { dj: 'DG-01', desc: 'Seccionadora lado barra T' }],
  ['DG-04', 'DJ', 'BP2', 'BT2', 'TF2', { aberta: true, desc: 'Disjuntor de transferência TRANSF (24-x, ABB) – chaves no projeto antigo' }],
  ['CHMT-IB-R', 'SC', 'BP1', 'IBA', 'IB', { dj: 'DG-03', desc: 'Seccionadora lado P1' }],
  ['DG-03', 'DJ', 'IBA', 'IBB', 'IB', { desc: 'Disjuntor interbarras IB_P2-P1 (24-3, ABB)' }],
  ['CHMT-IB-L', 'SC', 'IBB', 'BP2', 'IB', { dj: 'DG-03', desc: 'Seccionadora lado P2' }],
  ['CHT-IB', 'BY', 'BT1', 'BT2', 'IB', { aberta: true, desc: 'Seccionamento da barra T (29-102)' }],
];
for (const [al, dj] of [['AL21', 'RL-02'], ['AL22', 'RL-01'], ['AL23', 'AF-02'], ['AL24', 'AF-01']]) {
  ELEMENTOS.push([`CHMT-${al}-R`, 'SC', 'BP1', `${al}A`, al, { dj, desc: 'Seccionadora lado barra P' }]);
  ELEMENTOS.push([dj, 'DJ', `${al}A`, `${al}B`, al, { desc: `Disjuntor do alimentador CLA${al.slice(2)} (ABB)` }]);
  ELEMENTOS.push([`CHMT-${al}-L`, 'SC', `${al}B`, al, al, { dj, desc: 'Seccionadora lado saída' }]);
  ELEMENTOS.push([`CHT-${al}`, 'BY', al, 'BT1', al, { aberta: true, desc: 'By-pass p/ barra T' }]);
}
for (const [n, cla] of [['03', 'CLA14'], ['04', 'CLA13'], ['05', 'CLA12'], ['06', 'CLA11'], ['07', 'BC1']])
  ELEMENTOS.push([`RL-${n}`, 'DJ', 'BP2', `RL${n}`, `RL${n}`, { desc: `Disjuntor ${cla} (ABB) – chaves no projeto antigo` }]);
const TRAFOS = [
  { id: 'TR-2', h: 'TR01H', x: 'TR01X', re: /^TR-01\./ },        // unifilar: TR-2 = TR-01 do modelo (norte)
  { id: 'TR-1', h: 'TR02H', x: 'TR02X', re: /^TR-03\./ },        // unifilar CLA-EL-086: TR-1 = TR-03 do modelo (sul)
];
const NOMES_NOS = {
  LINHA: 'LT 69 kV – entrada da linha', BL_A: 'Bay LT – trecho SL-02 / DJ-02', BL_B: 'Bay LT – trecho DJ-02 / SC-04',
  B69: 'Barramento 69 kV de operação', T1_B: 'Módulo TR-2 – trecho SC-01 / DJ-01', T1_A: 'Módulo TR-2 – trecho DJ-01 / SL-01',
  TR01H: 'TR-2 – lado 69 kV', TR02H: 'TR-1 – lado 69 kV', TR01X: `TR-2 – lado ${KV_MT}`, TR02X: `TR-1 – lado ${KV_MT}`,
  G1A: 'GTR1 – trecho chave / DG-02', G1B: 'GTR1 – trecho DG-02 / chave',
  GT2A: 'GT2 – trecho chave / DG-01', GT2B: 'GT2 – trecho DG-01 / chave', G2A: 'GTR2 – trecho chave / DG-05', G2B: 'GTR2 – trecho DG-05 / chave',
  BP1: `Barra P1 ${KV_MT} (seção 1 – norte)`, BP2: `Barra P2 ${KV_MT} (seção 2 – sul)`,
  BT1: `Barra T1 de transferência ${KV_MT}`, BT2: `Barra T2 de transferência ${KV_MT}`,
  IBA: 'IB – trecho chave / DG-03', IBB: 'IB – trecho DG-03 / chave',
};
const ELEM = {};
let linhaRemota = true;          // a LT chega energizada pela outra ponta
function iniciaElementos() {
  for (const k of Object.keys(ELEM)) delete ELEM[k];
  for (const [id, tipo, a, b, vao, x] of ELEMENTOS) {
    ELEM[id] = { id, tipo, a, b, vao, dj: x.dj || null, terraNo: x.terra || null, desc: x.desc || '',
      fechado: !x.aberta, terra: false, mov: null, polos: [], peca: null, pos: new THREE.Vector3(), rot: null };
  }
  linhaRemota = true;
}
iniciaElementos();
function nomeNo(n) {
  if (NOMES_NOS[n]) return NOMES_NOS[n];
  let m;
  if ((m = n.match(/^(AL\d+)([AB])?$/))) return m[2] ? `${m[1]} – trecho ${m[2] === 'A' ? 'chave / DJ' : 'DJ / chave'}` : `Alimentador ${m[1]} – saída`;
  if ((m = n.match(/^RL(\d+)$/))) return `${{ '03': 'CLA14', '04': 'CLA13', '05': 'CLA12', '06': 'CLA11', '07': 'BC1' }[m[1]]} (RL-${m[1]}) – saída`;
  return n;
}
function estadoAtual() { const s = {}; for (const e of Object.values(ELEM)) s[e.id] = { f: e.fechado, t: e.terra }; return s; }
function topologia(st = estadoAtual(), linha = linhaRemota) {
  const pai = new Map(), raiz = (a) => { if (!pai.has(a)) pai.set(a, a); while (pai.get(a) !== a) { pai.set(a, pai.get(pai.get(a))); a = pai.get(a); } return a; };
  const une = (a, b) => { a = raiz(a); b = raiz(b); if (a !== b) pai.set(b, a); };
  const nos = new Set(['LINHA']);
  for (const e of Object.values(ELEM)) { nos.add(e.a); nos.add(e.b); raiz(e.a); raiz(e.b); if (st[e.id].f) une(e.a, e.b); }
  for (const t of TRAFOS) { nos.add(t.h); nos.add(t.x); raiz(t.h); raiz(t.x); }
  const energ = new Set(); if (linha) energ.add(raiz('LINHA'));
  for (let mudou = true; mudou;) { mudou = false;
    for (const t of TRAFOS) { const h = raiz(t.h), x = raiz(t.x);
      if (energ.has(h) && !energ.has(x)) { energ.add(x); mudou = true; }
      if (energ.has(x) && !energ.has(h)) { energ.add(h); mudou = true; } } }
  const terra = new Set();
  for (const e of Object.values(ELEM)) if (e.terraNo && st[e.id].t) terra.add(raiz(e.terraNo));
  const estadoNo = (n) => { const c = raiz(n); return terra.has(c) ? (energ.has(c) ? 'CURTO' : 'ATERRADO') : energ.has(c) ? 'ENERGIZADO' : 'DESENERGIZADO'; };
  let curto = false; for (const c of terra) if (energ.has(c)) curto = true;
  return { nos, estadoNo, curto, raiz, mesmo: (a, b) => raiz(a) === raiz(b) };
}
let TOPO = topologia();
const ENERG = (n) => TOPO.estadoNo(n);
function eqEnergizado(e) { const a = TOPO.estadoNo(e.a), b = TOPO.estadoNo(e.b); return a === 'ENERGIZADO' || b === 'ENERGIZADO'; }

// ---------------------------------------------------------------- intertravamentos
const MSG = {
  carga: 'INTERFERÊNCIA OPERACIONAL: Não é permitido manobrar chave seccionadora sob carga com o Disjuntor fechado.',
  bypass: 'INTERFERÊNCIA OPERACIONAL: a chave de by-pass só pode ser manobrada em paralelo (com o caminho do Disjuntor fechado), sem estabelecer nem interromper carga.',
  terra: 'PERIGO / INTERFERÊNCIA: Trecho aterrado pela Lâmina de Terra. Desaterre antes de energizar.',
  paralelo: `INTERFERÊNCIA / PARALELISMO INDEVIDO ${KV_MT}: O Barramento Rígido já está energizado por outra fonte.`,
};
function valida(id, acao) {
  const e = ELEM[id], st = estadoAtual(), st2 = JSON.parse(JSON.stringify(st));
  st2[id].f = acao === 'fechar'; if (acao === 'fechar' && e.tipo === 'SL') st2[id].t = false;
  if ((e.tipo === 'SC' || e.tipo === 'SL') && e.dj && ELEM[e.dj].fechado)
    return { ok: false, tipo: 'carga', msg: MSG.carga + ` (${e.dj} fechado)` };
  const T1 = topologia(st), T2 = topologia(st2);
  if (e.tipo === 'BY') for (const n of T1.nos) if (T1.estadoNo(n) !== T2.estadoNo(n)) return { ok: false, tipo: 'carga', msg: MSG.bypass };
  if (acao === 'fechar') {
    if (T2.curto) return { ok: false, tipo: 'terra', msg: MSG.terra };
    if (T2.mesmo('TR01X', 'TR02X') && !T1.mesmo('TR01X', 'TR02X')) return { ok: false, tipo: 'paralelo', msg: MSG.paralelo };
  }
  return { ok: true, T1, T2 };
}

// ---------------------------------------------------------------- disjuntores: peças, indicador de posição e tranco
function texIndicador(fechado, mola) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#2b2f33'; g.fillRect(0, 0, 128, 256);
  g.fillStyle = fechado ? '#d32020' : '#1e9e3a'; g.fillRect(14, 14, 100, 110);
  g.fillStyle = '#fff'; g.font = 'bold 84px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(fechado ? 'I' : 'O', 64, 72);
  g.fillStyle = mola ? '#f2c200' : '#e8e8e8'; g.fillRect(14, 140, 100, 100);
  g.fillStyle = '#111'; g.font = 'bold 22px Arial';
  g.fillText('MOLA', 64, 172); g.fillText(mola ? 'CARREG.' : 'DESCARR.', 64, 205);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let disjuntores = [];
function preparaDisjuntores() {
  disjuntores = [];
  for (const peca of pecas) {
    const nome = peca.userData.info?.nome || '';
    const e = ELEM[nome]; if (!e || e.tipo !== 'DJ') continue;
    const malhas = []; peca.traverse((x) => x.isMesh && malhas.push(x));
    malhas.forEach((m) => (m.userData.animado = true));            // fora da mescla: o equipamento "dá o tranco"
    const arm = malhas.find((x) => ehMat(x, /armario/i)), pla = malhas.find((x) => ehMat(x, /resina/i));
    let ind = null;
    if (arm && pla) {
      const ba = new THREE.Box3().setFromObject(arm), ca = ba.getCenter(new THREE.Vector3());
      const bp = new THREE.Box3().setFromObject(pla), cpl = bp.getCenter(new THREE.Vector3());
      const lado = Math.sign(cpl.x - ca.x) || 1, zc = cpl.z + (bp.max.z - bp.min.z) / 2 + 0.16;
      ind = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.22), new THREE.MeshBasicMaterial({ map: texIndicador(e.fechado, true), toneMapped: false }));
      ind.position.set((lado > 0 ? ba.max.x : ba.min.x) + lado * 0.004, ca.y + 0.12, THREE.MathUtils.clamp(zc, ba.min.z + 0.08, ba.max.z - 0.08));
      ind.rotation.y = lado > 0 ? Math.PI / 2 : -Math.PI / 2;
      modelo.worldToLocal(ind.position); modelo.add(ind);
    }
    const dj = { e, peca, base: peca.position.clone(), ind, tranco: 0, motor: 0, mola: true };
    e.dj3d = dj; disjuntores.push(dj);
  }
}
function indicadorDJ(dj) {
  if (!dj.ind) return;
  dj.ind.material.map.dispose(); dj.ind.material.map = texIndicador(dj.e.fechado, dj.mola); dj.ind.material.needsUpdate = true;
}
function animaDisjuntores(dt) {
  for (const dj of disjuntores) {
    if (dj.tranco > 0) {
      dj.tranco = Math.max(0, dj.tranco - dt);
      const a = (dj.tranco / 0.3) * 0.012, ph = dj.tranco * 110;           // micro-vibração após a atuação (~50 ms)
      dj.peca.position.set(dj.base.x + Math.sin(ph) * a, dj.base.y + Math.sin(ph * 1.3) * a * 0.4, dj.base.z + Math.cos(ph * 0.8) * a * 0.6);
    } else if (dj.motor > 0) {
      dj.motor = Math.max(0, dj.motor - dt);
      const a = dj.motor < 8.0 && dj.motor > 0.4 ? 0.0008 : 0, ph = performance.now() * 0.12;
      dj.peca.position.set(dj.base.x + Math.sin(ph) * a, dj.base.y, dj.base.z + Math.cos(ph * 1.1) * a);
    } else if (!dj.peca.position.equals(dj.base)) dj.peca.position.copy(dj.base);
  }
}

// ---------------------------------------------------------------- animação das chaves (motorizadas ~3 s) e do arco
let DUR_CHAVE = 3.0, DUR_TERRA = 1.8;
const esperas = [];
function anima(alvoFn, fim) { return new Promise((ok) => esperas.push({ alvoFn, ok, fim })); }
function animaChaves(dt) {
  let nA = 0; const ativos = [];
  for (const c of chaves) {
    if (c.t !== c.alvo) {
      const antes = c.t;
      c.t = THREE.MathUtils.clamp(c.t + (c.alvo > c.t ? 1 : -1) * dt / DUR_CHAVE, 0, 1);
      const e = c.t * c.t * (3 - 2 * c.t);
      c.pivo.quaternion.setFromAxisAngle(c.eixo, e * c.ang);
      // arco: na separação dos contatos (abertura) ou no pré-arco antes do toque (fechamento)
      if (c.arcoForca > 0 && ((antes < c.arcoEm && c.t >= c.arcoEm) || (antes > c.arcoEm && c.t <= c.arcoEm))) {
        c.arco = 0.45 + 0.35 * c.arcoForca; c.arcoForcaAtual = c.arcoForca; c.arcoForca = 0;
        if (c.somArco) { tocaEm('arco', c.grupo, c.alu.localToWorld(c.contatos[0].clone()), 0.35 + 0.65 * c.arcoForcaAtual, 12); c.somArco = false; }
      }
    }
    if (c.terra && c.terra.t !== c.terra.alvo) {
      const T = c.terra; T.t = THREE.MathUtils.clamp(T.t + (T.alvo > T.t ? 1 : -1) * dt / DUR_TERRA, 0, 1);
      const e = T.t * T.t * (3 - 2 * T.t); T.pivo.quaternion.setFromAxisAngle(T.eixo, e * T.ang);
    }
    if (c.arco > 0) {
      c.arco -= dt; const forca = Math.min(1, c.arco / 0.25) * (0.35 + 0.65 * (c.arcoForcaAtual || 1));
      for (const pt of c.contatos) {
        const fixo = c.alu.localToWorld(pt.clone()), movel = c.lam.localToWorld(pt.clone());
        const d = fixo.distanceTo(movel); if (d < 0.004) continue;
        desenhaArco(pegaArco(nA++), fixo, d > 0.9 ? fixo.clone().lerp(movel, 0.9 / d) : movel, forca);
        if (!ativos.find((q) => q.g === c.grupo)) ativos.push({ g: c.grupo, p: fixo, f: forca });
      }
    }
  }
  for (let i = nA; i < poolArco.length; i++) { poolArco[i].l1.visible = poolArco[i].l2.visible = poolArco[i].sp.visible = false; }
  luzesArco.forEach((l, i) => { const a = ativos[i]; if (a) { l.position.copy(a.p); l.intensity = (noite ? 25 : 60) * a.f * (0.5 + Math.random()); } else l.intensity = 0; });
  for (let i = esperas.length - 1; i >= 0; i--) if (esperas[i].alvoFn()) { const w = esperas.splice(i, 1)[0]; w.fim?.(); w.ok(); }
}
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

// ---------------------------------------------------------------- execução das manobras
let ocupado = false;
async function operar(id, acao) {
  const e = ELEM[id]; if (!e) return false;
  if (acao === 'alternar') acao = e.fechado ? 'abrir' : 'fechar';
  if ((acao === 'abrir') === !e.fechado) return true;               // já está na posição
  if (ocupado) { alerta('Aguarde: há uma manobra em andamento.', 'info'); return false; }
  const v = valida(id, acao);
  if (!v.ok) { alerta(v.msg, v.tipo === 'carga' ? 'aviso' : 'erro'); bip(); registraEvento(`${id} (${acao}) bloqueado: ${v.msg}`, 'BLOQUEIO'); missaoBloqueio(id, acao, v); return false; }
  ocupado = true; selecionaVao(e.vao, false);
  try {
    if (e.tipo === 'DJ') await manobraDJ(e, acao);
    else {
      if (acao === 'fechar' && e.terra) await moveTerra(e, false);
      await manobraChave(e, acao, v);
      if (e.tipo === 'SL' && acao === 'abrir') await sobeTerraAuto(e);
    }
  } finally { ocupado = false; recalcula(); }
  missaoManobra(id, acao);
  return true;
}
async function manobraDJ(e, acao) {
  e.mov = acao === 'abrir' ? 'ABRINDO' : 'FECHANDO'; atualizaUI();
  const dj = e.dj3d, onde = dj ? new THREE.Box3().setFromObject(dj.peca).getCenter(new THREE.Vector3()) : e.pos;
  tocaEm(acao === 'abrir' ? 'djAbre' : 'djFecha', e.id, onde, 1, 14);
  await espera(50);                                                   // atuação rápida (~50 ms)
  e.fechado = acao === 'fechar'; e.mov = null;
  if (dj) { dj.tranco = 0.3; dj.mola = acao === 'abrir'; indicadorDJ(dj); }
  registraEvento(`${e.id} ${acao === 'abrir' ? 'ABERTO' : 'FECHADO'}`);
  recalcula();
  if (acao === 'fechar' && dj) {                                     // motor recarrega a mola de fechamento
    setTimeout(() => { tocaEm('molaDJ', e.id, onde, 0.5, 5); dj.motor = 8.0; }, 600);
    setTimeout(() => { dj.mola = true; indicadorDJ(dj); }, 600 + 7600);
  }
  await espera(300);
}
async function manobraChave(e, acao, v) {
  e.mov = acao === 'abrir' ? 'ABRINDO' : 'FECHANDO'; atualizaUI();
  // arco: só se algum lado estiver energizado; forte se a manobra muda a energização (corrente de magnetização / carga)
  const a1 = v.T1.estadoNo(e.a), b1 = v.T1.estadoNo(e.b);
  let forca = 0;
  if (a1 === 'ENERGIZADO' || b1 === 'ENERGIZADO') {
    let muda = false; for (const n of v.T1.nos) if (v.T1.estadoNo(n) !== v.T2.estadoNo(n)) { muda = true; break; }
    forca = muda ? 1 : 0.35;
  }
  tocaEm('motorChave', e.id, e.pos, 0.55, 6);
  const alvo = acao === 'abrir' ? 1 : 0;
  e.polos.forEach((c, i) => { c.alvo = alvo; c.arcoForca = forca; c.arcoEm = acao === 'abrir' ? 0.06 : 0.94; c.somArco = i === 0; });
  if (e.polos.length) await anima(() => e.polos.every((c) => c.t === alvo)); else await espera(DUR_CHAVE * 1000);
  e.fechado = acao === 'fechar'; e.mov = null;
  registraEvento(`${e.id} ${acao === 'abrir' ? 'ABERTA' : 'FECHADA'}`);
  recalcula();
}
async function moveTerra(e, aterrar) {
  e.mov = aterrar ? 'LT SUBINDO' : 'LT BAIXANDO'; atualizaUI();
  tocaEm('motorTerra', e.id, e.pos, 0.5, 6);
  const alvo = aterrar ? 0 : 1, ps = e.polos.filter((c) => c.terra);
  ps.forEach((c) => (c.terra.alvo = alvo));
  if (ps.length) await anima(() => ps.every((c) => c.terra.t === alvo)); else await espera(DUR_TERRA * 1000);
  e.terra = aterrar; e.mov = null;
  registraEvento(`${e.id} lâmina de terra ${aterrar ? 'FECHADA (trecho aterrado)' : 'ABERTA (desaterrado)'}`);
  recalcula();
}
async function sobeTerraAuto(e) {
  const st = estadoAtual(); st[e.id].t = true;
  if (topologia(st).curto) {
    alerta(`${e.id}: a lâmina de terra não subiu – o trecho "${nomeNo(e.terraNo)}" ainda está energizado. Abra o disjuntor e as chaves do outro lado antes de aterrar.`, 'aviso');
    bip(); registraEvento(`${e.id}: lâmina de terra bloqueada (trecho energizado)`); return;
  }
  await espera(250);
  await moveTerra(e, true);
}
// botões do vão: DJ e chaves do vão selecionado (as chaves de by-pass ficam só no comando individual)
async function operaVaoDJ() {
  const djs = Object.values(ELEM).filter((e) => e.vao === vaoSel && e.tipo === 'DJ'); if (!djs.length) return;
  const abrir = djs.some((e) => e.fechado);
  for (const e of abrir ? djs : [...djs].reverse()) if (!(await operar(e.id, abrir ? 'abrir' : 'fechar'))) break;
}
async function operaVaoChaves() {
  const cs = Object.values(ELEM).filter((e) => e.vao === vaoSel && (e.tipo === 'SC' || e.tipo === 'SL')); if (!cs.length) return;
  const abrir = cs.some((e) => e.fechado);
  for (const e of abrir ? cs : [...cs].reverse()) if (!(await operar(e.id, abrir ? 'abrir' : 'fechar'))) break;
}

// ---------------------------------------------------------------- som dos transformadores (inrush + zumbido 120/240/360 Hz)
const somTR = new Map();
function montaSomTR(tr, onde) {
  const ctx = listener.context;
  const saida = ctx.createGain(); saida.gain.value = 0;
  const hum = ctx.createGain(); hum.gain.value = 0; hum.connect(saida);
  const inr = ctx.createGain(); inr.gain.value = 0; inr.connect(saida);
  const oscs = [];
  for (const [f, g] of [[120, 0.5], [240, 0.24], [360, 0.11]]) { const o = ctx.createOscillator(); o.frequency.value = f; const k = ctx.createGain(); k.gain.value = g; o.connect(k).connect(hum); oscs.push(o); }
  const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const ru = ctx.createBufferSource(); ru.buffer = nb; ru.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220; const kr = ctx.createGain(); kr.gain.value = 0.9; ru.connect(lp).connect(kr).connect(inr);
  const o60 = ctx.createOscillator(); o60.type = 'sawtooth'; o60.frequency.value = 60; const k60 = ctx.createGain(); k60.gain.value = 0.35;
  const ws = ctx.createWaveShaper(); const cv = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 128 - 1; cv[i] = Math.tanh(2.5 * x); } ws.curve = cv;
  o60.connect(ws).connect(k60).connect(inr);
  const ruH = ctx.createBiquadFilter(); ruH.type = 'bandpass'; ruH.frequency.value = 120; ruH.Q.value = 6; const kh = ctx.createGain(); kh.gain.value = 0.25; ru.connect(ruH).connect(kh).connect(hum);
  [...oscs, ru, o60].forEach((o) => o.start());
  const pa = new THREE.PositionalAudio(listener); pa.setNodeSource(saida); pa.setRefDistance(4); pa.setRolloffFactor(1.3); pa.setMaxDistance(120);
  const alvo = new THREE.Object3D(); alvo.position.copy(onde); scene.add(alvo); alvo.add(pa);
  // ventilação forçada: ruído de pás + tom de 47 Hz
  const vent = ctx.createGain(); vent.gain.value = 0; vent.connect(saida);
  const bpv = ctx.createBiquadFilter(); bpv.type = 'bandpass'; bpv.frequency.value = 380; bpv.Q.value = 0.7; ru.connect(bpv).connect(vent);
  const ov = ctx.createOscillator(); ov.frequency.value = 47; const kv = ctx.createGain(); kv.gain.value = 0.25; ov.connect(kv).connect(vent); ov.start();
  const s = { tr, saida, hum, inr, pa, vent, ligado: false };
  somTR.set(tr, s); return s;
}
function atualizaSomTR(inicial = false) {
  for (const t of TRAFOS) {
    const s = somTR.get(t.id); if (!s) continue;
    const ctx = listener.context, agora = ctx.currentTime, lig = TOPO.estadoNo(t.h) === 'ENERGIZADO';
    s.saida.gain.cancelScheduledValues(agora); s.saida.gain.setTargetAtTime(audioLigado ? 0.9 : 0, agora, 0.12);
    if (lig && !s.ligado) {
      s.hum.gain.cancelScheduledValues(agora); s.inr.gain.cancelScheduledValues(agora);
      if (inicial) { s.hum.gain.setValueAtTime(1, agora); }
      else {                                                        // religamento: ronco de magnetização ~1,5 s
        s.inr.gain.setValueAtTime(0, agora); s.inr.gain.linearRampToValueAtTime(1.6, agora + 0.05); s.inr.gain.exponentialRampToValueAtTime(0.001, agora + 1.6);
        s.hum.gain.setValueAtTime(0, agora); s.hum.gain.linearRampToValueAtTime(1.3, agora + 0.3); s.hum.gain.linearRampToValueAtTime(1, agora + 1.5);
      }
    } else if (!lig && s.ligado) {
      s.hum.gain.cancelScheduledValues(agora); s.hum.gain.setValueAtTime(s.hum.gain.value, agora); s.hum.gain.linearRampToValueAtTime(0, agora + 0.5);
      s.inr.gain.cancelScheduledValues(agora); s.inr.gain.setValueAtTime(0, agora);
    }
    s.ligado = lig;
  }
}

// ---------------------------------------------------------------- etiquetas 3D (sempre visíveis)
let etiquetasOn = true;
const etiquetas = [];
function criaEtiqueta(pos, cls) {
  const div = document.createElement('div'); div.className = 'etq ' + (cls || '');
  const o = new CSS2DObject(div); o.position.copy(pos); scene.add(o); return o;
}
function textoEtiqueta(e) {
  const fem = e.tipo !== 'DJ';
  const pos = e.mov ? `${e.mov}…` : e.fechado ? (fem ? 'FECHADA' : 'FECHADO') : (fem ? 'ABERTA' : 'ABERTO');
  const lt = e.terraNo ? ` | LT: ${e.terra ? 'ATERRADA' : 'ABERTA'}` : '';
  const en = eqEnergizado(e) ? 'ENERGIZADO' : (e.terra ? 'ATERRADO' : 'DESENERGIZADO');
  return { pos: pos + lt, en };
}
function atualizaEtiquetas() {
  for (const e of Object.values(ELEM)) {
    if (!e.rot) continue;
    const t = textoEtiqueta(e), el = e.rot.element;
    el.className = `etq ${e.mov ? 'mov' : e.fechado ? 'fech' : 'abe'} ${t.en === 'ENERGIZADO' ? 'en' : t.en === 'ATERRADO' ? 'at' : 'de'}${e.vao === vaoSel ? ' sel' : ''}`;
    el.innerHTML = `<b>${COD[e.id] ? COD[e.id] + ' · ' : ''}${e.id}</b><span>${t.pos}</span><i>${t.en}</i>`;
  }
  for (const t of TRAFOS) {
    if (!t.rot) continue;
    const lig = TOPO.estadoNo(t.h) === 'ENERGIZADO';
    t.rot.element.className = 'etq tr ' + (lig ? 'en' : 'de');
    t.rot.element.innerHTML = `<b>${t.id}: ${lig ? 'LIGADO' : 'DESLIGADO'}</b><i>${lig ? 'ENERGIZADO' : 'DESENERGIZADO'}</i>`;
  }
}
let contEtq = 0;
function cullEtiquetas() {
  if (++contEtq % 12) return;
  const cp = camera.position;
  for (const e of Object.values(ELEM)) if (e.rot) e.rot.visible = etiquetasOn && (e.vao === vaoSel || cp.distanceTo(e.rot.position) < (ELEM[e.id].vao.startsWith('A') || e.vao === 'LT' ? 45 : 18));
  for (const t of TRAFOS) if (t.rot) t.rot.visible = etiquetasOn;
}

// ---------------------------------------------------------------- condutores: estado por trecho e tooltip ao passar o mouse
const condutores = [];
function noDoCondutor(nome, cx) {
  let m;
  if (/^B69-/.test(nome)) return 'B69';
  if (/^(C69-BE1|J-TR-01-AT)/.test(nome)) return 'TR01H';
  if (/^C69-BE2/.test(nome)) return 'LINHA';
  if (/^(J-TR-03-AT|J-BT3)/.test(nome)) return 'TR02H';
  if (/^J-BT1/.test(nome)) return cx < 33.6 ? 'TR01H' : cx < 36.9 ? 'T1_A' : cx < 41.6 ? 'T1_B' : cx < 50.4 ? 'B69' : 'TR01H';
  if (/^J-BE2/.test(nome)) return cx < 36.6 ? 'LINHA' : cx < 41.6 ? 'BL_A' : cx < 44.6 ? 'BL_B' : cx < 50.4 ? 'B69' : 'LINHA';
  if (/^(J-TR01|C25-TR01)/.test(nome)) return 'TR01X';
  if (/^C25-TR2/.test(nome)) return 'BP1';
  if (/^(B25-P|DT-|J-TSA|C25-TSA)/.test(nome)) return 'BP1';
  if (/^B25-T/.test(nome)) return 'BT1';
  if ((m = nome.match(/^J-(AL\d+|GT2|IB|GTR[12])-[ABC]\.(\w+)/))) {
    const mod = m[1], s = m[2];
    const papel = (s === '04' || s === 'B25P') ? 'R0' : s === '01' ? 'A' : (s === '02' || s === '03') ? 'B' : (s === 'BP' || s === 'B25T') ? 'BT' : 'L0';
    const N = mod === 'GT2' ? { R0: 'BP1', A: 'GT2A', B: 'GT2B', L0: 'BP1', BT: 'BT1' }
      : mod === 'IB' ? { R0: 'BP1', A: 'IBA', B: 'IBB', L0: 'IBB', BT: 'IBB' }
      : mod === 'GTR1' ? { R0: 'TR01X', A: 'G1A', B: 'G1B', L0: 'BP1', BT: 'BT1' }
      : mod === 'GTR2' ? { R0: 'TR02X', A: 'G2A', B: 'G2B', L0: 'BP2', BT: 'BT2' }
      : { R0: 'BP1', A: mod + 'A', B: mod + 'B', L0: mod, BT: 'BT1' };
    return N[papel];
  }
  return null;
}
const matRealce = { ENERGIZADO: 0xff3b30, DESENERGIZADO: 0x2ecc71, ATERRADO: 0xffd400, CURTO: 0xff00ff };
const realces = new Map();
function realceNo(no) {
  for (const [k, g] of realces) g.forEach((m) => (m.visible = false));
  if (!no) return;
  if (!realces.has(no)) {
    const lista = [];
    for (const c of condutores) if (c.no === no) for (const m of c.malhas) {
      const r = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
      r.raycast = () => {}; r.userData.realce = true; m.add(r); lista.push(r);
    }
    realces.set(no, lista);
  }
  const cor = matRealce[TOPO.estadoNo(no)] || 0xffffff;
  realces.get(no).forEach((m) => { m.material.color.setHex(cor); m.visible = true; });
}
let ultimoHover = 0, noHover = null;
const malhasCond = [];
renderer.domElement.addEventListener('pointermove', (ev) => {
  const tip = $('tipCond');
  if (modo === 'caminhada' || ev.buttons || !malhasCond.length) { tip.classList.add('oculto'); return; }
  const agora = performance.now(); if (agora - ultimoHover < 70) return; ultimoHover = agora;
  mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1); ray.setFromCamera(mouse, camera);
  const h = ray.intersectObjects(malhasCond, false)[0];
  const no = h ? h.object.userData.no : null;
  if (no !== noHover) { noHover = no; if (!termo) realceNo(no); }
  if (!no) { tip.classList.add('oculto'); return; }
  const est = TOPO.estadoNo(no);
  tip.innerHTML = `<b>${nomeNo(no)}</b><span class="${est.toLowerCase()}">${est}</span>`;
  tip.style.left = ev.clientX + 16 + 'px'; tip.style.top = ev.clientY + 12 + 'px'; tip.classList.remove('oculto');
});

// ---------------------------------------------------------------- preparação (chamada a cada carga do modelo)
function iniciaSim() {
  for (const e of Object.values(ELEM)) e.rot?.parent?.remove(e.rot);
  for (const t of TRAFOS) { t.rot?.parent?.remove(t.rot); t.rot = null; }
  realces.forEach((l) => l.forEach((m) => m.parent?.remove(m))); realces.clear(); noHover = null;
  iniciaElementos(); condutores.length = 0; malhasCond.length = 0; ocupado = false; esperas.length = 0; quentes.length = 0; defeitos.clear(); colisores = null;
  grupoZonas.clear(); zonasPorNo.clear(); segVivos.length = 0; areasIsoladas.forEach((g) => scene.remove(g)); areasIsoladas.clear();
}
function preparaSimulador() {
  // polos animados e peças por equipamento
  for (const c of chaves) { const e = ELEM[c.grupo]; if (e) { e.polos.push(c); c.alvo = c.t = e.fechado ? 0 : 1;
    const q = c.t * c.t * (3 - 2 * c.t); c.pivo.quaternion.setFromAxisAngle(c.eixo, q * c.ang); } }
  const caixas = new Map();
  for (const peca of pecas) {
    const nome = peca.userData.info?.nome || '';
    const id = nome.split('.')[0];
    if (ELEM[id]) { if (!caixas.has(id)) caixas.set(id, new THREE.Box3()); caixas.get(id).union(new THREE.Box3().setFromObject(peca)); peca.userData.elem = id; }
    for (const t of TRAFOS) if (t.re.test(nome)) { if (!caixas.has(t.id)) caixas.set(t.id, new THREE.Box3()); caixas.get(t.id).union(new THREE.Box3().setFromObject(peca)); }
    // condutores
    if (/^(J-|C69-|C25-|B25-|B69-|DT-)/.test(nome)) {
      const b = new THREE.Box3().setFromObject(peca), c = modelo.worldToLocal(b.getCenter(new THREE.Vector3()));
      const no = noDoCondutor(nome, c.x);
      if (no) { const malhas = []; peca.traverse((x) => x.isMesh && malhas.push(x)); malhas.forEach((m) => { m.userData.no = no; malhasCond.push(m); }); condutores.push({ peca, no, malhas }); }
    }
  }
  for (const e of Object.values(ELEM)) {
    const b = caixas.get(e.id); if (!b) continue;
    b.getCenter(e.pos); e.caixa = b.clone();
    e.rot = criaEtiqueta(new THREE.Vector3(e.pos.x, b.max.y + 0.7, e.pos.z));
  }
  for (const t of TRAFOS) {
    const b = caixas.get(t.id); if (!b) continue;
    const c = b.getCenter(new THREE.Vector3()); t.pos = c;
    t.rot = criaEtiqueta(new THREE.Vector3(c.x, b.max.y + 1.6, c.z), 'tr');
    if (!somTR.has(t.id)) montaSomTR(t.id, c); else somTR.get(t.id).pa.parent.position.copy(c);
  }
  recalcula(true);
  renderPainel();
}
let recalculando = false;
function recalcula(inicial = false) {
  TOPO = topologia();
  calculaCargas();
  atualizaSomTR(inicial); atualizaSomVent(); atualizaUI(); atualizaLeds();
  if (noHover && !termo) realceNo(noHover);
  if (!recalculando) { recalculando = true; try { confereDefeitos(); confereAreas(); verificaCenario(); } finally { recalculando = false; } }
  atualizaZonas();
  renderScada(); if (termo) aplicaTermo();
}
function atualizaUI() { atualizaEtiquetas(); renderPainel(); }

// ---------------------------------------------------------------- registro simples de eventos (o SOE completo vem na Etapa 2)
const eventos = [];
function registraEvento(txt, tipo = 'MANOBRA') { const h = new Date().toLocaleTimeString('pt-BR'); eventos.push({ h, tipo, txt, toString() { return `[${h}] ${tipo} ${txt}`; } }); if (eventos.length > 500) eventos.shift(); }

// ---------------------------------------------------------------- avisos na tela
let timerAlerta = null;
function alerta(msg, tipo = 'erro') {
  const el = $('alertaOp'); el.className = 'alertaOp ' + tipo; el.textContent = msg;
  clearTimeout(timerAlerta); timerAlerta = setTimeout(() => el.classList.add('oculto'), tipo === 'info' ? 3000 : 7000);
}
$('alertaOp').addEventListener('click', () => $('alertaOp').classList.add('oculto'));

// ---------------------------------------------------------------- painel "Manobras" (seletor de vão)
let vaoSel = 'LT', setorSel = 'AT';
function selecionaVao(id, abrir = true) {
  const v = VAOS.find((x) => x.id === id); if (!v) return;
  vaoSel = id; setorSel = v.setor;
  if (abrir) { $('painelManobra').classList.remove('oculto'); $('btManobra').classList.add('ativo'); $('painelCamadas').classList.add('oculto'); $('btCamadas').classList.remove('ativo'); }
  atualizaUI();
}
function chipEstado(e) {
  const t = textoEtiqueta(e);
  return `<span class="chip ${e.mov ? 'mov' : e.fechado ? 'fech' : 'abe'}">${t.pos}</span><span class="dot ${t.en === 'ENERGIZADO' ? 'en' : t.en === 'ATERRADO' ? 'at' : 'de'}" title="${t.en}"></span>`;
}
const TIPO_TXT = { DJ: 'Disjuntor', SC: 'Seccionadora', SL: 'Seccionadora c/ LT', BY: 'By-pass' };
function renderPainel() {
  const p = $('corpoManobra'); if (!p) return;
  const vaos = VAOS.filter((v) => v.setor === setorSel);
  const v = VAOS.find((x) => x.id === vaoSel);
  const els = Object.values(ELEM).filter((e) => e.vao === vaoSel);
  const djs = els.filter((e) => e.tipo === 'DJ'), chs = els.filter((e) => e.tipo === 'SC' || e.tipo === 'SL');
  const djAberto = djs.length && djs.every((e) => !e.fechado), chAbertas = chs.length && chs.every((e) => !e.fechado);
  const alims = vaos.filter((x) => x.alim), outros = vaos.filter((x) => !x.alim);
  let h = `<div class="abas"><button data-setor="AT" class="${setorSel === 'AT' ? 'ativo' : ''}">AT ${KV_AT}</button><button data-setor="MT" class="${setorSel === 'MT' ? 'ativo' : ''}">MT ${KV_MT}</button></div>`;
  h += '<div class="vaos">' + outros.map((x) => `<button data-vao="${x.id}" class="${x.id === vaoSel ? 'ativo' : ''}">${x.nome}</button>`).join('');
  if (alims.length) h += `<label class="alim">Alimentadores ${KV_MT}<select id="selAlim"><option value="">– escolher –</option>${alims.map((x) => `<option value="${x.id}" ${x.id === vaoSel ? 'selected' : ''}>${x.nome.replace('Alimentador ', '')}</option>`).join('')}</select></label>`;
  h += '</div>';
  h += `<div class="vaoAtual"><h4>${v.nome}</h4><div class="acoes">`;
  h += djs.length ? `<button data-acao="dj" class="${djAberto ? 'verde' : 'verm'}">Disjuntor: ${djAberto ? 'Fechar' : 'Abrir'}</button>` : '<span class="nota">Sem disjuntor 69 kV: abra o DG-05 (saída 23,1 kV do TR-1) antes de manobrar a SC-03.</span>';
  if (chs.length) h += `<button data-acao="ch" class="${chAbertas ? 'verde' : 'verm'}">Chaves: ${chAbertas ? 'Fechar' : 'Abrir'}</button>`;
  h += '</div>';
  const trVao = { AT1: 'TR-2', MT1: 'TR-2', AT2: 'TR-1', MT2: 'TR-1' }[vaoSel];
  if (trVao) h += `<div class="linha"><button data-acao="isolar" data-tr="${trVao}" class="${areasIsoladas.has(trVao) ? 'verde' : ''}">🚧 ${areasIsoladas.has(trVao) ? 'Retirar delimitação' : 'Isolar área de manutenção'} (${trVao})</button></div>`;
  if (vaoSel === 'LT') h += `<div class="linha">LT 69 kV (outra ponta): <b class="${linhaRemota ? 'en' : 'de'}">${linhaRemota ? 'ENERGIZADA' : 'DESLIGADA'}</b><button data-acao="linha">${linhaRemota ? 'Desligar na outra ponta' : 'Religar na outra ponta'}</button></div>`;
  h += '<table class="eqs">' + els.map((e) => `<tr><td><b>${COD[e.id] ? `<span class="codop">${COD[e.id]}</span> ` : ''}${e.id}</b><small>${TIPO_TXT[e.tipo]} · ${e.desc}</small></td><td>${chipEstado(e)}</td><td><button data-op="${e.id}" ${e.mov || ocupado ? 'disabled' : ''}>${e.fechado ? 'Abrir' : 'Fechar'}</button></td></tr>`).join('') + '</table>';
  h += `<p class="leg"><span class="dot en"></span>energizado <span class="dot de"></span>desenergizado <span class="dot at"></span>aterrado · clique num DJ ou chave no pátio para selecionar o vão</p></div>`;
  p.innerHTML = h;
}
$('painelManobra').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.setor) { setorSel = b.dataset.setor; const v1 = VAOS.find((v) => v.setor === setorSel); if (VAOS.find((v) => v.id === vaoSel).setor !== setorSel) vaoSel = v1.id; atualizaUI(); }
  else if (b.dataset.vao) selecionaVao(b.dataset.vao);
  else if (b.dataset.op) operar(b.dataset.op, 'alternar');
  else if (b.dataset.acao === 'dj') operaVaoDJ();
  else if (b.dataset.acao === 'ch') operaVaoChaves();
  else if (b.dataset.acao === 'isolar') isolaArea(b.dataset.tr);
  else if (b.dataset.acao === 'linha') {
    if (linhaRemota) { linhaRemota = false; registraEvento('LT 69 kV desligada na outra ponta'); }
    else { const t = topologia(estadoAtual(), true); if (t.curto) { alerta(MSG.terra, 'erro'); bip(); return; } linhaRemota = true; registraEvento('LT 69 kV religada na outra ponta'); }
    recalcula();
  }
  else if (b.classList.contains('fechar')) { $('painelManobra').classList.add('oculto'); $('btManobra').classList.remove('ativo'); }
});
$('painelManobra').addEventListener('change', (ev) => { if (ev.target.id === 'selAlim' && ev.target.value) selecionaVao(ev.target.value); });
$('btManobra').addEventListener('click', () => {
  const p = $('painelManobra'), on = p.classList.toggle('oculto');
  $('btManobra').classList.toggle('ativo', !on);
  if (!on) { $('painelCamadas').classList.add('oculto'); $('btCamadas').classList.remove('ativo'); renderPainel(); }
});
$('btEtiquetas').addEventListener('click', () => { etiquetasOn = !etiquetasOn; $('btEtiquetas').classList.toggle('ativo', etiquetasOn); contEtq = 11; cullEtiquetas(); });
$('btEtiquetas').classList.add('ativo');


// ================================================================ ETAPA 2 – SCADA / telemetria / SOE / cenários / trip / termografia
// Telemetria SIMULADA (valores coerentes, não medidos): cargas típicas por alimentador, fp 0,92, TR de 20 MVA
// (unifilar CLA-EL-086). A temperatura do óleo evolui com constante de tempo acelerada (~30 s) para treino.
const S_NOM_TR = 20, KV_AT_N = 69.0, KV_MT_N = 23.1, FP = 0.92, BC_MVAR = 3.6, TSA_MVA = 0.075;
const CARGAS = { AL21: 3.4, AL22: 2.9, AL23: 0, AL24: 0, RL03: 2.6, RL04: 2.3, RL05: 2.7, RL06: 3.1 };   // MVA
const NOME_ALIM = { AL21: 'CLA21', AL22: 'CLA22', AL23: 'CLA23', AL24: 'CLA24', RL03: 'CLA14', RL04: 'CLA13', RL05: 'CLA12', RL06: 'CLA11', RL07: 'BC1' };
const DJ_ALIM = { AL21: 'RL-02', AL22: 'RL-01', AL23: 'AF-02', AL24: 'AF-01', RL03: 'RL-03', RL04: 'RL-04', RL05: 'RL-05', RL06: 'RL-06', RL07: 'RL-07' };
const tele = { tr: { 'TR-1': { S: 0, I69: 0, I23: 0, T: 40, vent: false, h: 'TR02H', x: 'TR02X' }, 'TR-2': { S: 0, I69: 0, I23: 0, T: 40, vent: false, h: 'TR01H', x: 'TR01X' } }, alim: {}, lt: 0 };
const IAT = (s) => (s * 1000) / (Math.sqrt(3) * KV_AT_N), IMT = (s) => (s * 1000) / (Math.sqrt(3) * KV_MT_N);
function trDoNo(n) { return TOPO.mesmo(n, 'TR01X') ? 'TR-2' : TOPO.mesmo(n, 'TR02X') ? 'TR-1' : null; }
function calculaCargas() {
  const acc = { 'TR-1': { P: 0, Q: 0 }, 'TR-2': { P: 0, Q: 0 } };
  for (const n of Object.keys(NOME_ALIM)) {
    const en = TOPO.estadoNo(n) === 'ENERGIZADO', tr = en ? trDoNo(n) : null;
    let s = 0, p = 0, q = 0;
    if (en && n === 'RL07') { q = -BC_MVAR; s = BC_MVAR; }
    else if (en) { s = CARGAS[n] || 0; p = s * FP; q = s * Math.sqrt(1 - FP * FP); }
    tele.alim[n] = { en, I: IMT(s), tr };
    if (tr) { acc[tr].P += p; acc[tr].Q += q; }
  }
  if (TOPO.estadoNo('BP1') === 'ENERGIZADO') { const tr = trDoNo('BP1'); if (tr) { acc[tr].P += TSA_MVA * 0.9; acc[tr].Q += TSA_MVA * 0.43; } }
  let sAT = 0;
  for (const [k, t] of Object.entries(tele.tr)) {
    const en = TOPO.estadoNo(t.h) === 'ENERGIZADO';
    t.S = en ? Math.hypot(acc[k].P, acc[k].Q) + 0.06 : 0;          // + corrente de magnetização (~0,3 %)
    t.I23 = en ? IMT(t.S - 0.06) : 0; t.I69 = en ? IAT(t.S) : 0; t.en = en; sAT += t.S;
  }
  tele.lt = TOPO.estadoNo('LINHA') === 'ENERGIZADO' && TOPO.mesmo('LINHA', 'B69') ? IAT(sAT) : 0;
}
function atualizaTemperaturas(dt) {
  for (const t of Object.values(tele.tr)) {
    const carga = t.S / S_NOM_TR;
    let alvo = t.en ? 30 + 52 * Math.pow(Math.max(0, carga), 1.6) : 25;
    if (t.vent) alvo -= 7;
    t.T += (alvo - t.T) * Math.min(1, dt / 30);
    const antes = t.vent;
    if (!t.vent && t.T > 65) t.vent = true; else if (t.vent && t.T < 58) t.vent = false;
    if (antes !== t.vent) { registraEvento(`${t === tele.tr['TR-1'] ? 'TR-1' : 'TR-2'}: ventilação forçada ${t.vent ? 'LIGADA' : 'DESLIGADA'} (óleo ${t.T.toFixed(0)} °C)`, 'ALARME'); atualizaSomVent(); }
  }
}
function atualizaSomVent() {
  for (const [k, t] of Object.entries(tele.tr)) { const s = somTR.get(k); if (!s?.vent) continue;
    s.vent.gain.setTargetAtTime(audioLigado && t.vent && t.en ? 0.5 : 0, listener.context.currentTime, 0.6); }
}
const fmt = (v, d = 0) => v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const ruidoTele = () => 1 + (Math.random() - 0.5) * 0.006;

// ---------------------------------------------------------------- SCADA: unifilar SVG interativo
const COR_NO = { ENERGIZADO: '#ff3b30', DESENERGIZADO: '#2ecc71', ATERRADO: '#ffd400', CURTO: '#ff00ff' };
let scadaAba = 'unifilar';
// números operativos conforme o unifilar CLA-EL-086 rev00 (LT do modelo = LT3 S. Rosa, confirmado em 08/12/2026)
const COD = {
  'SL-02': '89-50', 'DJ-02': '52-9', 'SC-04': '89-48', 'SC-05': '89-52',
  'SC-01': '89-36', 'DJ-01': '52-16', 'SL-01': '89-38', 'SC-02': '89-4', 'SC-03': '89-32',
  'CHMT-GTR1-R': '29-58', 'DG-02': '52-20', 'CHMT-GTR1-L': '29-60', 'CHT-GTR1': '89-42',
  'CHMT-GTR2-R': '29-54', 'DG-05': '52-10', 'CHMT-GTR2-L': '29-56', 'CHT-GTR2': '89-40',
  'CHMT-GT2-R': '29-110', 'DG-01': '24-2', 'CHMT-GT2-L': '29-112', 'DG-04': '24-1',
  'CHMT-IB-L': '29-98', 'DG-03': '24-3', 'CHMT-IB-R': '29-100', 'CHT-IB': '29-102',
  'CHMT-AL21-R': '29-104', 'RL-02': '52-21', 'CHMT-AL21-L': '29-106', 'CHT-AL21': '29-108',
  'CHMT-AL22-R': '29-116', 'RL-01': '52-22', 'CHMT-AL22-L': '29-118', 'CHT-AL22': '29-120',
  'CHMT-AL23-R': '29-122', 'AF-02': '52-23', 'CHMT-AL23-L': '29-124', 'CHT-AL23': '29-126',
  'CHMT-AL24-R': '29-128', 'AF-01': '52-24', 'CHMT-AL24-L': '29-130', 'CHT-AL24': '29-132',
  'RL-03': '52-14', 'RL-04': '52-13', 'RL-05': '52-12', 'RL-06': '52-11', 'RL-07': '52-18',
};
const COD_TERRA = { 'SL-02': '89-3' };
const cod = (id) => COD[id] || id;
function svgUnifilar() {
  const o = [];
  const cor = (n) => COR_NO[TOPO.estadoNo(n)] || '#888';
  const L = (x1, y1, x2, y2, n, w = 2.4) => o.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${cor(n)}" stroke-width="${w}" data-no="${n}"/>`);
  const T = (x, y, t, a = 'middle', c = 'rotulo') => o.push(`<text x="${x}" y="${y}" text-anchor="${a}" class="${c}">${t}</text>`);
  const sel = (id) => (ELEM[id] && ELEM[id].vao === vaoSel ? ' sel' : '');
  const N = (x, y, id, lado) => { if (lado === 'b') { T(x, y + 17, cod(id), 'middle', 'cod'); return; } const d = lado === 'e' ? -11 : 11; T(x + d, y + 3, cod(id), lado === 'e' ? 'end' : 'start', 'cod'); };
  const SW = (x, y, id, h = false, lado = 'd') => {                  // seccionadora (14 px), centro (x,y)
    const e = ELEM[id]; if (!e) return;
    const c = eqEnergizado(e) ? '#ff3b30' : '#2ecc71', mv = e.mov ? ' mov' : '';
    const [a, b] = h ? [[x - 7, y], [x + 7, y]] : [[x, y - 7], [x, y + 7]];
    const lam = e.fechado ? `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${c}" stroke-width="2.6"/>`
      : h ? `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0] - 2}" y2="${b[1] - 9}" stroke="${c}" stroke-width="2.6"/>` : `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0] + 9}" y2="${b[1] - 2}" stroke="${c}" stroke-width="2.6"/>`;
    let t = '';
    if (e.terraNo) { const ec = e.terra ? '#ffd400' : '#667', s = lado === 'e' ? 1 : -1;
      t = `<g stroke="${ec}" stroke-width="1.6"><line x1="${x + s * 9}" y1="${y + 5}" x2="${x + s * 16}" y2="${y + 5}"/><line x1="${x + s * 18}" y1="${y + 8}" x2="${x + s * 18}" y2="${y + 2}"/><line x1="${x + s * 21}" y1="${y + 7}" x2="${x + s * 21}" y2="${y + 3}"/></g>`;
      if (COD_TERRA[id]) t += `<text x="${x + s * 24}" y="${y + 8}" text-anchor="${s > 0 ? 'start' : 'end'}" class="cod terra">${COD_TERRA[id]}</text>`; }
    o.push(`<g class="eq${sel(id)}${mv}" data-id="${id}"><title>${cod(id)} · ${id} – ${e.desc}</title><rect x="${x - 10}" y="${y - 10}" width="20" height="20" fill="transparent"/><circle cx="${a[0]}" cy="${a[1]}" r="1.8" fill="${c}"/>${lam}${t}</g>`);
    if (!h) N(x, y, id, lado);
  };
  const DJ = (x, y, id, lado = 'd') => {
    const e = ELEM[id]; if (!e) return;
    const f = e.fechado ? '#e02a2a' : '#1e9e3a', mv = e.mov ? ' mov' : '';
    o.push(`<g class="eq dj${sel(id)}${mv}" data-id="${id}"><title>${cod(id)} · ${id} – ${e.desc}</title><rect x="${x - 7}" y="${y - 7}" width="14" height="14" fill="${f}" stroke="#fff" stroke-width="1"/></g>`);
    N(x, y, id, lado);
  };
  const TRS = (x, y, nome, h, xn) => {
    o.push(`<circle cx="${x}" cy="${y - 8}" r="11" fill="none" stroke="${cor(h)}" stroke-width="2.2"/><circle cx="${x}" cy="${y + 8}" r="11" fill="none" stroke="${cor(xn)}" stroke-width="2.2"/>`);
    const t = tele.tr[nome];
    T(x + 18, y - 14, `${nome} · 69/23,1 kV · ${S_NOM_TR} MVA`, 'start', 'tit');
    T(x + 18, y - 2, t.en ? `69,0 kV · ${fmt(t.I69 * ruidoTele())} A` : '0,0 kV · 0 A', 'start');
    T(x + 18, y + 10, t.en ? `23,1 kV · ${fmt(t.I23 * ruidoTele())} A · ${fmt(t.S, 1)} MVA` : '0,0 kV · 0 A', 'start');
    T(x + 18, y + 22, `Óleo ${fmt(t.T, 1)} °C · Vent. ${t.vent ? 'LIGADA' : 'desl.'}`, 'start', t.T > 65 ? 'quente' : 'rotulo');
  };
  // ---- 69 kV
  const yB = 170, xl = 520, x2 = 330, x1 = 780;
  T(xl, 12, `LT 69 kV – S. ROSA (LT3) · ${TOPO.estadoNo('LINHA') === 'ENERGIZADO' ? '69,0 kV' : '0,0 kV'} · ${fmt(tele.lt * ruidoTele())} A`, 'middle', 'tit');
  L(xl, 18, xl, 33, 'LINHA'); SW(xl, 40, 'SL-02', false, 'e'); L(xl, 47, xl, 73, 'BL_A'); DJ(xl, 80, 'DJ-02', 'e'); L(xl, 87, xl, 113, 'BL_B'); SW(xl, 120, 'SC-04', false, 'e'); L(xl, 127, xl, yB, 'B69');
  L(xl, 24, xl + 42, 24, 'LINHA'); L(xl + 42, 24, xl + 42, 93, 'LINHA'); SW(xl + 42, 100, 'SC-05'); L(xl + 42, 107, xl + 42, yB, 'B69');
  L(200, yB, 870, yB, 'B69', 4); T(202, yB - 6, `BARRA P 69 kV · ${TOPO.estadoNo('B69') === 'ENERGIZADO' ? '69,0' : '0,0'} kV`, 'start', 'tit');
  // TR-2 (norte)
  L(x2, yB, x2, 193, 'B69'); SW(x2, 200, 'SC-01', false, 'e'); L(x2, 207, x2, 233, 'T1_B'); DJ(x2, 240, 'DJ-01', 'e'); L(x2, 247, x2, 273, 'T1_A'); SW(x2, 280, 'SL-01', false, 'e'); L(x2, 287, x2, 312, 'TR01H');
  L(x2, yB, x2 + 42, yB, 'B69'); L(x2 + 42, yB, x2 + 42, 233, 'B69'); SW(x2 + 42, 240, 'SC-02'); L(x2 + 42, 247, x2 + 42, 302, 'TR01H'); L(x2 + 42, 302, x2, 302, 'TR01H');
  TRS(x2, 330, 'TR-2', 'TR01H', 'TR01X');
  // TR-1 (sul)
  L(x1, yB, x1, 213, 'B69'); SW(x1, 220, 'SC-03', false, 'e'); L(x1, 227, x1, 312, 'TR02H');
  TRS(x1, 330, 'TR-1', 'TR02H', 'TR02X');
  // ---- 23,1 kV
  const yP = 455, yT = 545;
  const MTtr = (x, xb, R, D, Lc, BY, nx, a, b, bp, bt) => {
    L(x, 349, x, 378, nx); SW(x, 385, R); L(x, 392, x, 398, a); DJ(x, 405, D); L(x, 412, x, 418, b); SW(x, 425, Lc); L(x, 432, x, yP, bp);
    L(x, 372, xb, 372, nx); L(xb, 372, xb, 493, nx); SW(xb, 500, BY); L(xb, 507, xb, yT, bt);
  };
  MTtr(x2, x2 - 40, 'CHMT-GTR1-R', 'DG-02', 'CHMT-GTR1-L', 'CHT-GTR1', 'TR01X', 'G1A', 'G1B', 'BP1', 'BT1');
  MTtr(x1, x1 + 40, 'CHMT-GTR2-R', 'DG-05', 'CHMT-GTR2-L', 'CHT-GTR2', 'TR02X', 'G2A', 'G2B', 'BP2', 'BT2');
  L(25, yP, 470, yP, 'BP1', 4); L(560, yP, 990, yP, 'BP2', 4); L(25, yT, 470, yT, 'BT1', 4); L(560, yT, 990, yT, 'BT2', 4);
  const kv = (n) => (TOPO.estadoNo(n) === 'ENERGIZADO' ? '23,1' : '0,0');
  T(27, yP - 6, `BARRA P1 · ${kv('BP1')} kV`, 'start', 'tit'); T(988, yP - 6, `BARRA P2 · ${kv('BP2')} kV`, 'end', 'tit');
  T(27, yT + 14, `BARRA T1 · ${kv('BT1')} kV`, 'start', 'tit'); T(988, yT + 14, `BARRA T2 · ${kv('BT2')} kV`, 'end', 'tit');
  // interbarras IB_P2-P1 e seccionamento da barra T (29-102)
  L(470, yP, 478, yP, 'BP1'); SW(485, yP, 'CHMT-IB-R', true); L(492, yP, 508, yP, 'IBA'); DJ(515, yP, 'DG-03', 'b'); L(522, yP, 538, yP, 'IBB'); SW(545, yP, 'CHMT-IB-L', true); L(552, yP, 560, yP, 'BP2');
  T(485, yP - 10, cod('CHMT-IB-R'), 'middle', 'cod'); T(545, yP - 10, cod('CHMT-IB-L'), 'middle', 'cod'); T(515, yP + 29, 'IB_P2-P1', 'middle', 'id');
  L(470, yT, 508, yT, 'BT1'); SW(515, yT, 'CHT-IB', true); L(522, yT, 560, yT, 'BT2'); T(515, yT - 10, cod('CHT-IB'), 'middle', 'cod');
  // alimentadores da seção 1 (chaves + by-pass)
  const AL = (x, al) => {
    const dj = DJ_ALIM[al], a = tele.alim[al] || { I: 0 };
    L(x, yP, x, 463, 'BP1'); SW(x, 470, `CHMT-${al}-R`); L(x, 477, x, 481, `${al}A`); DJ(x, 488, dj); L(x, 495, x, 499, `${al}B`); SW(x, 506, `CHMT-${al}-L`); L(x, 513, x, 575, al);
    o.push(`<polygon points="${x - 5},${575} ${x + 5},${575} ${x},${584}" fill="${cor(al)}"/>`);
    L(x, 522, x + 12, 522, al); L(x + 12, 522, x + 12, 528, al); SW(x + 12, 533, `CHT-${al}`); L(x + 12, 540, x + 12, yT, 'BT1');
    T(x, 597, NOME_ALIM[al], 'middle', 'tit'); T(x, 608, CARGAS[al] ? `${fmt(a.I * ruidoTele())} A` : 'futuro', 'middle');
  };
  AL(40, 'AL24'); AL(95, 'AL23'); AL(150, 'AL22'); AL(205, 'AL21');
  // TSA
  L(252, yP, 252, 485, 'BP1'); o.push(`<circle cx="252" cy="492" r="7" fill="none" stroke="${cor('BP1')}" stroke-width="2"/>`); T(252, 512, 'TSA', 'middle', 'id');
  // TRANSF-2 (GT2, seção 1) e TRANSF-1 (DG-04, seção 2)
  L(410, yP, 410, 463, 'BP1'); SW(410, 470, 'CHMT-GT2-R'); L(410, 477, 410, 481, 'GT2A'); DJ(410, 488, 'DG-01'); L(410, 495, 410, 499, 'GT2B'); SW(410, 506, 'CHMT-GT2-L'); L(410, 513, 410, yT, 'BT1');
  T(410, 562, 'TRANSF-2', 'middle', 'tit');
  L(735, yP, 735, 481, 'BP2'); DJ(735, 488, 'DG-04'); L(735, 495, 735, yT, 'BT2'); T(735, 562, 'TRANSF-1', 'middle', 'tit');
  // alimentadores da seção 2 (no modelo só o DJ)
  const RL = (x, n) => {
    const dj = DJ_ALIM[n], a = tele.alim[n] || { I: 0 };
    L(x, yP, x, 481, 'BP2'); DJ(x, 488, dj); L(x, 495, x, 575, n);
    o.push(`<polygon points="${x - 5},${575} ${x + 5},${575} ${x},${584}" fill="${cor(n)}"/>`);
    T(x, 597, NOME_ALIM[n], 'middle', 'tit'); T(x, 608, `${fmt(a.I * ruidoTele())} A`, 'middle');
  };
  RL(585, 'RL03'); RL(630, 'RL04'); RL(675, 'RL05'); RL(890, 'RL06'); RL(950, 'RL07');
  return `<svg viewBox="0 0 1000 615" class="unifilar">${o.join('')}</svg>`;
}
const CORES_SOE = { MANOBRA: '#8fd3ff', BLOQUEIO: '#ffb347', 'PROTEÇÃO': '#ff6b6b', ALARME: '#ffd84d', SISTEMA: '#b7c3cf', 'CENÁRIO': '#9be59b', 'NR-10': '#ff8cf0', AMBIENTAL: '#5fe3ff' };
function renderScada() {
  const p = $('corpoScada'); if (!p || $('painelScada').classList.contains('oculto') || $('painelScada').classList.contains('recolhido')) return;
  const lc = BACIAS.length && (clima.i > 0 || BACIAS.some((b) => b.vol > 0.1) || saoOleo > 0.05)
    ? `<p class="clima">🌧 ${fmt(clima.i)} mm/h · ${BACIAS.map((b) => `Bacia ${b.tr} ${fmt(Math.min(110, (b.vol / BACIA_VUTIL) * 100))} %`).join(' · ')} · SAO: ${statusSAO()}${clima.obstr.size ? ' · obstruído: ' + [...clima.obstr].join(', ') : ''}</p>` : '';
  if (scadaAba === 'unifilar') p.innerHTML = lc + svgUnifilar() + '<p class="leg"><span class="dot en"></span>energizado <span class="dot de"></span>desenergizado <span class="dot at"></span>aterrado · <b style="color:#e02a2a">■</b> DJ fechado <b style="color:#1e9e3a">■</b> DJ aberto · clique num DJ ou chave para manobrar</p>';
  else p.innerHTML = `<div class="soe">${eventos.slice().reverse().map((e) => `<div><span class="h">${e.h}</span><span class="t" style="color:${CORES_SOE[e.tipo] || '#ccc'}">${e.tipo}</span>${e.txt}</div>`).join('') || '<p class="leg">Sem eventos.</p>'}</div>`;
}
$('painelScada').addEventListener('click', (ev) => {
  const ab = ev.target.closest('[data-aba]'); if (ab) { scadaAba = ab.dataset.aba; $('painelScada').querySelectorAll('[data-aba]').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === scadaAba)); renderScada(); return; }
  if (ev.target.closest('.recolher')) { $('painelScada').classList.toggle('recolhido'); renderScada(); return; }
  if (ev.target.closest('.fechar')) { $('painelScada').classList.add('oculto'); $('btScada').classList.remove('ativo'); return; }
  if (ev.target.closest('.exportar')) { window.exportaRelatorio?.(); return; }
  const g = ev.target.closest('g.eq'); if (g) { selecionaVao(ELEM[g.dataset.id].vao, false); operar(g.dataset.id, 'alternar'); }
});
// janela do SCADA móvel: arraste pela barra de título (duplo clique volta à posição padrão); posição guardada no navegador
// ---------------------------------------------------------------- painéis móveis e redimensionáveis (todas as guias, como o SCADA)
// Arraste pelo cabeçalho · canto inferior direito aumenta/diminui · duplo clique no cabeçalho volta ao lugar e tamanho padrão.
// Posição e tamanho ficam salvos (localStorage) por painel.
const PAINEIS_MOVEIS = [];
function trazParaFrente(p) { PAINEIS_MOVEIS.forEach((q) => { q.style.zIndex = q === p ? '40' : ''; }); }
function tornaMovel(p, alca) {
  if (!p || !alca) return;
  const chave = 'painel_' + p.id;
  PAINEIS_MOVEIS.push(p); p.classList.add('movel'); alca.classList.add('alcaMovel');
  if (!alca.querySelector('.grip')) { const g = document.createElement('span'); g.className = 'grip'; g.textContent = '⠿'; alca.prepend(g); }
  alca.title = 'Arraste para mover · canto inferior direito: aumentar/diminuir · duplo clique: posição padrão';
  const estilo = (x, y, w, h) => Object.assign(p.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', right: 'auto', bottom: 'auto', transform: 'none', maxHeight: 'none' });
  const fixa = () => { if (p.dataset.solto) return; const r = p.getBoundingClientRect(); if (!r.width) return; estilo(r.left, r.top, r.width, r.height); p.dataset.solto = '1'; };
  const posiciona = (x, y) => {
    const w = p.offsetWidth;
    p.style.left = THREE.MathUtils.clamp(x, Math.min(0, 120 - w), Math.max(0, innerWidth - 120)) + 'px';
    p.style.top = THREE.MathUtils.clamp(y, 0, Math.max(0, innerHeight - 40)) + 'px';
  };
  const salva = () => { if (!p.dataset.solto) return; const r = p.getBoundingClientRect(); if (!r.width) return; localStorageSeguro(chave, JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height })); };
  try { const sv = JSON.parse(localStorageSeguro(chave) || 'null'); if (sv && sv.w > 50) { estilo(sv.x, sv.y, sv.w, sv.h); p.dataset.solto = '1'; requestAnimationFrame(() => posiciona(sv.x, sv.y)); } } catch {}
  p.addEventListener('pointerdown', (ev) => {
    trazParaFrente(p);
    const r = p.getBoundingClientRect();
    if (ev.clientX > r.right - 20 && ev.clientY > r.bottom - 20) fixa();     // pegou a alça de redimensionar
  }, true);
  let arr = null;
  alca.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('button, select, input')) return;
    fixa(); const r = p.getBoundingClientRect(); arr = { dx: ev.clientX - r.left, dy: ev.clientY - r.top };
    alca.setPointerCapture(ev.pointerId); p.classList.add('arrastando'); ev.preventDefault();
  });
  alca.addEventListener('pointermove', (ev) => { if (arr) posiciona(ev.clientX - arr.dx, ev.clientY - arr.dy); });
  const solta = () => { if (!arr) return; arr = null; p.classList.remove('arrastando'); salva(); };
  alca.addEventListener('pointerup', solta); alca.addEventListener('pointercancel', solta);
  alca.addEventListener('dblclick', (ev) => {
    if (ev.target.closest('button, select, input')) return;
    for (const k of ['left', 'top', 'width', 'height', 'right', 'bottom', 'transform', 'maxHeight']) p.style[k] = '';
    delete p.dataset.solto; localStorageSeguro(chave, 'null');
  });
  let tz = 0; new ResizeObserver(() => { clearTimeout(tz); tz = setTimeout(salva, 300); }).observe(p);
  addEventListener('resize', () => { if (p.dataset.solto) { const r = p.getBoundingClientRect(); posiciona(r.left, r.top); } });
}
for (const id of ['painelCamadas', 'painelProps', 'painelManobra', 'painelScada', 'painelCenarios', 'painelClima'])
  tornaMovel($(id), $(id)?.querySelector('header'));
for (const id of ['painelNoite', 'legTermo', 'legZonas']) tornaMovel($(id), $(id)?.querySelector(':scope > b'));
$('btScada').addEventListener('click', () => { const on = !$('painelScada').classList.toggle('oculto'); $('btScada').classList.toggle('ativo', on); renderScada(); });
let tScada = 0;

// ---------------------------------------------------------------- falhas / trip / alarme
const defeitos = new Map();          // nó → descrição
let alarmeAtivo = false, alarmeSom = null, ultimoTrip = null;
const flashTrip = { sp: null, luz: null, t: 0 };
function preparaFlash() {
  if (flashTrip.sp) return;
  flashTrip.sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: texBrilho, color: 0xdfe8ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  flashTrip.sp.visible = false; scene.add(flashTrip.sp);
  flashTrip.luz = new THREE.PointLight(0xbcd0ff, 0, 60, 2); scene.add(flashTrip.luz);
}
function animaFlash(dt) {
  if (!flashTrip.sp || flashTrip.t <= 0) return;
  flashTrip.t -= dt; const k = Math.max(0, flashTrip.t / 0.6), r = Math.random();
  flashTrip.sp.visible = k > 0; flashTrip.sp.scale.setScalar(2 + 7 * k * (0.6 + 0.4 * r));
  flashTrip.luz.intensity = k * (noite ? 300 : 900) * (0.5 + r);
}
function somAlarme() {
  return bufferDe(1.2, (d, sr) => { for (let i = 0; i < d.length; i++) { const t = i / sr, ciclo = t % 0.6, f = ciclo < 0.3 ? 880 : 660;
    d[i] = (ciclo % 0.3 < 0.25 ? 1 : 0) * (Math.sign(Math.sin(2 * Math.PI * f * t)) * 0.4 + Math.sin(2 * Math.PI * f * 2 * t) * 0.2); } });
}
function iniciaAlarme(msg) {
  alarmeAtivo = true;
  const b = $('bannerTrip'); b.querySelector('.msg').textContent = msg; b.classList.remove('oculto');
  try { listener.context.resume(); if (!alarmeSom) { alarmeSom = new THREE.Audio(listener); alarmeSom.setBuffer(somAlarme()); alarmeSom.setLoop(true); alarmeSom.setVolume(0.35); }
    if (!alarmeSom.isPlaying) alarmeSom.play(); } catch (e) { /* sem áudio */ }
}
function reconheceAlarme() {
  if (!alarmeAtivo) return;
  alarmeAtivo = false; if (alarmeSom?.isPlaying) alarmeSom.stop();
  $('bannerTrip').classList.add('oculto');
  registraEvento('Alarme reconhecido pelo operador', 'ALARME'); verificaCenario();
}
$('bannerTrip').querySelector('button').addEventListener('click', reconheceAlarme);
function disparaTrip(alvo) {
  // alvo: { nome, nos:[...], djs:[...], onde: Vector3, prot }
  preparaFlash();
  flashTrip.sp.position.copy(alvo.onde); flashTrip.luz.position.copy(alvo.onde); flashTrip.t = 0.6;
  tocaEm('arco', 'trip', alvo.onde, 1, 25); tocaEm('djFecha', 'tripboom', alvo.onde, 1, 25);
  for (const n of alvo.nos) defeitos.set(n, alvo.nome);
  const abertos = [];
  for (const id of alvo.djs) {
    const e = ELEM[id]; if (!e || !e.fechado) continue;
    e.fechado = false; abertos.push(id);
    tocaEm('djAbre', id, e.dj3d ? new THREE.Box3().setFromObject(e.dj3d.peca).getCenter(new THREE.Vector3()) : e.pos, 1, 14);
    if (e.dj3d) { e.dj3d.tranco = 0.3; e.dj3d.mola = true; indicadorDJ(e.dj3d); }
  }
  ultimoTrip = alvo;
  registraEvento(`TRIP – ${alvo.nome}: proteção ${alvo.prot} atuou; ${abertos.join(', ') || 'DJ já aberto'} ABERTO(S)`, 'PROTEÇÃO');
  iniciaAlarme(`TRIP · ${alvo.nome} · proteção ${alvo.prot} · ${abertos.join(', ')} aberto(s)`);
  recalcula();
}
function alvoFalha(tipo) {
  if (tipo === 'TR-1' || tipo === 'TR-2') {
    const t = TRAFOS.find((x) => x.id === tipo);
    return { nome: `${tipo} – alarme crítico (relé Buchholz / 63)`, nos: [t.h, t.x], djs: tipo === 'TR-2' ? ['DJ-01', 'DG-02'] : ['DG-05'], onde: t.pos.clone().setY(t.pos.y + 1.5), prot: '63 / 87T' };
  }
  const al = tipo, dj = DJ_ALIM[al], e = ELEM[`CHMT-${al}-L`] || ELEM[dj];
  return { nome: `curto-circuito no alimentador ${NOME_ALIM[al]}`, nos: [al], djs: [dj], onde: e.pos.clone().setY(e.pos.y + 1), prot: '50/51' };
}
function confereDefeitos() {
  // religamento sobre falta → novo trip; trecho isolado → defeito liberado para manutenção
  for (const [n, nome] of defeitos) {
    if (TOPO.estadoNo(n) === 'ENERGIZADO' && ultimoTrip) {
      const djs = Object.values(ELEM).filter((e) => e.tipo === 'DJ' && e.fechado && (TOPO.mesmo(e.a, n) || TOPO.mesmo(e.b, n))).map((e) => e.id);
      disparaTrip({ ...ultimoTrip, djs: djs.length ? djs : ultimoTrip.djs, nome: `${nome} (religamento sobre falta)` });
      return;
    }
  }
  for (const [n, nome] of [...defeitos]) {
    const fechadosAdj = Object.values(ELEM).filter((e) => e.fechado && (e.a === n || e.b === n));
    if (!fechadosAdj.length) { defeitos.delete(n); registraEvento(`Defeito isolado: ${nomeNo(n)} (${nome}) – liberado para inspeção`, 'PROTEÇÃO'); }
  }
}

// ---------------------------------------------------------------- reset do estado (início dos cenários)
function resetEstado() {
  linhaRemota = true; defeitos.clear(); areasIsoladas.forEach((g) => scene.remove(g)); areasIsoladas.clear(); if (alarmeAtivo) { alarmeAtivo = false; alarmeSom?.isPlaying && alarmeSom.stop(); $('bannerTrip').classList.add('oculto'); }
  for (const [id, , , , , x] of ELEMENTOS) {
    const e = ELEM[id]; e.fechado = !x.aberta; e.terra = false; e.mov = null;
    for (const c of e.polos) { c.t = c.alvo = e.fechado ? 0 : 1; c.arco = 0; c.arcoForca = 0;
      const q = c.t * c.t * (3 - 2 * c.t); c.pivo.quaternion.setFromAxisAngle(c.eixo, q * c.ang);
      if (c.terra) { c.terra.t = c.terra.alvo = 1; c.terra.pivo.quaternion.setFromAxisAngle(c.terra.eixo, c.terra.ang); } }
    if (e.dj3d) { e.dj3d.mola = true; indicadorDJ(e.dj3d); }
  }
  esperas.length = 0; ocupado = false;
  registraEvento('Estado operativo reiniciado (configuração normal)', 'SISTEMA');
  recalcula();
}

// ---------------------------------------------------------------- cenários de treinamento
const fe = (id) => ELEM[id].fechado;
const alimsComCarga = () => Object.keys(CARGAS).filter((k) => CARGAS[k] > 0);
const CENARIOS = [
  { id: 'transf', nome: 'Cenário 1 – Transferência de carga TR-2 → TR-1',
    desc: 'Transferir a alimentação das barras P1/P2 de 23,1 kV do TR-2 para o TR-1 sem paralelismo indevido no barramento.',
    passos: [
      { txt: 'Confirme o TR-1 energizado em vazio pelo 69 kV (SC-03 fechada, DG-05 aberto).', ok: () => fe('SC-03') && TOPO.estadoNo('TR02X') === 'ENERGIZADO' && !fe('DG-05') },
      { txt: 'Abra o DG-02 (saída 23,1 kV do TR-2). As barras ficam desenergizadas.', ok: () => !fe('DG-02') },
      { txt: 'Feche o DG-05 (saída 23,1 kV do TR-1).', ok: () => fe('DG-05') },
      { txt: 'Confirme as barras P1 e P2 energizadas pelo TR-1.', ok: () => trDoNo('BP1') === 'TR-1' && TOPO.estadoNo('BP1') === 'ENERGIZADO' && TOPO.estadoNo('BP2') === 'ENERGIZADO' },
    ] },
  { id: 'loto', nome: 'Cenário 2 – Isolamento e aterramento do TR-2 (LOTO)',
    desc: 'Liberar o TR-2 para manutenção: transferir a carga, abrir os DJ de 23,1 kV e 69 kV, abrir as seccionadoras, confirmar a lâmina de terra e delimitar a área (NR-10).',
    passos: [
      { txt: 'Transfira a carga para o TR-1: abra o DG-02 e feche o DG-05.', ok: () => !fe('DG-02') && fe('DG-05') },
      { txt: 'Abra as seccionadoras CHMT-GTR1-R e CHMT-GTR1-L (23,1 kV do TR-2).', ok: () => !fe('CHMT-GTR1-R') && !fe('CHMT-GTR1-L') },
      { txt: 'Abra o DJ-01 (69 kV do TR-2).', ok: () => !fe('DJ-01') },
      { txt: 'Abra a SC-01 (lado barra 69 kV).', ok: () => !fe('SC-01') },
      { txt: 'Abra a SL-01 e confirme a lâmina de terra ATERRADA.', ok: () => !fe('SL-01') && ELEM['SL-01'].terra },
      { txt: 'Confirme o TR-2 desenergizado nos dois lados.', ok: () => TOPO.estadoNo('TR01H') !== 'ENERGIZADO' && TOPO.estadoNo('TR01X') !== 'ENERGIZADO' },
      { txt: 'Delimite a área (Manobras → Módulo AT TR-2 → 🚧 Isolar área de manutenção) para concluir a liberação NR-10.', ok: () => areasIsoladas.has('TR-2') },
    ] },
  { id: 'trip', nome: 'Cenário 3 – Atuação de proteção (Trip) no TR-2',
    desc: 'Alarme crítico no TR-2 (Buchholz): DJ-01 e DG-02 abrem sozinhos. Isole o trafo defeituoso e recomponha as barras pelo TR-1.',
    inicio: () => setTimeout(() => cenarioAtivo?.id === 'trip' && disparaTrip(alvoFalha('TR-2')), 2500),
    passos: [
      { txt: 'Reconheça o alarme (botão na faixa vermelha de TRIP).', ok: () => ultimoTrip && !alarmeAtivo },
      { txt: 'Isole o TR-2 na 23,1 kV: abra CHMT-GTR1-R e CHMT-GTR1-L.', ok: () => !fe('CHMT-GTR1-R') && !fe('CHMT-GTR1-L') },
      { txt: 'Isole o TR-2 no 69 kV: abra a SC-01 e a SL-01.', ok: () => !fe('SC-01') && !fe('SL-01') },
      { txt: 'Recomponha as barras pelo TR-1: feche o DG-05.', ok: () => fe('DG-05') },
      { txt: 'Confirme todos os alimentadores em carga energizados.', ok: () => alimsComCarga().every((k) => TOPO.estadoNo(k) === 'ENERGIZADO') },
    ] },
];
let cenarioAtivo = null, passoAtual = 0;
function iniciaCenario(id) {
  resetEstado();
  cenarioAtivo = CENARIOS.find((c) => c.id === id); passoAtual = 0;
  registraEvento(`${cenarioAtivo.nome} – iniciado`, 'CENÁRIO');
  cenarioAtivo.inicio?.();
  verificaCenario(); renderCenarios();
}
function verificaCenario() {
  if (!cenarioAtivo) return;
  let avancou = false;
  while (passoAtual < cenarioAtivo.passos.length && cenarioAtivo.passos[passoAtual].ok()) {
    registraEvento(`${cenarioAtivo.nome.split(' –')[0]}: passo ${passoAtual + 1} concluído`, 'CENÁRIO'); passoAtual++; avancou = true;
  }
  if (avancou) {
    if (passoAtual >= cenarioAtivo.passos.length) { registraEvento(`${cenarioAtivo.nome} – CONCLUÍDO`, 'CENÁRIO'); alerta(`✔ ${cenarioAtivo.nome} concluído com sucesso.`, 'info'); }
    tocaOk();
  }
  renderCenarios();
}
function tocaOk() { try { listener.context.resume(); const s = new THREE.Audio(listener);
  s.setBuffer(SONS.ok || (SONS.ok = bufferDe(0.35, (d, sr) => { for (let i = 0; i < d.length; i++) { const t = i / sr, f = t < 0.12 ? 660 : 990; d[i] = Math.sin(2 * Math.PI * f * t) * Math.exp(-((t % 0.12) / 0.09)); } })));
  s.setVolume(0.3); s.play(); } catch (e) { /* sem áudio */ } }
function renderCenarios() {
  const p = $('corpoCenarios'); if (!p || $('painelCenarios').classList.contains('oculto')) return;
  let h = '';
  if (cenarioAtivo) {
    const fim = passoAtual >= cenarioAtivo.passos.length;
    h += `<div class="cen ativo"><h4>${cenarioAtivo.nome}</h4><p>${cenarioAtivo.desc}</p><ol>` +
      cenarioAtivo.passos.map((s, i) => `<li class="${i < passoAtual ? 'ok' : i === passoAtual ? 'atual' : ''}">${i < passoAtual ? '✔ ' : ''}${s.txt}</li>`).join('') +
      `</ol>${fim ? '<p class="okfim">✔ Cenário concluído.</p>' : ''}<button data-c="sair">Encerrar cenário</button></div>`;
  }
  h += '<h4>Cenários guiados</h4>' + CENARIOS.map((c) => `<div class="cen"><b>${c.nome}</b><p>${c.desc}</p><button data-c="${c.id}">Iniciar</button></div>`).join('');
  h += `<h4>Teste livre</h4><div class="cen"><label>Falha a simular <select id="selFalha">${Object.keys(DJ_ALIM).filter((k) => k !== 'RL07').map((k) => `<option value="${k}">Curto no alimentador ${NOME_ALIM[k]}</option>`).join('')}<option value="TR-2">Alarme crítico no TR-2</option><option value="TR-1">Alarme crítico no TR-1</option></select></label>
    <button data-c="falha" class="verm">⚡ Simular Falha / Trip</button> <button data-c="reset">Reiniciar estado normal</button></div>`;
  p.innerHTML = h;
}
$('painelCenarios').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.classList.contains('fechar')) { $('painelCenarios').classList.add('oculto'); $('btCenarios').classList.remove('ativo'); return; }
  const c = b.dataset.c;
  if (c === 'sair') { registraEvento(`${cenarioAtivo.nome} – encerrado`, 'CENÁRIO'); cenarioAtivo = null; renderCenarios(); }
  else if (c === 'reset') { cenarioAtivo = null; resetEstado(); renderCenarios(); }
  else if (c === 'falha') {
    const k = $('selFalha').value, a = alvoFalha(k);
    if (!a.nos.some((n) => TOPO.estadoNo(n) === 'ENERGIZADO')) { alerta('O trecho escolhido está desenergizado – não há falta a simular.', 'info'); return; }
    disparaTrip(a);
  } else if (c) iniciaCenario(c);
});
$('btCenarios').addEventListener('click', () => { const on = !$('painelCenarios').classList.toggle('oculto'); $('btCenarios').classList.toggle('ativo', on);
  if (on) { $('painelProps').classList.add('oculto'); $('btProps').classList.remove('ativo'); } renderCenarios(); });

// ---------------------------------------------------------------- termografia (paleta Ironbow)
const IRONBOW = [[0, 0x0b0420], [0.15, 0x2a0a5e], [0.33, 0x7a1590], [0.5, 0xc4306a], [0.66, 0xec6a1c], [0.82, 0xf8c63a], [1, 0xffffff]];
const _ca = new THREE.Color(), _cb = new THREE.Color();
function corIronbow(T) {
  const t = THREE.MathUtils.clamp((T - 20) / 70, 0, 1);
  for (let i = 1; i < IRONBOW.length; i++) if (t <= IRONBOW[i][0]) {
    const [t0, c0] = IRONBOW[i - 1], [t1, c1] = IRONBOW[i]; return _ca.setHex(c0).lerp(_cb.setHex(c1), (t - t0) / (t1 - t0)).clone(); }
  return new THREE.Color(0xffffff);
}
function correnteNo(n) {
  if (TOPO.estadoNo(n) !== 'ENERGIZADO') return { I: 0, In: 1, en: false };
  const m = n.match(/^(AL\d+|RL\d+)[AB]?$/);
  if (m) return { I: tele.alim[m[1]]?.I || 0, In: 150, en: true };
  if (/^(LINHA|BL_|B69)/.test(n)) return { I: tele.lt, In: IAT(S_NOM_TR), en: true };
  if (/^(T1_|TR01H)/.test(n)) return { I: tele.tr['TR-2'].I69, In: IAT(S_NOM_TR), en: true };
  if (n === 'TR02H') return { I: tele.tr['TR-1'].I69, In: IAT(S_NOM_TR), en: true };
  const tr = trDoNo(n); return { I: tr ? tele.tr[tr].I23 : 0, In: IMT(S_NOM_TR), en: true };
}
const tempNo = (n) => { const c = correnteNo(n); return c.en ? 29 + 52 * Math.pow(Math.min(1.3, c.I / c.In), 2) : 23; };
let termo = false, salvoTermo = null, tTermo = 0;
const matFrio = new THREE.MeshLambertMaterial({ color: 0x241a52, emissive: 0x0d0726 });
const matsTermo = new Map();
const VS_TERMO = `varying vec3 vN; varying vec3 vV;
void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const FS_TERMO = `uniform vec3 cor; uniform vec3 rim; uniform float forca; varying vec3 vN; varying vec3 vV;
void main() { float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2); gl_FragColor = vec4(cor + rim * f * forca, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
function matTermo(T) {                  // Ironbow + contorno térmico (rim light) nos objetos aquecidos
  const k = Math.round(T);
  if (!matsTermo.has(k)) {
    const c = corIronbow(k), r = corIronbow(Math.min(95, k + 22));
    matsTermo.set(k, new THREE.ShaderMaterial({ vertexShader: VS_TERMO, fragmentShader: FS_TERMO,
      uniforms: { cor: { value: c }, rim: { value: r }, forca: { value: k > 35 ? 1.0 : 0.25 } }, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  }
  return matsTermo.get(k);
}
const quentes = [];      // { malha, temp:()=>T, camadaOrig }
function preparaQuentes() {
  quentes.length = 0;
  for (const t of TRAFOS) for (const peca of pecas) {
    const nm = peca.userData.info?.nome || ''; if (!t.re.test(nm)) continue;
    const bucha = /\.BU-/.test(nm), rad = /RAD|VENT/.test(nm);
    peca.traverse((m) => m.isMesh && quentes.push({ malha: m, temp: () => { const tt = tele.tr[t.id]; if (!tt.en) return 23; return bucha ? tt.T + 6 : rad ? tt.T - 6 : tt.T - 2; } }));
  }
  for (const e of Object.values(ELEM)) {
    if (e.tipo === 'DJ' && e.dj3d) e.dj3d.peca.traverse((m) => m.isMesh && quentes.push({ malha: m, temp: () => (e.fechado ? Math.max(tempNo(e.a), tempNo(e.b)) - 3 : 24) }));
    for (const c of e.polos) quentes.push({ malha: c.lam, temp: () => (e.fechado ? Math.max(tempNo(e.a), tempNo(e.b)) + 2 : Math.max(tempNo(e.a), tempNo(e.b)) - 4) });
  }
}
function aplicaTermo() {
  if (!termo) return;
  for (const q of quentes) q.malha.material = matTermo(q.temp());
  // condutores: camada de realce na cor da temperatura
  const nos = new Set(condutores.map((c) => c.no));
  for (const n of nos) {
    if (!realces.has(n)) { realceNo(n); realceNo(null); }
    const mat = matTermo(tempNo(n));
    realces.get(n)?.forEach((m) => { m.material = mat; m.visible = true; });
  }
  let max = { T: 0, nome: '' };
  for (const [k, t] of Object.entries(tele.tr)) if (t.en && t.T + 6 > max.T) max = { T: t.T + 6, nome: `${k} – bucha` };
  for (const n of nos) { const T = tempNo(n); if (T > max.T) max = { T, nome: nomeNo(n) }; }
  $('legTermo').querySelector('.max').textContent = `Ponto mais quente: ${max.nome} · ${fmt(max.T, 1)} °C`;
}
function alternaTermo() {
  termo = !termo;
  $('btTermo').classList.toggle('ativo', termo); $('legTermo').classList.toggle('oculto', !termo);
  if (termo) {
    if (!quentes.length) preparaQuentes();
    salvoTermo = { bg: scene.background, env: scene.environmentIntensity ?? 1, sky: sky.visible, fog: scene.fog.color.getHex(), grama: grama?.visible, mats: new Map() };
    scene.background = new THREE.Color(0x05030c); scene.environmentIntensity = 0.15; sky.visible = false; scene.fog.color.setHex(0x05030c);
    if (grama) grama.visible = false;
    modelo.traverse((m) => { if (!m.isMesh || m.userData.realce) return; salvoTermo.mats.set(m, m.material); m.material = matFrio; });
    for (const q of quentes) { q.camada = q.malha.layers.mask; q.malha.layers.set(0); }
    aplicaTermo();
    registraEvento('Modo termografia (FLIR) ativado', 'SISTEMA');
  } else {
    for (const [m, mat] of salvoTermo.mats) m.material = mat;
    for (const q of quentes) { q.malha.layers.mask = q.camada; }
    realces.forEach((l) => l.forEach((m) => (m.visible = false)));
    for (const [n, l] of realces) l.forEach((m) => (m.material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })));
    scene.background = salvoTermo.bg; scene.environmentIntensity = salvoTermo.env; sky.visible = salvoTermo.sky; scene.fog.color.setHex(salvoTermo.fog);
    if (grama) grama.visible = salvoTermo.grama;
    if (noHover) realceNo(noHover);
  }
}
$('btTermo').addEventListener('click', alternaTermo);

// ---------------------------------------------------------------- laço da Etapa 2 (chamado a cada quadro)
function animaEtapa2(dt) {
  atualizaTemperaturas(dt); animaFlash(dt); monitoraProximidade(dt);
  tScada += dt;
  if (tScada > 0.5) { tScada = 0; renderScada(); if (termo) aplicaTermo(); }
}

// ================================================================ ETAPA 4 – SEGURANÇA DO TRABALHO (NR-10)
// Raios do Anexo II da NR-10 (Tabela 1 – Raios de delimitação de zonas de risco, controlada e livre):
//   faixa ≥ 60 e < 70 kV → Rr 0,90 m · Rc 1,90 m  (69 kV)    |   faixa ≥ 20 e < 30 kV → Rr 0,56 m · Rc 1,56 m  (23,1 kV)
// (o roteiro pedia 1,00 / 3,00 m para 69 kV; 1,00 m é o Rr da faixa 70–110 kV – mantida a tabela da norma)
const NR10 = { AT: { rr: 0.90, rc: 1.90, kv: '69 kV' }, MT: { rr: 0.56, rc: 1.56, kv: '23,1 kV' } };
const NOS_AT = /^(LINHA|BL_|B69|T1_|TR0[12]H)/;
const setorNo = (n) => (NOS_AT.test(n) ? 'AT' : 'MT');
let zonasOn = false;
const segVivos = [];            // { a: Vector3, b: Vector3, no }
const grupoZonas = new THREE.Group(); grupoZonas.name = 'Zonas NR-10'; grupoZonas.visible = false; scene.add(grupoZonas);
const matZona = {
  risco: new THREE.MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.13, depthWrite: false }),
  controlada: new THREE.MeshBasicMaterial({ color: 0xffd400, transparent: true, opacity: 0.05, depthWrite: false, side: THREE.DoubleSide }),
  segura: new THREE.MeshBasicMaterial({ color: 0x22dd66, transparent: true, opacity: 0.06, depthWrite: false }),
};
const zonasPorNo = new Map();    // no → { risco, controlada, segura }
function eixoDaMalha(m) {        // polilinha aproximada do condutor (pontos extremos + centróides por faixa)
  const p = m.geometry.attributes.position, n = p.count; if (!n) return [];
  m.updateMatrixWorld(true);
  const pts = []; const passo = Math.max(1, Math.floor(n / 400));
  for (let i = 0; i < n; i += passo) pts.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld));
  const c = pts.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(pts.length);
  let A = pts[0]; for (const v of pts) if (v.distanceTo(c) > A.distanceTo(c)) A = v;
  let B = pts[0]; for (const v of pts) if (v.distanceTo(A) > B.distanceTo(A)) B = v;
  const L = A.distanceTo(B); if (L < 0.05) return [[c.clone(), c.clone()]];
  const k = Math.min(8, Math.max(1, Math.round(L / 3))), d = B.clone().sub(A).normalize(), bins = Array.from({ length: k }, () => []);
  for (const v of pts) { const t = THREE.MathUtils.clamp(v.clone().sub(A).dot(d) / L, 0, 0.9999); bins[Math.floor(t * k)].push(v); }
  const cent = [A.clone()];
  for (const b of bins) if (b.length) cent.push(b.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(b.length));
  cent.push(B.clone());
  const segs = []; for (let i = 0; i < cent.length - 1; i++) segs.push([cent[i], cent[i + 1]]);
  return segs;
}
function noDeEquip(nome) {       // partes vivas de equipamentos (cabeças de TC/TP/PR, buchas dos trafos)
  let m;
  if ((m = nome.match(/^TR-0([13])\.BU-([HX])/))) return (m[1] === '1' ? 'TR01' : 'TR02') + m[2];
  if ((m = nome.match(/^TC-0?(\d+)$/))) { const n = +m[1]; return n <= 3 ? 'TR01H' : n <= 6 ? 'TR02H' : 'LINHA'; }
  if ((m = nome.match(/^PR-0?(\d+)$/))) { const n = +m[1]; return n <= 6 ? 'B69' : 'LINHA'; }
  if (/^TP-01$/.test(nome)) return 'LINHA';
  if ((m = nome.match(/^TCMT-(AL\d+|GTR[12]|GT2|IB)\./))) return { GTR1: 'G1B', GTR2: 'G2B', GT2: 'GT2B', IB: 'IBB' }[m[1]] || m[1] + 'B';
  if ((m = nome.match(/^PRMT-(AL\d+)\./))) return m[1];
  return null;
}
function montaZonas() {
  segVivos.length = 0; grupoZonas.clear(); zonasPorNo.clear();
  const porNo = new Map(), add = (no, a, b) => { segVivos.push({ a, b, no }); if (!porNo.has(no)) porNo.set(no, []); porNo.get(no).push([a, b]); };
  for (const c of condutores) for (const m of c.malhas) for (const [a, b] of eixoDaMalha(m)) add(c.no, a, b);
  for (const e of Object.values(ELEM)) for (const c of e.polos) {      // lâminas e contatos das chaves (dos dois lados)
    for (const [a, b] of eixoDaMalha(c.lam)) { add(e.a, a, b); if (e.b !== e.a) add(e.b, a.clone(), b.clone()); }
  }
  for (const e of Object.values(ELEM)) if (e.tipo === 'DJ' && e.dj3d) {  // polos do DJ: topo do equipamento
    const bx = new THREE.Box3().setFromObject(e.dj3d.peca), c = bx.getCenter(new THREE.Vector3());
    const a = new THREE.Vector3(c.x, bx.max.y - 0.3, c.z), b = new THREE.Vector3(c.x, bx.max.y - 1.2, c.z);
    add(e.a, a, b); add(e.b, a.clone(), b.clone());
  }
  for (const peca of pecas) {
    const no = noDeEquip(peca.userData.info?.nome || ''); if (!no) continue;
    const bx = new THREE.Box3().setFromObject(peca), c = bx.getCenter(new THREE.Vector3()), topo = new THREE.Vector3(c.x, bx.max.y - 0.15, c.z);
    add(no, topo, topo.clone().setY(topo.y - 0.3));
  }
  for (const [no, segs] of porNo) {
    const s = NR10[setorNo(no)], geo = { risco: [], controlada: [], segura: [] };
    for (const [a, b] of segs) {
      const L = a.distanceTo(b), meio = a.clone().add(b).multiplyScalar(0.5), q = new THREE.Quaternion();
      if (L > 1e-3) q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      for (const [z, r] of [['risco', s.rr], ['controlada', s.rc], ['segura', s.rc]]) {
        const g = new THREE.CapsuleGeometry(r, Math.max(0.001, L), 3, 10); g.applyQuaternion(q); g.translate(meio.x, meio.y, meio.z);
        g.deleteAttribute('uv'); geo[z].push(g);
      }
    }
    const grp = {};
    for (const z of ['risco', 'controlada', 'segura']) {
      const g = mergeGeometries(geo[z], false); geo[z].forEach((x) => x.dispose());
      const m = new THREE.Mesh(g, matZona[z]); m.renderOrder = z === 'risco' ? 3 : 2; m.raycast = () => {}; grupoZonas.add(m); grp[z] = m;
    }
    zonasPorNo.set(no, grp);
  }
}
function atualizaZonas() {
  if (!zonasOn) return;
  for (const [no, g] of zonasPorNo) {
    const st = TOPO.estadoNo(no), en = st === 'ENERGIZADO' || st === 'CURTO';
    g.risco.visible = en; g.controlada.visible = en; g.segura.visible = !en;
  }
}
function alternaZonas() {
  zonasOn = !zonasOn;
  if (zonasOn && !zonasPorNo.size) montaZonas();
  grupoZonas.visible = zonasOn; $('btZonas').classList.toggle('ativo', zonasOn); $('legZonas').classList.toggle('oculto', !zonasOn);
  atualizaZonas();
  registraEvento(`Visualização das zonas NR-10 ${zonasOn ? 'ATIVADA' : 'desativada'} (69 kV: Rr ${fmt(NR10.AT.rr, 2)} / Rc ${fmt(NR10.AT.rc, 2)} m · 23,1 kV: Rr ${fmt(NR10.MT.rr, 2)} / Rc ${fmt(NR10.MT.rc, 2)} m)`, 'NR-10');
}
$('btZonas').addEventListener('click', alternaZonas);

// ---------------------------------------------------------------- distância às partes vivas (modo pedestre)
const _ab = new THREE.Vector3(), _ap = new THREE.Vector3();
function distSeg(p, a, b) { _ab.subVectors(b, a); const L2 = _ab.lengthSq(); const t = L2 ? THREE.MathUtils.clamp(_ap.subVectors(p, a).dot(_ab) / L2, 0, 1) : 0; return p.distanceTo(_ap.copy(a).addScaledVector(_ab, t)); }
function proximidade(p) {        // menor folga (distância − raio) em relação às zonas de partes energizadas
  if (!segVivos.length) montaZonas();
  let pior = { folgaR: Infinity, folgaC: Infinity, no: null };
  for (const s of segVivos) {
    const st = TOPO.estadoNo(s.no); if (st !== 'ENERGIZADO' && st !== 'CURTO') continue;
    const z = NR10[setorNo(s.no)], d = distSeg(p, s.a, s.b);
    if (d - z.rr < pior.folgaR) pior = { ...pior, folgaR: d - z.rr, no: s.no };
    if (d - z.rc < pior.folgaC) pior.folgaC = d - z.rc, pior.noC = s.no;
  }
  return pior;
}
function pontosCorpo(cabeca) { return [cabeca.clone(), cabeca.clone().setY(cabeca.y - 0.45), cabeca.clone().setY(cabeca.y + 0.35)]; } // cabeça, ombro, mão erguida
bloqueioNR10 = (orig, dir, dist) => {             // barreira física: não deixa entrar na zona de risco energizada
  const novo = new THREE.Vector3(orig.x, baseY ?? orig.y, orig.z).addScaledVector(dir.clone().normalize(), dist + 0.1);
  for (const p of pontosCorpo(novo)) if (proximidade(p).folgaR < 0) { avisoRisco(); return true; }
  return false;
};
let estadoProx = 'livre', tProx = 0, ultimoAvisoRisco = 0;
function avisoRisco() {
  const agora = performance.now(); if (agora - ultimoAvisoRisco < 2500) return; ultimoAvisoRisco = agora;
  alerta('PERIGO FATAL NR-10: Invasão da Zona de Risco energizada! Arco elétrico / Choque de alta tensão.', 'erro');
  try { listener.context.resume(); const s = new THREE.Audio(listener); s.setBuffer(SONS.alarmeNR || (SONS.alarmeNR = bufferDe(1.0, (d, sr) => { for (let i = 0; i < d.length; i++) { const t = i / sr; d[i] = Math.sign(Math.sin(2 * Math.PI * (1400 + 500 * Math.sin(2 * Math.PI * 6 * t)) * t)) * 0.5 * (t % 0.25 < 0.2 ? 1 : 0); } })));
    s.setVolume(0.45); s.play(); } catch (e) { /* sem áudio */ }
  registraEvento('INVASÃO DA ZONA DE RISCO (pedestre) – avanço bloqueado', 'NR-10');
}
function monitoraProximidade(dt) {
  if (modo !== 'caminhada') { estadoProx = 'livre'; return; }
  tProx += dt; if (tProx < 0.2) return; tProx = 0;
  let pior = { folgaR: Infinity, folgaC: Infinity };
  for (const p of pontosCorpo(camera.position)) { const r = proximidade(p); if (r.folgaR < pior.folgaR) pior.folgaR = r.folgaR; if (r.folgaC < pior.folgaC) { pior.folgaC = r.folgaC; pior.noC = r.noC; } }
  const novo = pior.folgaR < 0 ? 'risco' : pior.folgaC < 0 ? 'controlada' : 'livre';
  if (novo !== estadoProx) {
    if (novo === 'controlada') {
      const kv = NR10[setorNo(pior.noC)].kv;
      alerta(`ATENÇÃO NR-10: Você entrou na Zona Controlada (${kv}). Acesso restrito a profissionais autorizados.`, 'aviso');
      registraEvento(`Entrada na Zona Controlada ${kv} (${nomeNo(pior.noC)})`, 'NR-10');
    } else if (novo === 'risco') avisoRisco();
    estadoProx = novo;
  }
}

// ---------------------------------------------------------------- isolamento e sinalização da área de manutenção (TR)
const areasIsoladas = new Map();     // tr → Group
function texZebra() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 16; const g = c.getContext('2d');
  for (let i = -16; i < 144; i += 16) { g.fillStyle = (i / 16) % 2 ? '#111' : '#ffd400'; g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 16, 0); g.lineTo(i + 8, 16); g.lineTo(i - 8, 16); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function texPlaca() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 320; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 320); g.fillStyle = '#e01b1b'; g.fillRect(0, 0, 512, 80);
  g.fillStyle = '#fff'; g.font = 'bold 52px Arial'; g.textAlign = 'center'; g.fillText('ATENÇÃO', 256, 60);
  g.fillStyle = '#111'; g.font = 'bold 34px Arial'; g.fillText('ÁREA ISOLADA E ATERRADA', 256, 140);
  g.fillText('MANUTENÇÃO AUTORIZADA', 256, 190); g.font = '24px Arial'; g.fillText('NR-10 · Não remover a sinalização', 256, 250);
  g.strokeStyle = '#e01b1b'; g.lineWidth = 10; g.strokeRect(5, 5, 502, 310);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const condicaoLiberacao = {
  'TR-2': () => TOPO.estadoNo('TR01H') !== 'ENERGIZADO' && TOPO.estadoNo('TR01X') !== 'ENERGIZADO' && !fe('DJ-01') && !fe('SL-01') && ELEM['SL-01'].terra && !fe('DG-02') && !fe('CHMT-GTR1-R') && !fe('CHMT-GTR1-L') && !fe('SC-02') && !fe('CHT-GTR1'),
  'TR-1': () => TOPO.estadoNo('TR02H') !== 'ENERGIZADO' && TOPO.estadoNo('TR02X') !== 'ENERGIZADO' && !fe('SC-03') && !fe('DG-05') && !fe('CHMT-GTR2-R') && !fe('CHMT-GTR2-L') && !fe('CHT-GTR2'),
};
function isolaArea(tr) {
  if (areasIsoladas.has(tr)) { scene.remove(areasIsoladas.get(tr)); areasIsoladas.delete(tr); registraEvento(`${tr}: delimitação da área de manutenção RETIRADA`, 'NR-10'); verificaCenario(); renderPainel(); return; }
  if (!condicaoLiberacao[tr]()) {
    alerta(`NR-10: o ${tr} ainda não está isolado e aterrado (abra DJ, seccionadoras e by-pass dos dois lados${tr === 'TR-2' ? ' e confirme a lâmina de terra da SL-01' : ''}).`, 'aviso'); bip(); return;
  }
  const t = TRAFOS.find((x) => x.id === tr), bx = new THREE.Box3();
  for (const peca of pecas) if (t.re.test(peca.userData.info?.nome || '')) bx.union(new THREE.Box3().setFromObject(peca));
  bx.expandByVector(new THREE.Vector3(1.6, 0, 1.6));
  const y0 = (pontoNoChao((bx.min.x + bx.max.x) / 2, (bx.min.z + bx.max.z) / 2) ?? bx.min.y) + 0.0;
  const g = new THREE.Group(); g.name = `Área isolada ${tr}`;
  const cantos = [[bx.min.x, bx.min.z], [bx.max.x, bx.min.z], [bx.max.x, bx.max.z], [bx.min.x, bx.max.z]];
  const matCone = new THREE.MeshStandardMaterial({ color: 0xff6a00, roughness: 0.6 }), matFaixa = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, emissive: 0x333333 });
  const matPed = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5 }), zeb = texZebra();
  const cone = (x, z) => { const c = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.7, 14), matCone); c.position.set(x, y0 + 0.35, z);
    const f = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.105, 0.12, 14), matFaixa); f.position.set(x, y0 + 0.4, z);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.03, 0.38), matCone); b.position.set(x, y0 + 0.015, z); g.add(c, f, b); };
  const pedestal = (x, z) => { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 8), matPed); p.position.set(x, y0 + 0.5, z);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.06, 16), matPed); b.position.set(x, y0 + 0.03, z); g.add(p, b); };
  for (let i = 0; i < 4; i++) {
    const [x0, z0] = cantos[i], [x1, z1] = cantos[(i + 1) % 4], L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / 2));
    for (let k = 0; k < n; k++) { const t2 = k / n; pedestal(x0 + (x1 - x0) * t2, z0 + (z1 - z0) * t2); }
    for (let k = 0; k < n; k++) { const t2 = (k + 0.5) / n; cone(x0 + (x1 - x0) * t2 + (z1 - z0) / L * 0.35, z0 + (z1 - z0) * t2 - (x1 - x0) / L * 0.35); }
    const tz = zeb.clone(); tz.repeat.set(L / 0.5, 1); tz.needsUpdate = true;
    const fita = new THREE.Mesh(new THREE.PlaneGeometry(L, 0.07), new THREE.MeshBasicMaterial({ map: tz, side: THREE.DoubleSide }));
    fita.position.set((x0 + x1) / 2, y0 + 0.9, (z0 + z1) / 2); fita.rotation.y = -Math.atan2(z1 - z0, x1 - x0); g.add(fita);
  }
  const placa = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.5), new THREE.MeshStandardMaterial({ map: texPlaca(), side: THREE.DoubleSide, roughness: 0.5 }));
  const [px, pz] = [(bx.min.x + bx.max.x) / 2, bx.max.z + 0.4];
  placa.position.set(px, y0 + 1.35, pz); g.add(placa);
  const haste = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 8), matPed); haste.position.set(px, y0 + 0.55, pz - 0.02); g.add(haste);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.raycast = () => {}; } });
  scene.add(g); areasIsoladas.set(tr, g);
  registraEvento(`${tr}: área ISOLADA E ATERRADA – delimitação física instalada (cones, fita zebrada e placa). Manutenção autorizada.`, 'NR-10');
  alerta(`✔ ${tr}: área isolada e sinalizada – manutenção autorizada (NR-10).`, 'info'); tocaOk();
  verificaCenario(); renderPainel();
}
function confereAreas() {           // se o trafo for reenergizado, a liberação perde a validade
  for (const [tr] of [...areasIsoladas]) if (!condicaoLiberacao[tr]()) {
    scene.remove(areasIsoladas.get(tr)); areasIsoladas.delete(tr);
    registraEvento(`${tr}: condição de isolamento desfeita – delimitação retirada e liberação CANCELADA`, 'NR-10'); alerta(`NR-10: a liberação do ${tr} foi cancelada (equipamento não está mais isolado/aterrado).`, 'aviso');
  }
}

// ---------------------------------------------------------------- relatório operativo e de segurança
const inicioSessao = new Date();
window.exportaRelatorio = function () {
  const agora = new Date(), L = [];
  const lin = (t = '') => L.push(t), sep = () => lin('-'.repeat(96));
  const cont = (tipo) => eventos.filter((e) => e.tipo === tipo).length;
  lin('SE CERRO LARGO 69 / 23,1 kV – RELATÓRIO OPERATIVO E DE SEGURANÇA (SIMULADOR 3D)'); sep();
  lin(`Gerado em: ${agora.toLocaleString('pt-BR')}`); lin(`Início da sessão: ${inicioSessao.toLocaleString('pt-BR')}   Duração: ${Math.round((agora - inicioSessao) / 60000)} min`);
  lin('Fonte da topologia: 69 kV conforme modelo BIM; 23,1 kV conforme unifilar CLA-EL-086 rev00. Valores de telemetria SIMULADOS.');
  lin(`Zonas NR-10 (Anexo II): 69 kV Rr ${fmt(NR10.AT.rr, 2)} m / Rc ${fmt(NR10.AT.rc, 2)} m · 23,1 kV Rr ${fmt(NR10.MT.rr, 2)} m / Rc ${fmt(NR10.MT.rc, 2)} m`);
  sep(); lin('RESUMO');
  lin(`Manobras: ${cont('MANOBRA')}   Bloqueios por intertravamento: ${cont('BLOQUEIO')}   Atuações de proteção: ${cont('PROTEÇÃO')}   Alarmes: ${cont('ALARME')}`);
  lin(`Eventos NR-10: ${cont('NR-10')}   Eventos de cenário: ${cont('CENÁRIO')}`);
  lin(`Cenário ativo: ${cenarioAtivo ? `${cenarioAtivo.nome} – passo ${Math.min(passoAtual + 1, cenarioAtivo.passos.length)}/${cenarioAtivo.passos.length}${passoAtual >= cenarioAtivo.passos.length ? ' (CONCLUÍDO)' : ''}` : 'nenhum'}`);
  lin(`Áreas isoladas para manutenção: ${[...areasIsoladas.keys()].join(', ') || 'nenhuma'}`);
  lin(`Defeitos ativos: ${[...defeitos].map(([n, d]) => `${nomeNo(n)} (${d})`).join('; ') || 'nenhum'}`);
  sep(); lin('ESTADO FINAL DOS TRANSFORMADORES');
  for (const [k, t] of Object.entries(tele.tr)) lin(`${k}: ${t.en ? 'LIGADO (ENERGIZADO)' : 'DESLIGADO (DESENERGIZADO)'} · ${fmt(t.S, 2)} MVA · 69 kV ${fmt(t.I69)} A · 23,1 kV ${fmt(t.I23)} A · óleo ${fmt(t.T, 1)} °C · ventilação ${t.vent ? 'ligada' : 'desligada'}`);
  sep(); lin('ESTADO FINAL DOS EQUIPAMENTOS');
  lin('Equipamento'.padEnd(14) + 'Tipo'.padEnd(20) + 'Vão'.padEnd(34) + 'Posição'.padEnd(26) + 'Condição elétrica');
  for (const e of Object.values(ELEM)) { const t = textoEtiqueta(e), v = VAOS.find((x) => x.id === e.vao);
    lin(e.id.padEnd(14) + (TIPO_TXT[e.tipo] || e.tipo).padEnd(20) + (v ? v.nome : e.vao).slice(0, 32).padEnd(34) + t.pos.padEnd(26) + t.en); }
  sep(); lin('TRECHOS (BARRAMENTOS E CONDUTORES)');
  for (const n of [...TOPO.nos].sort()) lin(nomeNo(n).padEnd(56) + TOPO.estadoNo(n));
  sep(); lin('REGISTRO CRONOLÓGICO DE EVENTOS (SOE)');
  for (const e of eventos) lin(`[${e.h}] ${e.tipo.padEnd(10)} ${e.txt}`);
  sep(); lin('Simulador de treinamento – não substitui procedimentos operativos, ordens de manobra nem a análise de risco da concessionária.');
  const nomeArq = `Relatorio_SE_Cerro_Largo_${agora.toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`, texto = '\ufeff' + L.join('\r\n');
  const baixa = () => { const blob = new Blob([texto], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nomeArq; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const inv = window.__TAURI__?.core?.invoke;
  if (APP && inv) inv('salvar_relatorio', { nome: nomeArq, conteudo: texto })     // app desktop: grava direto na pasta Downloads
    .then((c) => alerta(`Relatório salvo em: ${c}`, 'info')).catch((e) => { console.warn('salvar_relatorio', e); baixa(); });
  else baixa();
  registraEvento('Relatório operativo e de segurança exportado', 'SISTEMA');
};

// ================================================================ ETAPA 6 – ACABAMENTO CINEMATOGRÁFICO
// ---- brisa nos cabos flexíveis (oscilação senoidal sutil no vertex shader; desligada no modo Leve)
const ventoU = { tempo: { value: 0 }, escala: { value: 1 } };
const matsVento = new Map();
function materialVento(mat, amp) {
  const k = mat.uuid + '|' + amp; if (matsVento.has(k)) return matsVento.get(k);
  const m = mat.clone(); m.userData = { ...mat.userData };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tempo = ventoU.tempo; sh.uniforms.escalaVento = ventoU.escala;
    sh.vertexShader = 'uniform float tempo; uniform float escalaVento;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float aV = ${amp.toFixed(3)} * escalaVento;
      transformed.x += sin(tempo * 1.15 + position.x * 0.31 + position.z * 0.23) * aV;
      transformed.z += cos(tempo * 0.93 + position.x * 0.27 - position.z * 0.19) * aV * 0.7;
      transformed.y += sin(tempo * 1.37 + position.z * 0.41) * aV * 0.25;`);
  };
  m.customProgramCacheKey = () => 'vento' + amp;
  matsVento.set(k, m); return m;
}
function preparaVento() {
  for (const peca of pecas) {
    const nm = peca.userData.info?.nome || '';
    const amp = /^(C69-|C25-|B69-)/.test(nm) ? 0.035 : /^J-/.test(nm) ? 0.008 : 0;
    if (!amp) continue;
    peca.traverse((m) => { if (m.isMesh && !Array.isArray(m.material)) m.material = materialVento(m.material, amp); });
  }
}

// ---- partículas de poeira / atmosfera (Points leve)
let poeira = null;
function criaPoeira() {
  if (poeira) { scene.remove(poeira); poeira.geometry.dispose(); }
  const N = 1400, pos = new Float32Array(N * 3), fase = new Float32Array(N), r = Math.max(raio * 0.55, 25);
  for (let i = 0; i < N; i++) { pos[i * 3] = centro.x + (Math.random() - 0.5) * 2 * r; pos[i * 3 + 1] = 0.3 + Math.random() * 9; pos[i * 3 + 2] = centro.z + (Math.random() - 0.5) * 2 * r; fase[i] = Math.random() * 100; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('fase', new THREE.BufferAttribute(fase, 1));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { tempo: ventoU.tempo, cor: { value: new THREE.Color(0xffe2b8) }, op: { value: 0.35 }, escala: { value: innerHeight * 0.5 } },
    vertexShader: `attribute float fase; uniform float tempo; uniform float escala; varying float vA;
      void main(){ vec3 p = position; p.x += sin(tempo*0.13 + fase)*1.4; p.y += sin(tempo*0.21 + fase*1.7)*0.6; p.z += cos(tempo*0.11 + fase*0.7)*1.4;
        vec4 mv = modelViewMatrix * vec4(p,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(escala * 0.035 / -mv.z, 0.0, 6.0);
        vA = 0.5 + 0.5*sin(tempo*0.7 + fase*3.0); }`,
    fragmentShader: `uniform vec3 cor; uniform float op; varying float vA;
      void main(){ vec2 c = gl_PointCoord - 0.5; float d = dot(c,c); if (d > 0.25) discard; gl_FragColor = vec4(cor, op * vA * (1.0 - d*4.0)); }` });
  poeira = new THREE.Points(g, m); poeira.frustumCulled = false; poeira.name = 'Poeira'; poeira.visible = !leve; scene.add(poeira);
}

// ---- cones de luz volumétrica dos projetores (modo noite)
const matCone = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  uniforms: { cor: { value: new THREE.Color(0xfff0d6) }, forca: { value: 0.11 } },
  vertexShader: `varying float vT; varying vec3 vN; varying vec3 vV;
    void main(){ vT = uv.y; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform vec3 cor; uniform float forca; varying float vT; varying vec3 vN; varying vec3 vV;
    void main(){ float borda = pow(abs(dot(normalize(vN), normalize(vV))), 1.6); float ao_longo = pow(vT, 1.8);
      gl_FragColor = vec4(cor, forca * borda * ao_longo); }` });
function criaConesLuz() {
  if (!luzesNoite || luzesNoite.userData.cones) return;
  const g = new THREE.Group(); g.name = 'Cones volumétricos';
  for (const p of dadosLuz.projetores) {
    const pos = new THREE.Vector3(p.p[0], p.p[1] + 0.05, -p.p[2]), dir = new THREE.Vector3(p.d[0], 0, -p.d[1]).normalize(), h = p.p[1];
    const alvo = h > 3 ? pos.clone().addScaledVector(dir, Math.max(8, h * 3)).setY(0) : pos.clone().addScaledVector(dir, 15).setY(4);
    const eixo = alvo.clone().sub(pos), L = Math.min(eixo.length(), 26);
    const geo = new THREE.ConeGeometry(L * Math.tan(Math.PI / 6) * 0.85, L, 24, 1, true); geo.translate(0, -L / 2, 0);   // vértice na lente
    const c = new THREE.Mesh(geo, matCone); c.position.copy(pos);
    c.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), eixo.normalize()); c.raycast = () => {}; c.renderOrder = 5;
    g.add(c);
  }
  luzesNoite.add(g); luzesNoite.userData.cones = g; g.visible = !leve;
}

// ---- luzes de sinalização (vermelho = fechado / verde = aberto) nos painéis locais dos equipamentos
const leds = [];
const matLed = { fech: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.25, 0.2), toneMapped: false }), abe: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 3.5, 0.6), toneMapped: false }) };
function criaLeds() {
  leds.forEach((l) => l.m.parent?.remove(l.m)); leds.length = 0;
  const geo = new THREE.SphereGeometry(0.035, 10, 8);
  for (const e of Object.values(ELEM)) {
    let alvo = null;
    for (const peca of pecas) { const nm = peca.userData.info?.nome || ''; if (nm === e.id + '.CMD' || (e.tipo === 'DJ' && nm === e.id)) { alvo = peca; break; } }
    if (!alvo) continue;
    const b = new THREE.Box3().setFromObject(alvo), c = b.getCenter(new THREE.Vector3());
    const m = new THREE.Mesh(geo, matLed.fech); m.raycast = () => {};
    m.position.set(c.x, e.tipo === 'DJ' ? b.min.y + (b.max.y - b.min.y) * 0.42 : b.max.y - 0.08, b.max.z + 0.02);
    scene.add(m); leds.push({ e, m });
  }
}
function atualizaLeds() { for (const l of leds) l.m.material = l.e.fechado ? matLed.fech : matLed.abe; }

// ---- micro-desgaste: manchas de óleo e marcas de rodas sob os trafos
function texMancha() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'), r = rng(42);
  for (let k = 0; k < 26; k++) { const x = 256 + (r() - 0.5) * 300, y = 256 + (r() - 0.5) * 360, rad = 20 + r() * 90, a = 0.08 + r() * 0.22;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, `rgba(18,14,8,${a})`); gr.addColorStop(0.7, `rgba(25,20,12,${a * 0.6})`); gr.addColorStop(1, 'rgba(25,20,12,0)');
    g.fillStyle = gr; g.beginPath(); g.ellipse(x, y, rad, rad * (0.6 + r() * 0.6), r() * 3, 0, 7); g.fill(); }
  for (let k = 0; k < 10; k++) { const x = 140 + r() * 230, y0 = 120 + r() * 120; g.strokeStyle = `rgba(15,10,5,${0.15 + r() * 0.2})`; g.lineWidth = 2 + r() * 4;
    g.beginPath(); g.moveTo(x, y0); g.bezierCurveTo(x + (r() - 0.5) * 30, y0 + 80, x + (r() - 0.5) * 40, y0 + 160, x + (r() - 0.5) * 50, y0 + 200 + r() * 80); g.stroke(); }
  for (const xx of [150, 362]) for (let y = 0; y < 512; y += 6) { g.fillStyle = `rgba(30,28,25,${0.08 + r() * 0.1})`; g.fillRect(xx - 22 + (y % 12 ? 0 : 3), y, 44, 3); }   // marcas de rodas
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let manchas = [];
function criaManchas() {
  manchas.forEach((m) => scene.remove(m)); manchas = [];
  const tex = texMancha();
  for (const t of TRAFOS) {
    const bx = new THREE.Box3();
    for (const peca of pecas) { const nm = peca.userData.info?.nome || ''; if (t.re.test(nm) && /\.(BASE|TANQUE)$/.test(nm)) bx.union(new THREE.Box3().setFromObject(peca)); }
    if (bx.isEmpty()) continue;
    const c = bx.getCenter(new THREE.Vector3()), s = bx.getSize(new THREE.Vector3());
    const y = pontoNoChao(c.x + s.x * 0.8, c.z, bx.max.y) ?? bx.min.y;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s.x * 2.4, s.z * 1.7), new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.35, metalness: 0.0,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.rotation.x = -Math.PI / 2; m.position.set(c.x, y + 0.01, c.z); m.receiveShadow = true; m.raycast = () => {}; scene.add(m); manchas.push(m);
  }
}

// ---- vegetação esparsa (tufos secos) junto ao gradil e nas frestas das canaletas
let tufos = null;
function criaTufos() {
  if (tufos) { scene.remove(tufos); tufos.geometry.dispose(); tufos = null; }
  const pontos = [], r = rng(77);
  for (const peca of pecas) {
    const nm = peca.userData.info?.nome || '';
    const gradil = /^GD-.*\.PAINEIS$/.test(nm), canal = /^C-[A-Z0-9-]+\.(PE|PD)$/.test(nm);
    if (!gradil && !canal) continue;
    const b = new THREE.Box3().setFromObject(peca), s = b.getSize(new THREE.Vector3()), emX = s.x >= s.z, L = Math.max(s.x, s.z), passo = gradil ? 0.7 : 1.6;
    for (let d = 0; d < L; d += passo * (0.6 + r() * 0.8)) {
      const lado = (r() < 0.5 ? -1 : 1) * (0.1 + r() * (gradil ? 0.5 : 0.15));
      const x = emX ? b.min.x + d : (b.min.x + b.max.x) / 2 + lado, z = emX ? (b.min.z + b.max.z) / 2 + lado : b.min.z + d;
      const y = pontoNoChao(x, z, b.max.y + 1); if (y == null) continue;
      pontos.push([x, y, z]);
    }
  }
  if (!pontos.length) return;
  const q = new THREE.PlaneGeometry(0.32, 0.26, 1, 2); q.translate(0, 0.13, 0);
  const q2 = q.clone().rotateY(Math.PI / 2), geo = mergeGeometries([q, q2]);
  const mat = new THREE.MeshStandardMaterial({ color: 0x9a8a4e, roughness: 1, side: THREE.DoubleSide, alphaTest: 0.5, map: (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d'), rr = rng(5);
    for (let k = 0; k < 26; k++) { const x = 4 + rr() * 56; g.strokeStyle = `hsl(${45 + rr() * 40},${30 + rr() * 30}%,${30 + rr() * 30}%)`; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x, 64); g.quadraticCurveTo(x + (rr() - 0.5) * 16, 32, x + (rr() - 0.5) * 22, 6 + rr() * 30); g.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })() });
  tufos = new THREE.InstancedMesh(geo, mat, pontos.length);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), cor = new THREE.Color();
  pontos.forEach(([x, y, z], i) => { const k = 0.6 + r() * 0.9; S.set(k, k * (0.7 + r() * 0.6), k); Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * 6.28);
    M.compose(new THREE.Vector3(x, y, z), Q, S); tufos.setMatrixAt(i, M); tufos.setColorAt(i, cor.setHSL(0.11 + r() * 0.08, 0.35, 0.55 + r() * 0.2)); });
  tufos.receiveShadow = true; tufos.raycast = () => {}; tufos.name = 'Tufos secos'; scene.add(tufos);
}

// ---- placas metálicas "PERIGO – ALTA TENSÃO" no gradil e nas caixas de comando
let placas = null;
function criaPlacasPerigo() {
  if (placas) scene.remove(placas);
  const c = document.createElement('canvas'); c.width = 256; c.height = 192; const g = c.getContext('2d');
  g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 256, 192); g.fillStyle = '#d61f1f'; g.fillRect(0, 0, 256, 52);
  g.fillStyle = '#fff'; g.font = 'bold 40px Arial'; g.textAlign = 'center'; g.fillText('PERIGO', 128, 42);
  g.fillStyle = '#111'; g.beginPath(); g.moveTo(128, 62); g.lineTo(162, 122); g.lineTo(94, 122); g.closePath(); g.fillStyle = '#ffd400'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#111'; g.stroke();
  g.fillStyle = '#111'; g.font = 'bold 34px Arial'; g.fillText('⚡', 128, 116);
  g.font = 'bold 22px Arial'; g.fillText('ALTA TENSÃO', 128, 150); g.font = 'bold 18px Arial'; g.fillText('69 kV / 23,1 kV', 128, 176);
  g.strokeStyle = '#999'; g.lineWidth = 6; g.strokeRect(3, 3, 250, 186);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map: tex, metalness: 0.35, roughness: 0.45, side: THREE.DoubleSide });
  placas = new THREE.Group(); placas.name = 'Placas de perigo';
  let acc = 0;
  for (const peca of pecas) {
    const nm = peca.userData.info?.nome || '';
    if (/^GD-.*\.PAINEIS$/.test(nm)) {
      const b = new THREE.Box3().setFromObject(peca), s = b.getSize(new THREE.Vector3()), emX = s.x >= s.z, L = Math.max(s.x, s.z);
      for (let d = 6; d < L; d += 20) { acc++;
        const p = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), mat);
        p.position.set(emX ? b.min.x + d : (b.min.x + b.max.x) / 2, b.min.y + 1.55, emX ? (b.min.z + b.max.z) / 2 : b.min.z + d);
        p.rotation.y = emX ? 0 : Math.PI / 2; placas.add(p); }
    } else if (/^(S[CL]-\d+|CHT-[A-Z0-9]+)\.CMD$/.test(nm)) {
      const b = new THREE.Box3().setFromObject(peca), c2 = b.getCenter(new THREE.Vector3());
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.15), mat); p.position.set(c2.x, b.max.y - 0.15, b.max.z + 0.012); placas.add(p);
    }
  }
  placas.traverse((o) => { if (o.isMesh) { o.raycast = () => {}; o.castShadow = false; } });
  scene.add(placas);
}

// ---- som ambiente vivo: brisa (ruído rosa com LFO lento) + pássaros de dia + grilos à noite (Web Audio, procedural)
const amb = { ok: false };
function montaAmbiente() {
  if (amb.ok) return; const ctx = listener.context; amb.ok = true;
  amb.saida = ctx.createGain(); amb.saida.gain.value = 0; amb.saida.connect(ctx.destination);
  const nb = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate), d = nb.getChannelData(0); let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.11; }
  const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420; lp.Q.value = 0.4;
  amb.brisa = ctx.createGain(); amb.brisa.gain.value = 0.55;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 260; lfo.connect(lg).connect(lp.frequency);
  const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.045; const lg2 = ctx.createGain(); lg2.gain.value = 0.25; lfo2.connect(lg2).connect(amb.brisa.gain);
  src.connect(lp).connect(amb.brisa).connect(amb.saida); src.start(); lfo.start(); lfo2.start();
  amb.passaros = ctx.createGain(); amb.passaros.gain.value = 0; amb.passaros.connect(amb.saida);
  amb.grilos = ctx.createGain(); amb.grilos.gain.value = 0; amb.grilos.connect(amb.saida);
  // grilos: trinado ~4,6 kHz pulsado
  const og = ctx.createOscillator(); og.frequency.value = 4600; const am = ctx.createGain(); am.gain.value = 0;
  const pul = ctx.createOscillator(); pul.type = 'square'; pul.frequency.value = 28; const pg = ctx.createGain(); pg.gain.value = 0.5; pul.connect(pg).connect(am.gain);
  const env = ctx.createOscillator(); env.frequency.value = 0.55; const eg = ctx.createGain(); eg.gain.value = 0.5; env.connect(eg).connect(am.gain);
  og.connect(am).connect(amb.grilos); og.start(); pul.start(); env.start();
  const agenda = () => {                                   // pássaros: cantos curtos e distantes em intervalos aleatórios
    setTimeout(agenda, 2500 + Math.random() * 6000);
    if (!audioLigado || noite || menuAberto) return;
    const t0 = ctx.currentTime + 0.05, n = 2 + Math.floor(Math.random() * 4), f0 = 2600 + Math.random() * 1800, pan = ctx.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8; pan.connect(amb.passaros);
    for (let k = 0; k < n; k++) { const o = ctx.createOscillator(), g = ctx.createGain(), ts = t0 + k * (0.11 + Math.random() * 0.06);
      o.frequency.setValueAtTime(f0, ts); o.frequency.exponentialRampToValueAtTime(f0 * (1.25 + Math.random() * 0.4), ts + 0.06); o.frequency.exponentialRampToValueAtTime(f0 * 0.9, ts + 0.09);
      g.gain.setValueAtTime(0, ts); g.gain.linearRampToValueAtTime(0.05, ts + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, ts + 0.1);
      o.connect(g).connect(pan); o.start(ts); o.stop(ts + 0.12); }
  };
  agenda();
}
function atualizaAmbienteVivo() {
  if (!amb.ok) return; const t = listener.context.currentTime;
  amb.saida.gain.setTargetAtTime(audioLigado && !menuAberto ? 0.5 : 0, t, 0.6);
  amb.passaros.gain.setTargetAtTime(noite ? 0 : 1, t, 0.8);
  amb.grilos.gain.setTargetAtTime(noite ? 0.035 : 0, t, 0.8);
  amb.brisa.gain.setTargetAtTime(noite ? 0.32 : 0.55, t, 1);
}

function preparaEtapa6() {
  criaPoeira(); criaLeds(); atualizaLeds(); criaManchas(); criaTufos(); criaPlacasPerigo();
}
function aplicaLeveEtapa6() {
  ventoU.escala.value = leve ? 0 : 1;
  if (poeira) poeira.visible = !leve;
  if (luzesNoite?.userData.cones) luzesNoite.userData.cones.visible = !leve;
  if (gotas) criaGotas();
}
function animaEtapa6(dt) {
  ventoU.tempo.value += dt;
  if (poeira) { const u = poeira.material.uniforms; u.cor.value.setHex(noite ? 0xcfdcff : 0xffe2b8); u.op.value = noite ? 0.22 : termo ? 0 : 0.28; }
}

// ================================================================ ETAPA 5 – MENU PRINCIPAL + MÚSICA PROCEDURAL
let menuAberto = true, menuModo = 'livre', menuQual = 'auto', musicaOn = true, modeloPronto = false, angMenu = 0;
const mus = { ok: false };
const NOTA = (n) => 440 * Math.pow(2, (n - 69) / 12);       // MIDI → Hz
const ACORDES = [                                             // Ré menor 9 → Fá maior 7 → Si♭ maior 7 → Dó sus2 (progressão lenta)
  { baixo: 38, notas: [50, 53, 57, 60, 64] }, { baixo: 41, notas: [53, 57, 60, 64] },
  { baixo: 46, notas: [50, 53, 57, 58] }, { baixo: 36, notas: [48, 50, 55, 60, 62] },
];
function montaMusica() {
  if (mus.ok) return; const ctx = listener.context; mus.ok = true;
  mus.master = ctx.createGain(); mus.master.gain.value = 0; mus.master.connect(ctx.destination);
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1500; lp.Q.value = 0.5;
  const rev = ctx.createConvolver(), L = ctx.sampleRate * 3.2, ir = ctx.createBuffer(2, L, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < L; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / L, 2.6); }
  rev.buffer = ir; const molhado = ctx.createGain(); molhado.gain.value = 0.55;
  const dl = ctx.createDelay(1.5); dl.delayTime.value = 0.62; const fb = ctx.createGain(); fb.gain.value = 0.38; dl.connect(fb).connect(dl);
  mus.entrada = ctx.createGain(); mus.entrada.connect(lp);
  lp.connect(mus.master); lp.connect(rev).connect(molhado).connect(mus.master);
  mus.sino = ctx.createGain(); mus.sino.connect(dl); dl.connect(lp); mus.sino.connect(lp);
  mus.i = 0; mus.prox = ctx.currentTime + 0.2;
  const agenda = () => {
    while (mus.prox < ctx.currentTime + 1.5) { tocaAcorde(ACORDES[mus.i % ACORDES.length], mus.prox, 8); mus.i++; mus.prox += 8; }
    mus.timer = setTimeout(agenda, 500);
  };
  agenda();
}
function tocaAcorde(a, t0, dur) {
  const ctx = listener.context;
  const voz = (midi, tipo, vol, des) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = tipo; o.frequency.value = NOTA(midi); o.detune.value = des;
    g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + 2.6); g.gain.setValueAtTime(vol, t0 + dur - 1.2); g.gain.linearRampToValueAtTime(0, t0 + dur + 2.4);
    o.connect(g).connect(mus.entrada); o.start(t0); o.stop(t0 + dur + 2.6); };
  voz(a.baixo, 'sine', 0.09, 0);
  for (const n of a.notas) { voz(n, 'sine', 0.035, -6); voz(n, 'triangle', 0.022, +7); voz(n + 12, 'sine', 0.008, +3); }
  for (let k = 0; k < 4; k++) {                                // notas de "sino" esparsas com eco
    const ts = t0 + 0.8 + k * (1.6 + Math.random() * 0.8), n = a.notas[Math.floor(Math.random() * a.notas.length)] + 12;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = NOTA(n);
    g.gain.setValueAtTime(0, ts); g.gain.linearRampToValueAtTime(0.03, ts + 0.02); g.gain.exponentialRampToValueAtTime(0.0005, ts + 2.2);
    o.connect(g).connect(mus.sino); o.start(ts); o.stop(ts + 2.3);
  }
}
function volumeMusica(alvo, seg) {
  if (!mus.ok) return; const t = listener.context.currentTime;
  mus.master.gain.cancelScheduledValues(t); mus.master.gain.setValueAtTime(mus.master.gain.value, t); mus.master.gain.linearRampToValueAtTime(alvo, t + seg);
}
function ligaMusicaSePreciso() {
  if (!menuAberto || !musicaOn) return;
  listener.context.resume().then(() => { montaMusica(); volumeMusica(0.9, 2.5); });
}
function renderMenu() {
  document.querySelectorAll('#menu .cartao').forEach((c) => c.classList.toggle('sel', c.dataset.modo === menuModo));
  document.querySelectorAll('#menu [data-qual]').forEach((b) => b.classList.toggle('ativo', b.dataset.qual === menuQual));
  $('btMusica').textContent = musicaOn ? '♫ Música menu: Ligada' : '♫ Música menu: Mudo';
  const bt = $('btIniciar'); bt.disabled = !modeloPronto; bt.textContent = modeloPronto ? 'INICIAR SIMULADOR →' : 'Carregando modelo…';
}
function abreMenu() {
  menuAberto = true; $('menu').classList.remove('oculto', 'saindo');
  if (modo === 'caminhada') alternaModo();
  if (musicaOn && mus.ok) volumeMusica(0.9, 1.5); else ligaMusicaSePreciso();
  atualizaAmbienteVivo(); renderMenu();
}
function iniciaSimulador() {
  if (!modeloPronto) return;
  volumeMusica(0, 1.5);
  $('menu').classList.add('saindo'); setTimeout(() => $('menu').classList.add('oculto'), 900);
  menuAberto = false;
  orbit.target.copy(centro); vista('geral');
  // sons do pátio (gesto do usuário libera o áudio)
  if (!audioLigado) $('btAudio').click();
  // aplica o modo escolhido
  const querTermo = menuModo === 'termo', querZonas = menuModo === 'nr10';
  if (termo !== querTermo) alternaTermo();
  if (zonasOn !== querZonas) alternaZonas();
  const abre = (painel, bt, on) => { $(painel).classList.toggle('oculto', !on); $(bt).classList.toggle('ativo', on); };
  abre('painelCenarios', 'btCenarios', menuModo === 'treino'); if (menuModo === 'treino') renderCenarios();
  abre('painelScada', 'btScada', menuModo === 'livre' || menuModo === 'termo'); renderScada();
  if (menuModo === 'nr10') {
    const c = ELEM['DJ-01']?.pos || centro, y = (pontoNoChao(c.x - 6, c.z + 4) ?? 0) + OLHO;
    camera.position.set(c.x - 6, y, c.z + 4); camera.lookAt(c.x, y, c.z);
    if (modo !== 'caminhada') alternaModo();
  }
  registraEvento(`Simulador iniciado – modo ${{ livre: 'Operação livre', treino: 'Treinamento & cenários', termo: 'Inspeção termográfica', nr10: 'Segurança NR-10 & pedestre' }[menuModo]} · qualidade ${Q.nome}${menuQual === 'auto' ? ' (automática)' : ''} · ${GPU_CURTA}`, 'SISTEMA');
  atualizaAmbienteVivo();
}
$('menu').addEventListener('pointerdown', ligaMusicaSePreciso);
$('menu').addEventListener('click', (ev) => {
  const c = ev.target.closest('.cartao'); if (c) { menuModo = c.dataset.modo; renderMenu(); return; }
  const q = ev.target.closest('[data-qual]'); if (q) { salvaQualidade(q.dataset.qual); aplicaQualidade(q.dataset.qual); renderMenu(); return; }
  if (ev.target.closest('#btMusica')) { musicaOn = !musicaOn; if (musicaOn) { montaMusica(); volumeMusica(0.9, 1.2); } else volumeMusica(0, 0.6); renderMenu(); return; }
  if (ev.target.closest('#btIniciar')) iniciaSimulador();
});
$('btMenu').addEventListener('click', abreMenu);
// ---- controles do aplicativo (canto superior direito): Tela cheia e Sair (Sair só no app desktop)
const janelaApp = () => window.__TAURI__?.window?.getCurrentWindow?.();
async function alternaTelaCheia() {
  const w = APP && janelaApp();
  try { if (w) { await w.setFullscreen(!(await w.isFullscreen())); return; } } catch (e) { console.warn('tela cheia (app)', e); }
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { status('Tela cheia bloqueada neste navegador'); }
}
$('btAppTela').addEventListener('click', alternaTelaCheia);
$('btAppSair').classList.toggle('oculto', !APP);
$('btAppSair').addEventListener('click', async () => {
  if (!confirm('Sair do Simulador SE Cerro Largo?')) return;
  try { const w = janelaApp(); if (w) { await w.close(); return; } } catch (e) { console.warn('sair', e); }
  window.close();
});
addEventListener('keydown', (e) => { if (e.key === 'F11') { e.preventDefault(); alternaTelaCheia(); } });
if (APP) document.body.classList.add('app-desktop');
$('badgeGl').textContent = renderer.capabilities.isWebGL2 ? 'WEBGL 2 · 3D' : 'WEBGL 3D';
function animaMenu(dt) {
  if (!menuAberto || !modelo) return;
  angMenu += dt * 0.045;
  const r = Math.max(raio * 0.75, 40);
  camera.position.set(centro.x + Math.cos(angMenu) * r, centro.y + r * 0.32, centro.z + Math.sin(angMenu) * r);
  orbit.target.copy(centro); camera.lookAt(centro);
}
renderMenu();

// ================================================================ ETAPA 8 – CHUVA, DRENAGEM E CONTENÇÃO AMBIENTAL (SAO)
// Simulação DIDÁTICA (não substitui o cálculo hidráulico do projeto). Rede conforme CLA-CV-401 rev03 / Etapa 2D:
//   bacia TR-2 (F-TR-01) → CO-03 → CX-13 ; bacia TR futuro (F-TR-02) → CO-02 → CX-12 ; bacia TR-1 (F-TR-03) → CO-01 → CO-02 → CX-12
//   CX-12 → CX-13 → ferro fundido Ø250 (DR-TB-26) → CSAO (3 câmaras Ø2,86 m, NA máx −1,18 / mín −3,23).
// Tempo acelerado 60× (1 s de tela = 1 min). Volume útil da bacia ≈ 16 m³ (54 m² internos, brita até −0,15 com 40 % de vazios,
// parede até +0,10, descontada a base do trafo). Óleo do trafo adotado: 14 m³ (20 MVA). Saída da bacia por orifício: 6 m³/h com bacia cheia.
const ACEL = 60, BACIA_VUTIL = 16.0, QMAX_BACIA = 6 / 3600, OLEO_TR = 14.0, SAO_OLEO_MAX = 13.0, FAIXA_CANALETA = 3.0;
const clima = { i: 0, alvo: 0, molhado: 0, acum: 0, raioX: false, obstr: new Set(), tRel: 8, alarmes: new Set() };
const BACIAS = [], CANAIS = [], CAIXAS = new Map(), POCAS = new Map();
let saoOleo = 0, saoAgua = 0, grupoAgua = null, setasRX = null, segsFluxo = [], pecasDren = [];
const qChuva = (A) => (clima.i / 3.6e6) * A;                       // m³/s sobre a área A (m²)
const matAgua = new THREE.MeshStandardMaterial({ color: 0x5f8396, roughness: 0.06, metalness: 0.15, transparent: true, opacity: 0.62, depthWrite: false });
const matOleo = new THREE.MeshPhysicalMaterial({ color: 0x2b2312, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.0, iridescence: 1, iridescenceIOR: 1.4, depthWrite: false });
const texCorr = (() => { const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#7aa7bf'; g.fillRect(0, 0, 64, 256); for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(235,248,255,${0.15 + Math.random() * 0.3})`; g.lineWidth = 1 + Math.random() * 2;
    const y = Math.random() * 256; g.beginPath(); g.moveTo(Math.random() * 20, y); g.quadraticCurveTo(32, y + 8, 44 + Math.random() * 20, y + Math.random() * 6); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; })();
const matCorr = new THREE.MeshStandardMaterial({ map: texCorr, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.75, depthWrite: false });
const matRaioX = new THREE.MeshBasicMaterial({ color: 0x22e6ff, transparent: true, opacity: 0.5, depthTest: false, depthWrite: false });

function caixaDe(re) { const b = new THREE.Box3(); for (const p of pecas) if (re.test(p.userData.info?.nome || '')) b.union(new THREE.Box3().setFromObject(p)); return b; }
function preparaDrenagem() {
  BACIAS.length = 0; CANAIS.length = 0; CAIXAS.clear(); POCAS.forEach((m) => m.parent?.remove(m)); POCAS.clear();
  if (grupoAgua) scene.remove(grupoAgua);
  grupoAgua = new THREE.Group(); grupoAgua.name = 'Água (Etapa 8)'; scene.add(grupoAgua);
  // ---- bacias de contenção dos trafos
  for (const [n, tr, co] of [['01', 'TR-2', 'CO-03'], ['02', 'TR futuro', 'CO-02'], ['03', 'TR-1', 'CO-01']]) {
    const bO = caixaDe(new RegExp(`^F-TR-${n}\\.PAR-O$`)), bL = caixaDe(new RegExp(`^F-TR-${n}\\.PAR-L$`)), bN = caixaDe(new RegExp(`^F-TR-${n}\\.PAR-N$`)), bS = caixaDe(new RegExp(`^F-TR-${n}\\.PAR-S$`)), laje = caixaDe(new RegExp(`^F-TR-${n}\\.LAJE$`));
    if (bO.isEmpty() || laje.isEmpty()) continue;
    const x0 = bO.max.x, x1 = bL.min.x, z0 = Math.min(bN.max.z, bS.max.z), z1 = Math.max(bN.min.z, bS.min.z), y0 = laje.max.y, y1 = bO.max.y;
    const za = Math.min(z0, z1), zb = Math.max(z0, z1), w = x1 - x0, d = zb - za;
    const agua = new THREE.Mesh(new THREE.BoxGeometry(w, 1, d), matAgua); agua.position.set((x0 + x1) / 2, y0, (za + zb) / 2); agua.scale.y = 0.001; agua.renderOrder = 4;
    const oleo = new THREE.Mesh(new THREE.PlaneGeometry(w, d), matOleo.clone()); oleo.rotation.x = -Math.PI / 2; oleo.position.copy(agua.position); oleo.renderOrder = 5;
    grupoAgua.add(agua, oleo);
    const rot = criaEtiqueta(new THREE.Vector3((x0 + x1) / 2, y1 + 1.0, za - 0.3), 'bacia');
    BACIAS.push({ n, tr, co, x0, x1, za, zb, y0, y1, area: w * d, vol: 0, oleo: 0, fonteOleo: 0, agua, oleoMesh: oleo, rot, alarme: false });
  }
  // ---- canaletas de cabos (fundo .F, paredes .PE/.PD, tampas)
  for (const p of pecas) {
    const nm = p.userData.info?.nome || '', m = nm.match(/^(C-CCPR?\d-\d+)\.F$/); if (!m) continue;
    const b = new THREE.Box3().setFromObject(p), s = b.getSize(new THREE.Vector3()), emX = s.x > s.z, L = Math.max(s.x, s.z), larg = Math.min(s.x, s.z) - 0.14;
    const topo = caixaDe(new RegExp(`^${m[1]}\\.(PE|PD)$`)).max.y || b.max.y + 0.68;
    const geo = new THREE.BoxGeometry(emX ? L : larg, 1, emX ? larg : L);
    const mesh = new THREE.Mesh(geo, matCorr); mesh.position.set((b.min.x + b.max.x) / 2, b.max.y, (b.min.z + b.max.z) / 2); mesh.scale.y = 0.001; mesh.renderOrder = 4;
    if (!emX) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i)); }
    grupoAgua.add(mesh);
    const vmax = L * larg * (topo - b.max.y);
    CANAIS.push({ nome: m[1], b, L, area: L * FAIXA_CANALETA, vmax, vol: 0, qmax: 2 * (90 / 3.6e6) * L * FAIXA_CANALETA, mesh, y0: b.max.y, y1: topo, emX, alarme: false });
  }
  // ---- caixas de drenagem (anéis/paredes) – nível só visível no raio-X (ficam tampadas)
  for (const p of pecas) {
    const nm = p.userData.info?.nome || '', m = nm.match(/^DR-(CX-\d+|CO-\d+|CI\d-\d+|CS-\d+)\.(ANEIS|PAREDES)$/); if (!m) continue;
    const b = new THREE.Box3().setFromObject(p), s = b.getSize(new THREE.Vector3()), r = Math.min(s.x, s.z) / 2 - 0.07;
    const cil = m[2] === 'ANEIS' ? new THREE.CylinderGeometry(r, r, 1, 24) : new THREE.BoxGeometry(s.x - 0.3, 1, s.z - 0.3);
    const mesh = new THREE.Mesh(cil, matAgua); mesh.position.set((b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2); mesh.scale.y = 0.001; mesh.visible = false; mesh.renderOrder = 4;
    grupoAgua.add(mesh);
    CAIXAS.set(m[1], { b, mesh, nivel: 0, transb: 0, y0: b.min.y, y1: b.max.y });
  }
  // CSAO: nível de água entre −3,23 e −1,18 + lâmina de óleo
  const csao = caixaDe(/^CSAO-01\.R\d\.A\d$/);
  if (!csao.isEmpty()) CAIXAS.set('CSAO', { b: csao, mesh: null, nivel: 0.0, y0: csao.min.y, y1: csao.max.y });
  // ---- peças da rede para o raio-X e setas de escoamento (tubos e meias-canas: do ponto alto para o baixo)
  pecasDren = pecas.filter((p) => /^(DR-|C-CCP|CSAO-01|F-TR-0\d\.(PAR|LAJE))/.test(p.userData.info?.nome || ''));
  segsFluxo = [];
  for (const p of pecas) {
    const nm = p.userData.info?.nome || ''; if (!/^DR-(TB|MC)-/.test(nm)) continue;
    p.traverse((m) => { if (!m.isMesh) return; for (const [a, b] of eixoDaMalha(m)) { const [s0, s1] = a.y >= b.y ? [a, b] : [b, a]; if (s0.distanceTo(s1) > 0.5) segsFluxo.push([s0, s1]); } });
  }
  if (setasRX) { scene.remove(setasRX); setasRX.geometry.dispose(); }
  const nSet = Math.min(900, segsFluxo.reduce((s, [a, b]) => s + Math.max(1, Math.floor(a.distanceTo(b) / 2.5)), 0));
  const geoS = new THREE.ConeGeometry(0.11, 0.32, 8); geoS.rotateX(Math.PI / 2);
  setasRX = new THREE.InstancedMesh(geoS, new THREE.MeshBasicMaterial({ color: 0xbaf6ff, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 }), Math.max(1, nSet));
  setasRX.visible = false; setasRX.renderOrder = 9; setasRX.frustumCulled = false; setasRX.raycast = () => {}; scene.add(setasRX);
  atualizaEtiquetasBacia();
}

// ---------------------------------------------------------------- balanço hídrico (a cada quadro, tempo acelerado)
function caminhoBacia(bc) { return bc.n === '01' ? ['CO-03', 'CX-13'] : ['CO-02', 'CX-12', 'CX-13']; }
function simulaDrenagem(dt) {
  clima.i += (clima.alvo - clima.i) * Math.min(1, dt / 5);
  if (clima.i < 0.05) clima.i = 0;
  const ds = dt * ACEL;
  clima.acum += (clima.i / 3600) * ds;
  clima.molhado = THREE.MathUtils.clamp(clima.molhado + (clima.i > 1 ? ds / 900 : -ds / 5400), 0, 1);  // molha em ~15 min, seca em ~1,5 h
  let qSAO = 0, oSAO = 0;
  for (const bc of BACIAS) {
    const obstr = caminhoBacia(bc).some((c) => clima.obstr.has(c));
    const qin = qChuva(bc.area);
    if (bc.fonteOleo > 0) { const q = Math.min(bc.fonteOleo, (0.3 / 60) * ds); bc.fonteOleo -= q; bc.oleo += q; bc.vol += q; }
    const f = Math.min(1.2, bc.vol / BACIA_VUTIL), qout = obstr ? 0 : QMAX_BACIA * Math.sqrt(Math.max(0, f));
    const sai = Math.min(bc.vol, qout * ds), fo = bc.vol > 0 ? bc.oleo / bc.vol : 0;
    bc.vol = Math.max(0, bc.vol + qin * ds - sai); bc.oleo = Math.max(0, bc.oleo - sai * fo);
    if (bc.vol > BACIA_VUTIL * 1.1) bc.vol = BACIA_VUTIL * 1.1;                               // transborda
    qSAO += sai; oSAO += sai * fo;
    const nivel = bc.vol / BACIA_VUTIL, pct = nivel * 100;
    if (pct >= 85 && !bc.alarme) { bc.alarme = true; alarmeAmbiental(`ALERTA AMBIENTAL: Bacia de contenção ${bc.tr} acima de 85 % (${fmt(pct)} %)${bc.oleo > 0.05 ? ` com ${fmt(bc.oleo, 1)} m³ de óleo` : ''}.`); }
    else if (pct < 80 && bc.alarme) { bc.alarme = false; registraEvento(`Bacia ${bc.tr} normalizada (${fmt(pct)} %)`, 'AMBIENTAL'); }
    const h = (bc.y1 - bc.y0) * Math.min(1.05, nivel);
    bc.agua.scale.y = Math.max(0.001, h); bc.agua.position.y = bc.y0 + h / 2;
    bc.oleoMesh.position.y = bc.y0 + h + 0.004; bc.oleoMesh.material.opacity = Math.min(0.85, bc.oleo * 0.25);
  }
  // CSAO: água passa (sai pela CI3-01); o óleo fica retido nas câmaras
  saoOleo = Math.min(SAO_OLEO_MAX * 1.2, saoOleo + oSAO); saoAgua = qSAO / Math.max(ds, 1e-6);
  const fSao = saoOleo / SAO_OLEO_MAX;
  if (fSao >= 0.85 && !clima.alarmes.has('SAO')) { clima.alarmes.add('SAO'); alarmeAmbiental(`ALERTA AMBIENTAL: CSAO com ${fmt(saoOleo, 1)} m³ de óleo retido (${fmt(fSao * 100)} % da capacidade) – acionar caminhão de sucção.`); }
  // canaletas de cabos
  for (const c of CANAIS) {
    const obstr = clima.obstr.has(c.nome), qin = qChuva(c.area), f = c.vol / c.vmax;
    const qout = (obstr ? 0.01 : 1) * c.qmax * Math.sqrt(Math.max(0, f));
    c.vol = THREE.MathUtils.clamp(c.vol + (qin - qout) * ds, 0, c.vmax * 1.02);
    const nivel = c.vol / c.vmax, h = (c.y1 - c.y0) * Math.min(1, nivel);
    c.mesh.scale.y = Math.max(0.001, h); c.mesh.position.y = c.y0 + h / 2;
    if (nivel >= 0.85 && !c.alarme) { c.alarme = true; alarmeAmbiental(`ALAGAMENTO DE CANALETA: ${c.nome} com ${fmt(nivel * 100)} % de lâmina d'água${obstr ? ' (grelha obstruída)' : ''} – risco aos cabos de controle.`); }
    else if (nivel < 0.7 && c.alarme) { c.alarme = false; registraEvento(`Canaleta ${c.nome} normalizada`, 'AMBIENTAL'); }
  }
  texCorr.offset.y -= dt * 0.25 * Math.min(1, clima.i / 30 + 0.1);
  // caixas: nível proporcional à vazão que passa; obstruída → enche e transborda (poça no pátio)
  const vazao = { 'CO-03': 0, 'CO-02': 0, 'CO-01': 0, 'CX-12': 0, 'CX-13': 0 };
  for (const bc of BACIAS) { const q = qChuva(bc.area); for (const c of caminhoBacia(bc)) vazao[c] = (vazao[c] || 0) + q; if (bc.n === '03') vazao['CO-01'] += q; }
  for (const [nome, cx] of CAIXAS) {
    if (!cx.mesh) continue;
    const obstr = clima.obstr.has(nome);
    let alvo = obstr ? (clima.i > 0 ? 1 : cx.nivel) : Math.min(0.85, ((vazao[nome] || qChuva(60)) / 0.004) * 0.9 + (clima.i > 0 ? 0.05 : 0));
    if (!obstr && clima.i === 0) alvo = 0;
    cx.nivel += (alvo - cx.nivel) * Math.min(1, ds / 600);
    const h = (cx.y1 - cx.y0) * cx.nivel; cx.mesh.scale.y = Math.max(0.001, h); cx.mesh.position.y = cx.y0 + h / 2;
    if (obstr && cx.nivel > 0.97 && clima.i > 0) {
      cx.transb += (vazao[nome] || qChuva(80)) * ds;
      if (!POCAS.has(nome)) { const pc = new THREE.Mesh(new THREE.CircleGeometry(1, 40), matAgua); pc.rotation.x = -Math.PI / 2;
        const c = cx.b.getCenter(new THREE.Vector3()); pc.position.set(c.x, (pontoNoChao(c.x, c.z, cx.b.max.y + 0.5) ?? cx.b.max.y) + 0.03, c.z); pc.renderOrder = 4; grupoAgua.add(pc); POCAS.set(nome, pc);
        alarmeAmbiental(`TRANSBORDAMENTO: caixa ${nome} obstruída – água acumulando no pátio.`); }
    }
    const pc = POCAS.get(nome); if (pc) { const r = Math.min(4.5, Math.sqrt(cx.transb / (Math.PI * 0.03)) + 0.6); pc.scale.setScalar(r); }
  }
}
function alarmeAmbiental(msg) { registraEvento(msg, 'AMBIENTAL'); alerta(msg, 'aviso'); bip(); }

// ---------------------------------------------------------------- etiquetas das bacias e telemetria
function statusSAO() { const f = saoOleo / SAO_OLEO_MAX; return saoOleo < 0.05 ? 'Normal' : f < 0.85 ? `Óleo retido ${fmt(saoOleo, 1)} m³` : 'CRÍTICO'; }
function atualizaEtiquetasBacia() {
  for (const bc of BACIAS) {
    const pct = (bc.vol / BACIA_VUTIL) * 100, el = bc.rot.element;
    el.className = `etq bacia ${pct >= 85 ? 'crit' : pct >= 60 ? 'aten' : ''}`;
    el.innerHTML = `<b>Bacia ${bc.tr}: ${fmt(Math.min(110, pct))} %</b><span>SAO: ${statusSAO()}${bc.oleo > 0.05 ? ` · óleo ${fmt(bc.oleo, 1)} m³` : ''}</span>`;
    bc.rot.visible = etiquetasOn && (clima.i > 0 || pct > 1 || bc.oleo > 0 || clima.raioX);
  }
  const t = $('teleClima'); if (!t) return;
  const cmax = CANAIS.reduce((m, c) => (c.vol / c.vmax > m.f ? { f: c.vol / c.vmax, n: c.nome } : m), { f: 0, n: '–' });
  t.innerHTML = `<div><b>Chuva:</b> ${fmt(clima.i, 0)} mm/h · acumulada ${fmt(clima.acum, 1)} mm</div>` +
    BACIAS.map((b) => `<div><b>Bacia ${b.tr}:</b> ${fmt(Math.min(110, (b.vol / BACIA_VUTIL) * 100))} % (${fmt(b.vol, 1)} de ${fmt(BACIA_VUTIL, 0)} m³)${b.oleo > 0.05 ? ` · óleo ${fmt(b.oleo, 1)} m³` : ''}${caminhoBacia(b).some((c) => clima.obstr.has(c)) ? ' · <span class="crit">saída obstruída</span>' : ''}</div>`).join('') +
    `<div><b>CSAO:</b> ${statusSAO()} · vazão ${fmt(saoAgua * 3600, 1)} m³/h</div>` +
    `<div><b>Canaleta mais cheia:</b> ${cmax.n} · ${fmt(cmax.f * 100)} %</div>` +
    (clima.obstr.size ? `<div class="crit">Obstruído: ${[...clima.obstr].join(', ')}</div>` : '');
}

// ---------------------------------------------------------------- visual da chuva: gotas, céu carregado, superfícies molhadas, relâmpagos
let gotas = null;
function criaGotas() {
  if (gotas) { scene.remove(gotas); gotas.geometry.dispose(); }
  const N = leve ? 7000 : 24000, pos = new Float32Array(N * 6), ext = new Float32Array(N * 2), sem = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) { const x = (Math.random() - 0.5) * 80, y = Math.random() * 40, z = (Math.random() - 0.5) * 80, s = Math.random();
    pos.set([x, y, z, x, y, z], i * 6); ext[i * 2] = 0; ext[i * 2 + 1] = 1; sem[i * 2] = sem[i * 2 + 1] = s; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('ext', new THREE.BufferAttribute(ext, 1)); g.setAttribute('sem', new THREE.BufferAttribute(sem, 1));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false,
    uniforms: { tempo: ventoU.tempo, cam: { value: new THREE.Vector3() }, dens: { value: 1 }, cor: { value: new THREE.Color(0xc8d6e2) } },
    vertexShader: `attribute float ext; attribute float sem; uniform float tempo; uniform vec3 cam; uniform float dens; varying float vA;
      void main(){ vec3 p = position; float v = 13.0 + sem * 6.0; p.y = mod(p.y - tempo * v, 40.0); p.x += p.y * 0.08;
        p.x = cam.x + mod(p.x - cam.x + 40.0, 80.0) - 40.0; p.z = cam.z + mod(p.z - cam.z + 40.0, 80.0) - 40.0; p.y += cam.y - 14.0;
        p.y += ext * 0.55; p.x += ext * 0.045; vA = (sem < dens ? 1.0 : 0.0) * (0.35 + 0.4 * ext);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`,
    fragmentShader: `uniform vec3 cor; varying float vA; void main(){ if (vA <= 0.0) discard; gl_FragColor = vec4(cor, vA * 0.55); }` });
  gotas = new THREE.LineSegments(g, m); gotas.frustumCulled = false; gotas.visible = false; gotas.name = 'Chuva'; scene.add(gotas);
}
let baseClima = null, flash = 0, proxRaio = 6;
const COR_TEMP = { zenite: new THREE.Color(0x3f4852), meio: new THREE.Color(0x667079), horizonteSol: new THREE.Color(0x8c8f92), horizonteOposto: new THREE.Color(0x7d848a) };
function guardaBaseClima() {
  if (baseClima) return;
  const u = sky.material.uniforms;
  baseClima = { sky: Object.fromEntries(Object.keys(COR_TEMP).map((k) => [k, u[k].value.clone()])), sol: sol.intensity, hemiI: hemi.intensity, hemiC: hemi.color.clone(),
    fog: scene.fog.color.clone(), dens: scene.fog.density, env: scene.environmentIntensity, mats: [] };
  modelo.traverse((o) => { if (!o.isMesh) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
    if (m?.isMeshStandardMaterial && !m.userData._baseRough && ['brita', 'concreto', 'metal', 'pvc', null, undefined].includes(m.userData.tipo)) {
      m.userData._baseRough = m.roughness; m.userData._baseCor = m.color.clone(); baseClima.mats.push(m); } } });
}
function aplicaClimaVisual(dt) {
  if (!modelo) return;
  const s = THREE.MathUtils.clamp(clima.i / 90, 0, 1), w = clima.molhado;
  if (s > 0 || w > 0) guardaBaseClima();
  if (!baseClima) return;
  if (gotas) { gotas.visible = clima.i > 0.5 && !termo; gotas.material.uniforms.cam.value.copy(camera.position); gotas.material.uniforms.dens.value = Math.min(1, clima.i / 90 + 0.12); }
  if (!noite && !termo) {
    const u = sky.material.uniforms;
    for (const k of Object.keys(COR_TEMP)) u[k].value.copy(baseClima.sky[k]).lerp(COR_TEMP[k], s * 0.9);
    sol.intensity = baseClima.sol * (1 - 0.82 * s);
    hemi.color.copy(baseClima.hemiC).lerp(new THREE.Color(0x8d98a3), s);
    hemi.intensity = baseClima.hemiI * (1 + 0.2 * s) + flash * 6;
    scene.fog.color.copy(baseClima.fog).lerp(new THREE.Color(0x8b939b), s); scene.fog.density = baseClima.dens + 0.0032 * s;
    scene.environmentIntensity = baseClima.env * (1 - 0.35 * s) + flash * 2;
  } else if (noite && flash > 0) { scene.background?.isColor && scene.background.setRGB(0.03 + flash * 0.5, 0.04 + flash * 0.5, 0.08 + flash * 0.6); hemi.intensity = 0.035 + flash * 3; }
  for (const m of baseClima.mats) {           // superfície molhada: menos rugosa (reflexo especular) e um pouco mais escura
    m.roughness = m.userData._baseRough * (1 - 0.6 * w);
    m.color.copy(m.userData._baseCor).multiplyScalar(1 - (m.userData.tipo === 'metal' ? 0.05 : 0.22) * w);
  }
  // relâmpago distante no temporal
  if (flash > 0) flash = Math.max(0, flash - dt * 4);
  if (clima.i >= 60) { proxRaio -= dt; if (proxRaio <= 0) { proxRaio = 7 + Math.random() * 11; relampago(); } }
}
function relampago() {
  flash = 1; setTimeout(() => (flash = 0.8), 120); setTimeout(() => (flash = 0.5), 260);
  registraEvento('Descarga atmosférica distante (relâmpago)', 'AMBIENTAL');
  setTimeout(() => tocaTrovao(), 1200 + Math.random() * 3000);
}

// ---------------------------------------------------------------- som: chuva (ruído rosa filtrado), corona nas buchas molhadas e trovão
const somChuva = { ok: false };
function montaSomChuva() {
  if (somChuva.ok) return; const ctx = listener.context; somChuva.ok = true;
  const nb = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), d = nb.getChannelData(0); let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526; d[i] = (b0 + b1 + b2 + w * 0.4) * 0.12 + (Math.random() < 0.0015 ? (Math.random() - 0.5) * 1.2 : 0); }
  const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 450; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;
  somChuva.g = ctx.createGain(); somChuva.g.gain.value = 0; src.connect(hp).connect(lp).connect(somChuva.g).connect(ctx.destination);
  const lp2 = ctx.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 260; somChuva.grave = ctx.createGain(); somChuva.grave.gain.value = 0; src.connect(lp2).connect(somChuva.grave).connect(ctx.destination);
  src.start();
  // corona: chiado agudo modulado em 120 Hz, posicional nas buchas 69 kV energizadas
  somChuva.corona = [];
  const nb2 = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d2 = nb2.getChannelData(0); for (let i = 0; i < d2.length; i++) d2[i] = (Math.random() * 2 - 1) * (Math.random() < 0.02 ? 2.5 : 0.5);
  for (const t of TRAFOS) {
    if (!t.pos) continue;
    const s2 = ctx.createBufferSource(); s2.buffer = nb2; s2.loop = true;
    const hp2 = ctx.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 3200;
    const am = ctx.createGain(); am.gain.value = 0.5; const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = 120; const og = ctx.createGain(); og.gain.value = 0.5; o.connect(og).connect(am.gain);
    const g = ctx.createGain(); g.gain.value = 0;
    s2.connect(hp2).connect(am).connect(g); s2.start(); o.start();
    const pa = new THREE.PositionalAudio(listener); pa.setNodeSource(g); pa.setRefDistance(3); pa.setRolloffFactor(1.4);
    const alvo = new THREE.Object3D(); alvo.position.copy(t.pos).setY(t.pos.y + 2.5); scene.add(alvo); alvo.add(pa);
    somChuva.corona.push({ t, g });
  }
}
function atualizaSomChuva() {
  if (!somChuva.ok) { if (clima.alvo > 0 && audioLigado) montaSomChuva(); else return; }
  const ctx = listener.context, k = audioLigado && !menuAberto ? 1 : 0, s = Math.min(1, clima.i / 90);
  somChuva.g.gain.setTargetAtTime(k * (0.08 + 0.42 * s) * (clima.i > 0.5 ? 1 : 0), ctx.currentTime, 0.4);
  somChuva.grave.gain.setTargetAtTime(k * 0.5 * s * s, ctx.currentTime, 0.4);
  for (const c of somChuva.corona) c.g.gain.setTargetAtTime(k * (TOPO.estadoNo(c.t.h) === 'ENERGIZADO' ? 0.22 * clima.molhado * Math.min(1, clima.i / 40 + 0.2) : 0), ctx.currentTime, 0.8);
}
function tocaTrovao() {
  if (!audioLigado) return;
  try { const s = new THREE.Audio(listener); s.setBuffer(SONS.trovao || (SONS.trovao = bufferDe(5.5, (d, sr) => { let lp = 0, lp2 = 0;
    for (let i = 0; i < d.length; i++) { const t = i / sr, w = Math.random() * 2 - 1; lp += 0.02 * (w - lp); lp2 += 0.004 * (w - lp2);
      const env = Math.exp(-t / 1.6) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.9 * t) ** 2); d[i] = (lp * 3 + lp2 * 8) * env + w * Math.exp(-t / 0.05) * 0.15; } })));
    s.setVolume(0.55 + Math.random() * 0.3); s.setPlaybackRate(0.8 + Math.random() * 0.3); s.play(); } catch (e) { /* sem áudio */ }
}

// ---------------------------------------------------------------- raio-X da drenagem (azul-ciano, setas de escoamento, pontos de acúmulo)
let salvoRX = null;
function alternaRaioX() {
  clima.raioX = !clima.raioX;
  document.querySelector('#painelClima [data-a=raiox]')?.classList.toggle('ativo', clima.raioX);
  if (clima.raioX) {
    salvoRX = [];
    for (const p of pecasDren) p.traverse((m) => { if (m.isMesh && !m.userData.realce) { salvoRX.push([m, m.material, m.layers.mask]); m.material = matRaioX; m.layers.set(0); } });
    grupoAgua.traverse((m) => { if (m.isMesh) { m.material = m.material.clone(); m.material.depthTest = false; m.material.opacity = Math.max(0.75, m.material.opacity); } });
    CAIXAS.forEach((c) => c.mesh && (c.mesh.visible = true));
    setasRX.visible = true;
    registraEvento('Modo raio-X da drenagem ativado', 'AMBIENTAL');
  } else {
    for (const [m, mat, mask] of salvoRX || []) { m.material = mat; m.layers.mask = mask; }
    grupoAgua.traverse((m) => { if (m.isMesh) m.material = m.material.map ? matCorr : (m.material.iridescence ? m.material : matAgua); });
    BACIAS.forEach((b) => { b.oleoMesh.material.depthTest = true; });
    CAIXAS.forEach((c) => c.mesh && (c.mesh.visible = false));
    setasRX.visible = false;
  }
  atualizaEtiquetasBacia();
}
const _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _S = new THREE.Vector3(1, 1, 1), _P = new THREE.Vector3(), _Z = new THREE.Vector3(0, 0, 1);
function animaSetas() {
  if (!clima.raioX || !setasRX) return;
  const t = ventoU.tempo.value; let k = 0, n = setasRX.count;
  for (const [a, b] of segsFluxo) {
    const L = a.distanceTo(b), m = Math.max(1, Math.floor(L / 2.5)), dir = b.clone().sub(a).normalize(); _Q.setFromUnitVectors(_Z, dir);
    for (let i = 0; i < m && k < n; i++, k++) { const s = ((i * 2.5 + t * 1.6) % (m * 2.5)) / (m * 2.5); _P.copy(a).lerp(b, s); _M.compose(_P, _Q, _S); setasRX.setMatrixAt(k, _M); }
  }
  setasRX.count = k; setasRX.instanceMatrix.needsUpdate = true;
  const pul = 0.9 + 0.35 * Math.sin(t * 5);
  POCAS.forEach((pc) => (pc.material = pc.material));
  for (const c of CAIXAS.values()) if (c.mesh) c.mesh.material.color?.setHex(c.nivel > 0.9 ? 0xff4dd2 : 0x5f8396);
  BACIAS.forEach((b) => b.agua.material.color?.setHex(b.vol / BACIA_VUTIL > 0.6 ? (pul > 1 ? 0xff4dd2 : 0xc23aa8) : 0x5f8396));
}

// ---------------------------------------------------------------- painel 🌧 Chuva / Drenagem
let tClima = 0;
function defineChuva(mmh) {
  clima.alvo = mmh; if (!gotas) criaGotas();
  if (mmh > 0) { listener.context.resume(); if (audioLigado) montaSomChuva(); }
  document.querySelectorAll('#painelClima [data-chuva]').forEach((b) => b.classList.toggle('ativo', Number(b.dataset.chuva) === mmh));
  registraEvento(mmh ? `Chuva ${mmh >= 90 ? 'TEMPORAL' : 'moderada'}: ${mmh} mm/h` : 'Chuva encerrada', 'AMBIENTAL');
}
$('painelClima').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.classList.contains('fechar')) { $('painelClima').classList.add('oculto'); $('btClima').classList.remove('ativo'); return; }
  if (b.dataset.chuva !== undefined) { defineChuva(Number(b.dataset.chuva)); return; }
  const a = b.dataset.a;
  if (a === 'obstr') { const k = $('selObstr').value; if (clima.obstr.has(k)) { clima.obstr.delete(k); registraEvento(`${k} desobstruída`, 'AMBIENTAL'); } else { clima.obstr.add(k); registraEvento(`OBSTRUÇÃO simulada: ${k}`, 'AMBIENTAL'); alerta(`Obstrução simulada em ${k}.`, 'info'); } }
  else if (a === 'vaz') { const n = $('selVaz').value, bc = BACIAS.find((x) => x.n === n); if (bc && bc.fonteOleo <= 0 && bc.oleo < 0.05) { bc.fonteOleo = OLEO_TR; alarmeAmbiental(`VAZAMENTO DE ÓLEO ISOLANTE no ${bc.tr}: óleo escoando para a bacia de contenção (${fmt(OLEO_TR)} m³).`); } }
  else if (a === 'raiox') alternaRaioX();
  else if (a === 'limpa') {
    clima.obstr.clear(); BACIAS.forEach((x) => { x.vol = 0; x.oleo = 0; x.fonteOleo = 0; x.alarme = false; }); CANAIS.forEach((c) => { c.vol = 0; c.alarme = false; });
    CAIXAS.forEach((c) => { c.nivel = 0; c.transb = 0; }); POCAS.forEach((m) => m.parent?.remove(m)); POCAS.clear(); saoOleo = 0; clima.alarmes.clear();
    registraEvento('Drenagem desobstruída, bacias esgotadas e CSAO limpa (caminhão de sucção)', 'AMBIENTAL');
  }
  atualizaEtiquetasBacia(); renderPainelClima();
});
function renderPainelClima() {
  document.querySelector('#painelClima [data-a=obstr]').textContent = clima.obstr.has($('selObstr').value) ? '✔ Desobstruir' : '⛔ Simular obstrução';
}
$('selObstr').addEventListener('change', renderPainelClima);
$('btClima').addEventListener('click', () => { const on = !$('painelClima').classList.toggle('oculto'); $('btClima').classList.toggle('ativo', on); if (on) { atualizaEtiquetasBacia(); renderPainelClima(); } });
function animaEtapa8(dt) {
  if (!BACIAS.length && !CANAIS.length) return;
  simulaDrenagem(dt); aplicaClimaVisual(dt); animaSetas();
  tClima += dt; if (tClima > 0.5) { tClima = 0; atualizaEtiquetasBacia(); atualizaSomChuva(); }
}

// ================================================================ ETAPA 9 – OPERADOR EM CAMPO (boneco com EPIs, mãos, Ordem de Manobra e alerta de segurança)
// Boneco: eletricista com vestimenta antichama azul-marinho e faixas refletivas, capacete classe B com jugular, protetor facial
// anti-arco (viseira), balaclava antichama, óculos, protetor auricular tipo concha, luvas isolantes de borracha com luva de
// cobertura de couro e botina de segurança. Sem logotipos de empresas reais.
// Fluxo no modo pedestre: aproximar do equipamento → "E – Manobrar" → take do operador conferindo a Ordem de Manobra na
// prancheta → alerta de segurança (checklist) → mão executa o comando local → manobra (com todos os intertravamentos).
const OP = { grupo: null, j: {}, braços: null, alvo: null, ultimoPe: null, nOM: 0, pose: 'idle', t: 0, acao: 0, viseira: 0 };
const PERTO_OP = 3.2;      // distância (m) do operador à caixa do equipamento para oferecer a manobra
function matOp(c, o = {}) { return new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0, ...o }); }
const MOP = {
  fr: matOp(0x1d2b47), frEsc: matOp(0x172238), refl: matOp(0xd9dee3, { roughness: 0.25, metalness: 0.75 }),
  pele: matOp(0xc58b66, { roughness: 0.7 }), bala: matOp(0x3b4049), capacete: matOp(0xf4f4f0, { roughness: 0.35 }),
  preto: matOp(0x15171a, { roughness: 0.6 }), oculos: matOp(0x1a2228, { roughness: 0.1, metalness: 0.6 }),
  concha: matOp(0xf2c230, { roughness: 0.5 }), borracha: matOp(0xe8c22c, { roughness: 0.55 }), couro: matOp(0xa87a4c, { roughness: 0.9 }),
  viseira: new THREE.MeshPhysicalMaterial({ color: 0xb8e0d2, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }),
  madeira: matOp(0x7a4e26, { roughness: 0.7 }), clipe: matOp(0xb9bec4, { roughness: 0.3, metalness: 0.9 }),
};
function pOp(pai, geo, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; m.raycast = () => {}; pai.add(m); return m; }
function jOp(pai, x, y, z) { const g = new THREE.Group(); g.position.set(x, y, z); pai.add(g); return g; }
function faixa(pai, r, y, h = 0.045) { return pOp(pai, new THREE.CylinderGeometry(r, r, h, 20, 1, true), MOP.refl, 0, y, 0); }
// folha da Ordem de Manobra (textura desenhada no navegador)
const folhaOM = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 700; const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return { c, t }; })();
function textoOM(e, acao) {
  const tens = (VAOS.find((v) => v.id === e.vao)?.setor === 'MT') ? '23,1 kV' : '69 kV';
  const id = `${cod(e.id)} (${e.id})`, est = textoEtiqueta(e);
  return { num: `OM-CLA-2026/${String(OP.nOM).padStart(3, '0')}`, id, tens, vao: VAOS.find((v) => v.id === e.vao)?.nome || e.vao,
    passos: [`Confirmar identificação no campo: ${id} – ${TIPO_TXT[e.tipo]} ${tens}`, `Verificar estado atual: ${est.pos} / ${est.en}`,
      'Comunicar o Centro de Operação e obter autorização', `${acao === 'abrir' ? 'ABRIR' : 'FECHAR'} ${cod(e.id)} pelo comando local`,
      'Confirmar a posição no indicador mecânico e no SCADA', 'Registrar o horário e comunicar a conclusão ao COD'] };
}
function desenhaFolhaOM(om, feitos = 0) {
  const { c, t } = folhaOM, g = c.getContext('2d');
  g.fillStyle = '#fbfaf5'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#1d2b47'; g.fillRect(0, 0, c.width, 74);
  g.fillStyle = '#fff'; g.font = 'bold 30px Arial'; g.fillText('ORDEM DE MANOBRA', 24, 34); g.font = '18px Arial'; g.fillText(`${om.num} · SE Cerro Largo 69/23,1 kV`, 24, 60);
  g.fillStyle = '#222'; g.font = 'bold 19px Arial'; g.fillText(`Equipamento: ${om.id}`, 24, 112); g.font = '17px Arial'; g.fillText(`Vão: ${om.vao}`, 24, 138);
  g.strokeStyle = '#9aa4ad'; g.lineWidth = 1;
  om.passos.forEach((p, i) => {
    const y = 176 + i * 78; g.strokeRect(24, y, 32, 32);
    if (i < feitos) { g.strokeStyle = '#1e9e3a'; g.lineWidth = 4; g.beginPath(); g.moveTo(30, y + 16); g.lineTo(38, y + 26); g.lineTo(52, y + 6); g.stroke(); g.strokeStyle = '#9aa4ad'; g.lineWidth = 1; }
    g.fillStyle = '#222'; g.font = 'bold 17px Arial'; g.fillText(`${i + 1}.`, 66, y + 14);
    g.font = '16px Arial'; const pal = p.split(' '); let lin = '', ly = y + 14;
    for (const w of pal) { if (g.measureText(lin + w).width > 400) { g.fillText(lin, 92, ly); lin = ''; ly += 21; } lin += w + ' '; } g.fillText(lin, 92, ly);
  });
  g.fillStyle = '#7a8590'; g.font = 'italic 14px Arial'; g.fillText('Simulação de treinamento – documento fictício', 24, 684);
  t.needsUpdate = true;
}
function criaPrancheta() {
  const g = new THREE.Group();
  pOp(g, new THREE.BoxGeometry(0.235, 0.32, 0.01), MOP.madeira);
  const folha = new THREE.Mesh(new THREE.PlaneGeometry(0.215, 0.29), new THREE.MeshStandardMaterial({ map: folhaOM.t, roughness: 0.9 }));
  folha.position.set(0, -0.012, 0.0055); folha.raycast = () => {}; g.add(folha);
  pOp(g, new THREE.BoxGeometry(0.09, 0.03, 0.014), MOP.clipe, 0, 0.15, 0.007);
  return g;
}
function maoLuva(pai, lado) {         // luva isolante de borracha (punho amarelo, longo) + luva de cobertura de couro
  pOp(pai, new THREE.CylinderGeometry(0.058, 0.05, 0.15, 14), MOP.borracha, 0, -0.17, 0);
  const m = jOp(pai, 0, -0.27, 0);
  pOp(m, new THREE.BoxGeometry(0.085, 0.1, 0.045), MOP.couro, 0, -0.04, 0);
  for (let k = 0; k < 4; k++) pOp(m, new THREE.CapsuleGeometry(0.0115, 0.045, 3, 6), MOP.couro, -0.03 + k * 0.02, -0.115, 0.004);
  pOp(m, new THREE.CapsuleGeometry(0.013, 0.04, 3, 6), MOP.couro, lado * 0.05, -0.05, 0.015).rotation.z = lado * 0.6;
  return m;
}
function criaOperador() {
  const raiz = new THREE.Group(); raiz.name = 'Operador (EPI completo)';
  const j = {};
  j.quadril = jOp(raiz, 0, 0.95, 0);
  pOp(j.quadril, new THREE.BoxGeometry(0.34, 0.2, 0.22), MOP.fr, 0, 0, 0);
  pOp(j.quadril, new THREE.BoxGeometry(0.345, 0.045, 0.225), MOP.preto, 0, 0.08, 0);               // cinto
  for (const l of [-1, 1]) {
    const coxa = j[l < 0 ? 'pernaE' : 'pernaD'] = jOp(j.quadril, l * 0.095, -0.05, 0);
    pOp(coxa, new THREE.CapsuleGeometry(0.078, 0.3, 4, 12), MOP.fr, 0, -0.21, 0);
    const joelho = j[l < 0 ? 'joelhoE' : 'joelhoD'] = jOp(coxa, 0, -0.43, 0);
    pOp(joelho, new THREE.CapsuleGeometry(0.066, 0.3, 4, 12), MOP.fr, 0, -0.2, 0);
    faixa(joelho, 0.07, -0.2); faixa(joelho, 0.07, -0.29);
    pOp(joelho, new THREE.BoxGeometry(0.125, 0.12, 0.28), MOP.preto, 0, -0.42, 0.045);              // botina
  }
  j.tronco = jOp(j.quadril, 0, 0.08, 0);
  pOp(j.tronco, new THREE.CapsuleGeometry(0.17, 0.22, 4, 16), MOP.fr, 0, 0.29, 0).scale.set(1.2, 1, 0.72);
  faixa(j.tronco, 0.177, 0.2).scale.set(1.2, 1, 0.74); faixa(j.tronco, 0.18, 0.37).scale.set(1.2, 1, 0.74);
  for (const l of [-1, 1]) pOp(j.tronco, new THREE.BoxGeometry(0.045, 0.36, 0.01), MOP.refl, l * 0.1, 0.29, 0.128).rotation.z = l * -0.05;   // suspensório refletivo
  pOp(j.tronco, new THREE.CylinderGeometry(0.075, 0.09, 0.07, 14), MOP.frEsc, 0, 0.55, 0);           // gola
  j.cabeca = jOp(j.tronco, 0, 0.6, 0);
  pOp(j.cabeca, new THREE.CylinderGeometry(0.055, 0.06, 0.08, 12), MOP.bala, 0, 0.03, 0);
  pOp(j.cabeca, new THREE.SphereGeometry(0.112, 20, 16), MOP.bala, 0, 0.15, -0.005);                // balaclava antichama
  pOp(j.cabeca, new THREE.SphereGeometry(0.082, 18, 14), MOP.pele, 0, 0.145, 0.05).scale.set(1, 1.15, 0.75);   // rosto (abertura)
  pOp(j.cabeca, new THREE.BoxGeometry(0.16, 0.034, 0.03), MOP.oculos, 0, 0.17, 0.108);              // óculos de segurança
  const cap = jOp(j.cabeca, 0, 0.175, 0);                                                            // capacete classe B
  pOp(cap, new THREE.SphereGeometry(0.135, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), MOP.capacete, 0, 0, 0).scale.set(1, 1.05, 1.12);
  pOp(cap, new THREE.BoxGeometry(0.03, 0.02, 0.3), MOP.capacete, 0, 0.13, 0);                        // nervura
  const aba = pOp(cap, new THREE.CylinderGeometry(0.15, 0.155, 0.012, 28), MOP.capacete, 0, 0.0, 0.03); aba.scale.set(1, 1, 1.25);
  pOp(cap, new THREE.TorusGeometry(0.108, 0.006, 6, 24, Math.PI), MOP.preto, 0, -0.03, 0.015).rotation.set(0, Math.PI / 2, Math.PI);   // jugular
  for (const l of [-1, 1]) { const c = pOp(cap, new THREE.CylinderGeometry(0.048, 0.048, 0.035, 16), MOP.concha, l * 0.128, -0.035, 0); c.rotation.z = Math.PI / 2; }  // protetor auricular
  j.viseira = jOp(cap, 0, 0.03, 0.02);                                                               // protetor facial anti-arco (articulado)
  const vis = pOp(j.viseira, new THREE.CylinderGeometry(0.155, 0.155, 0.23, 24, 1, true, -1.15, 2.3), MOP.viseira, 0, -0.1, 0); vis.castShadow = false;
  vis.scale.set(1, 1, 1.05);
  for (const l of [-1, 1]) {
    const o = j[l < 0 ? 'ombroE' : 'ombroD'] = jOp(j.tronco, l * 0.235, 0.47, 0);
    pOp(o, new THREE.SphereGeometry(0.07, 14, 10), MOP.fr);
    pOp(o, new THREE.CapsuleGeometry(0.06, 0.2, 4, 12), MOP.fr, 0, -0.15, 0); faixa(o, 0.064, -0.19);
    const cot = j[l < 0 ? 'cotoveloE' : 'cotoveloD'] = jOp(o, 0, -0.3, 0);
    pOp(cot, new THREE.CapsuleGeometry(0.052, 0.14, 4, 12), MOP.fr, 0, -0.08, 0);
    j[l < 0 ? 'maoE' : 'maoD'] = maoLuva(cot, l);
  }
  OP.prancheta = criaPrancheta(); OP.prancheta.position.set(0.02, -0.1, 0.03); OP.prancheta.rotation.set(-0.05, 1.45, 0); j.maoE.add(OP.prancheta);
  raiz.traverse((o) => { if (o.isMesh) o.raycast = () => {}; });
  OP.grupo = raiz; OP.j = j; scene.add(raiz); raiz.visible = false;
  return raiz;
}
// braços em primeira pessoa (presos à câmera): mão direita executa o comando, mão esquerda segura a prancheta
function criaBracosFP() {
  const g = new THREE.Group(); g.name = 'Mãos do operador (1ª pessoa)';
  const lado = (l) => {
    const b = jOp(g, l * 0.17, -0.2, -0.12);
    const pun = jOp(b, 0, 0, 0); pun.rotation.x = Math.PI / 2 + 0.3;          // antebraço apontando para a frente e um pouco para cima
    pOp(pun, new THREE.CapsuleGeometry(0.048, 0.3, 4, 12), MOP.fr, 0, 0.08, 0);   // manga
    faixa(pun, 0.052, -0.02);
    const mao = maoLuva(pun, l);
    return { b, pun, mao };
  };
  const D = lado(1), E = lado(-1);
  const pr = criaPrancheta(); pr.scale.setScalar(0.62); pr.position.set(0.05, -0.05, -0.1); pr.rotation.set(-2.39, 0.25, 0.25); E.mao.add(pr); OP.pranchetaFP = pr;
  g.scale.setScalar(0.85);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.raycast = () => {}; } });
  camera.add(g); if (!camera.parent) scene.add(camera);
  OP.bracos = { g, D, E }; g.visible = false;
}
// poses (ângulos alvo) – interpolação suave em animaOperador
const POSES = {
  idle: { ombroE: [0.05, 0, 0.08], ombroD: [0.05, 0, -0.08], cotoveloE: [-0.25, 0, 0], cotoveloD: [-0.25, 0, 0], cabeca: [0.05, 0, 0], viseira: -1.35 },
  prancheta: { ombroE: [-0.15, 0, 0.45], cotoveloE: [-1.25, 0, 0], ombroD: [-0.25, 0, -0.55], cotoveloD: [-1.45, 0, 0], cabeca: [0.45, 0, 0], viseira: -1.35 },   // ângulos ajustados numericamente (mão E à frente do peito)
  manobra: { ombroE: [-0.3, 0, 0.2], cotoveloE: [-1.5, 0.3, 0], ombroD: [-1.35, 0, -0.1], cotoveloD: [-0.25, 0, 0], cabeca: [0.12, 0, 0], viseira: 0 },
};
function animaOperador(dt) {
  if (!OP.grupo) return;
  OP.t += dt;
  const P = POSES[OP.pose] || POSES.idle, k = 1 - Math.exp(-dt * 6);
  for (const n of ['ombroE', 'ombroD', 'cotoveloE', 'cotoveloD', 'cabeca']) {
    const a = P[n] || POSES.idle[n] || [0, 0, 0], r = OP.j[n].rotation;
    r.x += (a[0] - r.x) * k; r.y += (a[1] - r.y) * k; r.z += (a[2] - r.z) * k;
  }
  OP.j.viseira.rotation.x += ((P.viseira ?? -1.35) - OP.j.viseira.rotation.x) * k;
  const ler = OP.pose === 'prancheta', pr = OP.prancheta;                     // prancheta: junto ao corpo (idle) ou na frente (leitura)
  pr.rotation.x += ((ler ? -0.809 : -0.05) - pr.rotation.x) * k; pr.rotation.y += ((ler ? 0.477 : 1.45) - pr.rotation.y) * k; pr.rotation.z += ((ler ? -2.889 : 0) - pr.rotation.z) * k;
  pr.position.lerp(ler ? _prLer : _prIdle, k);
  OP.j.tronco.position.y = 0.08 + Math.sin(OP.t * 1.8) * 0.004;          // respiração
  if (OP.pose === 'prancheta') OP.j.cotoveloD.rotation.z = Math.sin(OP.t * 2.2) * 0.08;   // caneta acompanhando os itens
  // corpo visível no modo órbita (na última posição do pedestre) e durante o take
  const fp = modo === 'caminhada' && !emCena;
  OP.grupo.visible = !fp && !menuAberto && operadorOn;
  if (fp && OP.ultimoPe) { /* posição atualizada em atualizaOperadorPe */ }
  if (OP.bracos) {
    OP.bracos.g.visible = fp && operadorOn;
    const b = OP.bracos, bob = Math.sin(faseBob) * ampBob;
    b.g.position.set(0, -bob * 0.6 - 0.01, 0);
    const a = OP.acao;                     // 0..1 – avanço da mão direita (aperto do botão de comando)
    b.D.b.position.set(0.17 - a * 0.08, -0.2 + a * 0.05, -0.12 - a * 0.22);
    b.D.pun.rotation.x = Math.PI / 2 + 0.3 - a * 0.25;
    b.E.b.position.set(-0.17, -0.21, -0.12);
  }
}
function atualizaOperadorPe() {             // guarda onde o pedestre está (o boneco fica ali ao voltar para a órbita)
  if (!OP.grupo || modo !== 'caminhada' || emCena) return;
  const y = pontoNoChao(camera.position.x, camera.position.z, camera.position.y + 0.2) ?? ((baseY ?? camera.position.y) - OLHO);
  OP.ultimoPe = new THREE.Vector3(camera.position.x, y, camera.position.z);
  const d = new THREE.Vector3(); camera.getWorldDirection(d);
  OP.grupo.position.copy(OP.ultimoPe); OP.grupo.rotation.y = Math.atan2(d.x, d.z);
}
function posicionaOperadorInicial() {
  if (!OP.grupo) return;
  const e = ELEM['DJ-02'] || Object.values(ELEM).find((x) => x.caixa);
  if (!e?.caixa) return;
  const c = e.caixa.getCenter(new THREE.Vector3()), x = c.x - 2.2, z = e.caixa.max.z + 1.6;
  const y = pontoNoChao(x, z) ?? e.caixa.min.y;
  OP.grupo.position.set(x, y, z); OP.grupo.rotation.y = Math.atan2(c.x - x, c.z - z);
}
// ---- proximidade: equipamento manobrável mais próximo
function equipamentoPerto() {
  const p = camera.position; let melhor = null, dm = PERTO_OP;
  for (const e of Object.values(ELEM)) {
    if (!e.caixa || e.mov) continue;
    const dx = Math.max(e.caixa.min.x - p.x, 0, p.x - e.caixa.max.x), dz = Math.max(e.caixa.min.z - p.z, 0, p.z - e.caixa.max.z);
    const d = Math.hypot(dx, dz); if (d < dm) { dm = d; melhor = e; }
  }
  return melhor;
}
let tPerto = 0, operadorOn = true;
function atualizaPromptOp(dt) {
  tPerto += dt; if (tPerto < 0.15) return; tPerto = 0;
  const el = $('promptOp');
  const e = modo === 'caminhada' && !emCena && !ocupado ? equipamentoPerto() : null;
  OP.alvo = e;
  if (!e) { el.classList.add('oculto'); return; }
  const t = textoEtiqueta(e), tens = VAOS.find((v) => v.id === e.vao)?.setor === 'MT' ? '23,1 kV' : '69 kV';
  el.innerHTML = `<kbd>E</kbd> <b>Manobrar ${cod(e.id)}</b> <span>${e.id} · ${TIPO_TXT[e.tipo]} ${tens}</span> <i class="${t.en === 'ENERGIZADO' ? 'en' : 'de'}">${t.pos} · ${t.en}</i>`;
  el.classList.remove('oculto');
}
// ---- take: operador conferindo a Ordem de Manobra na prancheta
async function takeOrdemManobra(e, acao) {
  OP.nOM++; const om = textoOM(e, acao); desenhaFolhaOM(om, 0);
  const salvaPos = camera.position.clone(), salvaQ = camera.quaternion.clone();
  emCena = true; try { walk.unlock(); } catch {}
  // boneco onde o pedestre está, de frente para o equipamento
  const pe = new THREE.Vector3(camera.position.x, pontoNoChao(camera.position.x, camera.position.z, camera.position.y + 0.2) ?? ((baseY ?? camera.position.y) - OLHO), camera.position.z);
  const alvo = e.caixa.getCenter(new THREE.Vector3());
  OP.grupo.position.copy(pe); OP.grupo.rotation.y = Math.atan2(alvo.x - pe.x, alvo.z - pe.z);
  OP.pose = 'prancheta';
  const frente = new THREE.Vector3(Math.sin(OP.grupo.rotation.y), 0, Math.cos(OP.grupo.rotation.y)), dir = new THREE.Vector3(frente.z, 0, -frente.x);
  const olhar = pe.clone().add(new THREE.Vector3(0, 1.3, 0)).addScaledVector(frente, 0.25);
  const c0 = posLivreTake(olhar, frente, dir);                                                                          // frente-lateral, sem obstáculo
  const c1 = pe.clone().add(new THREE.Vector3(0, 2.25, 0)).addScaledVector(frente, -0.05).addScaledVector(dir, -0.6);   // por cima do ombro esquerdo (lê a folha)
  const ol1 = pe.clone().add(new THREE.Vector3(0, 1.25, 0)).addScaledVector(frente, 0.36).addScaledVector(dir, -0.05);
  $('cenaOM').classList.remove('oculto'); $('cenaOM').querySelector('.leg').textContent = `${om.num} · conferindo a Ordem de Manobra – ${om.id}`;
  let pular = false; const fimPular = () => { pular = true; };
  $('cenaOM').addEventListener('click', fimPular, { once: true });
  const T = OP.durTake || 5.2, t0 = performance.now();
  await new Promise((ok) => {
    const passo = () => {
      const s = OP.takeFix ?? Math.min(1, (performance.now() - t0) / 1000 / T), e2 = s * s * (3 - 2 * s);
      const m = Math.min(1, e2 * 1.6);
      camera.position.lerpVectors(c0, c1, Math.max(0, (e2 - 0.35) / 0.65));
      camera.lookAt(new THREE.Vector3().lerpVectors(olhar, ol1, Math.max(0, (e2 - 0.35) / 0.65)));
      desenhaFolhaOM(om, Math.floor(m * om.passos.length * 0.55));
      if ((s >= 1 && OP.takeFix == null) || pular) return ok(); requestAnimationFrame(passo);
    };
    passo();
  });
  desenhaFolhaOM(om, 3);
  $('cenaOM').classList.add('oculto');
  return { om, volta: () => { camera.position.copy(salvaPos); camera.quaternion.copy(salvaQ); } };
}
// escolhe a posição de câmera do take com visão livre até o operador (testa vários ângulos ao redor dele)
const rayTake = new THREE.Raycaster(); rayTake.layers.enableAll();
function posLivreTake(olhar, frente, dir) {
  const cand = [[2.1, 1.1], [2.1, -1.1], [1.2, 2.0], [1.2, -2.0], [0.2, 2.4], [0.2, -2.4], [2.6, 0.3], [-1.2, 2.0], [-1.2, -2.0], [1.4, 0.7]];
  const alvos = objetos.filter((o) => o.isMesh && o.visible);
  for (const [f, l] of cand) {
    const p = olhar.clone().add(new THREE.Vector3(0, 0.25, 0)).addScaledVector(frente, f).addScaledVector(dir, l);
    const v = p.clone().sub(olhar), dist = v.length(); rayTake.set(olhar, v.normalize()); rayTake.far = dist + 0.3;
    if (!rayTake.intersectObjects(alvos, false).length) return p;
  }
  return olhar.clone().add(new THREE.Vector3(0, 0.25, 0)).addScaledVector(frente, 1.4).addScaledVector(dir, 0.7);
}
// ---- alerta de segurança (checklist obrigatório)
function alertaSeguranca(e, acao, om) {
  return new Promise((ok) => {
    const m = $('alertaSeg'), t = textoEtiqueta(e), setor = VAOS.find((v) => v.id === e.vao)?.setor, tens = setor === 'MT' ? '23,1 kV' : '69 kV';
    const zr = setor === 'MT' ? '0,56 m' : '0,90 m', zc = setor === 'MT' ? '1,56 m' : '1,90 m';
    const chave = e.tipo !== 'DJ', djVao = e.dj ? ELEM[e.dj] : null;
    const prox = typeof proximidade === 'function' ? proximidade(camera.position) : null;
    const avisos = [
      `<b>Risco de choque e arco elétrico</b> – partes energizadas em ${tens}. Não invada a zona de risco (${zr}) nem a zona controlada (${zc}) – NR-10, Anexo II.`,
      '<b>EPI completo</b>: capacete com jugular e protetor facial anti-arco abaixado, balaclava e vestimenta antichama, óculos, protetor auricular, luvas isolantes com cobertura e botina de segurança.',
      `<b>Siga a Ordem de Manobra ${om.num}</b> passo a passo e mantenha comunicação com o Centro de Operação antes e depois de cada passo.`,
      chave ? `<b>Seccionadora não interrompe carga</b>: confirme o disjuntor do vão ${djVao ? cod(djVao.id) + ' (' + djVao.id + ') ' : ''}ABERTO antes de operar.` : '<b>Disjuntor</b>: confira ausência de alarmes (pressão de SF6, mola carregada, bloqueios) antes do comando.',
      'Posicione-se de lado para o equipamento, fora da linha de abertura das lâminas e longe de partes que possam projetar material.',
      'Em qualquer anormalidade (ruído, cheiro de queimado, fumaça, arco) <b>interrompa e comunique</b> o Centro de Operação.',
    ];
    if (prox && prox.folgaC < 0) avisos.unshift(`<b class="crit">ATENÇÃO: você está dentro da zona controlada.</b> Afaste-se antes de manobrar.`);
    m.querySelector('.corpo').innerHTML =
      `<div class="eq"><span class="cod">${cod(e.id)}</span><div><b>${e.id} · ${TIPO_TXT[e.tipo]} ${tens}</b><small>${t.pos} · <i class="${t.en === 'ENERGIZADO' ? 'en' : 'de'}">${t.en}</i> → ação: <b>${acao === 'abrir' ? 'ABRIR' : 'FECHAR'}</b></small></div></div>` +
      `<ul class="avisos">${avisos.map((a) => `<li>${a}</li>`).join('')}</ul>` +
      `<div class="chk"><label><input type="checkbox"> Estou usando todos os EPIs exigidos</label>` +
      `<label><input type="checkbox"> Conferi a Ordem de Manobra e a placa de identificação do equipamento</label>` +
      `<label><input type="checkbox"> Comuniquei o Centro de Operação e recebi autorização</label></div>`;
    const bt = m.querySelector('.exec'); bt.textContent = `${acao === 'abrir' ? 'ABRIR' : 'FECHAR'} ${cod(e.id)}`; bt.disabled = true;
    const caixas = [...m.querySelectorAll('input[type=checkbox]')];
    caixas.forEach((c) => c.addEventListener('change', () => { bt.disabled = !caixas.every((x) => x.checked); }));
    m.classList.remove('oculto'); tocaSomAlerta();
    const fecha = (v) => { m.classList.add('oculto'); bt.onclick = null; m.querySelector('.canc').onclick = null; ok(v); };
    bt.onclick = () => fecha(true); m.querySelector('.canc').onclick = () => fecha(false);
  });
}
function tocaSomAlerta() { try { if (audioLigado) bip(); } catch {} }
// ---- sequência completa
async function iniciaManobraCampo(e) {
  if (!e || emCena || ocupado) return;
  const acao = e.fechado ? 'abrir' : 'fechar';
  const { om, volta } = await takeOrdemManobra(e, acao);
  const ok = await alertaSeguranca(e, acao, om);
  volta(); OP.pose = 'idle'; emCena = false;
  if (modo === 'caminhada') { try { walk.lock(); } catch {} }
  if (!ok) { registraEvento(`${cod(e.id)} – manobra cancelada no campo (${om.num})`, 'SEGURANÇA'); return; }
  registraEvento(`${om.num}: checklist de segurança confirmado – ${cod(e.id)} ${acao.toUpperCase()}`, 'SEGURANÇA');
  $('visorFP').classList.remove('oculto');                                   // protetor facial abaixado
  await animaMao();
  await operar(e.id, acao);
  setTimeout(() => $('visorFP').classList.add('oculto'), 1500);
}
function animaMao() {
  return new Promise((ok) => { const t0 = performance.now(); const f = () => {
    const s = (performance.now() - t0) / 900; OP.acao = s < 0.5 ? Math.sin(s * Math.PI) : Math.max(0, Math.sin(s * Math.PI));
    if (s >= 1) { OP.acao = 0; return ok(); } requestAnimationFrame(f); }; f(); });
}
addEventListener('keydown', (ev) => { if (ev.code === 'KeyE' && modo === 'caminhada' && OP.alvo && !emCena) { ev.preventDefault(); iniciaManobraCampo(OP.alvo); } });
function preparaOperador() { if (!OP.grupo) { criaOperador(); criaBracosFP(); desenhaFolhaOM({ num: 'OM-CLA-2026/—', id: '—', vao: '—', passos: ['Aguardando a próxima manobra'] }); } posicionaOperadorInicial(); }
function animaEtapa9(dt) { if (!OP.grupo) return; atualizaOperadorPe(); animaOperador(dt); atualizaPromptOp(dt); }

// ================================================================ ETAPA 10 – MISSÕES (EDITOR ESTILO "STUDIO") E AVALIAÇÃO DO TREINANDO
// O instrutor monta a missão sem programar: grava as manobras executando-as no pátio / SCADA / painel, ou adiciona
// passos (manobra, checagem automática, pergunta, falha a injetar). A missão é um JSON (importa / exporta).
// Na execução, cada passo vale pontos; manobra fora de sequência, bloqueio por intertravamento, dica pedida e tempo
// acima do alvo descontam. Nota 0–10 (aprovado ≥ 7), relatório imprimível (PDF) / CSV e histórico no navegador.
const FORMATO_MIS = 'SE69-missao', VERSAO_MIS = 1;
const PEN = { foraSeq: 5, bloqueio: 5, dica: 2, minuto: 1, maxTempo: 10 };
const PTS = { manobra: 10, checagem: 5, pergunta: 10, falha: 0 };
const CHECAGENS = [
  { id: 'reconhecer', txt: 'Alarme de trip reconhecido pelo operador', fn: () => !!ultimoTrip && !alarmeAtivo },
  { id: 'fonte:TR-1', txt: 'Barras P1 e P2 (23,1 kV) alimentadas pelo TR-1', fn: () => trDoNo('BP1') === 'TR-1' && TOPO.estadoNo('BP1') === 'ENERGIZADO' && TOPO.estadoNo('BP2') === 'ENERGIZADO' },
  { id: 'fonte:TR-2', txt: 'Barras P1 e P2 (23,1 kV) alimentadas pelo TR-2', fn: () => trDoNo('BP1') === 'TR-2' && TOPO.estadoNo('BP1') === 'ENERGIZADO' && TOPO.estadoNo('BP2') === 'ENERGIZADO' },
  { id: 'cargas', txt: 'Todos os alimentadores com carga energizados', fn: () => alimsComCarga().every((k) => TOPO.estadoNo(k) === 'ENERGIZADO') },
  { id: 'terra:SL-01', txt: 'Lâmina de terra da SL-01 fechada (trecho aterrado)', fn: () => !!ELEM['SL-01']?.terra },
  { id: 'terra:SL-02', txt: 'Lâmina de terra da SL-02 fechada (bay de LT aterrado)', fn: () => !!ELEM['SL-02']?.terra },
  { id: 'isolar:TR-2', txt: 'Área de manutenção do TR-2 delimitada (NR-10)', fn: () => areasIsoladas.has('TR-2') },
  { id: 'isolar:TR-1', txt: 'Área de manutenção do TR-1 delimitada (NR-10)', fn: () => areasIsoladas.has('TR-1') },
  { id: 'linha:desl', txt: 'LT 69 kV desligada na outra ponta (COS)', fn: () => !linhaRemota },
  { id: 'linha:lig', txt: 'LT 69 kV religada na outra ponta (COS)', fn: () => linhaRemota },
  { id: 'semDefeito', txt: 'Nenhum defeito ativo (trecho com falta isolado)', fn: () => defeitos.size === 0 },
];
for (const n of ['LINHA', 'B69', 'TR01H', 'TR01X', 'TR02H', 'TR02X', 'BP1', 'BP2', 'BT1', 'BT2', ...VAOS.filter((v) => v.alim).map((v) => v.id)]) {
  CHECAGENS.push({ id: `desen:${n}`, txt: `Desenergizado: ${nomeNo(n)}`, fn: () => TOPO.estadoNo(n) !== 'ENERGIZADO' && TOPO.estadoNo(n) !== 'CURTO' });
  CHECAGENS.push({ id: `energ:${n}`, txt: `Energizado: ${nomeNo(n)}`, fn: () => TOPO.estadoNo(n) === 'ENERGIZADO' });
}
const checagem = (id) => CHECAGENS.find((c) => c.id === id);
const FALHAS = [...Object.keys(DJ_ALIM).filter((k) => k !== 'RL07').map((k) => ({ id: k, txt: `Curto-circuito no alimentador ${NOME_ALIM[k]}` })),
  { id: 'TR-2', txt: 'Alarme crítico no TR-2 (Buchholz)' }, { id: 'TR-1', txt: 'Alarme crítico no TR-1 (Buchholz)' }];
const txtFalha = (id) => FALHAS.find((f) => f.id === id)?.txt || id;
function txtManobra(id, acao) {
  const e = ELEM[id]; if (!e) return `${acao} ${id}`;
  return `${acao === 'abrir' ? 'Abrir' : 'Fechar'} ${COD[id] ? COD[id] + ' · ' : ''}${id} – ${TIPO_TXT[e.tipo] || e.tipo} (${VAOS.find((v) => v.id === e.vao)?.nome || e.vao})`;
}
const M = (tipo, x) => ({ tipo, pontos: PTS[tipo], ...x });
const man = (elem, acao, dica) => M('manobra', { elem, acao, txt: txtManobra(elem, acao), dica });
const chk = (cond, txt) => M('checagem', { cond, txt: txt || checagem(cond)?.txt || cond });
const perg = (txt, opcoes, correta, explica) => M('pergunta', { txt, opcoes, correta, explica });
const MISSOES_BASE = [
  { id: 'b-transf', base: true, titulo: 'Transferência de carga TR-2 → TR-1', autor: 'Base do simulador', tempoAlvoMin: 4, ordemRigida: true,
    descricao: 'Transferir as barras P1/P2 de 23,1 kV do TR-2 para o TR-1 sem paralelismo indevido.',
    passos: [chk('energ:TR02X', 'Confirmar o TR-1 energizado em vazio pelo 69 kV (SC-03 fechada, DG-05 aberto)'),
      man('DG-02', 'abrir', 'Primeiro tire o TR-2 das barras: abra o disjuntor geral da saída 23,1 kV do TR-2.'),
      man('DG-05', 'fechar', 'Agora alimente as barras pelo TR-1: feche o disjuntor geral do TR-1.'),
      chk('fonte:TR-1'),
      perg('Por que o DG-05 não pode ser fechado antes de abrir o DG-02?', ['Haveria paralelismo indevido entre TR-1 e TR-2 no barramento de 23,1 kV', 'Porque o DG-05 só fecha com a LT desligada', 'Porque a SC-03 ficaria em carga'], 0,
        'Os dois trafos não podem operar em paralelo neste arranjo: o intertravamento bloqueia o fechamento com a barra já energizada por outra fonte.')] },
  { id: 'b-loto', base: true, titulo: 'Isolamento e aterramento do TR-2 (LOTO)', autor: 'Base do simulador', tempoAlvoMin: 8, ordemRigida: true,
    descricao: 'Liberar o TR-2 para manutenção: transferir a carga, abrir os disjuntores e as seccionadoras, confirmar o aterramento e delimitar a área (NR-10).',
    passos: [man('DG-02', 'abrir'), man('DG-05', 'fechar'), man('CHMT-GTR1-R', 'abrir'), man('CHMT-GTR1-L', 'abrir'),
      man('DJ-01', 'abrir', 'Lado 69 kV do TR-2: abra o disjuntor antes das seccionadoras.'), man('SC-01', 'abrir'), man('SL-01', 'abrir', 'Ao abrir a SL-01 a lâmina de terra sobe automaticamente se o trecho estiver morto.'),
      chk('terra:SL-01'), chk('desen:TR01H'), chk('desen:TR01X'),
      perg('Qual é o raio da zona de risco (NR-10, Anexo II) usado no simulador para 69 kV?', ['0,90 m', '0,56 m', '1,90 m', '3,00 m'], 0, '69 kV: zona de risco 0,90 m e zona controlada 1,90 m. Em 23,1 kV: 0,56 m e 1,56 m.'),
      chk('isolar:TR-2', 'Delimitar a área do TR-2 (Manobras → Módulo AT TR-2 → 🚧 Isolar área de manutenção)')] },
  { id: 'b-trip', base: true, titulo: 'Trip no TR-2 (Buchholz) e recomposição', autor: 'Base do simulador', tempoAlvoMin: 6, ordemRigida: true, falhaInicial: { alvo: 'TR-2', atrasoSeg: 2.5 },
    descricao: 'Alarme crítico no TR-2: DJ-01 e DG-02 abrem sozinhos. Isole o trafo e recomponha as barras pelo TR-1.',
    passos: [chk('reconhecer', 'Reconhecer o alarme na faixa vermelha de TRIP'),
      perg('Que proteção indica defeito interno com formação de gás no óleo do transformador?', ['Relé Buchholz (63)', 'Sobrecorrente (50/51)', 'Distância (21)'], 0, 'O relé Buchholz (63) detecta gás e fluxo de óleo – defeito interno. Não se religa o trafo antes da inspeção.'),
      man('CHMT-GTR1-R', 'abrir'), man('CHMT-GTR1-L', 'abrir'), man('SC-01', 'abrir'), man('SL-01', 'abrir'), man('DG-05', 'fechar'), chk('cargas')] },
  { id: 'b-al21', base: true, titulo: 'Defeito no alimentador CLA21', autor: 'Base do simulador', tempoAlvoMin: 5, ordemRigida: true, falhaInicial: { alvo: 'AL21', atrasoSeg: 2.5 },
    descricao: 'Curto no CLA21: o RL-02 abre pela proteção. Reconheça, isole o trecho com defeito e não religue sobre a falta.',
    passos: [chk('reconhecer'),
      perg('Qual proteção atua num curto-circuito no alimentador de 23,1 kV?', ['Sobrecorrente 50/51', 'Diferencial do trafo 87T', 'Buchholz 63'], 0, 'A falta no alimentador é eliminada pela sobrecorrente (50/51) do disjuntor do alimentador, sem desligar o trafo.'),
      man('CHMT-AL21-L', 'abrir', 'Com o RL-02 aberto, abra as seccionadoras do CLA21: primeiro a do lado da saída.'), man('CHMT-AL21-R', 'abrir'), chk('semDefeito'),
      perg('Com o defeito isolado, qual é a conduta correta antes de religar o CLA21?', ['Aguardar a inspeção do trecho e a autorização do COS', 'Religar o RL-02 para testar a linha', 'Fechar o by-pass CHT-AL21'], 0, 'Religar sobre falta provoca novo trip e risco à equipe. Só se religa após a inspeção e a liberação do COS.')] },
];
MISSOES_BASE.forEach((m) => Object.assign(m, { formato: FORMATO_MIS, versao: VERSAO_MIS }));
const lsJSON = (k, def) => { try { return JSON.parse(localStorageSeguro(k) || 'null') ?? def; } catch { return def; } };
const missoesUsuario = () => lsJSON('missoesSE69', []);
const salvaMissoesUsuario = (l) => localStorageSeguro('missoesSE69', JSON.stringify(l));
const historico = () => lsJSON('histMissoesSE69', []);
const todasMissoes = () => [...MISSOES_BASE, ...missoesUsuario()];
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
function salvaArquivo(nome, texto, tipo = 'text/plain') {
  const baixa = () => { const blob = new Blob([texto], { type: `${tipo};charset=utf-8` });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const inv = window.__TAURI__?.core?.invoke;
  if (APP && inv) inv('salvar_relatorio', { nome, conteudo: texto }).then((c) => alerta(`Arquivo salvo em: ${c}`, 'info')).catch(() => baixa());
  else baixa();
}
function validaMissao(m) {
  if (!m || m.formato !== FORMATO_MIS) return 'arquivo não é uma missão do simulador';
  if (!m.titulo || !Array.isArray(m.passos) || !m.passos.length) return 'missão sem título ou sem passos';
  for (const [i, p] of m.passos.entries()) {
    if (p.tipo === 'manobra' && (!ELEM[p.elem] || !['abrir', 'fechar'].includes(p.acao))) return `passo ${i + 1}: equipamento "${p.elem}" não existe`;
    if (p.tipo === 'checagem' && !checagem(p.cond)) return `passo ${i + 1}: checagem "${p.cond}" desconhecida`;
    if (p.tipo === 'pergunta' && (!(p.opcoes?.length >= 2) || !(p.correta >= 0 && p.correta < p.opcoes.length))) return `passo ${i + 1}: pergunta incompleta`;
    if (p.tipo === 'falha' && !FALHAS.some((f) => f.id === p.alvo)) return `passo ${i + 1}: falha "${p.alvo}" desconhecida`;
  }
  return null;
}

// ---------------------------------------------------------------- execução e avaliação
let MIS = null;            // missão em andamento
let ED = null;             // missão no editor
let abaMis = 'executar', ultimoResultado = null;
function iniciaMissao(m, aluno, modo) {
  const erro = validaMissao(m); if (erro) { alerta(`Missão inválida: ${erro}`, 'erro'); return; }
  if (ED?.gravando) paraGravacao();
  cenarioAtivo = null; renderCenarios();
  resetEstado(); ultimoTrip = null;
  MIS = { m: JSON.parse(JSON.stringify(m)), aluno: aluno || 'Treinando', modo, t0: performance.now(), inicio: new Date(), i: 0,
    st: m.passos.map(() => ({ feito: false, pts: 0, t: null, obs: '' })), ocorr: [], pen: 0, dicas: 0, bloqueios: 0, foraSeq: 0, perguntaAberta: false, fim: false };
  registraEvento(`Missão "${m.titulo}" iniciada – ${MIS.aluno} (${modo === 'avaliacao' ? 'avaliação' : 'guiada'})`, 'CENÁRIO');
  if (m.falhaInicial?.alvo) setTimeout(() => { if (MIS && !MIS.fim && MIS.m.id === m.id) injetaFalha(m.falhaInicial.alvo); }, (m.falhaInicial.atrasoSeg ?? 2.5) * 1000);
  $('hudMissao').classList.remove('oculto');
  processaMissao(); renderMissoes();
}
function injetaFalha(alvo) {
  const a = alvoFalha(alvo);
  if (!a.nos.some((n) => TOPO.estadoNo(n) === 'ENERGIZADO')) { ocorrencia('info', `Falha "${txtFalha(alvo)}" não injetada: trecho já desenergizado`); return; }
  ocorrencia('info', `Falha injetada: ${txtFalha(alvo)}`); disparaTrip(a);
}
function ocorrencia(tipo, txt, pen = 0) {
  if (!MIS) return;
  MIS.ocorr.push({ t: performance.now() - MIS.t0, tipo, txt, pen }); MIS.pen += pen;
  if (pen) registraEvento(`Missão: ${txt} (−${pen} pts)`, 'CENÁRIO');
}
function creditaPasso(k, obs = '') {
  const s = MIS.st[k], p = MIS.m.passos[k];
  s.feito = true; s.pts = p.pontos ?? PTS[p.tipo] ?? 0; s.t = performance.now() - MIS.t0; s.obs = obs;
  registraEvento(`Missão: passo ${k + 1} concluído – ${p.txt}`, 'CENÁRIO');
}
function processaMissao() {
  if (!MIS || MIS.fim) return;
  const P = MIS.m.passos;
  while (MIS.i < P.length) {
    const k = MIS.i, p = P[k], s = MIS.st[k];
    if (s.feito) { MIS.i++; continue; }
    if (p.tipo === 'checagem') { if (checagem(p.cond)?.fn()) { creditaPasso(k); tocaOk(); MIS.i++; continue; } break; }
    if (p.tipo === 'falha') { injetaFalha(p.alvo); s.feito = true; s.t = performance.now() - MIS.t0; MIS.i++; continue; }
    if (p.tipo === 'pergunta') { if (!MIS.perguntaAberta) abrePergunta(k); break; }
    break;                                                                 // manobra: aguarda o operador
  }
  if (MIS.i >= P.length) return finalizaMissao('concluída');
  atualizaHudMissao();
}
function missaoManobra(id, acao) {
  if (ED?.gravando) { ED.m.passos.push(man(id, acao)); renderMissoes(); alerta(`⏺ Gravado: ${txtManobra(id, acao)}`, 'info'); }
  if (!MIS || MIS.fim) return;
  const P = MIS.m.passos, k = MIS.i, p = P[k];
  if (p?.tipo === 'manobra' && p.elem === id && p.acao === acao) { creditaPasso(k); tocaOk(); MIS.i++; }
  else {
    const j = MIS.m.ordemRigida ? -1 : P.findIndex((q, n) => n > k && !MIS.st[n].feito && q.tipo === 'manobra' && q.elem === id && q.acao === acao);
    if (j >= 0) creditaPasso(j, 'antecipado');
    else { MIS.foraSeq++; ocorrencia('erro', `Manobra fora da sequência: ${txtManobra(id, acao)}`, PEN.foraSeq); alerta(`Missão: manobra fora da sequência (−${PEN.foraSeq} pts).`, 'aviso'); }
  }
  processaMissao();
}
function missaoBloqueio(id, acao, v) {
  if (!MIS || MIS.fim) return;
  MIS.bloqueios++; ocorrencia('erro', `Intertravamento acionado ao ${acao} ${id}: ${v.tipo === 'carga' ? 'chave em carga' : v.tipo === 'terra' ? 'fechamento sobre terra' : 'paralelismo indevido'}`, PEN.bloqueio);
  atualizaHudMissao();
}
function pedeDica() {
  if (!MIS || MIS.fim) return;
  const p = MIS.m.passos[MIS.i]; if (!p) return;
  const txt = p.dica || p.txt;
  if (MIS.modo === 'avaliacao') { MIS.dicas++; ocorrencia('dica', `Dica pedida no passo ${MIS.i + 1}`, PEN.dica); }
  alerta(`💡 ${txt}`, 'info'); atualizaHudMissao();
}
function abrePergunta(k) {
  const p = MIS.m.passos[k]; MIS.perguntaAberta = true;
  if (modo === 'caminhada') { try { walk.unlock(); } catch {} }
  const box = $('perguntaMissao'), corpo = box.querySelector('.corpo');
  corpo.innerHTML = `<p class="q">${esc(p.txt)}</p><div class="ops">${p.opcoes.map((o, n) => `<button data-op="${n}">${String.fromCharCode(65 + n)}) ${esc(o)}</button>`).join('')}</div><div class="resp"></div>`;
  box.classList.remove('oculto');
  corpo.onclick = (ev) => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.seguir !== undefined) { box.classList.add('oculto'); MIS.perguntaAberta = false; MIS.i = Math.max(MIS.i, k + 1); processaMissao(); return; }
    if (b.dataset.op === undefined || corpo.dataset.resp) return;
    corpo.dataset.resp = '1';
    const n = +b.dataset.op, certo = n === p.correta;
    corpo.querySelectorAll('[data-op]').forEach((x) => { x.disabled = true; if (+x.dataset.op === p.correta) x.classList.add('certa'); });
    if (certo) { creditaPasso(k, `resposta ${String.fromCharCode(65 + n)}`); tocaOk(); }
    else { b.classList.add('errada'); const s = MIS.st[k]; s.feito = true; s.pts = 0; s.t = performance.now() - MIS.t0; s.obs = `resposta ${String.fromCharCode(65 + n)} (incorreta)`; ocorrencia('erro', `Pergunta ${k + 1} respondida errado`); bip(); }
    corpo.querySelector('.resp').innerHTML = `<p class="${certo ? 'ok' : 'nok'}">${certo ? '✔ Correto.' : `✘ Incorreto. Resposta certa: ${String.fromCharCode(65 + p.correta)}.`}</p>${p.explica ? `<p class="exp">${esc(p.explica)}</p>` : ''}<button data-seguir>Continuar ›</button>`;
  };
  delete corpo.dataset.resp;
}
function resultadoMissao(motivo) {
  const P = MIS.m.passos, dur = performance.now() - MIS.t0;
  const max = P.reduce((a, p) => a + (p.tipo === 'falha' ? 0 : (p.pontos ?? PTS[p.tipo] ?? 0)), 0) || 1;
  const obt = MIS.st.reduce((a, s) => a + (s.pts || 0), 0);
  const alvo = MIS.m.tempoAlvoMin || 0, minExc = alvo ? Math.max(0, Math.ceil(dur / 60000 - alvo)) : 0;
  const penTempo = Math.min(PEN.maxTempo, minExc * PEN.minuto);
  const liquido = Math.max(0, obt - MIS.pen - penTempo);
  const nota = Math.round((liquido / max) * 100) / 10;
  return { id: `${Date.now()}`, missaoId: MIS.m.id, titulo: MIS.m.titulo, aluno: MIS.aluno, modo: MIS.modo, inicio: MIS.inicio.toISOString(), duracaoMs: Math.round(dur), motivo,
    max, obtidos: obt, penalidades: MIS.pen, penTempo, tempoAlvoMin: alvo, nota, aprovado: nota >= 7 && motivo === 'concluída',
    erros: MIS.ocorr.filter((o) => o.tipo === 'erro').length, bloqueios: MIS.bloqueios, foraSeq: MIS.foraSeq, dicas: MIS.dicas,
    passos: P.map((p, n) => ({ n: n + 1, tipo: p.tipo, txt: p.txt, pontos: p.tipo === 'falha' ? 0 : (p.pontos ?? PTS[p.tipo]), obtidos: MIS.st[n].pts, feito: MIS.st[n].feito, t: MIS.st[n].t, obs: MIS.st[n].obs })),
    ocorrencias: MIS.ocorr.map((o) => ({ ...o, t: Math.round(o.t) })) };
}
function finalizaMissao(motivo) {
  if (!MIS || MIS.fim) return;
  MIS.fim = true;
  const r = resultadoMissao(motivo); ultimoResultado = r;
  const h = historico(); h.unshift(r); localStorageSeguro('histMissoesSE69', JSON.stringify(h.slice(0, 300)));
  registraEvento(`Missão "${r.titulo}" ${motivo} – ${r.aluno}: nota ${fmt(r.nota, 1)} (${r.aprovado ? 'APROVADO' : 'NÃO APROVADO'})`, 'CENÁRIO');
  $('hudMissao').classList.add('oculto'); $('perguntaMissao').classList.add('oculto');
  if (motivo === 'concluída') { tocaOk(); }
  MIS = null; mostraRelatorio(r); renderMissoes();
}
function atualizaHudMissao() {
  const hud = $('hudMissao'); if (!MIS || MIS.fim) { hud.classList.add('oculto'); return; }
  const P = MIS.m.passos, k = Math.min(MIS.i, P.length - 1), p = P[k];
  const obt = MIS.st.reduce((a, s) => a + (s.pts || 0), 0);
  hud.querySelector('.tit').textContent = `🎯 ${MIS.m.titulo}`;
  hud.querySelector('.rel').textContent = `⏱ ${mmss(performance.now() - MIS.t0)}${MIS.m.tempoAlvoMin ? ` / ${MIS.m.tempoAlvoMin}:00` : ''}`;
  const guiado = MIS.modo !== 'avaliacao';
  let h = `<div class="meta"><span>${esc(MIS.aluno)} · ${guiado ? 'guiada' : 'avaliação'}</span><span>Passo ${Math.min(MIS.i + 1, P.length)}/${P.length}</span><span>${obt} pts${MIS.pen ? ` · −${MIS.pen}` : ''}</span></div>`;
  h += `<div class="barraMis"><i style="width:${(MIS.st.filter((s) => s.feito).length / P.length) * 100}%"></i></div>`;
  if (guiado) h += `<ol>${P.map((q, n) => `<li class="${MIS.st[n].feito ? (MIS.st[n].pts || q.tipo === 'falha' ? 'ok' : 'nok') : n === MIS.i ? 'atual' : ''}">${{ manobra: '⚡', checagem: '✔', pergunta: '❓', falha: '💥' }[q.tipo]} ${esc(q.txt)}</li>`).join('')}</ol>`;
  else h += `<p class="obj">${esc(MIS.m.descricao || '')}</p><p class="atualAv">${p.tipo === 'pergunta' ? '❓ Responda à pergunta' : p.tipo === 'checagem' ? '✔ Aguardando a condição do sistema' : '⚡ Execute a próxima manobra'} · use 💡 Dica se precisar (−${PEN.dica} pts)</p>`;
  if (MIS.ocorr.length) { const o = MIS.ocorr[MIS.ocorr.length - 1]; h += `<p class="ult ${o.tipo}">${esc(o.txt)}${o.pen ? ` (−${o.pen})` : ''}</p>`; }
  hud.querySelector('.corpo').innerHTML = h;
}
setInterval(() => { if (MIS && !MIS.fim) { if (!MIS.perguntaAberta) processaMissao(); else atualizaHudMissao(); } }, 500);
$('hudMissao').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.h === 'dica') pedeDica();
  else if (b.dataset.h === 'encerrar' && MIS && confirm('Encerrar a missão agora? Os passos pendentes ficam sem nota.')) finalizaMissao('interrompida');
});

// ---------------------------------------------------------------- relatório (imprimir / PDF) e CSV
function htmlRelatorio(r) {
  const d = new Date(r.inicio);
  return `<header><div><b>SE Cerro Largo 69 / 23,1 kV</b><small>Simulador operativo 3D · Relatório de avaliação</small></div><div class="nota ${r.aprovado ? 'ap' : 'rp'}">${fmt(r.nota, 1)}<small>${r.aprovado ? 'APROVADO' : 'NÃO APROVADO'}</small></div></header>
  <table class="cab"><tr><td>Treinando</td><td><b>${esc(r.aluno)}</b></td><td>Missão</td><td><b>${esc(r.titulo)}</b></td></tr>
  <tr><td>Data</td><td>${d.toLocaleString('pt-BR')}</td><td>Modo</td><td>${r.modo === 'avaliacao' ? 'Avaliação (passos ocultos)' : 'Guiada (passos visíveis)'}</td></tr>
  <tr><td>Duração</td><td>${mmss(r.duracaoMs)}${r.tempoAlvoMin ? ` (alvo ${r.tempoAlvoMin} min)` : ''}</td><td>Situação</td><td>${r.motivo === 'concluída' ? 'Concluída' : 'Interrompida'}</td></tr></table>
  <table class="res"><tr><td>Pontos obtidos</td><td>${r.obtidos} / ${r.max}</td><td>Fora de sequência</td><td>${r.foraSeq} (−${r.foraSeq * PEN.foraSeq})</td></tr>
  <tr><td>Bloqueios (intertravamento)</td><td>${r.bloqueios} (−${r.bloqueios * PEN.bloqueio})</td><td>Dicas pedidas</td><td>${r.dicas} (−${r.dicas * PEN.dica})</td></tr>
  <tr><td>Tempo acima do alvo</td><td>−${r.penTempo}</td><td>Nota (0–10)</td><td><b>${fmt(r.nota, 1)}</b> · aprovação ≥ 7,0</td></tr></table>
  <h3>Passos</h3><table class="pas"><tr><th>#</th><th>Passo</th><th>Resultado</th><th>Pts</th><th>Tempo</th></tr>
  ${r.passos.map((p) => `<tr class="${p.tipo === 'falha' ? 'inf' : p.obtidos ? 'ok' : 'nok'}"><td>${p.n}</td><td>${{ manobra: '⚡', checagem: '✔', pergunta: '❓', falha: '💥' }[p.tipo]} ${esc(p.txt)}</td><td>${p.tipo === 'falha' ? 'falha injetada' : p.feito ? (p.obtidos ? 'correto' : 'incorreto') : 'não realizado'}${p.obs ? ` · ${esc(p.obs)}` : ''}</td><td>${p.tipo === 'falha' ? '–' : `${p.obtidos}/${p.pontos}`}</td><td>${p.t != null ? mmss(p.t) : '–'}</td></tr>`).join('')}</table>
  ${r.ocorrencias.length ? `<h3>Ocorrências</h3><table class="oc">${r.ocorrencias.map((o) => `<tr class="${o.tipo}"><td>${mmss(o.t)}</td><td>${esc(o.txt)}</td><td>${o.pen ? `−${o.pen}` : ''}</td></tr>`).join('')}</table>` : ''}
  <footer>Penalidades: fora de sequência −${PEN.foraSeq} · bloqueio −${PEN.bloqueio} · dica −${PEN.dica} (modo avaliação) · −${PEN.minuto} por minuto acima do alvo (máx. −${PEN.maxTempo}).<br>Simulador de treinamento – não substitui procedimentos operativos, ordens de manobra nem a análise de risco da concessionária.<div class="ass"><span>Treinando</span><span>Instrutor</span></div></footer>`;
}
function mostraRelatorio(r) { ultimoResultado = r; $('relMissao').querySelector('.folha').innerHTML = htmlRelatorio(r); $('relMissao').classList.remove('oculto'); }
const csvCel = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
function csvResultados(lista) {
  const L = [['Data', 'Treinando', 'Missão', 'Modo', 'Situação', 'Duração (mm:ss)', 'Pontos', 'Máximo', 'Penalidades', 'Penal. tempo', 'Nota', 'Aprovado', 'Fora de sequência', 'Bloqueios', 'Dicas'].map(csvCel).join(';')];
  for (const r of lista) L.push([new Date(r.inicio).toLocaleString('pt-BR'), r.aluno, r.titulo, r.modo === 'avaliacao' ? 'avaliação' : 'guiada', r.motivo, mmss(r.duracaoMs), r.obtidos, r.max, r.penalidades, r.penTempo, fmt(r.nota, 1), r.aprovado ? 'sim' : 'não', r.foraSeq, r.bloqueios, r.dicas].map(csvCel).join(';'));
  return '\ufeff' + L.join('\r\n');
}
function csvDetalhe(r) {
  const L = [csvResultados([r]).slice(1), '', ['#', 'Tipo', 'Passo', 'Resultado', 'Pontos', 'Máximo', 'Tempo'].map(csvCel).join(';')];
  for (const p of r.passos) L.push([p.n, p.tipo, p.txt, p.tipo === 'falha' ? 'falha injetada' : p.feito ? (p.obtidos ? 'correto' : 'incorreto') : 'não realizado', p.obtidos, p.pontos, p.t != null ? mmss(p.t) : ''].map(csvCel).join(';'));
  L.push('', ['Tempo', 'Ocorrência', 'Penalidade'].map(csvCel).join(';'));
  for (const o of r.ocorrencias) L.push([mmss(o.t), o.txt, o.pen || ''].map(csvCel).join(';'));
  return '\ufeff' + L.join('\r\n');
}
const nomeArqR = (r) => `Avaliacao_${(r.aluno || 'treinando').replace(/[^\w-]+/g, '_')}_${new Date(r.inicio).toISOString().slice(0, 16).replace(/[:T]/g, '-')}`;
$('relMissao').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b || !ultimoResultado) return;
  if (b.dataset.r === 'fechar') $('relMissao').classList.add('oculto');
  else if (b.dataset.r === 'csv') salvaArquivo(nomeArqR(ultimoResultado) + '.csv', csvDetalhe(ultimoResultado), 'text/csv');
  else if (b.dataset.r === 'imprimir') { document.body.classList.add('imprimindoRel'); setTimeout(() => { window.print(); setTimeout(() => document.body.classList.remove('imprimindoRel'), 500); }, 50); }
});

// ---------------------------------------------------------------- editor de missões
function novaMissao() { return { formato: FORMATO_MIS, versao: VERSAO_MIS, id: null, titulo: '', descricao: '', autor: '', tempoAlvoMin: 5, ordemRigida: true, falhaInicial: null, passos: [] }; }
function editaMissao(m) { ED = { m: JSON.parse(JSON.stringify(m)), gravando: false }; if (ED.m.base) { ED.m.base = false; ED.m.id = null; ED.m.titulo += ' (cópia)'; ED.m.autor = ''; } abaMis = 'editor'; renderMissoes(); }
function paraGravacao() { if (!ED) return; ED.gravando = false; registraEvento('Editor de missões: gravação de manobras encerrada', 'SISTEMA'); }
function salvaEditor() {
  const m = ED.m; m.titulo = m.titulo.trim();
  if (!m.titulo) { alerta('Dê um título à missão.', 'aviso'); return false; }
  if (!m.passos.length) { alerta('A missão precisa de pelo menos um passo.', 'aviso'); return false; }
  if (!m.id) m.id = `u-${Date.now()}`;
  m.alterada = new Date().toISOString();
  const l = missoesUsuario().filter((x) => x.id !== m.id); l.push(JSON.parse(JSON.stringify(m))); salvaMissoesUsuario(l);
  alerta(`Missão "${m.titulo}" salva.`, 'info'); renderMissoes(); return true;
}
const opElems = () => Object.values(ELEM).sort((a, b) => VAOS.findIndex((v) => v.id === a.vao) - VAOS.findIndex((v) => v.id === b.vao)).map((e) => `<option value="${e.id}">${COD[e.id] ? COD[e.id] + ' · ' : ''}${e.id} – ${VAOS.find((v) => v.id === e.vao)?.nome || e.vao}</option>`).join('');
function renderEditor() {
  if (!ED) ED = { m: novaMissao(), gravando: false };
  const m = ED.m;
  let h = `<div class="ed"><label>Título<input data-f="titulo" value="${esc(m.titulo)}" placeholder="Ex.: Manutenção no DJ-02 da LT"></label>
  <label>Objetivo / descrição<textarea data-f="descricao" rows="2" placeholder="O que o treinando deve alcançar">${esc(m.descricao)}</textarea></label>
  <div class="linha2"><label>Autor<input data-f="autor" value="${esc(m.autor)}"></label><label>Tempo alvo (min)<input data-f="tempoAlvoMin" type="number" min="0" max="120" value="${m.tempoAlvoMin ?? 0}"></label></div>
  <div class="linha2"><label>Falha no início<select data-f="falhaInicial"><option value="">nenhuma</option>${FALHAS.map((f) => `<option value="${f.id}" ${m.falhaInicial?.alvo === f.id ? 'selected' : ''}>${f.txt}</option>`).join('')}</select></label>
  <label class="chk"><input data-f="ordemRigida" type="checkbox" ${m.ordemRigida ? 'checked' : ''}> Ordem obrigatória</label></div>`;
  h += `<h4>Passos (${m.passos.length})</h4><ol class="passosEd">${m.passos.map((p, n) => `<li><span>${{ manobra: '⚡', checagem: '✔', pergunta: '❓', falha: '💥' }[p.tipo]} ${esc(p.txt)}${p.tipo !== 'falha' ? ` <small>${p.pontos ?? PTS[p.tipo]} pts</small>` : ''}</span><span class="bts"><button data-e="sobe" data-n="${n}" title="Subir">↑</button><button data-e="desce" data-n="${n}" title="Descer">↓</button><button data-e="del" data-n="${n}" title="Excluir">✕</button></span></li>`).join('') || '<p class="nota">Nenhum passo ainda. Grave as manobras ou adicione abaixo.</p>'}</ol>`;
  h += `<div class="grav"><button data-e="gravar" class="${ED.gravando ? 'verm' : ''}">${ED.gravando ? '⏹ Parar gravação' : '⏺ Gravar manobras (executando no pátio / SCADA)'}</button></div>
  <details open><summary>＋ Manobra</summary><select id="edElem">${opElems()}</select><div class="linha2"><select id="edAcao"><option value="abrir">Abrir</option><option value="fechar">Fechar</option></select><input id="edDicaM" placeholder="Dica (opcional)"></div><button data-e="addMan">Adicionar manobra</button></details>
  <details><summary>＋ Checagem automática do sistema</summary><select id="edChk">${CHECAGENS.map((c) => `<option value="${c.id}">${esc(c.txt)}</option>`).join('')}</select><button data-e="addChk">Adicionar checagem</button></details>
  <details><summary>＋ Pergunta</summary><textarea id="edPerg" rows="2" placeholder="Enunciado"></textarea>${[0, 1, 2, 3].map((n) => `<label class="op"><input type="radio" name="edCorreta" value="${n}" ${n === 0 ? 'checked' : ''}><input id="edOp${n}" placeholder="Alternativa ${String.fromCharCode(65 + n)}${n > 1 ? ' (opcional)' : ''}"></label>`).join('')}<input id="edExp" placeholder="Explicação mostrada após responder (opcional)"><small class="nota">Marque a alternativa correta.</small><button data-e="addPerg">Adicionar pergunta</button></details>
  <details><summary>＋ Falha durante a missão</summary><select id="edFalha">${FALHAS.map((f) => `<option value="${f.id}">${f.txt}</option>`).join('')}</select><button data-e="addFalha">Adicionar falha</button></details>
  <div class="acoesEd"><button data-e="salvar" class="verde">💾 Salvar</button><button data-e="testar">▶ Testar</button><button data-e="exportar">⤓ Exportar JSON</button><button data-e="nova">Nova</button></div></div>`;
  return h;
}
function renderExecutar() {
  const ult = localStorageSeguro('alunoMis') || '';
  let h = `<div class="exe"><div class="linha2"><label>Treinando<input id="misAluno" value="${esc(ult)}" placeholder="Nome do treinando"></label>
  <label>Modo<select id="misModo"><option value="guiado">Guiada (passos visíveis)</option><option value="avaliacao">Avaliação (passos ocultos)</option></select></label></div>`;
  if (MIS && !MIS.fim) h += `<p class="emCurso">Em andamento: <b>${esc(MIS.m.titulo)}</b> · ${esc(MIS.aluno)}</p>`;
  h += todasMissoes().map((m) => `<div class="mis ${m.base ? 'base' : ''}"><b>${esc(m.titulo)}</b><p>${esc(m.descricao || '')}</p>
    <small>${m.passos.length} passos · alvo ${m.tempoAlvoMin || '–'} min${m.falhaInicial ? ` · falha: ${esc(txtFalha(m.falhaInicial.alvo))}` : ''} · ${m.base ? 'base' : esc(m.autor || 'instrutor')}</small>
    <div class="bts"><button data-x="iniciar" data-id="${m.id}" class="verde">▶ Iniciar</button><button data-x="editar" data-id="${m.id}">${m.base ? 'Duplicar e editar' : 'Editar'}</button>${m.base ? '' : `<button data-x="excluir" data-id="${m.id}">Excluir</button>`}</div></div>`).join('');
  h += `<div class="acoesEd"><button data-x="importar">⤒ Importar missão (JSON)</button><button data-x="novaM">＋ Nova missão</button></div></div>`;
  return h;
}
function renderHistorico() {
  const hs = historico();
  if (!hs.length) return '<p class="nota">Nenhuma avaliação registrada neste computador.</p>';
  const media = hs.reduce((a, r) => a + r.nota, 0) / hs.length;
  return `<p class="nota">${hs.length} avaliação(ões) · média ${fmt(media, 1)} · aprovados ${hs.filter((r) => r.aprovado).length}</p><table class="hist"><tr><th>Data</th><th>Treinando</th><th>Missão</th><th>Nota</th><th></th></tr>
  ${hs.map((r) => `<tr class="${r.aprovado ? 'ok' : 'nok'}"><td>${new Date(r.inicio).toLocaleDateString('pt-BR')}</td><td>${esc(r.aluno)}</td><td>${esc(r.titulo)}</td><td><b>${fmt(r.nota, 1)}</b></td><td><button data-hh="${r.id}">Ver</button></td></tr>`).join('')}</table>
  <div class="acoesEd"><button data-x="csvHist">⤓ Exportar histórico (CSV)</button><button data-x="limpaHist">Limpar histórico</button></div>`;
}
function renderMissoes() {
  const p = $('corpoMissoes'); if (!p || $('painelMissoes').classList.contains('oculto')) return;
  $('painelMissoes').querySelectorAll('.abasMis button').forEach((b) => b.classList.toggle('ativo', b.dataset.aba === abaMis));
  p.innerHTML = abaMis === 'executar' ? renderExecutar() : abaMis === 'editor' ? renderEditor() : renderHistorico();
}
$('painelMissoes').addEventListener('input', (ev) => {
  const f = ev.target.dataset.f; if (!f || !ED) return;
  const m = ED.m, t = ev.target;
  if (f === 'tempoAlvoMin') m.tempoAlvoMin = Math.max(0, +t.value || 0);
  else if (f === 'ordemRigida') m.ordemRigida = t.checked;
  else if (f === 'falhaInicial') m.falhaInicial = t.value ? { alvo: t.value, atrasoSeg: 2.5 } : null;
  else m[f] = t.value;
});
$('painelMissoes').addEventListener('change', (ev) => { if (ev.target.id === 'misAluno') localStorageSeguro('alunoMis', ev.target.value.trim()); });
$('painelMissoes').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.classList.contains('fechar')) { $('painelMissoes').classList.add('oculto'); $('btMissoes').classList.remove('ativo'); return; }
  if (b.dataset.aba) { abaMis = b.dataset.aba; renderMissoes(); return; }
  const x = b.dataset.x, e = b.dataset.e, n = +b.dataset.n;
  if (b.dataset.hh) { const r = historico().find((q) => q.id === b.dataset.hh); if (r) mostraRelatorio(r); return; }
  if (x === 'iniciar') { const m = todasMissoes().find((q) => q.id === b.dataset.id); const aluno = $('misAluno').value.trim();
    if (!aluno) { alerta('Informe o nome do treinando.', 'aviso'); $('misAluno').focus(); return; }
    localStorageSeguro('alunoMis', aluno);
    if (MIS && !MIS.fim && !confirm('Há uma missão em andamento. Encerrar e iniciar outra?')) return;
    if (MIS && !MIS.fim) finalizaMissao('interrompida');
    $('relMissao').classList.add('oculto'); iniciaMissao(m, aluno, $('misModo').value); return; }
  if (x === 'editar') { editaMissao(todasMissoes().find((q) => q.id === b.dataset.id)); return; }
  if (x === 'excluir') { const m = missoesUsuario().find((q) => q.id === b.dataset.id); if (m && confirm(`Excluir a missão "${m.titulo}"?`)) { salvaMissoesUsuario(missoesUsuario().filter((q) => q.id !== m.id)); renderMissoes(); } return; }
  if (x === 'importar') { $('arqMissao').click(); return; }
  if (x === 'novaM') { ED = { m: novaMissao(), gravando: false }; abaMis = 'editor'; renderMissoes(); return; }
  if (x === 'csvHist') { salvaArquivo(`Historico_avaliacoes_SE_Cerro_Largo_${new Date().toISOString().slice(0, 10)}.csv`, csvResultados(historico()), 'text/csv'); return; }
  if (x === 'limpaHist') { if (confirm('Apagar todo o histórico de avaliações deste computador? Exporte o CSV antes, se precisar.')) { localStorageSeguro('histMissoesSE69', '[]'); renderMissoes(); } return; }
  if (!e || !ED) return;
  const P = ED.m.passos;
  if (e === 'sobe' && n > 0) [P[n - 1], P[n]] = [P[n], P[n - 1]];
  else if (e === 'desce' && n < P.length - 1) [P[n + 1], P[n]] = [P[n], P[n + 1]];
  else if (e === 'del') P.splice(n, 1);
  else if (e === 'addMan') P.push(man($('edElem').value, $('edAcao').value, $('edDicaM').value.trim() || undefined));
  else if (e === 'addChk') P.push(chk($('edChk').value));
  else if (e === 'addFalha') P.push(M('falha', { alvo: $('edFalha').value, txt: `Falha: ${txtFalha($('edFalha').value)}` }));
  else if (e === 'addPerg') {
    const txt = $('edPerg').value.trim(), ops = [0, 1, 2, 3].map((k) => $(`edOp${k}`).value.trim());
    const corr = +($('painelMissoes').querySelector('input[name=edCorreta]:checked')?.value || 0);
    const validas = ops.map((o, k) => ({ o, k })).filter((q) => q.o);
    if (!txt || validas.length < 2 || !ops[corr]) { alerta('Pergunta: preencha o enunciado, pelo menos 2 alternativas e marque uma correta preenchida.', 'aviso'); return; }
    P.push(perg(txt, validas.map((q) => q.o), validas.findIndex((q) => q.k === corr), $('edExp').value.trim() || undefined));
  }
  else if (e === 'gravar') {
    if (ED.gravando) paraGravacao();
    else { if (MIS && !MIS.fim) { alerta('Encerre a missão em andamento antes de gravar.', 'aviso'); return; }
      if (P.length && !confirm('A gravação reinicia a SE no estado normal e acrescenta as manobras ao final da lista. Continuar?')) return;
      resetEstado(); ED.gravando = true; registraEvento('Editor de missões: gravando manobras', 'SISTEMA');
      alerta('⏺ Gravando: execute as manobras (painel Manobras, SCADA ou operador em campo). Cada manobra concluída vira um passo.', 'info'); }
  }
  else if (e === 'salvar') salvaEditor();
  else if (e === 'testar') { const err = validaMissao({ ...ED.m, titulo: ED.m.titulo || 'Teste' }); if (err) { alerta(`Missão inválida: ${err}`, 'aviso'); return; }
    if (ED.gravando) paraGravacao();
    iniciaMissao({ ...ED.m, id: ED.m.id || 'teste', titulo: ED.m.titulo || 'Teste do editor' }, 'Teste do instrutor', 'guiado'); }
  else if (e === 'exportar') { const err = validaMissao(ED.m); if (err) { alerta(`Missão inválida: ${err}`, 'aviso'); return; }
    salvaArquivo(`Missao_${ED.m.titulo.replace(/[^\w-]+/g, '_')}.json`, JSON.stringify(ED.m, null, 2), 'application/json'); }
  else if (e === 'nova') { if (!P.length || confirm('Descartar a missão em edição?')) { if (ED.gravando) paraGravacao(); ED = { m: novaMissao(), gravando: false }; } }
  renderMissoes();
});
$('arqMissao').addEventListener('change', async (ev) => {
  const f = ev.target.files?.[0]; ev.target.value = ''; if (!f) return;
  try { const m = JSON.parse(await f.text()); const err = validaMissao(m); if (err) { alerta(`Importação recusada: ${err}.`, 'erro'); return; }
    m.base = false; if (!m.id || MISSOES_BASE.some((b) => b.id === m.id)) m.id = `u-${Date.now()}`;
    const l = missoesUsuario().filter((x) => x.id !== m.id); l.push(m); salvaMissoesUsuario(l);
    alerta(`Missão "${m.titulo}" importada.`, 'info'); abaMis = 'executar'; renderMissoes();
  } catch (e) { alerta('Não foi possível ler o arquivo: JSON inválido.', 'erro'); }
});
$('btMissoes').addEventListener('click', () => {
  const on = !$('painelMissoes').classList.toggle('oculto'); $('btMissoes').classList.toggle('ativo', on);
  if (on) { for (const [p, bt] of [['painelCenarios', 'btCenarios'], ['painelProps', 'btProps']]) { $(p).classList.add('oculto'); $(bt).classList.remove('ativo'); } trazParaFrente($('painelMissoes')); }
  renderMissoes();
});
tornaMovel($('painelMissoes'), $('painelMissoes').querySelector('header'));
tornaMovel($('hudMissao'), $('hudMissao').querySelector('header'));

// ================================================================ REALISMO – PACOTE 1 (sol real, nuvens, TAA, oclusão do pátio pré-calculada, placas operativas)
// ---------------------------------------------------------------- 1) sol e céu reais de Cerro Largo
// Posição solar pela data/hora local (UTC−3) e coordenadas da SE; norte verdadeiro pela amarração modelo → UTM (Etapa 2T):
// N_utm = 0,7876·x + 0,6162·y (Revit) → no Three.js (z = −y): norte = (0,7876; 0; −0,6162), leste = (0,6162; 0; 0,7876).
const LAT_SE = -28.153944, LON_SE = -54.719484, FUSO_SE = -3;
const NORTE3 = new THREE.Vector3(0.7876130, 0, -0.6161702), LESTE3 = new THREE.Vector3(0.6161702, 0, 0.7876130);
const ANG_SOL0 = Math.atan2(SOL_DIR.x, SOL_DIR.z);           // direção do sol original (o HDRI foi girado para ela)
function posicaoSolar(dataUTC) {
  const r = Math.PI / 180, n = dataUTC.getTime() / 86400000 + 2440587.5 - 2451545.0;
  const L = (280.460 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * r;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * r, eps = (23.439 - 0.0000004 * n) * r;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const gmst = ((18.697374558 + 24.06570982441908 * n) % 24 + 24) % 24, H = (gmst * 15 + LON_SE) * r - ra, phi = LAT_SE * r;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
  return { alt: alt / r, az: ((az / r) % 360 + 360) % 360 };
}
const SOLCFG = Object.assign({ data: new Date().toISOString().slice(0, 10), hora: 17.5, nuvens: 0.3 }, lsJSON('solSE69', {}));
const _cA = new THREE.Color(), _cB = new THREE.Color();
const rampa = (pts, e) => { for (let i = 1; i < pts.length; i++) if (e <= pts[i][0]) { const [e0, a] = pts[i - 1], [e1, b] = pts[i]; return _cA.set(a).lerp(_cB.set(b), THREE.MathUtils.clamp((e - e0) / (e1 - e0), 0, 1)).clone(); } return new THREE.Color(pts[pts.length - 1][1]); };
const rumo = (az) => ['N', 'NNE', 'NE', 'ENE', 'L', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'][Math.round(az / 22.5) % 16];
let infoSol = null;
function aplicaSol() {
  const [a, m, d] = SOLCFG.data.split('-').map(Number), h = Math.floor(SOLCFG.hora), mi = Math.round((SOLCFG.hora - h) * 60);
  const p = posicaoSolar(new Date(Date.UTC(a, m - 1, d, h - FUSO_SE, mi)));
  const e = Math.max(p.alt, 2.5), er = e * Math.PI / 180, azr = p.az * Math.PI / 180;      // abaixo de 2,5° mantém um crepúsculo claro
  SOL_DIR.copy(LESTE3).multiplyScalar(Math.sin(azr) * Math.cos(er)).addScaledVector(NORTE3, Math.cos(azr) * Math.cos(er)).add(_v.set(0, Math.sin(er), 0)).normalize();
  infoSol = { ...p, e };
  const u = sky.material.uniforms; u.sol.value.copy(SOL_DIR); u.nuvens.value = SOLCFG.nuvens;
  // cores: sol baixo dourado → sol alto branco; céu de fim de tarde → azul de meio-dia
  const cores = {
    horizonteSol: rampa([[0, 0xff9a52], [12, 0xffc489], [35, 0xe9e6dc], [70, 0xdbe6ef]], e),
    horizonteOposto: rampa([[0, 0xb9a9b0], [12, 0xc9c3c4], [40, 0xc4d3e2]], e),
    meio: rampa([[0, 0x8fa4bf], [15, 0x8fb0cf], [45, 0x7fa9d8]], e),
    zenite: rampa([[0, 0x2a4f82], [15, 0x2f5f9a], [50, 0x2a64b4]], e),
  };
  const corSol = rampa([[0, 0xff9a4d], [8, 0xffc07a], [18, 0xffd9ae], [40, 0xfff0dc], [70, 0xfff6ec]], e);
  const iSol = 3.2 * (0.55 + 0.45 * THREE.MathUtils.smoothstep(e, 2.5, 14)) * (1 + 0.15 * THREE.MathUtils.smoothstep(e, 20, 60));
  const fog = rampa([[0, 0xd2b597], [15, 0xd9c3a6], [40, 0xc9d2da]], e);
  if (!noite) {
    for (const k in cores) u[k].value.copy(cores[k]);
    sol.color.copy(corSol); sol.intensity = iSol; scene.fog.color.copy(fog);
  }
  if (salvoDia) { salvoDia.sol = iSol; salvoDia.fog = fog.getHex(); }
  if (baseClima) { for (const k in cores) baseClima.sky[k]?.copy(cores[k]); baseClima.sol = iSol; baseClima.fog.copy(fog); }
  scene.environmentRotation.y = THREE.MathUtils.degToRad(196) + (Math.atan2(SOL_DIR.x, SOL_DIR.z) - ANG_SOL0);
  if (modelo) ajustaSombraAoPatio();
  marcaSombra(3); taaReinicia();
  renderPainelSol();
}
function salvaSol() { localStorageSeguro('solSE69', JSON.stringify(SOLCFG)); }
function renderPainelSol() {
  const p = $('painelSol'); if (!p || p.classList.contains('oculto') || !infoSol) return;
  const hh = Math.floor(SOLCFG.hora), mm = String(Math.round((SOLCFG.hora - hh) * 60)).padStart(2, '0');
  p.querySelector('.hora').textContent = `${String(hh).padStart(2, '0')}:${mm}`;
  p.querySelector('.inf').innerHTML = `Sol: elevação <b>${fmt(infoSol.alt, 0)}°</b>${infoSol.alt < 2.5 ? ' (abaixo do horizonte – crepúsculo)' : ''} · azimute <b>${fmt(infoSol.az, 0)}° (${rumo(infoSol.az)})</b><br><small>Cerro Largo (−28,15 / −54,72) · horário de Brasília · norte pela amarração UTM do projeto</small>`;
  p.querySelector('[data-s=data]').value = SOLCFG.data; p.querySelector('[data-s=hora]').value = SOLCFG.hora; p.querySelector('[data-s=nuvens]').value = SOLCFG.nuvens;
}
$('painelSol').addEventListener('input', (ev) => {
  const k = ev.target.dataset.s; if (!k) return;
  if (k === 'data') { if (!ev.target.value) return; SOLCFG.data = ev.target.value; }
  else SOLCFG[k] = Number(ev.target.value);
  salvaSol(); aplicaSol();
});
$('painelSol').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.classList.contains('fechar')) { $('painelSol').classList.add('oculto'); $('btSol').classList.remove('ativo'); return; }
  const agora = new Date(Date.now() + FUSO_SE * 3600000);
  if (b.dataset.p === 'agora') { SOLCFG.data = agora.toISOString().slice(0, 10); SOLCFG.hora = agora.getUTCHours() + Math.round(agora.getUTCMinutes() / 15) / 4; }
  else if (b.dataset.p) SOLCFG.hora = Number(b.dataset.p);
  salvaSol(); aplicaSol();
});
$('btSol').addEventListener('click', () => { const on = !$('painelSol').classList.toggle('oculto'); $('btSol').classList.toggle('ativo', on); renderPainelSol(); });
tornaMovel($('painelSol'), $('painelSol').querySelector('header'));

// ---------------------------------------------------------------- 2) antisserrilhado temporal (TAA) com a câmera parada
// Cabos, concertinas e telas finas "cintilam" com a câmera parada. Com a câmera imóvel, cada quadro é desenhado com um
// deslocamento subpixel diferente (sequência de Halton) e somado ao histórico → bordas lisas como numa foto.
// Ao mover a câmera o histórico é zerado (sem rastro); objetos animados usam peso maior (sem fantasma).
class PassTAA extends Pass {
  constructor() {
    super();
    const op = { type: THREE.HalfFloatType, depthBuffer: false };
    this.hist = [new THREE.WebGLRenderTarget(1, 1, op), new THREE.WebGLRenderTarget(1, 1, op)];
    this.n = 0; this.alfaMin = 0.1;
    this.mat = new THREE.ShaderMaterial({ uniforms: { tAtual: { value: null }, tHist: { value: null }, peso: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform sampler2D tAtual, tHist; uniform float peso; varying vec2 vUv;
        bool ok(vec3 v){ return v.r == v.r && v.g == v.g && v.b == v.b && abs(v.r) < 6e4 && abs(v.g) < 6e4 && abs(v.b) < 6e4; }
        void main(){ vec4 a = texture2D(tAtual, vUv), h = texture2D(tHist, vUv);
          if (!ok(a.rgb)) a = vec4(0.0, 0.0, 0.0, 1.0); a.rgb = min(a.rgb, vec3(12.0)); if (!ok(h.rgb)) h = a;
          gl_FragColor = mix(h, a, peso); }`, depthTest: false, depthWrite: false });
    this.copia = new THREE.ShaderMaterial({ uniforms: { t: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform sampler2D t; varying vec2 vUv; void main(){ gl_FragColor = texture2D(t, vUv); }', depthTest: false, depthWrite: false });
    this.fsq = new FullScreenQuad(this.mat); this.fsqC = new FullScreenQuad(this.copia);
  }
  setSize(w, h) { this.hist.forEach((r) => r.setSize(w, h)); this.n = 0; }
  render(renderer, writeBuffer, readBuffer) {
    this.mat.uniforms.tAtual.value = readBuffer.texture; this.mat.uniforms.tHist.value = this.hist[0].texture;
    this.mat.uniforms.peso.value = this.n === 0 ? 1 : Math.max(1 / (this.n + 1), this.alfaMin);
    renderer.setRenderTarget(this.hist[1]); this.fsq.render(renderer);
    this.hist.reverse(); this.n++;
    this.copia.uniforms.t.value = this.hist[0].texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.fsqC.render(renderer);
  }
}
const passTAA = new PassTAA();
composer.insertPass(passTAA, composer.passes.indexOf(gtao) + 1);
const HALTON = Array.from({ length: 16 }, (_, i) => { const h = (b, n) => { let f = 1, r = 0; while (n > 0) { f /= b; r += f * (n % b); n = Math.floor(n / b); } return r; }; return [h(2, i + 1) - 0.5, h(3, i + 1) - 0.5]; });
const camAnt = { m: new THREE.Matrix4(), p: new THREE.Matrix4() };
let taaQuadro = 0;
function taaReinicia() { passTAA.n = 0; }
function taaAntes() {                     // chamado antes de desenhar: decide o jitter e se o histórico vale
  passTAA.enabled = !!(Q.composer && Q.taa) && !termo;
  if (!passTAA.enabled) return false;
  camera.updateMatrixWorld();
  const mudou = !camAnt.m.equals(camera.matrixWorld) || !camAnt.p.equals(camera.projectionMatrix) || emCena || algoSeMove() || modo === 'caminhada' && walk.isLocked;
  camAnt.m.copy(camera.matrixWorld); camAnt.p.copy(camera.projectionMatrix);
  if (mudou) { passTAA.n = 0; return false; }
  const animado = clima.i > 0.5 || grupoArcos.children.some((o) => o.visible) || flashTrip.t > 0;
  passTAA.alfaMin = animado ? 0.5 : 0.1;
  const tam = renderer.getDrawingBufferSize(_v2TAA), [jx, jy] = HALTON[taaQuadro++ % HALTON.length];
  camera.setViewOffset(tam.x, tam.y, jx, jy, tam.x, tam.y);
  return true;
}
const _v2TAA = new THREE.Vector2();
function taaDepois(jit) { if (jit) { camera.clearViewOffset(); camAnt.p.copy(camera.projectionMatrix); } }

// ---------------------------------------------------------------- 3) oclusão ambiente do pátio pré-calculada (luz "assada")
// Um "trabalhador" (thread separada) lança raios a partir do chão do pátio (grade de 20 cm) e mede quanto do céu cada ponto
// enxerga: escurece o pé das estruturas, bases, canaletas, muros e o chão sob os equipamentos – sombra de contato suave,
// sem custo durante o uso (vira uma textura). Fica guardado no computador; só recalcula se o modelo mudar.
const U_AO = { aoPatio: { value: null }, aoMin: { value: new THREE.Vector2() }, aoTam: { value: new THREE.Vector2(1, 1) }, aoForca: { value: 0 } };
const CODIGO_TRABALHADOR_AO = `
self.onmessage = (ev) => {
  const { tris, box, nx, nz, nR, maxD, yTop } = ev.data, T = tris.length / 9;
  // ---- BVH simples (divisão pela mediana do eixo mais longo, folhas de até 4 triângulos)
  const cx = new Float32Array(T), cy = new Float32Array(T), cz = new Float32Array(T), idx = new Uint32Array(T);
  for (let t = 0; t < T; t++) { const o = t * 9; cx[t] = (tris[o] + tris[o + 3] + tris[o + 6]) / 3; cy[t] = (tris[o + 1] + tris[o + 4] + tris[o + 7]) / 3; cz[t] = (tris[o + 2] + tris[o + 5] + tris[o + 8]) / 3; idx[t] = t; }
  const nMax = 2 * T + 1, bmin = new Float32Array(nMax * 3), bmax = new Float32Array(nMax * 3), esq = new Int32Array(nMax), ini = new Int32Array(nMax), qtd = new Int32Array(nMax);
  let nN = 0; const pilha = [[0, T, nN++]];
  while (pilha.length) {
    const [a, b, n] = pilha.pop(); let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = a; i < b; i++) { const o = idx[i] * 9; for (let k = 0; k < 9; k += 3) { const x = tris[o + k], y = tris[o + k + 1], z = tris[o + k + 2];
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z; if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z; } }
    bmin[n * 3] = x0; bmin[n * 3 + 1] = y0; bmin[n * 3 + 2] = z0; bmax[n * 3] = x1; bmax[n * 3 + 1] = y1; bmax[n * 3 + 2] = z1;
    if (b - a <= 4) { esq[n] = -1; ini[n] = a; qtd[n] = b - a; continue; }
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, C = dx >= dy && dx >= dz ? cx : dy >= dz ? cy : cz;
    const m = (a + b) >> 1; let lo = a, hi = b - 1;                       // quickselect da mediana
    while (lo < hi) { const pv = C[idx[(lo + hi) >> 1]]; let i = lo, j = hi;
      while (i <= j) { while (C[idx[i]] < pv) i++; while (C[idx[j]] > pv) j--; if (i <= j) { const t = idx[i]; idx[i] = idx[j]; idx[j] = t; i++; j--; } }
      if (m <= j) hi = j; else if (m >= i) lo = i; else break; }
    const l = nN++, r = nN++; esq[n] = l; pilha.push([a, m, l], [m, b, r]);
  }
  const pil = new Int32Array(128);
  function raio(ox, oy, oz, dx, dy, dz, tMax, normal) {
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz; let melhor = tMax, achou = -1, sp = 0; pil[sp++] = 0;
    while (sp) { const n = pil[--sp], o3 = n * 3;
      let t1 = (bmin[o3] - ox) * ix, t2 = (bmax[o3] - ox) * ix, tn = Math.min(t1, t2), tf = Math.max(t1, t2);
      t1 = (bmin[o3 + 1] - oy) * iy; t2 = (bmax[o3 + 1] - oy) * iy; tn = Math.max(tn, Math.min(t1, t2)); tf = Math.min(tf, Math.max(t1, t2));
      t1 = (bmin[o3 + 2] - oz) * iz; t2 = (bmax[o3 + 2] - oz) * iz; tn = Math.max(tn, Math.min(t1, t2)); tf = Math.min(tf, Math.max(t1, t2));
      if (tf < Math.max(tn, 0) || tn > melhor) continue;
      if (esq[n] < 0) { for (let i = ini[n], e = ini[n] + qtd[n]; i < e; i++) { const t = idx[i], o = t * 9;
          const e1x = tris[o + 3] - tris[o], e1y = tris[o + 4] - tris[o + 1], e1z = tris[o + 5] - tris[o + 2], e2x = tris[o + 6] - tris[o], e2y = tris[o + 7] - tris[o + 1], e2z = tris[o + 8] - tris[o + 2];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
          if (det > -1e-9 && det < 1e-9) continue; const inv = 1 / det, sx = ox - tris[o], sy = oy - tris[o + 1], sz = oz - tris[o + 2];
          const u = (sx * px + sy * py + sz * pz) * inv; if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (dx * qx + dy * qy + dz * qz) * inv; if (v < 0 || u + v > 1) continue;
          const tt = (e2x * qx + e2y * qy + e2z * qz) * inv; if (tt > 1e-4 && tt < melhor) { melhor = tt; achou = t;
            if (normal) { normal[0] = e1y * e2z - e1z * e2y; normal[1] = e1z * e2x - e1x * e2z; normal[2] = e1x * e2y - e1y * e2x; } } } }
      else { pil[sp++] = esq[n]; pil[sp++] = esq[n] + 1; } }
    return achou >= 0 ? melhor : -1;
  }
  // direções do hemisfério (cosseno), espiral de Fibonacci
  const dirs = []; for (let i = 0; i < nR; i++) { const s = (i + 0.5) / nR, r = Math.sqrt(s), f = i * 2.399963; dirs.push([r * Math.cos(f), Math.sqrt(1 - s), r * Math.sin(f)]); }
  const ao = new Float32Array(nx * nz), nrm = [0, 0, 0], sx = (box.x1 - box.x0) / nx, sz = (box.z1 - box.z0) / nz;
  let t0 = Date.now();
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = box.x0 + (i + 0.5) * sx, z = box.z0 + (j + 0.5) * sz, d = raio(x, yTop, z, 1e-9, -1, 1e-9, 1e4, nrm);
      if (d < 0) { ao[j * nx + i] = 1; continue; }
      let nxx = nrm[0], nyy = nrm[1], nzz = nrm[2]; const L = Math.hypot(nxx, nyy, nzz) || 1; nxx /= L; nyy /= L; nzz /= L; if (nyy < 0) { nxx = -nxx; nyy = -nyy; nzz = -nzz; }
      const py = yTop - d; const ox = x + nxx * 0.03, oy = py + nyy * 0.03, oz = z + nzz * 0.03;
      // base ortonormal em torno da normal, girada por texel (ruído azul simples) para não formar faixas
      const rot = ((i * 0.7548776662 + j * 0.56984029) % 1) * 6.2831853, cr = Math.cos(rot), sr = Math.sin(rot);
      let tx = Math.abs(nyy) < 0.99 ? -nzz : 1, ty = 0, tz = Math.abs(nyy) < 0.99 ? nxx : 0; const lt = Math.hypot(tx, tz) || 1; tx /= lt; tz /= lt;
      const bx = nyy * tz - nzz * ty, by = nzz * tx - nxx * tz, bz = nxx * ty - nyy * tx;
      let occ = 0;
      for (const [a0, up, c0] of dirs) { const a = a0 * cr - c0 * sr, c = a0 * sr + c0 * cr;
        const dx = tx * a + bx * c + nxx * up, dy = ty * a + by * c + nyy * up, dz = tz * a + bz * c + nzz * up;
        const t = raio(ox, oy, oz, dx || 1e-9, dy || 1e-9, dz || 1e-9, maxD, null); if (t >= 0) occ += 1 - t / maxD; }
      ao[j * nx + i] = 1 - occ / nR;
    }
    if (Date.now() - t0 > 250) { t0 = Date.now(); self.postMessage({ prog: (j + 1) / nz }); }
  }
  // suavização 3×3 e quantização
  const out = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { let s = 0, w = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue; const k = a === 0 && b === 0 ? 2 : 1; s += ao[jj * nx + ii] * k; w += k; }
    out[j * nx + i] = Math.round(Math.min(1, Math.max(0, s / w)) * 255); }
  self.postMessage({ fim: true, out }, [out.buffer]);
};`;
const TEXEL_AO = 0.2;
let trabalhadorAO = null, caixaAO = null;
function materiaisChaoAO() { const l = new Set(); for (const o of chao) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m?.isMeshStandardMaterial) l.add(m); return [...l]; }
function injetaAO(m) {
  if (m.userData.aoPatio) return; m.userData.aoPatio = true;
  const ant = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    ant?.call(m, sh, r);
    Object.assign(sh.uniforms, U_AO);
    sh.vertexShader = 'varying vec3 vPosAO; varying vec3 vNorAO;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
      vPosAO = (modelMatrix * vec4(transformed, 1.0)).xyz; vNorAO = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = 'uniform sampler2D aoPatio; uniform vec2 aoMin, aoTam; uniform float aoForca; varying vec3 vPosAO; varying vec3 vNorAO;\n' +
      sh.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>
      { vec2 uvA = (vPosAO.xz - aoMin) / aoTam;
        if (aoForca > 0.0 && uvA.x > 0.0 && uvA.y > 0.0 && uvA.x < 1.0 && uvA.y < 1.0) {
          float aoP = pow(texture2D(aoPatio, uvA).r, 1.8);
          float k = smoothstep(0.55, 0.9, normalize(vNorAO).y) * aoForca, f = mix(1.0, aoP, k);
          reflectedLight.indirectDiffuse *= f; reflectedLight.indirectSpecular *= f;
          reflectedLight.directDiffuse *= mix(1.0, f, 0.4); } }`);
  };
  const chaveAnt = m.customProgramCacheKey?.bind(m);
  m.customProgramCacheKey = () => (chaveAnt ? chaveAnt() : '') + '|aoPatio';
  m.needsUpdate = true;
}
function chaveCacheAO(nTri) { return `aoSE69:${pecas.length}:${nTri}:${caixaAO.x0.toFixed(1)}:${caixaAO.z0.toFixed(1)}:${caixaAO.x1.toFixed(1)}:${caixaAO.z1.toFixed(1)}`; }
function aplicaTexturaAO(bytes, nx, nz) {
  const t = new THREE.DataTexture(bytes, nx, nz, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  U_AO.aoPatio.value?.dispose?.(); U_AO.aoPatio.value = t;
  U_AO.aoMin.value.set(caixaAO.x0, caixaAO.z0); U_AO.aoTam.value.set(caixaAO.x1 - caixaAO.x0, caixaAO.z1 - caixaAO.z0);
  const t0 = performance.now(); const f = () => { const s = Math.min(1, (performance.now() - t0) / 1500); U_AO.aoForca.value = s; taaReinicia(); if (s < 1) requestAnimationFrame(f); }; f();
}
function preparaOclusaoPatio() {
  if (!modelo || origemCarga.startsWith('cena')) return;
  trabalhadorAO?.terminate(); trabalhadorAO = null; U_AO.aoForca.value = 0;
  // área: o pátio (mesma caixa da sombra) + 6 m de margem
  const cx = new THREE.Box3(), b = new THREE.Box3();
  for (const o of objetos) { if (!o.isMesh || chao.includes(o)) continue; if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); if (b.isEmpty() || b.getSize(_vQ).length() > raio * 1.2) continue; cx.union(b); }
  if (cx.isEmpty()) return;
  cx.expandByVector(_vQ.set(6, 0, 6));
  caixaAO = { x0: cx.min.x, z0: cx.min.z, x1: cx.max.x, z1: cx.max.z };
  const nx = Math.min(1024, Math.ceil((caixaAO.x1 - caixaAO.x0) / TEXEL_AO)), nz = Math.min(1024, Math.ceil((caixaAO.z1 - caixaAO.z0) / TEXEL_AO));
  materiaisChaoAO().forEach(injetaAO);
  // triângulos em coordenadas do mundo, só os que estão na área (+4 m)
  const lim = new THREE.Box3(new THREE.Vector3(caixaAO.x0 - 4, -1e4, caixaAO.z0 - 4), new THREE.Vector3(caixaAO.x1 + 4, 1e4, caixaAO.z1 + 4));
  const partes = []; let nTri = 0;
  for (const o of objetos) {
    if (!o.isMesh || o.userData.animado) continue;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material; if (mat?.transparent && mat.opacity < 0.6) continue;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); if (!b.intersectsBox(lim)) continue;
    const pos = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : pos.count, arr = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { _v.fromBufferAttribute(pos, ix ? ix.getX(k) : k).applyMatrix4(o.matrixWorld); arr[k * 3] = _v.x; arr[k * 3 + 1] = _v.y; arr[k * 3 + 2] = _v.z; }
    partes.push(arr); nTri += n / 3;
  }
  const chave = chaveCacheAO(nTri), salvo = localStorageSeguro(chave);
  if (salvo) { try { const bin = atob(salvo), bytes = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    if (bytes.length === nx * nz) { aplicaTexturaAO(bytes, nx, nz); console.info('oclusão do pátio: do cache'); return; } } catch {} }
  const tris = new Float32Array(nTri * 9); let off = 0; for (const p of partes) { tris.set(p, off); off += p.length; }
  const url = URL.createObjectURL(new Blob([CODIGO_TRABALHADOR_AO], { type: 'text/javascript' }));
  trabalhadorAO = new Worker(url); URL.revokeObjectURL(url);
  const t0 = performance.now();
  status(`Calculando a luz do pátio (1ª vez, em segundo plano)… 0%`);
  trabalhadorAO.onmessage = (ev) => {
    if (ev.data.prog != null) { status(`Calculando a luz do pátio (1ª vez, em segundo plano)… ${Math.round(ev.data.prog * 100)}%`); return; }
    if (!ev.data.fim) return;
    const bytes = ev.data.out; aplicaTexturaAO(bytes, nx, nz); trabalhadorAO.terminate(); trabalhadorAO = null;
    console.info(`oclusão do pátio: ${nx}×${nz}, ${nTri} triângulos, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    status(`${pecas.length} peças · ${origemCarga}`);
    try { let s = ''; for (let k = 0; k < bytes.length; k += 8192) s += String.fromCharCode.apply(null, bytes.subarray(k, k + 8192));
      for (let k = 0; k < localStorage.length; k++) { const kk = localStorage.key(k); if (kk?.startsWith('aoSE69:') && kk !== chave) localStorage.removeItem(kk); }
      localStorageSeguro(chave, btoa(s)); } catch {}
  };
  trabalhadorAO.onerror = (e) => { console.warn('oclusão do pátio falhou', e.message); status(`${pecas.length} peças · ${origemCarga}`); };
  trabalhadorAO.postMessage({ tris, box: caixaAO, nx, nz, nR: 14, maxD: 3.5, yTop: cx.max.y + 2 }, [tris.buffer]);
}

// ---------------------------------------------------------------- 4) placas de identificação operativa nos equipamentos
// Plaqueta 30 × 18 cm com o número operativo (unifilar CLA-EL-086), presa na face da estrutura de suporte a ~1,8 m.
// Cor adotada: fundo amarelo e números pretos (confirmar o padrão da RGE).
const grupoPlacas = new THREE.Group(); grupoPlacas.name = 'Placas operativas'; scene.add(grupoPlacas);
function texPlacaOp(txt, sub) {
  const c = document.createElement('canvas'); c.width = 320; c.height = 192; const g = c.getContext('2d');
  g.fillStyle = '#f2c200'; g.fillRect(0, 0, 320, 192); g.lineWidth = 12; g.strokeStyle = '#111'; g.strokeRect(10, 10, 300, 172);
  g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = 92; g.font = `900 ${fs}px Arial`; while (g.measureText(txt).width > 270 && fs > 40) { fs -= 4; g.font = `900 ${fs}px Arial`; }
  g.fillText(txt, 160, sub ? 84 : 98);
  if (sub) { g.font = '700 26px Arial'; g.fillText(sub, 160, 152); }
  for (const [x, y] of [[26, 26], [294, 26], [26, 166], [294, 166]]) { g.beginPath(); g.arc(x, y, 6, 0, 7); g.fillStyle = '#6b6b6b'; g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const matPlacaLado = new THREE.MeshStandardMaterial({ color: 0x8a8f94, roughness: 0.5, metalness: 0.6 });
const rayPlaca = new THREE.Raycaster(); rayPlaca.layers.enableAll();
function criaPlacasOperativas() {
  grupoPlacas.clear();
  if (!modelo || origemCarga.startsWith('cena')) return;
  const alvos = [];
  for (const e of Object.values(ELEM)) if (e.caixa) alvos.push({ id: e.id, txt: COD[e.id] || e.id, sub: COD[e.id] ? e.id : '', caixa: e.caixa });
  for (const t of TRAFOS) { const b = new THREE.Box3(); for (const p of pecas) if (t.re.test(p.userData.info?.nome || '')) b.union(new THREE.Box3().setFromObject(p)); if (!b.isEmpty()) alvos.push({ id: t.id, txt: t.id, sub: '69/23,1 kV', caixa: b, tr: true }); }
  const dirs = Array.from({ length: 8 }, (_, k) => new THREE.Vector3(Math.cos(k * Math.PI / 4), 0, Math.sin(k * Math.PI / 4)));
  let n = 0;
  for (const a of alvos) {
    const c = a.caixa.getCenter(new THREE.Vector3()), raioH = Math.max(a.caixa.max.x - a.caixa.min.x, a.caixa.max.z - a.caixa.min.z) / 2 + 1.5;
    const solo = pontoNoChao(c.x, c.z) ?? a.caixa.min.y;
    const perto = objetos.filter((o) => { if (!o.isMesh) return false; const t = (Array.isArray(o.material) ? o.material[0] : o.material)?.userData?.tipo;
      if (!['metal', 'concreto', null, undefined].includes(t) && !a.tr) return false;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); const bb = _bbP.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      return bb.max.y > solo + 1.2 && bb.min.y < solo + 2.6 && bb.distanceToPoint(c.clone().setY(solo + 1.8)) < raioH; });
    let melhor = null;
    for (const hAlt of a.tr ? [1.6, 2.0] : [1.8, 2.2, 1.5]) {
      for (const d of dirs) {
        const o = c.clone().setY(solo + hAlt).addScaledVector(d, raioH);
        rayPlaca.set(o, d.clone().negate()); rayPlaca.far = raioH + 0.5;
        const hit = rayPlaca.intersectObjects(perto, false)[0]; if (!hit?.face) continue;
        const nrm = hit.face.normal.clone().transformDirection(hit.object.matrixWorld); if (Math.abs(nrm.y) > 0.3) continue;
        nrm.y = 0; nrm.normalize(); if (nrm.dot(d) < 0.3) continue;                      // face voltada para quem vem por esse lado
        const dc = Math.hypot(hit.point.x - c.x, hit.point.z - c.z);
        if (!melhor || dc < melhor.dc - 0.05) melhor = { p: hit.point.clone(), nrm, dc };
      }
      if (melhor) break;
    }
    if (!melhor) continue;
    const frente = new THREE.MeshStandardMaterial({ map: texPlacaOp(a.txt, a.sub), roughness: 0.45, metalness: 0.0 });
    const placa = new THREE.Mesh(new THREE.BoxGeometry(a.tr ? 0.5 : 0.3, a.tr ? 0.3 : 0.18, 0.006), [matPlacaLado, matPlacaLado, matPlacaLado, matPlacaLado, frente, matPlacaLado]);
    placa.position.copy(melhor.p).addScaledVector(melhor.nrm, 0.006);
    placa.lookAt(placa.position.clone().add(melhor.nrm));
    placa.receiveShadow = true; placa.castShadow = false; placa.raycast = () => {}; placa.name = `Placa ${a.txt}`;
    grupoPlacas.add(placa); n++;
  }
  console.info(`placas operativas: ${n} de ${alvos.length}`);
}
const _bbP = new THREE.Box3();
function preparaRealismo() { aplicaSol(); criaPlacasOperativas(); setTimeout(preparaOclusaoPatio, 1500); }

aplicaSol();
window.__se = { OP, posicionaOperadorInicial, testePedestre(x, y, z, ry) { modo = 'caminhada'; orbit.enabled = false; atualizaUIModo(); camera.position.set(x, y + OLHO, z); camera.lookAt(x + Math.sin(ry) * 4, y + 1.45, z + Math.cos(ry) * 4); }, iniciaManobraCampo, takeOrdemManobra, alertaSeguranca, equipamentoPerto, aplicaQualidade, get Q() { return Q; }, get qualId() { return qualId; }, GPU, get escalaDin() { return escalaDin; }, marcaSombra, teste(d) { DUR_CHAVE = d; DUR_TERRA = d; }, avancaChuva(n) { for (let i = 0; i < n; i++) { simulaDrenagem(0.05); clima.molhado = Math.min(1, clima.molhado); } atualizaEtiquetasBacia(); }, defineChuva, alternaRaioX, clima, BACIAS, CANAIS, get saoOleo() { return saoOleo; }, iniciaSimulador, alternaNoite, get modeloPronto() { return modeloPronto; }, alternaZonas, isolaArea, proximidade, testeAndar(dt, k) { teclas[k] = true; atualizaCaminhada(dt); teclas[k] = false; }, get pos() { return camera.position.toArray(); }, iniciaCenario, disparaTrip, alvoFalha, reconheceAlarme, alternaTermo, tele, get cenario() { return [cenarioAtivo?.id, passoAtual]; }, resetEstado, renderer, scene, orbit, get camera() { return camera; }, get chaves() { return chaves; }, aplicaLeve, ELEM, operar, valida,
  get topo() { return TOPO; }, selecionaVao, get eventos() { return eventos; }, nomeNo, get condutores() { return condutores; }, get disjuntores() { return disjuntores; },
  iniciaMissao, finalizaMissao, MISSOES_BASE, todasMissoes, get MIS() { return MIS; }, get ED() { return ED; }, validaMissao, historico, missaoManobra, THREE, get pecas() { return pecas; }, aplicaSol, SOLCFG, posicaoSolar, passTAA, U_AO, grupoPlacas, preparaOclusaoPatio, get infoSol() { return infoSol; }, get chao() { return chao; }, get objetos() { return objetos; }, pontoNoChao };


// ---------------------------------------------------------------- hot-reload do modelo
async function vigia() {
  for (const n of ['projeto.glb', 'projeto.obj']) {
    const r = await existe(`${BASE}models/${n}`);
    if (r) {
      const lm = r.headers.get('last-modified') || r.headers.get('content-length') || '';
      if (origemCarga.startsWith('cena') || (n === origemCarga && lm !== carimbo) || (n === 'projeto.glb' && origemCarga === 'projeto.obj')) {
        status('Modelo atualizado pelo Revit – recarregando…'); await carregaModelo();
      }
      return;
    }
  }
}
if (LOCAL) setInterval(() => { vigia().catch(() => {}); }, 3000);   // hot-reload só no PC

// ---------------------------------------------------------------- laço
const relogio = new THREE.Clock();
function laco() {
  const dt = Math.min(relogio.getDelta(), 0.05);
  gramaU.tempo.value += dt;
  animaChaves(dt); animaDisjuntores(dt); cullEtiquetas(); animaEtapa2(dt); animaEtapa6(dt); animaEtapa8(dt); animaEtapa9(dt); animaMenu(dt); contaFps(dt);
  if (modo === 'caminhada') { if (walk.isLocked && !emCena) atualizaCaminhada(dt); } else if (!emCena) orbit.update();   // durante o take a câmera é da cena
  atualizaSombra();
  sky.material.uniforms.tempoC.value += dt;
  if (!Q.composer) renderer.render(scene, camera); else { const jit = taaAntes(); composer.render(); taaDepois(jit); }
  css2d.render(scene, camera);
}
renderer.setAnimationLoop(laco);
addEventListener('resize', redimensiona);

// ---------------------------------------------------------------- início
(async () => {
  BASE = LOCAL ? await acharBase() : 'public/';
  await carregaMapa();
  preencheVistas();
  await carregaKits();       // céu: cúpula própria + PMREM (o sky.jpg não é mais usado)
  carregaAmbienteHDRI();
  await carregaModelo();
})();
