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
import { Sky } from 'three/addons/objects/Sky.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

// ---------------------------------------------------------------- utilidades
const $ = (id) => document.getElementById(id);
const status = (t) => { $('status').textContent = t || ''; };
const BASES = ['public/', ''];            // python http.server serve a raiz; o Vite serve public/ na raiz
let BASE = 'public/';
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);   // fora do PC: página publicada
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
let PR_MAX = 1.25;   // limite de resolução (desempenho)
renderer.setPixelRatio(Math.min(window.devicePixelRatio, PR_MAX));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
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
scene.fog = new THREE.Fog(0xcfd8e3, 250, 1400);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.05, 5000);
camera.position.set(60, 40, 60);

const hemi = new THREE.HemisphereLight(0xdfeaff, 0x5a5040, 0.55);
scene.add(hemi);
const sol = new THREE.DirectionalLight(0xfff1dc, 2.6);
sol.position.set(80, 120, 40);
sol.castShadow = true;
sol.shadow.mapSize.set(2048, 2048);
sol.shadow.bias = -0.0004;
sol.shadow.normalBias = 0.02;
scene.add(sol, sol.target);

// céu procedural (substituído pelo HDRI se existir textures/sky.hdr)
const sky = new Sky();
sky.scale.setScalar(4500);
const su = sky.material.uniforms;
su.turbidity.value = 6; su.rayleigh.value = 1.6; su.mieCoefficient.value = 0.004; su.mieDirectionalG.value = 0.8;
su.sunPosition.value.copy(sol.position).normalize();
scene.add(sky);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(sky).texture;

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
orbit.dampingFactor = 0.08;
orbit.maxPolarAngle = Math.PI * 0.495;
const walk = new PointerLockControls(camera, document.body);

// ---------------------------------------------------------------- texturas PBR
const texLoader = new THREE.TextureLoader();
const PBR = {};   // nome -> {map, normalMap, roughnessMap}
const KITS = {
  brita:    { arq: 'gravel',   diff: 'brita_diff.jpg', rep: 0.9, cor: 0x8e8f92, rough: 0.97, metal: 0.0 },   // brita n.2 cinza (basalto/granito)
  concreto: { arq: 'concrete', rep: 2.0, cor: 0xb9b6ae, rough: 0.9,  metal: 0.0 },
  metal:    { arq: 'metal',    rep: 1.0, cor: 0xb8bec4, rough: 0.38, metal: 0.85 },
};
function carregaTex(url, srgb) {
  return new Promise((ok) => texLoader.load(url, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; ok(t);
  }, undefined, () => ok(null)));
}
async function carregaKits() {
  for (const [k, v] of Object.entries(KITS)) {
    const p = `${BASE}textures/${v.arq}_`;
    const [map, normalMap, roughnessMap] = await Promise.all([
      carregaTex(v.diff ? `${BASE}textures/${v.diff}` : p + 'diff.jpg', true), carregaTex(p + 'nor.jpg', false), carregaTex(p + 'rough.jpg', false)]);
    PBR[k] = { map, normalMap, roughnessMap };
  }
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
      name: nome, color: t.map ? 0xffffff : k.cor, map: t.map || null, normalMap: t.normalMap || null,
      roughnessMap: t.roughnessMap || null, roughness: k.rough, metalness: k.metal });
    if (tipo === 'metal' && !/galv|zinc/i.test(nome) && cor.getHSL({}).s > 0.25) { m.color = cor; m.map = null; }
    m.userData.escalaUV = k.rep;
  } else if (tipo === 'grama' || tipo === 'solo') {
    m = new THREE.MeshStandardMaterial({ name: nome, color: tipo === 'grama' ? 0x5d7a3a : 0x7b6a52, roughness: 1 });
  } else if (tipo === 'vidro') {
    m = new THREE.MeshPhysicalMaterial({ name: nome, color: cor, roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.4 });
  } else if (tipo === 'porcelana') {
    m = new THREE.MeshStandardMaterial({ name: nome, color: cor, roughness: 0.22, metalness: 0.0 });   // (antes Physical/clearcoat: mais pesado)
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
  const glb = MAPA['models/projeto.glb'] ? new Response('') : await existe(urlDe('models/projeto.glb'));
  const obj = await existe(`${BASE}models/projeto.obj`);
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
  chaves = []; chavesAbertas = false; mesclados = new Map();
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
  sol.position.copy(centro).add(new THREE.Vector3(0.6, 1.2, 0.35).normalize().multiplyScalar(r * 1.8));
  sol.target.position.copy(centro);
  orbit.target.copy(centro); orbit.maxDistance = raio * 8;
  if (!vistaInicialFeita) { vista('geral'); vistaInicialFeita = true; }
  preparaChaves();
  preparaDisjuntores();
  criaGrama(caixa);
  mesclaEstaticos();
  montaArvore();
  montaAudioHum();
  status(`${pecas.length} peças · ${origemCarga}`);
  iniciaMedicaoFps();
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
  grama.count = i;
  grama.receiveShadow = true;
  scene.add(grama);
  // gramado de base (plano) por baixo das lâminas, fora do pátio
  const base = new THREE.Mesh(new THREE.PlaneGeometry(ext.max.x - ext.min.x + anel * 2.2, ext.max.z - ext.min.z + anel * 2.2),
    new THREE.MeshStandardMaterial({ color: 0x4f6b2c, roughness: 1 }));
  base.rotation.x = -Math.PI / 2; base.position.set(centro.x, caixa.min.y - 0.02, centro.z); base.receiveShadow = true;
  base.name = 'Gramado base'; grama.add(base); base.position.sub(grama.position);
}

