import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CONFIG, QUALITY } from './config.js';

// Renderer: SRGB output, ACES tone mapping and a capped pixel ratio.
export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: CONFIG.renderer.antialias,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = CONFIG.renderer.toneMappingExposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(CONFIG.renderer.clearColor, CONFIG.renderer.clearAlpha);
  return renderer;
}

export function createCamera(aspect) {
  return new THREE.PerspectiveCamera(CONFIG.camera.fov, aspect, CONFIG.camera.near, CONFIG.camera.far);
}

export function createScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fc9ec);
  const fog = CONFIG.environment.fog;
  scene.fog = new THREE.Fog(fog.color, fog.near, fog.far);
  return scene;
}

// Equirectangular daylight sky doubles as the scene's image-based environment.
export function setupEnvironment(scene, renderer) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(CONFIG.assets.sky, (texture) => {
      texture.mapping = THREE.EquirectangularReflectionMapping;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = _maxAniso;
      texture.needsUpdate = true;
      scene.background = texture;
      scene.environment = texture;
      resolve(texture);
    }, undefined, reject);
  });
}

// The uploaded field bundle includes a duplicate desk. Keep only its terrain,
// rocks, flowers and instanced grass; the interactive desk remains the primary GLB.
function applyWindShader(material, shaders) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFieldTime = { value: 0 };
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>', '#include <common>\nuniform float uFieldTime;',
    );
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      #ifdef USE_INSTANCING
        vec3 fieldInstanceWorld = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #else
        vec3 fieldInstanceWorld = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #endif
      float fieldHeight = max(position.y, 0.0);
      float fieldPhase = dot(fieldInstanceWorld.xz, vec2(0.73, 1.17));
      float fieldSway = sin(uFieldTime * 1.6 + fieldPhase) * fieldHeight * fieldHeight * 0.028;
      vec3 fieldWindWorld = vec3(1.0, 0.0, 0.28) * fieldSway;
      gl_Position += projectionMatrix * viewMatrix * vec4(fieldWindWorld, 0.0);
    `);
    shaders.push(shader);
  };
  material.customProgramCacheKey = () => `field-wind-${material.name || material.type}`;
  material.needsUpdate = true;
}

function varyGroundMaterial(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFieldGroundWorld;');
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vFieldGroundWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
      #include <common>
      varying vec3 vFieldGroundWorld;
      float fieldGroundHash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }
      float fieldGroundNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(fieldGroundHash(i), fieldGroundHash(i + vec2(1.0, 0.0)), f.x),
                   mix(fieldGroundHash(i + vec2(0.0, 1.0)), fieldGroundHash(i + vec2(1.0)), f.x), f.y);
      }
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float fieldPatch = fieldGroundNoise(vFieldGroundWorld.xz * 1.35);
      float fieldGrain = fieldGroundNoise(vFieldGroundWorld.xz * 7.0);
      diffuseColor.rgb *= mix(0.80, 1.16, fieldPatch * 0.78 + fieldGrain * 0.22);
    `);
  };
  material.customProgramCacheKey = () => 'field-ground-variation-v1';
  material.needsUpdate = true;
}

