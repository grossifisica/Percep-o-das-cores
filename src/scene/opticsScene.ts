import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { getPerceivedBaseHex, type ObjectId } from './colorPhysics';

export interface SceneState {
  lightColor: string;
  lightIntensity: number;
  colors: Record<ObjectId, string>;
  selectedObject: ObjectId | null;
}

export interface OpticsSceneCallbacks {
  onSelectObject: (id: ObjectId | null) => void;
  onContextLost: (lost: boolean) => void;
}

export interface OpticsSceneHandle {
  updateState: (next: SceneState) => void;
  resetCamera: () => void;
  dispose: () => void;
}

const DEFAULT_CAMERA_POS = new THREE.Vector3(0.42, 2.45, 6.65);
const DEFAULT_TARGET = new THREE.Vector3(0, 0.35, 0);

const OBJECT_POSITIONS: Record<ObjectId, { x: number; z: number; ringRadius: number }> = {
  sphere: { x: -1.68, z: 0.22, ringRadius: 0.72 },
  pyramid: { x: 0, z: -0.22, ringRadius: 0.88 },
  cube: { x: 1.68, z: 0.22, ringRadius: 0.88 },
};

// Reusable math helpers outside the render loop to avoid GC pressure
const _tmpColor = new THREE.Color();
const _darkColor = new THREE.Color(0x000000);
const _pointer = new THREE.Vector2();

function detectSoftwareWebGL(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2') || probe.getContext('webgl');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const rendererStr = String(gl.getParameter(param) ?? '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createBlackTableTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rand = seededRandom(4217);

  // Strictly achromatic (R = G = B) matte-black slate albedo so tabletop only reflects the lamp's true wavelength
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;
  cCtx.fillStyle = '#262626';
  cCtx.fillRect(0, 0, size, size);

  // Ultra-fine brushed horizontal lines (achromatic)
  for (let y = 0; y < size; y += 1) {
    const shade = 30 + Math.floor(rand() * 14);
    cCtx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, 0.30)`;
    cCtx.fillRect(0, y, size, 1);
  }
  // Subtle micro-speckle (achromatic)
  for (let i = 0; i < 6000; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const shade = 22 + Math.floor(rand() * 26);
    cCtx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, 0.24)`;
    cCtx.fillRect(x, y, 2, 1);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 1);
  map.anisotropy = maxAnisotropy;

  // Roughness map (linear space) around 0.42–0.58 for soft colored tabletop reflections
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  rCtx.fillStyle = '#787878';
  rCtx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 1) {
    const v = 98 + Math.floor(rand() * 44);
    rCtx.fillStyle = `rgba(${v}, ${v}, ${v}, 0.35)`;
    rCtx.fillRect(0, y, size, 1);
  }

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 1);
  roughnessMap.anisotropy = maxAnisotropy;

  return { map, roughnessMap };
}

function createPigmentRoughnessTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const rand = seededRandom(9001);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#8e8e8e';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 8500; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 122 + Math.floor(rand() * 48);
    ctx.fillStyle = `rgba(${v}, ${v}, ${v}, 0.32)`;
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size * 0.5,
  );
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.85)');
  grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.42)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

function createVolumetricBeamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#ffffff') },
      uOpacity: { value: 0.14 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPosition.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        // vUv.y = 1.0 near lamp top, 0.0 at bottom on table.
        // Fade out gently above object mid-height so absorbed black solids stay pitch black.
        float verticalFade = smoothstep(0.24, 0.72, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        float topIntensity = pow(clamp(vUv.y, 0.0, 1.0), 1.5);
        vec3 viewDir = normalize(vViewPos);
        float rim = abs(dot(normalize(vNormalView), viewDir));
        float softEdge = pow(rim, 1.6);
        float alpha = verticalFade * topIntensity * softEdge * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

interface TintedMaterialEntry {
  mat: THREE.MeshStandardMaterial;
  baseGray: number;
}

function srgbGrayToLinear(byteValue: number): number {
  const c = new THREE.Color(byteValue / 255, byteValue / 255, byteValue / 255);
  return c.r;
}

function buildTableGroup(
  tableTextures: { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture },
): { group: THREE.Group; tintedMaterials: TintedMaterialEntry[] } {
  const tableGroup = new THREE.Group();

  const tabletopMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tableTextures.map,
    roughnessMap: tableTextures.roughnessMap,
    roughness: 0.78,
    metalness: 0.0,
  });

  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x202020,
    roughness: 0.55,
    metalness: 0.15,
  });

  const accentRingMat = new THREE.MeshStandardMaterial({
    color: 0x3a3a3a,
    roughness: 0.45,
    metalness: 0.2,
  });

  // Top slab: top surface sits precisely at y = 0.0
  const slabGeo = new RoundedBoxGeometry(5.9, 0.18, 3.2, 4, 0.032);
  const slabMesh = new THREE.Mesh(slabGeo, tabletopMat);
  slabMesh.position.y = -0.09;
  slabMesh.receiveShadow = true;
  slabMesh.castShadow = true;
  tableGroup.add(slabMesh);

  // Recessed shadow-gap apron beneath slab
  const apronGeo = new THREE.BoxGeometry(5.2, 0.12, 2.55);
  const apronMesh = new THREE.Mesh(apronGeo, metalMat);
  apronMesh.position.y = -0.24;
  apronMesh.castShadow = true;
  apronMesh.receiveShadow = true;
  tableGroup.add(apronMesh);

  // 4 tapered dark metal legs down to studio floor (y = -2.18)
  const legHeight = 1.9;
  const legGeo = new THREE.CylinderGeometry(0.085, 0.058, legHeight, 24);
  const collarGeo = new THREE.CylinderGeometry(0.105, 0.098, 0.045, 24);
  const footGeo = new THREE.CylinderGeometry(0.068, 0.072, 0.04, 24);
  const legCoords: [number, number][] = [
    [-2.42, -1.12],
    [2.42, -1.12],
    [-2.42, 1.12],
    [2.42, 1.12],
  ];

  legCoords.forEach(([lx, lz]) => {
    const leg = new THREE.Mesh(legGeo, metalMat);
    leg.position.set(lx, -0.28 - legHeight / 2, lz);
    leg.castShadow = true;
    tableGroup.add(leg);

    const collar = new THREE.Mesh(collarGeo, accentRingMat);
    collar.position.set(lx, -0.31, lz);
    tableGroup.add(collar);

    const foot = new THREE.Mesh(footGeo, accentRingMat);
    foot.position.set(lx, -2.16, lz);
    tableGroup.add(foot);
  });

  // Subtle dark hairline table border inlay on tabletop surface
  const inlayShape = new THREE.Shape();
  const hw = 2.68;
  const hd = 1.32;
  inlayShape.moveTo(-hw, -hd);
  inlayShape.lineTo(hw, -hd);
  inlayShape.lineTo(hw, hd);
  inlayShape.lineTo(-hw, hd);
  inlayShape.closePath();

  const innerHole = new THREE.Path();
  const iw = hw - 0.015;
  const id = hd - 0.015;
  innerHole.moveTo(-iw, -id);
  innerHole.lineTo(iw, -id);
  innerHole.lineTo(iw, id);
  innerHole.lineTo(-iw, id);
  innerHole.closePath();
  inlayShape.holes.push(innerHole);

  const inlayGeo = new THREE.ShapeGeometry(inlayShape);
  inlayGeo.rotateX(-Math.PI / 2);
  const inlayMat = new THREE.MeshStandardMaterial({
    color: 0x4a4a4a,
    roughness: 0.6,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const inlayMesh = new THREE.Mesh(inlayGeo, inlayMat);
  inlayMesh.position.y = 0.002;
  tableGroup.add(inlayMesh);

  return {
    group: tableGroup,
    tintedMaterials: [
      { mat: tabletopMat, baseGray: 1.0 },
      { mat: metalMat, baseGray: srgbGrayToLinear(0x20) },
      { mat: accentRingMat, baseGray: srgbGrayToLinear(0x3a) },
      { mat: inlayMat, baseGray: srgbGrayToLinear(0x4a) },
    ],
  };
}

function buildLampFixture(): {
  group: THREE.Group;
  bulbMat: THREE.MeshBasicMaterial;
  innerRimMat: THREE.MeshStandardMaterial;
  beamMat: THREE.ShaderMaterial;
  tintedMaterials: TintedMaterialEntry[];
} {
  const group = new THREE.Group();
  group.position.set(0, 3.62, 0.08);

  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x242424,
    roughness: 0.5,
    metalness: 0.2,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x404040,
    roughness: 0.42,
    metalness: 0.25,
  });

  // Ceiling suspension rod extending upwards out of view
  const rodGeo = new THREE.CylinderGeometry(0.025, 0.025, 4.0, 16);
  const rodMesh = new THREE.Mesh(rodGeo, housingMat);
  rodMesh.position.y = 2.35;
  group.add(rodMesh);

  // Top socket collar
  const capGeo = new THREE.CylinderGeometry(0.14, 0.19, 0.22, 32);
  const capMesh = new THREE.Mesh(capGeo, trimMat);
  capMesh.position.y = 0.38;
  group.add(capMesh);

  // Spun bell shade using LatheGeometry
  const shadeProfile = [
    new THREE.Vector2(0.12, 0.36),
    new THREE.Vector2(0.24, 0.31),
    new THREE.Vector2(0.46, 0.18),
    new THREE.Vector2(0.76, -0.05),
    new THREE.Vector2(0.84, -0.14),
    new THREE.Vector2(0.80, -0.16),
    new THREE.Vector2(0.72, -0.07),
    new THREE.Vector2(0.44, 0.15),
    new THREE.Vector2(0.22, 0.28),
    new THREE.Vector2(0.10, 0.33),
  ];
  const shadeGeo = new THREE.LatheGeometry(shadeProfile, 48);
  shadeGeo.computeVertexNormals();
  const shadeMat = new THREE.MeshStandardMaterial({
    color: 0x2b2b2b,
    roughness: 0.48,
    metalness: 0.2,
    side: THREE.DoubleSide,
  });
  const shadeMesh = new THREE.Mesh(shadeGeo, shadeMat);
  group.add(shadeMesh);

  // Inner subtle emissive lip ring reflecting light color
  const innerRimGeo = new THREE.TorusGeometry(0.78, 0.018, 12, 48);
  innerRimGeo.rotateX(Math.PI / 2);
  const innerRimMat = new THREE.MeshStandardMaterial({
    color: 0x222222,
    emissive: new THREE.Color('#ff0000'),
    emissiveIntensity: 0.85,
    roughness: 0.35,
    metalness: 0.0,
  });
  const innerRimMesh = new THREE.Mesh(innerRimGeo, innerRimMat);
  innerRimMesh.position.y = -0.13;
  group.add(innerRimMesh);

  // Diffuser emitter disc inside bell shade
  const bulbGeo = new THREE.SphereGeometry(0.32, 32, 20, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  bulbGeo.scale(1.65, 0.55, 1.65);
  const bulbMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const bulbMesh = new THREE.Mesh(bulbGeo, bulbMat);
  bulbMesh.position.y = -0.03;
  group.add(bulbMesh);

  // Volumetric soft cone of colored light down toward the tabletop
  const beamHeight = 3.55;
  const beamGeo = new THREE.CylinderGeometry(0.74, 3.05, beamHeight, 48, 1, true);
  const beamMat = createVolumetricBeamMaterial();
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.position.y = -0.14 - beamHeight / 2;
  beamMesh.renderOrder = 2;
  group.add(beamMesh);

  return {
    group,
    bulbMat,
    innerRimMat,
    beamMat,
    tintedMaterials: [
      { mat: housingMat, baseGray: srgbGrayToLinear(0x24) },
      { mat: trimMat, baseGray: srgbGrayToLinear(0x40) },
      { mat: shadeMat, baseGray: srgbGrayToLinear(0x2b) },
    ],
  };
}