// ---------------------------------------------------------------- navegação
let modo = 'orbita';
const teclas = {};
let velY = 0;
const OLHO = 1.70;
function alternaModo() {
  if (modo === 'orbita') {
    modo = 'caminhada';
    const p = pontoNoChao(camera.position.x, camera.position.z) ?? centro.y;
    if (camera.position.y > p + 30) camera.position.set(centro.x, p + OLHO, centro.z + raio * 0.6);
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
walk.addEventListener('unlock', () => { if (modo === 'caminhada') { modo = 'orbita'; orbit.enabled = true; orbit.target.copy(pontoFrente(20)); atualizaUIModo(); } });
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
function atualizaCaminhada(dt) {
  const vel = (teclas.ShiftLeft || teclas.ShiftRight ? 4.2 : 1.6) * dt;
  let andou = 0;
  if (teclas.KeyW) { walk.moveForward(vel); andou = vel; }
  if (teclas.KeyS) { walk.moveForward(-vel); andou = vel; }
  if (teclas.KeyA) { walk.moveRight(-vel); andou = vel; }
  if (teclas.KeyD) { walk.moveRight(vel); andou = vel; }
  const p = camera.position;
  const piso = pontoNoChao(p.x, p.z, p.y + 0.6);   // degraus de até 0,6 m
  const alvo = (piso ?? (p.y - OLHO)) + OLHO;
  if (p.y > alvo + 0.02) { velY -= 9.8 * dt; p.y = Math.max(alvo, p.y + velY * dt); } else { velY = 0; p.y = THREE.MathUtils.lerp(p.y, alvo, 0.35); }
  if (andou) { passoAcum += andou; if (passoAcum > (teclas.ShiftLeft ? 0.9 : 0.7)) { passoAcum = 0; tocaPasso(); } }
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
  const [w, f, h] = await Promise.all([carregaAudio(LOCAL ? 'wind.ogg' : 'wind.mp3'), carregaAudio(LOCAL ? 'footsteps.ogg' : 'footsteps.mp3'), carregaAudio(LOCAL ? 'hum.ogg' : 'hum.mp3')]);
  buffers = { vento: w || ruido(8), passo: f, passoProc: passoProcedural(), hum: h || humProcedural() };
  vento = new THREE.Audio(listener); vento.setBuffer(buffers.vento); vento.setLoop(true); vento.setVolume(w ? 0.35 : 0.55);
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
function tocaPasso() {
  if (!audioLigado || !buffers) return;
  const s = new THREE.Audio(listener);
  if (buffers.passo) { s.setBuffer(buffers.passo); s.offset = Math.random() * Math.max(0, buffers.passo.duration - 0.4); s.duration = 0.35; }
  else s.setBuffer(buffers.passoProc);
  s.setVolume(0.45 + Math.random() * 0.2); s.setPlaybackRate(0.9 + Math.random() * 0.2); s.play();
}
// sons de fundo conforme dia/noite: dia = vento; noite = só passos e zumbido dos equipamentos (coruja retirada a pedido)
function atualizaAmbiente() {
  if (!vento) return;
  if (audioLigado && !noite) { if (!vento.isPlaying) vento.play(); } else if (vento.isPlaying) vento.stop();
}
$('btAudio').addEventListener('click', async () => {
  await listener.context.resume(); await preparaAudio();
  audioLigado = !audioLigado;
  if (audioLigado) { humSons.forEach((s) => s.play()); } else { humSons.forEach((s) => s.isPlaying && s.stop()); }
  atualizaAmbiente();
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
  const brilho = new THREE.MeshBasicMaterial({ color: 0xfff6e0 });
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
  noite = !noite;
  if (noite) {
    salvoDia = { bg: scene.background, env: scene.environmentIntensity ?? 1, sky: sky.visible, hemi: hemi.intensity, sol: sol.intensity,
                 fog: scene.fog.color.getHex(), exp: renderer.toneMappingExposure };
    scene.background = new THREE.Color(0x070b16); scene.environmentIntensity = 0.04; sky.visible = false;
    hemi.intensity = 0.035; sol.intensity = 0; sol.castShadow = false; scene.fog.color.set(0x070b16); renderer.toneMappingExposure = 1.15;
    luzesNoite.visible = true; aplicaGanho();
  } else if (salvoDia) {
    scene.background = salvoDia.bg; scene.environmentIntensity = salvoDia.env; sky.visible = salvoDia.sky; hemi.intensity = salvoDia.hemi;
    sol.intensity = salvoDia.sol; sol.castShadow = !leve; scene.fog.color.setHex(salvoDia.fog); renderer.toneMappingExposure = salvoDia.exp; luzesNoite.visible = false;
  }
  if (typeof atualizaAmbiente === 'function') atualizaAmbiente();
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
    const k = g + '|' + o.material.uuid + '|' + Object.keys(o.geometry.attributes).sort().join(',');
    if (!lotes.has(k)) lotes.set(k, { g, mat: o.material, itens: [] });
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
    const m = new THREE.Mesh(mg, L.mat); m.castShadow = true; m.receiveShadow = true; m.name = 'mescla · ' + L.g;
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

// ---------------------------------------------------------------- modo leve (automático em máquinas mais fracas)
let leve = false;
function aplicaLeve(on) {
  leve = on;
  renderer.setPixelRatio(on ? 1 : Math.min(window.devicePixelRatio, PR_MAX));
  sol.castShadow = !on && !noite;
  if (grama) grama.visible = !on && $('btGrama').classList.contains('ativo');
  $('btLeve').classList.toggle('ativo', on);
}
$('btLeve').addEventListener('click', () => { aplicaLeve(!leve); status(leve ? 'Modo leve: sem sombras do sol, sem grama 3D, resolução 1×' : 'Qualidade normal'); });
let medeFps = null;
function iniciaMedicaoFps() { medeFps = { t: 0, q: 0, ignora: 30 }; }
function contaFps(dt) {
  if (!medeFps) return;
  if (medeFps.ignora-- > 0) return;
  medeFps.t += dt; medeFps.q++;
  if (medeFps.t >= 4) {
    const fps = medeFps.q / medeFps.t; medeFps = null;
    console.info('FPS médio', fps.toFixed(1));
    if (fps < 28 && !leve) { aplicaLeve(true); status(`Modo leve ativado automaticamente (${fps.toFixed(0)} fps). Clique em "Leve" para voltar.`); }
  }
}

// ---------------------------------------------------------------- chaves seccionadoras (abrir / fechar com arco elétrico)
// 69 kV (SC-xx.Fn / SL-xx.Fn, SE69_SC/SL_69kV_polo): abertura central – a lâmina gira 90° em torno da coluna central
//   e abre os dois contatos (2 arcos por polo).
// 23 kV (CHT-xx.A/B/C, chaves tripolares): abertura vertical – a lâmina gira ~75° na articulação; nas chaves
//   invertidas (lâmina abaixo dos isoladores) ela cai para baixo. 1 arco por polo, no contato da ponta.
// A lâmina é o maior pedaço de alumínio do polo; é separada da malha original na carga do modelo.
let chaves = [], chavesAbertas = false, operando = false;
const _v = new THREE.Vector3();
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
function preparaChaves() {
  chaves = [];
  const re = /^(S[CL]-\d+)\.F\d$|^(CHT-[A-Z0-9]+)\.[ABC]$/;
  for (const peca of pecas) {
    const nome = peca.userData.info?.nome || '', m = nome.match(re);
    if (!m) continue;
    const malhas = []; peca.traverse((x) => x.isMesh && malhas.push(x));
    const alu = malhas.find((x) => /alumin/i.test(x.userData.matNome || x.material?.name || ''));
    if (!alu || !alu.geometry.index) continue;
    const porc = malhas.find((x) => /porcelana/i.test(x.userData.matNome || x.material?.name || ''));
    let lam = null; const comps = [];
    for (const c of componentesTri(alu.geometry)) {
      const b = caixaTri(alu.geometry, c), s = b.getSize(new THREE.Vector3()), L = Math.max(s.x, s.z);
      comps.push({ c, b, L });
      if (!lam || L > lam.L) lam = { c, b, s, L };
    }
    if (!lam || lam.L < 0.25) continue;
    // a lâmina pode vir em mais de um sólido sobreposto (contatos, chapas): leva junto tudo que está dentro dela
    const caixaLam = lam.b.clone().expandByScalar(0.015), tris = [];
    for (const k of comps) if (k === lam || caixaLam.containsBox(k.b)) tris.push(...k.c);
    const geoLam = separaTri(alu.geometry, tris);
    const eixoX = lam.s.x >= lam.s.z, d = new THREE.Vector3(eixoX ? 1 : 0, 0, eixoX ? 0 : 1);
    const cen = lam.b.getCenter(new THREE.Vector3());
    const ponta0 = cen.clone().addScaledVector(d, -lam.L / 2), ponta1 = cen.clone().addScaledVector(d, lam.L / 2);
    const rot = !!m[1];                                   // 69 kV = rotativa central
    let piv, eixo, ang, contatos;
    if (rot) { piv = cen; eixo = new THREE.Vector3(0, 1, 0); ang = Math.PI / 2; contatos = [ponta0, ponta1]; }
    else {
      piv = ponta0; eixo = new THREE.Vector3(-d.z, 0, d.x); ang = THREE.MathUtils.degToRad(75); contatos = [ponta1];
      let invertida = false;
      if (porc) { porc.geometry.computeBoundingBox(); invertida = porc.geometry.boundingBox.getCenter(new THREE.Vector3()).y > cen.y + 0.02; }
      const teste = d.clone().applyAxisAngle(eixo, 0.4);
      if ((teste.y > 0) === invertida) ang = -ang;     // invertida: a ponta desce; normal: sobe
    }
    const pivo = new THREE.Object3D(); pivo.position.copy(piv); alu.add(pivo);
    const lm = new THREE.Mesh(geoLam, alu.material); lm.position.copy(piv).negate(); pivo.add(lm);
    lm.castShadow = true; lm.receiveShadow = true;
    lm.userData = { peca, animado: true, matNome: alu.userData.matNome };
    objetos.push(lm);
    chaves.push({ grupo: m[1] || m[2], nome, alu, pivo, eixo, ang, contatos, t: 0, alvo: 0, arco: 0, lam: lm });
  }
  $('btChaves').classList.toggle('oculto', !chaves.length);
}
// arco elétrico: faíscas (linhas em zigue-zague), brilho azulado e 2 luzes reaproveitadas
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
    const a = { l1: mk(0xf2f6ff, 1), l2: mk(0x8fb0ff, 0.8), sp: new THREE.Sprite(new THREE.SpriteMaterial({ map: texBrilho, color: 0xc8d8ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })) };
    a.l1.frustumCulled = a.l2.frustumCulled = false;
    grupoArcos.add(a.l1, a.l2, a.sp); poolArco[i] = a;
  }
  return poolArco[i];
}
function desenhaArco(a, p0, p1, forca) {
  for (const [ln, amp] of [[a.l1, 0.06], [a.l2, 0.12]]) {
    const arr = ln.geometry.attributes.position.array, N = arr.length / 3, d = p0.distanceTo(p1);
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1), bojo = Math.sin(Math.PI * t) * (0.15 + d * 0.35);       // o arco sobe (ar quente)
      arr[i * 3] = p0.x + (p1.x - p0.x) * t + (i && i < N - 1 ? (Math.random() - 0.5) * amp * (1 + d) : 0);
      arr[i * 3 + 1] = p0.y + (p1.y - p0.y) * t + bojo + (i && i < N - 1 ? (Math.random() - 0.5) * amp * (1 + d) : 0);
      arr[i * 3 + 2] = p0.z + (p1.z - p0.z) * t + (i && i < N - 1 ? (Math.random() - 0.5) * amp * (1 + d) : 0);
    }
    ln.geometry.attributes.position.needsUpdate = true; ln.material.opacity = forca * (0.7 + Math.random() * 0.3); ln.visible = true;
  }
  a.sp.position.copy(p0).lerp(p1, 0.5); a.sp.position.y += 0.1;
  const e = (0.6 + p0.distanceTo(p1) * 1.5) * (0.7 + Math.random() * 0.6) * forca; a.sp.scale.set(e, e, e); a.sp.visible = true;
}
let bufArco = null;
function somArcoProcedural() {
  const ctx = listener.context, sr = ctx.sampleRate, n = Math.floor(sr * 1.1), b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
  let lp = 0, hp = 0, prev = 0, crep = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, w = Math.random() * 2 - 1;
    lp += 0.08 * (w - lp); hp = w - prev; prev = w;
    if (Math.random() < 0.002) crep = 1; crep *= 0.995;                          // estalos
    const estalo = w * Math.exp(-t / 0.012) * 1.2;                               // estouro na separação dos contatos
    const zumb = (((t * 120) % 1) * 2 - 1) * 0.5 + Math.sin(2 * Math.PI * 240 * t) * 0.3; // zumbido 60 Hz (2ª/4ª harmônica)
    const env = Math.exp(-t / 0.32) * (0.8 + 0.2 * Math.sin(2 * Math.PI * 9 * t));
    d[i] = estalo + env * (zumb * 0.35 + hp * 0.35 * (0.4 + crep) + lp * 0.5);
  }
  let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(d[i])); for (let i = 0; i < n; i++) d[i] *= 0.9 / mx;
  return b;
}
const fontesSomArco = new Map();
function tocaArco(grupo, onde) {
  try {
    listener.context.resume();
    bufArco = bufArco || somArcoProcedural();
    let s = fontesSomArco.get(grupo);
    if (!s) { s = new THREE.PositionalAudio(listener); s.setBuffer(bufArco); s.setRefDistance(12); s.setRolloffFactor(0.7); s.setVolume(1.0);
      const o = new THREE.Object3D(); o.position.copy(onde); scene.add(o); o.add(s); fontesSomArco.set(grupo, s); }
    if (s.isPlaying) s.stop(); s.setPlaybackRate(0.92 + Math.random() * 0.16); s.play();
  } catch (e) { console.warn('som do arco', e); }
}
function operaChaves() {
  if (!chaves.length || operando) return;
  const abrir = !chavesAbertas; chavesAbertas = abrir; operando = true;
  const grupos = [...new Set(chaves.map((c) => c.grupo))];
  grupos.forEach((g, i) => setTimeout(() => {
    const cs = chaves.filter((c) => c.grupo === g);
    cs.forEach((c) => { c.alvo = abrir ? 1 : 0; if (abrir) c.arco = 0.55 + Math.random() * 0.15; });
    if (abrir) { const p = cs[0].alu.localToWorld(cs[0].contatos[0].clone()); tocaArco(g, p); }
    if (i === grupos.length - 1) setTimeout(() => (operando = false), 1500);
  }, i * 700));
  $('btChaves').querySelector('span:last-child').textContent = abrir ? 'Fechar chaves' : 'Abrir chaves';
  $('btChaves').classList.toggle('ativo', abrir);
  status(abrir ? `Abrindo ${grupos.length} seccionadoras (${chaves.length} polos)…` : 'Fechando as seccionadoras…');
}
$('btChaves').addEventListener('click', operaChaves);
function animaChaves(dt) {
  if (!chaves.length) return;
  let nA = 0, li = 0; const ativos = [];
  for (const c of chaves) {
    if (c.t !== c.alvo) {
      c.t = THREE.MathUtils.clamp(c.t + (c.alvo > c.t ? 1 : -1) * dt / 1.3, 0, 1);
      const e = c.t * c.t * (3 - 2 * c.t);
      c.pivo.quaternion.setFromAxisAngle(c.eixo, e * c.ang);
    }
    if (c.arco > 0) {
      c.arco -= dt; const forca = Math.min(1, c.arco / 0.25);
      for (const pt of c.contatos) {
        const fixo = c.alu.localToWorld(pt.clone()), movel = c.lam.localToWorld(pt.clone());
        if (fixo.distanceTo(movel) < 0.004) continue;
        desenhaArco(pegaArco(nA++), fixo, movel, forca);
        if (!ativos.find((q) => q.g === c.grupo)) ativos.push({ g: c.grupo, p: fixo, f: forca });
      }
    }
  }
  for (let i = nA; i < poolArco.length; i++) { poolArco[i].l1.visible = poolArco[i].l2.visible = poolArco[i].sp.visible = false; }
  luzesArco.forEach((l, i) => { const a = ativos[i]; if (a) { l.position.copy(a.p); l.intensity = (noite ? 25 : 60) * a.f * (0.5 + Math.random()); } else l.intensity = 0; });
}