// Strip the duplicate desk packed into the field asset, keep its terrain, rocks
// and flowers, and reserve wind-casting grass instances near the desk only.
export function prepareField(root, deskModel, deskBounds) {
  const deskScale = deskModel.scale;
  const duplicateDeskNodes = [];
  root.traverse((obj) => {
    if (/^(Meja_Komputer|Desk_|Chair_|Computer_|Cup_|DeskLamp_|Keyboard_|Loudspeaker|Monitor_|Mouse_|StationeryCup_)/i.test(obj.name)) duplicateDeskNodes.push(obj);
  });
  for (const obj of duplicateDeskNodes) if (obj.parent) obj.parent.remove(obj);
  root.scale.copy(deskScale);
  root.position.set(-0.027 * deskScale.x, CONFIG.field.groundY * deskScale.y, 0.53 * deskScale.z);
  root.updateMatrixWorld(true);

  const center = deskBounds.getCenter(new THREE.Vector3());
  const shadowRadius = CONFIG.field.grassShadowRadius;
  const mobile = window.innerWidth < CONFIG.mobileWidth;
  const shaders = [];
  const shadowCopies = [];
  let ground = null;
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.receiveShadow = true;
    obj.castShadow = true;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (obj.name === 'Tanah' || materials.some((m) => m?.name === 'web_tanah')) {
      ground = obj;
      obj.castShadow = false;
      for (const material of materials) if (material) varyGroundMaterial(material);
    }
    if (!obj.isInstancedMesh) return;

    const grass = materials.some((m) => m && m.name.startsWith('web_hijau'));
    const windMaterials = materials.filter((m) => m && /^(web_hijau|Kuning|Putih|Batang)/.test(m.name));
    if (grass && mobile) obj.count = Math.floor(obj.count * 0.4);
    if (grass) {
      obj.raycast = () => {};
      obj.castShadow = false;
      obj.receiveShadow = true;
      const positions = [];
      const instance = new THREE.Matrix4();
      const worldPosition = new THREE.Vector3();
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, instance);
        worldPosition.setFromMatrixPosition(instance).applyMatrix4(obj.matrixWorld);
        const dx = worldPosition.x - center.x, dz = worldPosition.z - center.z;
        if (dx * dx + dz * dz <= shadowRadius * shadowRadius) positions.push(instance.clone());
      }
      if (positions.length) {
        const shadowMesh = new THREE.InstancedMesh(
          obj.geometry,
          new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
          positions.length,
        );
        shadowMesh.name = `${obj.name}-near-shadow`;
        shadowMesh.position.copy(obj.position);
        shadowMesh.quaternion.copy(obj.quaternion);
        shadowMesh.scale.copy(obj.scale);
        shadowMesh.castShadow = true;
        shadowMesh.receiveShadow = false;
        shadowMesh.customDepthMaterial = new THREE.MeshDepthMaterial({
          depthPacking: THREE.RGBADepthPacking,
          side: THREE.DoubleSide,
        });
        applyWindShader(shadowMesh.customDepthMaterial, shaders);
        positions.forEach((matrix, index) => shadowMesh.setMatrixAt(index, matrix));
        shadowMesh.instanceMatrix.needsUpdate = true;
        shadowCopies.push({ parent: obj.parent, mesh: shadowMesh });
      }
    } else {
      obj.receiveShadow = true;
      obj.castShadow = true;
    }
    for (const material of windMaterials) applyWindShader(material, shaders);
  });
  for (const copy of shadowCopies) copy.parent.add(copy.mesh);
  root.updateMatrixWorld(true);
  return {
    root, ground, shaders, shadowGrassCount: shadowCopies.reduce((sum, copy) => sum + copy.mesh.count, 0),
    update(time) { for (const shader of shaders) shader.uniforms.uFieldTime.value = time; },
  };
}