export function createOpticsScene(
  container: HTMLElement,
  initialState: SceneState,
  callbacks: OpticsSceneCallbacks,
): OpticsSceneHandle {
  const isSoftwareGl = detectSoftwareWebGL();

  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });
  renderer.setSize(width, height);
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // NoToneMapping prevents cross-channel hue shift (e.g. ACES turning pure red into salmon/orange),
  // preserving mathematically exact R/G/B monochromatic absorption and reflection.
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  // Pure dark achromatic room — no white environment map so zero foreign wavelengths hit the pigments.
  const bgHex = 0x070707;
  scene.background = new THREE.Color(bgHex);
  scene.fog = new THREE.FogExp2(bgHex, 0.036);

  const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 80);
  camera.position.copy(DEFAULT_CAMERA_POS);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(DEFAULT_TARGET);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.minDistance = 3.6;
  controls.maxDistance = 12.5;
  controls.minPolarAngle = Math.PI * 0.12;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.update();

  // Studio floor plane beneath the black table (achromatic dark)
  const floorGeo = new THREE.PlaneGeometry(48, 48);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x161616,
    roughness: 0.94,
    metalness: 0.0,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.y = -2.18;
  floorMesh.receiveShadow = true;
  scene.add(floorMesh);

  // Dark achromatic backdrop sweep behind the table (illuminated solely by the monochromatic lamp)
  const backWallGeo = new THREE.PlaneGeometry(36, 16);
  const backWallMat = new THREE.MeshStandardMaterial({
    color: 0x1e1e1e,
    roughness: 0.95,
    metalness: 0.0,
  });
  const backWall = new THREE.Mesh(backWallGeo, backWallMat);
  backWall.position.set(0, 5.8, -8.5);
  scene.add(backWall);

  // Textures
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const tableTextures = createBlackTableTextures(maxAniso);
  const contactShadowTex = createContactShadowTexture();

  // Black studio table
  const tableBuild = buildTableGroup(tableTextures);
  scene.add(tableBuild.group);

  // Overhead lamp fixture
  const lampFixture = buildLampFixture();
  scene.add(lampFixture.group);

  const achromaticRoomMaterials: TintedMaterialEntry[] = [
    ...tableBuild.tintedMaterials,
    ...lampFixture.tintedMaterials,
    { mat: floorMat, baseGray: srgbGrayToLinear(0x16) },
    { mat: backWallMat, baseGray: srgbGrayToLinear(0x1e) },
  ];

  // Achromatic irradiance lighting rig: carries pure shadow/shading intensity.
  // Exact monochromatic spectral reflection/absorption is applied per-object via getPerceivedBaseHex,
  // and room surfaces (table, walls, floor, lamp shade) are tinted directly by the lamp's color.
  const keySpot = new THREE.SpotLight(
    0xffffff,
    8.2 * initialState.lightIntensity,
    20,
    0.78,
    0.65,
    1.0,
  );
  keySpot.position.set(0, 3.46, 0.16);
  keySpot.target.position.set(0, 0.1, 0);
  keySpot.castShadow = !isSoftwareGl;
  keySpot.shadow.mapSize.set(2048, 2048);
  keySpot.shadow.camera.near = 0.8;
  keySpot.shadow.camera.far = 11;
  keySpot.shadow.bias = -0.00035;
  keySpot.shadow.normalBias = 0.02;
  scene.add(keySpot);
  scene.add(keySpot.target);

  const hemiFill = new THREE.HemisphereLight(
    0xffffff,
    0x474747,
    0.5 * initialState.lightIntensity,
  );
  scene.add(hemiFill);

  const rimLight = new THREE.DirectionalLight(
    0xffffff,
    1.05 * initialState.lightIntensity,
  );
  rimLight.position.set(-3.2, 2.6, -3.5);
  scene.add(rimLight);

  const bounceLight = new THREE.DirectionalLight(
    0xffffff,
    0.68 * initialState.lightIntensity,
  );
  bounceLight.position.set(2.2, 1.8, 4.4);
  scene.add(bounceLight);

  // Pure Lambertian diffuse materials driven strictly by the exact computed reflected color
  const createPigmentMaterial = (id: ObjectId) =>
    new THREE.MeshLambertMaterial({
      color: new THREE.Color(
        getPerceivedBaseHex(initialState.lightColor, initialState.colors[id]),
      ),
    });

  const objectMaterials: Record<ObjectId, THREE.MeshLambertMaterial> = {
    sphere: createPigmentMaterial('sphere'),
    pyramid: createPigmentMaterial('pyramid'),
    cube: createPigmentMaterial('cube'),
  };

  // 1. Sphere (Esfera)
  const sphereGeo = new THREE.SphereGeometry(0.62, 64, 48);
  const sphereMesh = new THREE.Mesh(sphereGeo, objectMaterials.sphere);
  sphereMesh.position.set(OBJECT_POSITIONS.sphere.x, 0.62, OBJECT_POSITIONS.sphere.z);
  sphereMesh.castShadow = true;
  sphereMesh.receiveShadow = true;
  sphereMesh.userData.objectId = 'sphere' as ObjectId;
  scene.add(sphereMesh);

  // 2. Pyramid (Pirâmide) — crisp 4-sided square pyramid resting flat at y = 0
  const pyramidRaw = new THREE.ConeGeometry(0.76, 1.48, 4, 1);
  pyramidRaw.rotateY(Math.PI / 4);
  const pyramidGeo = pyramidRaw.toNonIndexed();
  pyramidRaw.dispose();
  pyramidGeo.computeVertexNormals();
  const pyramidMesh = new THREE.Mesh(pyramidGeo, objectMaterials.pyramid);
  pyramidMesh.position.set(OBJECT_POSITIONS.pyramid.x, 0.74, OBJECT_POSITIONS.pyramid.z);
  pyramidMesh.castShadow = true;
  pyramidMesh.receiveShadow = true;
  pyramidMesh.userData.objectId = 'pyramid' as ObjectId;
  scene.add(pyramidMesh);

  // 3. Cube (Cubo) — beveled studio cube resting flat at y = 0
  const cubeGeo = new RoundedBoxGeometry(1.06, 1.06, 1.06, 4, 0.036);
  const cubeMesh = new THREE.Mesh(cubeGeo, objectMaterials.cube);
  cubeMesh.position.set(OBJECT_POSITIONS.cube.x, 0.53, OBJECT_POSITIONS.cube.z);
  cubeMesh.rotation.y = -Math.PI / 5.5;
  cubeMesh.castShadow = true;
  cubeMesh.receiveShadow = true;
  cubeMesh.userData.objectId = 'cube' as ObjectId;
  scene.add(cubeMesh);

  const pickableMeshes: THREE.Mesh[] = [sphereMesh, pyramidMesh, cubeMesh];

  // Soft radial contact shadow planes beneath each object (grounding works cleanly on all GPUs and software WebGL)
  const contactShadowGeo = new THREE.PlaneGeometry(1.9, 1.9);
  contactShadowGeo.rotateX(-Math.PI / 2);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  (['sphere', 'pyramid', 'cube'] as ObjectId[]).forEach((id) => {
    const pos = OBJECT_POSITIONS[id];
    const shadowPlane = new THREE.Mesh(contactShadowGeo, contactShadowMat);
    const scale = id === 'sphere' ? 0.92 : id === 'pyramid' ? 1.08 : 1.12;
    shadowPlane.position.set(pos.x, 0.003, pos.z);
    shadowPlane.scale.setScalar(scale);
    scene.add(shadowPlane);
  });

  // Subtle selection indicator ring beneath selected object
  const ringMats: Record<ObjectId, THREE.MeshBasicMaterial> = {
    sphere: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
    pyramid: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
    cube: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  };

  (['sphere', 'pyramid', 'cube'] as ObjectId[]).forEach((id) => {
    const pos = OBJECT_POSITIONS[id];
    const rGeo = new THREE.RingGeometry(pos.ringRadius - 0.022, pos.ringRadius, 64);
    rGeo.rotateX(-Math.PI / 2);
    const rMesh = new THREE.Mesh(rGeo, ringMats[id]);
    rMesh.position.set(pos.x, 0.006, pos.z);
    scene.add(rMesh);
  });

  // Target state for smooth exponential damping on GPU (instant settle on software WebGL)
  const targetLightColor = new THREE.Color(initialState.lightColor);
  const currentLightColor = new THREE.Color(initialState.lightColor);
  let targetLightIntensity = initialState.lightIntensity;
  let currentLightIntensity = initialState.lightIntensity;
  let selectedObject: ObjectId | null = initialState.selectedObject;

  const targetObjectColors: Record<ObjectId, THREE.Color> = {
    sphere: new THREE.Color(getPerceivedBaseHex(initialState.lightColor, initialState.colors.sphere)),
    pyramid: new THREE.Color(getPerceivedBaseHex(initialState.lightColor, initialState.colors.pyramid)),
    cube: new THREE.Color(getPerceivedBaseHex(initialState.lightColor, initialState.colors.cube)),
  };

  let cameraResetActive = false;

  const applyLightVisuals = (c: THREE.Color, intensity: number) => {
    keySpot.intensity = 8.2 * intensity;
    hemiFill.intensity = 0.5 * intensity;
    rimLight.intensity = 1.05 * intensity;
    bounceLight.intensity = 0.68 * intensity;

    // Tint the achromatic black table, floor, wall, and lamp housing strictly by the active lamp color
    for (let i = 0; i < achromaticRoomMaterials.length; i += 1) {
      const entry = achromaticRoomMaterials[i];
      entry.mat.color.copy(c).multiplyScalar(entry.baseGray);
    }

    // Bulb and inner rim glow reflect actual monochromatic color and brightness
    _tmpColor.copy(c).multiplyScalar(Math.min(1.0, Math.max(0.06, intensity)));
    lampFixture.bulbMat.color.copy(_tmpColor);
    lampFixture.innerRimMat.emissive.copy(c);
    lampFixture.innerRimMat.emissiveIntensity = 0.85 * intensity;

    // Keep volumetric cone very delicate above the objects so pitch-black absorbed solids stay pure black
    lampFixture.beamMat.uniforms.uColor.value.copy(c);
    lampFixture.beamMat.uniforms.uOpacity.value = Math.max(0.0, Math.min(0.068, intensity * 0.048));

    // Selection rings subtly tint with the active lamp color so no white UI ring leaks into the table physics
    (['sphere', 'pyramid', 'cube'] as ObjectId[]).forEach((id) => {
      ringMats[id].color.copy(c);
      ringMats[id].opacity = selectedObject === id ? 0.52 : 0.0;
    });
  };

  applyLightVisuals(currentLightColor, currentLightIntensity);

  // Coalesced on-demand renderer loop (software-WebGL safe via fence sync afterDraw)
  let frameId = 0;
  let renderBusy = false;
  let renderDirty = false;
  let lastTimestamp = performance.now();
  let disposed = false;

  function afterDraw(cb: () => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.ALREADY_SIGNALED;
      if (status === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 80);
      }
    };
    frameId = window.setTimeout(poll, 5);
  }

  function colorDistanceSq(a: THREE.Color, b: THREE.Color): number {
    const dr = a.r - b.r;
    const dg = a.g - b.g;
    const db = a.b - b.b;
    return dr * dr + dg * dg + db * db;
  }

  function advanceTransitions(dt: number): boolean {
    let stillAnimating = false;
    const lambda = 18.0;

    if (isSoftwareGl) {
      currentLightColor.copy(targetLightColor);
      currentLightIntensity = targetLightIntensity;
      (['sphere', 'pyramid', 'cube'] as ObjectId[]).forEach((id) => {
        objectMaterials[id].color.copy(targetObjectColors[id]);
      });
      applyLightVisuals(currentLightColor, currentLightIntensity);
      if (cameraResetActive) {
        camera.position.copy(DEFAULT_CAMERA_POS);
        controls.target.copy(DEFAULT_TARGET);
        cameraResetActive = false;
      }
      return false;
    }

    if (colorDistanceSq(currentLightColor, targetLightColor) > 0.00001) {
      currentLightColor.r = THREE.MathUtils.damp(currentLightColor.r, targetLightColor.r, lambda, dt);
      currentLightColor.g = THREE.MathUtils.damp(currentLightColor.g, targetLightColor.g, lambda, dt);
      currentLightColor.b = THREE.MathUtils.damp(currentLightColor.b, targetLightColor.b, lambda, dt);
      stillAnimating = true;
    } else {
      currentLightColor.copy(targetLightColor);
    }

    if (Math.abs(currentLightIntensity - targetLightIntensity) > 0.002) {
      currentLightIntensity = THREE.MathUtils.damp(currentLightIntensity, targetLightIntensity, lambda, dt);
      stillAnimating = true;
    } else {
      currentLightIntensity = targetLightIntensity;
    }

    (['sphere', 'pyramid', 'cube'] as ObjectId[]).forEach((id) => {
      const mat = objectMaterials[id];
      const tgt = targetObjectColors[id];
      if (colorDistanceSq(mat.color, tgt) > 0.00001) {
        mat.color.r = THREE.MathUtils.damp(mat.color.r, tgt.r, lambda, dt);
        mat.color.g = THREE.MathUtils.damp(mat.color.g, tgt.g, lambda, dt);
        mat.color.b = THREE.MathUtils.damp(mat.color.b, tgt.b, lambda, dt);
        stillAnimating = true;
      } else {
        mat.color.copy(tgt);
      }
    });

    applyLightVisuals(currentLightColor, currentLightIntensity);

    if (cameraResetActive) {
      camera.position.x = THREE.MathUtils.damp(camera.position.x, DEFAULT_CAMERA_POS.x, 8, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, DEFAULT_CAMERA_POS.y, 8, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, DEFAULT_CAMERA_POS.z, 8, dt);
      controls.target.x = THREE.MathUtils.damp(controls.target.x, DEFAULT_TARGET.x, 8, dt);
      controls.target.y = THREE.MathUtils.damp(controls.target.y, DEFAULT_TARGET.y, 8, dt);
      controls.target.z = THREE.MathUtils.damp(controls.target.z, DEFAULT_TARGET.z, 8, dt);

      if (
        camera.position.distanceToSquared(DEFAULT_CAMERA_POS) < 0.0008 &&
        controls.target.distanceToSquared(DEFAULT_TARGET) < 0.0008
      ) {
        camera.position.copy(DEFAULT_CAMERA_POS);
        controls.target.copy(DEFAULT_TARGET);
        cameraResetActive = false;
      } else {
        stillAnimating = true;
      }
    }

    return stillAnimating;
  }

  function requestRender() {
    if (disposed) return;
    if (renderBusy) {
      renderDirty = true;
      return;
    }
    renderBusy = true;
    frameId = requestAnimationFrame((now) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTimestamp) / 1000));
      lastTimestamp = now;
      renderDirty = false;

      const animating = advanceTransitions(dt);
      const controlsMoved = controls.update();
      renderer.render(scene, camera);

      const done = () => {
        renderBusy = false;
        if (!disposed && (renderDirty || animating || (controls.enableDamping && controlsMoved))) {
          requestRender();
        }
      };

      if (isSoftwareGl) {
        afterDraw(done);
      } else {
        done();
      }
    });
  }

  const onControlsChange = () => requestRender();
  const onControlsStart = () => {
    cameraResetActive = false;
  };
  controls.addEventListener('change', onControlsChange);
  controls.addEventListener('start', onControlsStart);

  // Raycasting for clicking / hovering the 3 objects
  const raycaster = new THREE.Raycaster();
  let pointerDownX = 0;
  let pointerDownY = 0;
  let lastHoverCheck = 0;

  const updatePointer = (ev: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    _pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    _pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  };

  const onPointerDown = (ev: PointerEvent) => {
    pointerDownX = ev.clientX;
    pointerDownY = ev.clientY;
  };

  const onPointerUp = (ev: PointerEvent) => {
    const dist = Math.hypot(ev.clientX - pointerDownX, ev.clientY - pointerDownY);
    if (dist > 6) return;
    updatePointer(ev);
    raycaster.setFromCamera(_pointer, camera);
    const hits = raycaster.intersectObjects(pickableMeshes, false);
    if (hits.length > 0) {
      const id = hits[0].object.userData.objectId as ObjectId;
      callbacks.onSelectObject(id);
    } else {
      callbacks.onSelectObject(null);
    }
  };

  const onPointerMove = (ev: PointerEvent) => {
    const now = performance.now();
    if (now - lastHoverCheck < 50) return;
    lastHoverCheck = now;
    updatePointer(ev);
    raycaster.setFromCamera(_pointer, camera);
    const hits = raycaster.intersectObjects(pickableMeshes, false);
    renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
  };

  renderer.domElement.style.cursor = 'grab';
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointermove', onPointerMove);

  const onContextLost = (ev: Event) => {
    ev.preventDefault();
    callbacks.onContextLost(true);
  };
  const onContextRestored = () => {
    callbacks.onContextLost(false);
    requestRender();
  };
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

  const resizeObserver = new ResizeObserver((entries) => {
    const entry = entries[0];
    if (!entry || disposed) return;
    const w = Math.max(Math.floor(entry.contentRect.width), 1);
    const h = Math.max(Math.floor(entry.contentRect.height), 1);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    requestRender();
  });
  resizeObserver.observe(container);

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }
  requestRender();

  // Keep reference to prevent unused warning
  void _darkColor;

  return {
    updateState(next: SceneState) {
      targetLightColor.set(next.lightColor);
      targetLightIntensity = next.lightIntensity;
      targetObjectColors.sphere.set(getPerceivedBaseHex(next.lightColor, next.colors.sphere));
      targetObjectColors.pyramid.set(getPerceivedBaseHex(next.lightColor, next.colors.pyramid));
      targetObjectColors.cube.set(getPerceivedBaseHex(next.lightColor, next.colors.cube));
      selectedObject = next.selectedObject;
      requestRender();
    },
    resetCamera() {
      cameraResetActive = true;
      requestRender();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();

      controls.removeEventListener('change', onControlsChange);
      controls.removeEventListener('start', onControlsStart);
      controls.dispose();

      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else {
            m.material.dispose();
          }
        }
      });

      tableTextures.map.dispose();
      tableTextures.roughnessMap.dispose();
      contactShadowTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