// ---------------------------------------------------------------- disjuntores 69 kV (DJ-01 / DJ-02, Siemens 3AP1FG)
// O disjuntor é a SF6 com câmara fechada: a manobra não tem peça móvel visível nem arco externo.
// A simulação mostra o que se vê/ouve em campo: o "estalo" da mola liberando os contatos, o tranco do equipamento,
// o indicador de posição no armário (I vermelho = fechado / O verde = aberto), o indicador de mola e,
// depois do fechamento, o motor recarregando a mola de fechamento (~8 s).
let disjuntores = [], djFechados = true, djOperando = false;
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
function preparaDisjuntores() {
  disjuntores.forEach((d) => d.rot?.parent?.remove(d.rot));
  disjuntores = []; djFechados = true;
  for (const peca of pecas) {
    const nome = peca.userData.info?.nome || '';
    if (!/^DJ-0\d$/.test(nome)) continue;
    const malhas = []; peca.traverse((x) => x.isMesh && malhas.push(x));
    malhas.forEach((m) => (m.userData.animado = true));            // fora da mescla: o equipamento "dá o tranco"
    const caixa = new THREE.Box3().setFromObject(peca), cen = caixa.getCenter(new THREE.Vector3());
    const arm = malhas.find((x) => /armario/i.test(x.userData.matNome || x.material?.name || ''));
    const pla = malhas.find((x) => /resina/i.test(x.userData.matNome || x.material?.name || ''));
    let ind = null;
    if (arm) {
      const ba = new THREE.Box3().setFromObject(arm), ca = ba.getCenter(new THREE.Vector3());
      const bp = pla ? new THREE.Box3().setFromObject(pla) : null;
      // face do armário onde está a plaqueta (ou a face +x)
      const lado = bp ? Math.sign(bp.getCenter(new THREE.Vector3()).x - ca.x) || 1 : 1;
      const zc = bp ? bp.getCenter(new THREE.Vector3()).z + (bp.max.z - bp.min.z) / 2 + 0.16 : ca.z;
      const mat = new THREE.MeshBasicMaterial({ map: texIndicador(true, true), toneMapped: false });
      ind = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.22), mat);
      ind.position.set((lado > 0 ? ba.max.x : ba.min.x) + lado * 0.004, ca.y + 0.12, THREE.MathUtils.clamp(zc, ba.min.z + 0.08, ba.max.z - 0.08));
      ind.rotation.y = lado > 0 ? Math.PI / 2 : -Math.PI / 2;
      modelo.worldToLocal(ind.position); modelo.add(ind);
    }
    const div = document.createElement('div'); div.className = 'rotuloDJ fechado'; div.textContent = `${nome} · FECHADO`;
    const rot = new CSS2DObject(div); rot.position.set(cen.x, caixa.max.y + 0.6, cen.z); scene.add(rot); rot.visible = false;
    disjuntores.push({ nome, peca, base: peca.position.clone(), ind, div, rot, tranco: 0, motor: 0, pos: cen });
  }
  $('btDJ').classList.toggle('oculto', !disjuntores.length);
}
// sons procedurais
let bufDJ = {};
function bufSomDJ(tipo) {
  if (bufDJ[tipo]) return bufDJ[tipo];
  const ctx = listener.context, sr = ctx.sampleRate;
  const dur = tipo === 'motor' ? 8.0 : 1.2, n = Math.floor(sr * dur), b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
  if (tipo === 'motor') {
    // motor de carregamento da mola: partida, zumbido com engrenagem, catraca e "clique" de mola carregada no fim
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, w = Math.random() * 2 - 1; lp += 0.05 * (w - lp);
      const sobe = Math.min(1, t / 0.35), f = 95 + 25 * sobe;
      const env = sobe * (t < dur - 0.6 ? 1 : Math.max(0, (dur - 0.45 - t) / 0.15));
      const motor = (((t * f) % 1) * 2 - 1) * 0.25 + Math.sin(2 * Math.PI * f * 2 * t) * 0.2;
      const catraca = ((t * 14) % 1) < 0.08 ? w * 0.5 : 0;
      d[i] = env * (motor + lp * 0.8 + catraca * 0.6);
      const tc = t - (dur - 0.42);                                         // trava da mola
      if (tc > 0) d[i] += w * Math.exp(-tc / 0.01) * 0.9 + Math.sin(2 * Math.PI * 1900 * tc) * Math.exp(-tc / 0.06) * 0.4;
    }
  } else {
    // estalo metálico da mola: tranco grave + batida + ressonâncias metálicas; no fechamento a mola "chicoteia"
    const fech = tipo === 'fecha', modos = fech ? [[310, 0.25], [870, 0.12], [1730, 0.08], [2950, 0.05]] : [[420, 0.18], [1150, 0.09], [2400, 0.05], [3900, 0.03]];
    for (let i = 0; i < n; i++) {
      const t = i / sr, w = Math.random() * 2 - 1;
      let v = w * Math.exp(-t / 0.006) * 1.4;                               // impacto
      v += Math.sin(2 * Math.PI * (fech ? 55 : 70) * t) * Math.exp(-t / 0.09) * 1.0;   // tranco na estrutura
      for (const [f, tau] of modos) v += Math.sin(2 * Math.PI * f * t + f) * Math.exp(-t / tau) * 0.35;
      if (fech) { const tm = t - 0.03; if (tm > 0) v += Math.sin(2 * Math.PI * (180 - 90 * Math.min(1, tm / 0.4)) * tm) * Math.exp(-tm / 0.18) * 0.45; }
      const t2 = t - (fech ? 0.045 : 0.035); if (t2 > 0) v += (Math.random() * 2 - 1) * Math.exp(-t2 / 0.005) * 0.7;  // repique do amortecedor
      d[i] = v;
    }
  }
  let mx = 0; for (let i = 0; i < n; i++) mx = Math.max(mx, Math.abs(d[i])); for (let i = 0; i < n; i++) d[i] *= 0.92 / mx;
  return (bufDJ[tipo] = b);
}
function tocaDJ(dj, tipo) {
  try {
    listener.context.resume();
    dj.sons = dj.sons || {};
    let s = dj.sons[tipo];
    if (!s) { s = new THREE.PositionalAudio(listener); s.setBuffer(bufSomDJ(tipo)); s.setRefDistance(tipo === 'motor' ? 5 : 14); s.setRolloffFactor(0.8);
      s.setVolume(tipo === 'motor' ? 0.55 : 1.0); const o = new THREE.Object3D(); o.position.copy(dj.pos); scene.add(o); o.add(s); dj.sons[tipo] = s; }
    if (s.isPlaying) s.stop(); s.play();
  } catch (e) { console.warn('som do disjuntor', e); }
}
function estadoDJ(dj, fechado, mola) {
  if (dj.ind) { dj.ind.material.map.dispose(); dj.ind.material.map = texIndicador(fechado, mola); dj.ind.material.needsUpdate = true; }
  dj.div.className = 'rotuloDJ ' + (fechado ? 'fechado' : 'aberto');
  dj.div.textContent = `${dj.nome} · ${fechado ? 'FECHADO' : 'ABERTO'}${mola ? '' : ' · carregando mola'}`;
}
function operaDisjuntores() {
  if (!disjuntores.length || djOperando) return;
  const fechar = !djFechados; djFechados = fechar; djOperando = true;
  disjuntores.forEach((dj, i) => setTimeout(() => {
    dj.rot.visible = true; dj.tranco = 0.35;
    tocaDJ(dj, fechar ? 'fecha' : 'abre');
    estadoDJ(dj, fechar, !fechar);                  // fechar descarrega a mola de fechamento
    if (fechar) {
      setTimeout(() => tocaDJ(dj, 'motor'), 700);
      dj.motor = 0.7 + 8.0;
      setTimeout(() => estadoDJ(dj, true, true), 700 + 7600);
    }
    if (i === disjuntores.length - 1) setTimeout(() => (djOperando = false), fechar ? 8600 : 1200);
  }, i * 1500));
  const bt = $('btDJ'); bt.querySelector('span:last-child').textContent = fechar ? 'Abrir DJ 69 kV' : 'Fechar DJ 69 kV';
  bt.classList.toggle('ativo', !fechar);
  status(fechar ? 'Fechando DJ-01 e DJ-02 (69 kV) – em seguida o motor recarrega a mola de fechamento…'
    : 'Abrindo DJ-01 e DJ-02 (69 kV)…' + (chavesAbertas ? '' : ' Agora as seccionadoras podem ser abertas sem carga.'));
}
$('btDJ').addEventListener('click', operaDisjuntores);
function animaDisjuntores(dt) {
  for (const dj of disjuntores) {
    if (dj.tranco > 0) {
      dj.tranco = Math.max(0, dj.tranco - dt);
      const a = (dj.tranco / 0.35) * 0.012, ph = dj.tranco * 90;
      dj.peca.position.set(dj.base.x + Math.sin(ph) * a, dj.base.y + Math.sin(ph * 1.3) * a * 0.4, dj.base.z + Math.cos(ph * 0.8) * a * 0.6);
    } else if (dj.motor > 0) {
      dj.motor = Math.max(0, dj.motor - dt);
      const a = dj.motor < 8.0 && dj.motor > 0.4 ? 0.0008 : 0, ph = performance.now() * 0.12;   // vibração leve do motor
      dj.peca.position.set(dj.base.x + Math.sin(ph) * a, dj.base.y, dj.base.z + Math.cos(ph * 1.1) * a);
    } else if (!dj.peca.position.equals(dj.base)) dj.peca.position.copy(dj.base);
  }
}

window.__se = { renderer, scene, orbit, get camera() { return camera; }, get chaves() { return chaves; }, operaChaves, aplicaLeve, operaDisjuntores, get disjuntores() { return disjuntores; } };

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
  animaChaves(dt); animaDisjuntores(dt); contaFps(dt);
  if (modo === 'caminhada' && walk.isLocked) atualizaCaminhada(dt); else orbit.update();
  renderer.render(scene, camera);
  css2d.render(scene, camera);
}
renderer.setAnimationLoop(laco);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); css2d.setSize(innerWidth, innerHeight);
});

// ---------------------------------------------------------------- início
(async () => {
  BASE = LOCAL ? await acharBase() : 'public/';
  await carregaMapa();
  preencheVistas();
  await Promise.all([carregaKits(), carregaHDRI()]);
  await carregaModelo();
})();