function addRoomStoryProps(scene, room) {
  const mat = (color, roughness = 0.8, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const wood = mat(0x76513a);
  const darkWood = mat(0x3b2b24);
  const blueGlass = mat(0x78b9e8, 0.32, { emissive: 0x1a4a72, emissiveIntensity: 0.7 });

  // A quiet baseboard and rug visually anchor the room without adding assets.
  const baseboard = new THREE.Mesh(new THREE.BoxGeometry(room.wallWidth, 0.13, 0.08), darkWood);
  baseboard.name = 'room-baseboard';
  baseboard.position.set(0, 0.065, room.wallZ + 0.035);
  scene.add(baseboard);
  const rug = new THREE.Mesh(new THREE.CircleGeometry(1.25, 48), mat(0x273544, 0.98));
  rug.name = 'desk-rug';
  rug.rotation.x = -Math.PI / 2;
  rug.scale.set(1, 0.74, 1);
  rug.position.set(0, 0.008, 0.78);
  rug.receiveShadow = true;
  scene.add(rug);

  // Cool, softly emissive window on the left wall, set outside the desk's silhouette.
  const windowGroup = new THREE.Group();
  windowGroup.name = 'room-window';
  windowGroup.position.set(-room.sideWallX + 0.025, 2.8, 0.15);
  windowGroup.rotation.y = Math.PI / 2;
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.25), blueGlass);
  pane.position.z = 0.015;
  windowGroup.add(pane);
  const frameMat = mat(0x293642, 0.55);
  for (const x of [-0.92, 0, 0.92]) {
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.36, 0.08), frameMat);
    mullion.position.set(x, 0, 0.035);
    windowGroup.add(mullion);
  }
  for (const y of [-0.67, 0.67]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.055, 0.08), frameMat);
    rail.position.set(0, y, 0.035);
    windowGroup.add(rail);
  }
  scene.add(windowGroup);

  // A small framed geometric poster and floating shelf on the back wall.
  const poster = new THREE.Group();
  poster.name = 'developer-poster';
  poster.position.set(2.05, 2.45, room.wallZ + 0.045);
  const posterFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.12, 0.055), darkWood);
  const posterArt = new THREE.Mesh(
    new THREE.PlaneGeometry(0.83, 1.0),
    mat(0x17334a, 0.95, { emissive: 0x07131d, emissiveIntensity: 0.35 }),
  );
  posterArt.position.z = 0.031;
  poster.add(posterFrame, posterArt);
  const posterMark = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 6, 24), mat(0x39bdc8, 0.55, { emissive: 0x14545a, emissiveIntensity: 0.4 }));
  posterMark.position.set(0, 0.12, 0.05);
  posterMark.rotation.z = Math.PI / 4;
  poster.add(posterMark);
  scene.add(poster);
  const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 0.28), wood);
  shelf.name = 'wall-shelf';
  shelf.position.set(2.05, 1.79, room.wallZ + 0.19);
  scene.add(shelf);
  const shelfBookGeometry = new THREE.BoxGeometry(1, 1, 1);
  for (let i = 0; i < 3; i++) {
    const height = 0.34 + i * 0.035;
    const book = new THREE.Mesh(shelfBookGeometry, mat([0x9b5847, 0x52777b, 0xc49a4e][i]));
    book.scale.set(0.12, height, 0.18);
    book.position.set(1.55 + i * 0.14, 1.83 + height / 2, room.wallZ + 0.19);
    scene.add(book);
  }

  // A thin, dark cable follows the rear desk edge and drops toward the floor.
  const cablePath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.72, 0.91, -0.18), new THREE.Vector3(0.64, 0.86, -0.27),
    new THREE.Vector3(0.52, 0.83, -0.3), new THREE.Vector3(0.48, 0.42, -0.31),
    new THREE.Vector3(0.5, 0.06, -0.3),
  ]);
  const cable = new THREE.Mesh(new THREE.TubeGeometry(cablePath, 24, 0.009, 5, false), mat(0x17191c, 0.6));
  cable.name = 'desk-cable';
  scene.add(cable);
}

let _maxAniso = 1;
export function setMaxAnisotropy(v) { _maxAniso = Math.max(1, v | 0); }
export function getMaxAnisotropy() { return _maxAniso; }

// Loads computer_desk-opt.glb (meshopt-compressed + webp + quantized) and
// fixes colour space / anisotropy / filtering on every texture.
export function loadModel(manager, onProgress) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader(manager);
    loader.setMeshoptDecoder(MeshoptDecoder); // REQUIRED for this file
    loader.load(
      CONFIG.assets.model,
      (gltf) => {
        const report = processTextures(gltf.scene);
        resolve({ gltf, report });
      },
      onProgress,
      reject,
    );
  });
}

// Loads simple_pot_and_plant.glb and configures placement and materials on the desk.
export function loadPlantModel(manager, onProgress) {
  return new Promise((resolve) => {
    const loader = new GLTFLoader(manager);
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(
      CONFIG.assets.plant,
      (gltf) => {
        const plant = gltf.scene || gltf.scenes[0];
        plant.name = 'desk-plant-model';
        processTextures(plant);

        // Center on origin horizontally, sit flat on y = 0
        const box = new THREE.Box3().setFromObject(plant);
        const center = box.getCenter(new THREE.Vector3());
        plant.position.x -= center.x;
        plant.position.z -= center.z;
        plant.position.y -= box.min.y;

        const container = new THREE.Group();
        container.name = 'desk-plant';
        container.position.fromArray(CONFIG.plant?.position || [-0.84, 0.98, -0.12]);
        const s = CONFIG.plant?.scale ?? 1;
        container.scale.set(s, s, s);
        container.add(plant);

        container.traverse((obj) => {
          if (!obj.isMesh) return;
          obj.castShadow = CONFIG.shadows.enabled;
          obj.receiveShadow = CONFIG.shadows.enabled;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m) continue;
            if (m.name === 'POT__0' && (m.roughness === undefined || m.roughness < 0.1)) {
              m.roughness = 0.65;
            }
            if (m.name === 'Material.003' && (m.roughness === undefined || m.roughness < 0.2)) {
              m.roughness = 0.45;
            }
          }
        });

        resolve(container);
      },
      onProgress,
      (err) => {
        console.warn('Could not load plant model:', err);
        resolve(null);
      },
    );
  });
}

export function loadFieldModel(manager, onProgress) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader(manager);
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(CONFIG.assets.field, (gltf) => {
      const root = gltf.scene || gltf.scenes[0];
      processTextures(root);
      resolve(root);
    }, onProgress, reject);
  });
}

export function processTextures(root) {
  const seen = new Map();
  const lowRes = [];

  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;

      // Low-intensity env map so reflections read but stay dark.
      if ('envMapIntensity' in mat) mat.envMapIntensity = CONFIG.env.intensity;

      for (const key of Object.keys(mat)) {
        const tex = mat[key];
        if (!tex || !tex.isTexture) continue;

        // Colour maps must be sRGB; data maps (normal/rough/metal/ao) linear.
        const isColor = /map$/i.test(key) && !/normal|rough|metal|specular|alpha|ao|occlusion/i.test(key);
        tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.anisotropy = _maxAniso;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.needsUpdate = true;

        const img = tex.image;
        const w = img?.width || img?.videoWidth || 0;
        const h = img?.height || img?.videoHeight || 0;
        if (w && h && !seen.has(tex.uuid)) {
          seen.set(tex.uuid, true);
          if (Math.max(w, h) < 512) lowRes.push({ name: tex.name || key, w, h, mesh: obj.name });
        }
      }
    }
  });

  return { lowRes, textures: seen.size };
}

export function measureBounds(root) {
  return new THREE.Box3().setFromObject(root);
}

export function resizeRenderer(renderer, camera) {
  const w = window.innerWidth || 1;
  const h = window.innerHeight || 1;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const cap = window.innerWidth < CONFIG.mobileWidth ? QUALITY.mobilePixelRatioCap : CONFIG.renderer.pixelRatioCap;
  const qualityCap = QUALITY.deviceTier === 'low' || QUALITY.mode === 'low' ? 1 : cap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, qualityCap));
  renderer.setSize(w, h, false);
  return { width: w, height: h };
}

// Find specific named meshes once, for references (chair sway, screen verify).
export function findMeshes(root) {
  const byName = new Map();
  root.traverse((o) => { if (o.isMesh) byName.set(o.name, o); });
  return byName;
}

// Debug helper: re-derive the display quad from the monitor mesh geometry and
// compare with CONFIG.screen. Returns { ok, center, ... } or null.
export function verifyScreenQuad(monitorMesh) {
  if (!monitorMesh) return null;
  const g = monitorMesh.geometry;
  const pos = g.attributes.position;
  const idx = g.index;
  const nm = new THREE.Matrix3().getNormalMatrix(monitorMesh.matrixWorld);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const triCount = idx ? idx.count / 3 : pos.count / 3;
  const groups = new Map();
  const gp = (i) => a.fromBufferAttribute(pos, i).applyMatrix4(monitorMesh.matrixWorld).clone();

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const v0 = gp(i0); const v1 = gp(i1); const v2 = gp(i2);
    n.fromBufferAttribute(g.attributes.normal, i0).applyMatrix3(nm).normalize();
    const key = [Math.round(n.x * 5) / 5, Math.round(n.y * 5) / 5, Math.round(n.z * 5) / 5].join(',');
    const area = new THREE.Vector3().subVectors(v1, v0).cross(new THREE.Vector3().subVectors(v2, v0)).length() / 2;
    if (!groups.has(key)) groups.set(key, { n: n.clone(), area: 0, pts: [] });
    const grp = groups.get(key);
    grp.area += area;
    grp.pts.push(v0, v1, v2);
  }

  // Largest-area group whose normal points forward (+Z) — the display panel.
  let best = null;
  for (const grp of groups.values()) {
    if (grp.n.z < 0.5) continue;
    if (!best || grp.area > best.area) best = grp;
  }
  if (!best) return null;

  const box = new THREE.Box3();
  for (const p of best.pts) box.expandByPoint(p);
  const center = box.getCenter(new THREE.Vector3());
  return { ok: true, center, normal: best.n.clone(), area: best.area };
}

// Tiny generated grayscale grain tiles keep the room surfaces from reading
// as perfectly flat without adding an external texture dependency.
export function makeSurfaceDetailTexture(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  let seed = 179;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const value = 112 + (seed % 32);
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
    image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}
