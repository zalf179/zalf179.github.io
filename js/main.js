import * as THREE from 'three';
import { CONFIG, FEATURES } from './config.js';
import {
  createRenderer, createCamera, createScene, setupEnvironment,
  loadModel, loadPlantModel, loadFieldModel, prepareField, measureBounds, resizeRenderer, setMaxAnisotropy,
  findMeshes, verifyScreenQuad, makeSurfaceDetailTexture,
} from './scene.js';
import { setupLights } from './lighting.js';
import { createScreen } from './screen.js';
import { createControls } from './controls.js';
import { createInteraction } from './interaction.js';
import { createWalk } from './walk.js';

export const REDUCED = window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
  : false;

// ------------------------------------------------------------------- UI
function setProgress(pct, elements) {
  if (elements.loaderFill) elements.loaderFill.classList.remove('indeterminate');
  if (elements.loaderFill) elements.loaderFill.style.width = `${pct}%`;
  if (elements.loaderLabel) elements.loaderLabel.textContent = `LOADING ${Math.round(pct)}%`;
}
function setIndeterminateProgress(elements) {
  if (elements.loaderFill) {
    elements.loaderFill.classList.add('indeterminate');
    elements.loaderFill.style.width = '30%';
  }
}
function fadeLoader(elements) {
  if (!elements.loaderEl) return;
  elements.loaderEl.classList.add('ready');
  if (elements.loaderLabel) elements.loaderLabel.textContent = 'BOOT COMPLETE';
  if (elements.loaderPrompt) elements.loaderPrompt.hidden = false;
  if (elements.loaderTouchPrompt) elements.loaderTouchPrompt.hidden = false;
  elements.loaderEl.scrollTop = elements.loaderEl.scrollHeight;
}
function showError(message, elements) {
  document.body.classList.add('no-webgl');
  if (elements.errorEl) {
    elements.errorEl.hidden = false;
    const msg = elements.errorEl.querySelector('[data-message]');
    if (msg) msg.textContent = message;
  }
  if (elements.loaderEl) elements.loaderEl.classList.add('done');
}
function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch { return false; }
}

function disposeRoots(roots) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const inspect = (value) => {
    if (value?.isTexture) textures.add(value);
    else if (Array.isArray(value)) value.forEach(inspect);
    else if (value && typeof value === 'object') {
      for (const child of Object.values(value)) {
        if (child?.isTexture) textures.add(child);
      }
    }
  };
  for (const root of roots.filter(Boolean)) root.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material) {
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        materials.add(material);
        for (const value of Object.values(material)) inspect(value);
      }
    }
  });
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

function createCoffeeEffect(scene, cup, camera) {
  const cfg = CONFIG.coffee;
  if (!cfg?.enabled || !cup) return null;

  cup.updateWorldMatrix(true, false);
  cup.geometry.computeBoundingBox();
  const rimLocal = new THREE.Vector3(
    cfg.openingCenter[0],
    cup.geometry.boundingBox.max.y,
    cfg.openingCenter[2],
  );
  const rim = cup.localToWorld(rimLocal.clone());
  const surfaceY = rim.y - cfg.surfaceInset;

  const coffeeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWarm: { value: new THREE.Color(cfg.color) },
      uDark: { value: new THREE.Color(cfg.darkColor) },
      uCrema: { value: new THREE.Color(cfg.cremaColor) },
      uCream: { value: new THREE.Color(cfg.creamColor) },
      uHighlight: { value: new THREE.Color(cfg.highlightColor) },
      uTextureStrength: { value: cfg.textureStrength },
      uHeartScale: { value: cfg.heartScale },
      uEtchStrength: { value: cfg.artGrooveStrength },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uTextureStrength;
      uniform vec3 uWarm;
      uniform vec3 uDark;
      uniform vec3 uCrema;
      uniform vec3 uCream;
      uniform vec3 uHighlight;
      uniform float uHeartScale;
      uniform float uEtchStrength;
      varying vec2 vUv;

      float hash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float n = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          n += a * noise(p);
          p = p * 2.0 + vec2(13.7, 8.2);
          a *= 0.5;
        }
        return n;
      }
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        float angle = atan(p.y, p.x);
        float t = uTime * 0.12;

        // Slow, uneven marbling gives the dark liquid a subtle roasted-coffee texture.
        vec2 warped = p * 5.5 + vec2(fbm(p * 4.0 + t), fbm(p * 4.0 - t)) * 1.8;
        float grain = fbm(warped + vec2(cos(angle + r * 11.0 - t), sin(angle + r * 11.0 - t)) * 0.22);
        float swirl = sin(angle * 2.0 + r * 21.0 - t * 1.4) * 0.5 + 0.5;
        float shade = clamp(0.34 + grain * 0.5 + (swirl - 0.5) * uTextureStrength, 0.0, 1.0);
        vec3 color = mix(uDark, uWarm, shade);

        // A broken, very thin crema ring sits just inside the cup's edge.
        float edgeNoise = noise(vec2(angle * 7.0, t * 0.25)) * 0.025;
        float cremaBand = smoothstep(0.80, 0.88, r + edgeNoise) *
                          (1.0 - smoothstep(0.96, 1.0, r + edgeNoise));
        float cremaVariation = 0.12 + grain * 0.22 + max(0.0, swirl - 0.58) * 0.12;
        color = mix(color, uCrema, cremaBand * cremaVariation);

        // Ivory microfoam forms a soft heart with a fine caramel-colored edge.
        vec2 heart = vec2(p.x / uHeartScale, (p.y + 0.015) / uHeartScale);
        float heartBase = dot(heart, heart) - 1.0;
        float heartValue = heartBase * heartBase * heartBase - heart.x * heart.x * heart.y * heart.y * heart.y;
        vec2 outerHeart = heart / 1.075;
        float outerBase = dot(outerHeart, outerHeart) - 1.0;
        float outerValue = outerBase * outerBase * outerBase - outerHeart.x * outerHeart.x * outerHeart.y * outerHeart.y * outerHeart.y;
        float heartMask = 1.0 - smoothstep(-0.035, 0.035, heartValue);
        float outerMask = 1.0 - smoothstep(-0.035, 0.035, outerValue);
        float heartEdge = max(0.0, outerMask - heartMask);
        float foamGrain = noise(heart * 38.0 + vec2(t * 0.12, 0.0));
        color = mix(color, uCrema, heartEdge * 0.78);
        color = mix(color, mix(uCream, uHighlight, foamGrain * 0.09), heartMask * 0.96);
        float stem = exp(-pow(heart.x * 30.0, 2.0)) *
                     smoothstep(-0.82, -0.58, heart.y) * (1.0 - smoothstep(0.4, 0.58, heart.y));
        float etching = stem * heartMask * uEtchStrength;
        color = mix(color, uCrema, etching * 0.32);

        // Soft elongated reflection with a faint ripple response.
        vec2 reflection = vec2(p.x * 0.78 + p.y * 0.63, -p.x * 0.63 + p.y * 0.78);
        float streak = exp(-pow((reflection.x + 0.16) / 0.52, 2.0) - pow((reflection.y - 0.28) / 0.075, 2.0));
        float ripple = 0.5 + 0.5 * sin(r * 58.0 - t * 4.0 + grain * 2.5);
        float sheen = streak * (0.12 + ripple * 0.08) + pow(max(0.0, grain - 0.72), 3.0) * 0.12;
        color = mix(color, uHighlight, clamp(sheen, 0.0, 0.24));

        float mask = 1.0 - smoothstep(0.985, 1.0, r);
        gl_FragColor = vec4(color, mask);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
  });
  const coffee = new THREE.Mesh(new THREE.CircleGeometry(cfg.surfaceRadius, 64), coffeeMaterial);
  coffee.name = 'coffee-surface';
  coffee.rotation.x = -Math.PI / 2;
  coffee.position.set(rim.x, surfaceY, rim.z);
  coffee.castShadow = false;
  coffee.receiveShadow = false;
  scene.add(coffee);

  const vertexShader = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  const fragmentShader = `
    uniform float uTime;
    uniform float uSeed;
    uniform float uOpacity;
    uniform vec3 uColor;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                 mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0)), f.x), f.y);
    }
    float fbm(vec2 p) {
      float n = 0.0;
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        n += a * noise(p);
        p = p * 2.03 + vec2(17.1, 9.2);
        a *= 0.5;
      }
      return n;
    }
    void main() {
      vec2 p = vUv;
      float t = uTime * 0.24;
      vec2 warp = vec2(
        fbm(p * vec2(3.0, 5.0) + vec2(t, uSeed)),
        fbm(p * vec2(3.0, 5.0) + vec2(6.7, -t * 0.8 + uSeed))
      );
      float n = fbm(p * vec2(5.0, 8.0) + warp * 2.4 + vec2(-t * 0.7, uSeed));
      float drift = (n - 0.48) * 0.19 + sin(p.y * 8.0 + uTime * 0.72 + uSeed) * 0.055;
      float center = 0.5 + drift * smoothstep(0.0, 0.8, p.y);
      float width = mix(0.075, 0.34, p.y);
      float across = abs(p.x - center) / width;
      float softShape = exp(-across * across * 2.4);
      float billows = smoothstep(0.16, 0.73, n + (1.0 - across) * 0.17);
      float verticalFade = smoothstep(0.0, 0.15, p.y) * (1.0 - smoothstep(0.78, 1.0, p.y));
      float alpha = softShape * billows * verticalFade * uOpacity;
      if (alpha < 0.004) discard;
      gl_FragColor = vec4(uColor, alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `;
  const wisps = [];
  for (let i = 0; i < 3; i++) {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSeed: { value: i * 4.17 },
        uOpacity: { value: 0 },
        uColor: { value: new THREE.Color(cfg.steamColor) },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const wisp = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    wisp.name = `coffee-steam-${i + 1}`;
    wisp.scale.set(0.075, cfg.steamHeight, 1);
    wisp.renderOrder = 1;
    scene.add(wisp);
    wisps.push({ sprite: wisp, phase: i / 3, offset: (i - 1) * 0.009 });
  }

  let lastUpdate = -Infinity;
  return {
    update(now) {
      if (now - lastUpdate < 32) return false;
      lastUpdate = now;
      const seconds = now / 1000;
      coffeeMaterial.uniforms.uTime.value = seconds * cfg.swirlSpeed;
      for (const { sprite, phase: phaseOffset, offset } of wisps) {
        const phase = (seconds * cfg.steamSpeed + phaseOffset) % 1;
        const drift = phase * phase;
        sprite.position.set(
          rim.x + offset + Math.sin(seconds * 1.1 + phaseOffset * 8) * 0.009 * (1 + drift),
          surfaceY + 0.008 + phase * cfg.steamHeight * 0.7,
          rim.z + Math.cos(seconds * 0.9 + phaseOffset * 7) * 0.007 * (1 + drift),
        );
        sprite.quaternion.copy(camera.quaternion);
        sprite.material.uniforms.uTime.value = seconds + phaseOffset * 2.0;
        sprite.material.uniforms.uOpacity.value = Math.sin(Math.PI * phase) * cfg.steamOpacity;
      }
      return true;
    },
  };
}

// ------------------------------------------------------------------- boot
async function boot(elements, lifecycle) {
  let freeOrbit = false;
  let infoOn = false;
  const { canvas, loaderEl, loaderFill, loaderLabel, errorEl, hintEl, css3dLayer, backBtn, walkBtn, walkCrosshair, walkHelp } = elements;
  const { addCleanup, addEventListener, setTimeout: setLifeTimeout, setInterval: setLifeInterval, requestFrame, isDisposed } = lifecycle;
  if (!canvas) return;

  addEventListener(window, 'keydown', (event) => {
    if (event.key !== 'Enter' || !loaderEl?.classList.contains('ready')) return;
    event.preventDefault();
    loaderEl.classList.add('done');
  });

  if (!webglAvailable()) {
    showError('WebGL is not available on this device, so the 3D scene cannot render. The full portfolio is shown as plain text instead.', elements);
    return;
  }

  let renderer;
  try {
    renderer = createRenderer(canvas);
  } catch (err) {
    console.error('Renderer init failed:', err);
    showError('Could not initialise WebGL. The full portfolio is shown as plain text instead.', elements);
    return;
  }
  addCleanup(() => renderer.dispose());

  setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());

  const scene = createScene();
  addCleanup(() => {
    disposeRoots([scene]);
    if (scene.background?.isTexture) scene.background.dispose();
    if (scene.environment && scene.environment !== scene.background) scene.environment.dispose();
  });
  const camera = createCamera(window.innerWidth / Math.max(window.innerHeight, 1));

  // Free-look framing: a 3/4 view from the front-right of the desk.
  camera.position.set(...CONFIG.orbit.start.position);
  camera.lookAt(new THREE.Vector3(...CONFIG.orbit.target));

  resizeRenderer(renderer, camera);
  renderer.render(scene, camera);

  const app = {
    renderer, scene, camera, model: null, bounds: null, meshes: null,
    lights: null, screen: null, interaction: null, debug: false,
    markDirty: () => { dirty = true; },
  };
  window.__zally = app;
  addCleanup(() => { if (window.__zally === app) delete window.__zally; });

  let dirty = true;

  const onResize = () => {
    resizeRenderer(renderer, camera);
    if (app.lights?.key) {
      const mapSize = window.innerWidth < CONFIG.mobileWidth ? CONFIG.shadows.mobileMapSize : CONFIG.shadows.mapSize;
      if (app.lights.key.shadow.mapSize.width !== mapSize) {
        app.lights.key.shadow.map?.dispose();
        app.lights.key.shadow.map = null;
        app.lights.key.shadow.mapSize.set(mapSize, mapSize);
      }
    }
    if (app.screen) app.screen.resize(window.innerWidth, window.innerHeight);
    if (app.interaction) app.interaction.resize();
    dirty = true;
  };
  addEventListener(window, 'resize', onResize);
  addEventListener(window, 'orientationchange', () => {
    setLifeTimeout(() => {
      resizeRenderer(renderer, camera);
      if (app.screen) app.screen.resize(window.innerWidth, window.innerHeight);
      if (app.interaction) app.interaction.resize();
      dirty = true;
    }, 150);
  });

  const manager = new THREE.LoadingManager();
  manager.onError = (url) => console.error('Asset load error:', url);

  const skyReady = setupEnvironment(scene, renderer);
  skyReady.then((texture) => { if (isDisposed()) texture.dispose(); });

  try {
    let deskLoaded = 0;
    let deskTotal = 0;
    let plantLoaded = 0;
    let plantTotal = 0;
    let fieldLoaded = 0;
    let fieldTotal = 0;

    const updateProgress = () => {
      if (isDisposed()) return;
      const total = deskTotal + plantTotal + fieldTotal;
      if (total > 0) {
        const loaded = deskLoaded + plantLoaded + fieldLoaded;
        setProgress(Math.min(90, (loaded / total) * 90), elements);
      } else {
        setIndeterminateProgress(elements);
      }
    };

    const loadedAssets = await Promise.all([
      loadModel(manager, (event) => {
        if (event.total > 0) {
          deskLoaded = event.loaded;
          deskTotal = event.total;
          window.__portfolioModelBytes = (deskTotal || 0) + (plantTotal || 0);
          updateProgress();
        } else if (!isDisposed()) setIndeterminateProgress(elements);
      }),
      loadPlantModel(manager, (event) => {
        if (event.total > 0) {
          plantLoaded = event.loaded;
          plantTotal = event.total;
          window.__portfolioModelBytes = (deskTotal || 0) + (plantTotal || 0);
          updateProgress();
        }
      }),
      loadFieldModel(manager, (event) => {
        if (event.total > 0) {
          fieldLoaded = event.loaded;
          fieldTotal = event.total;
          updateProgress();
        }
      }),
      skyReady,
    ]);
    const [{ gltf, report }, plant, field] = loadedAssets;
    if (isDisposed()) {
      disposeRoots([gltf.scene || gltf.scenes[0], plant, field]);
      return;
    }
    setProgress(90, elements);
    const model = gltf.scene || gltf.scenes[0];
    scene.add(model);
    if (FEATURES.roomStoryProps && plant) {
      scene.add(plant);
    }
    const fabricDetail = makeSurfaceDetailTexture(96);
    fabricDetail.wrapS = fabricDetail.wrapT = THREE.RepeatWrapping;
    fabricDetail.repeat.set(3, 5);
    model.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = CONFIG.shadows.enabled;
      object.receiveShadow = CONFIG.shadows.enabled;
      if (/^Chair_Chair_/i.test(object.name)) {
        object.position.y += CONFIG.field.chairLift;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (!material || !('roughness' in material)) continue;
          material.roughness = Math.max(material.roughness || 0, 0.86);
          material.bumpMap = fabricDetail;
          material.bumpScale = 0.003;
          material.needsUpdate = true;
        }
      }
    });

    const bounds = measureBounds(model);
    const fieldScene = prepareField(field, model, bounds);
    scene.add(fieldScene.root);
    const lights = setupLights(scene, bounds, fieldScene.ground);

    app.model = model;
    app.field = fieldScene;
    app.bounds = bounds;
    app.meshes = findMeshes(model);
    app.coffee = createCoffeeEffect(scene, app.meshes.get(CONFIG.coffee.cupMesh), camera);
    app.plant = plant;
    app.lights = lights;
    lights.lamp.setOn(1);

      // CSS3D monitor screen (real HTML on the display quad).
    const screen = createScreen({ webglScene: scene, camera, layer: css3dLayer, onNeedsRender: () => { dirty = true; } });
    app.screen = screen;
    addCleanup(() => screen.dispose());
    if (screen.hole) {
      screen.hole.castShadow = false;
      screen.hole.receiveShadow = false;
    }
    screen.setActive('home');
    screen.setVisible(true);
    screen.setInteractive(false);

      // Free-look orbit controls.
    app.controls = createControls({
      camera, domElement: canvas, reduced: REDUCED,
      onChange: () => { dirty = true; },
    });
    addCleanup(() => app.controls.dispose());

    const walk = createWalk({
      camera, canvas, orbitControls: app.controls, model, ground: fieldScene.ground,
      deskBounds: bounds, monitor: app.meshes.get('Monitor_Monitor_0'), screenHole: screen.hole,
      button: walkBtn, crosshair: walkCrosshair, helpPanel: walkHelp,
    });
    app.walk = walk;
    addCleanup(() => walk.dispose());

      // Hover / click the computer -> fly to the screen; interactive screen.
    app.interaction = createInteraction({
      canvas, camera, scene, screen, controls: app.controls, lights, meshes: app.meshes, walk,
      reduced: REDUCED, onNeedsRender: () => { dirty = true; },
      backBtn, hintEl, addCleanup, addEventListener, setTimeout: setLifeTimeout, requestFrame,
    });
    addCleanup(() => app.interaction.dispose());

    console.log(
      `[scene] loaded · ${report.textures} textures` +
      (report.lowRes.length ? ` · low-res: ${report.lowRes.map(t => `${t.mesh}/${t.name} ${t.w}x${t.h}`).join(', ')}` : ''),
    );

    const params = new URLSearchParams(location.search);
    if (params.has('debug')) {
      enableDebugInfo();
    }

    let compileProgress = 90;
    const compileTicker = setLifeInterval(() => {
      compileProgress = Math.min(99, compileProgress + 0.35);
      setProgress(compileProgress, elements);
    }, 80);
    try {
      if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
      else renderer.compile(scene, camera);
    } catch (compileError) {
      console.warn('Async shader compilation failed; using synchronous compilation:', compileError);
      renderer.compile(scene, camera);
    } finally {
      window.clearInterval(compileTicker);
    }
    if (isDisposed()) return;
    reportLoadMetrics(params.has('debug'));
    setProgress(100, elements);
    fadeLoader(elements);
    dirty = true;
  } catch (err) {
    if (isDisposed()) return;
    console.error('Scene load failed:', err);
    if (window.__showPortfolioLoadError) {
      window.__showPortfolioLoadError('The 3D scene could not be loaded. Check your connection and try again.');
    } else {
      showError('The 3D scene could not be loaded. The full portfolio is shown as plain text instead.', elements);
    }
  }

  // Fade the hint out after the first interaction.
  if (hintEl) {
    const hideHint = () => {
      hintEl.classList.add('hidden');
      window.removeEventListener('pointerdown', hideHint);
      window.removeEventListener('wheel', hideHint);
    };
    addEventListener(window, 'pointerdown', hideHint, { passive: true });
    addEventListener(window, 'wheel', hideHint, { passive: true });
    addCleanup(() => {
      window.removeEventListener('pointerdown', hideHint);
      window.removeEventListener('wheel', hideHint);
    });
  }

  // ------------------------------------------------------------ debug
  // D = toggle unlimited free orbit (tuning). V = verify the screen quad.
  function enableDebugInfo() {
    infoOn = true;
    app.debug = true;
    console.log('[debug] info logging ON — press D for unlimited orbit, V to verify screen quad.');
  }

  const onDebugKey = (e) => {
    const key = e.key.toLowerCase();
    if (key === 'd') {
      freeOrbit = !freeOrbit;
      if (app.controls) app.controls.setFree(freeOrbit);
      console.log(`[debug] unlimited orbit ${freeOrbit ? 'ON' : 'OFF'}.`);
      dirty = true;
      return;
    }
    if (key === 'v' && app.meshes) {
      const mon = app.meshes.get('Monitor_Monitor_0');
      const r = verifyScreenQuad(mon);
      if (!r) { console.warn('[verify] could not measure monitor mesh.'); return; }
      const expected = new THREE.Vector3(...CONFIG.screen.center);
      const d = r.center.distanceTo(expected);
      console.log(
        `[verify] measured screen centre ${r.center.toArray().map(v => v.toFixed(4)).join(', ')} ` +
        `vs config ${CONFIG.screen.center.join(', ')} · delta ${d.toFixed(4)}`,
      );
      if (d > 0.02) console.warn('[verify] WARNING: hardcoded screen quad may have drifted.');
      return;
    }
  };
  addEventListener(window, 'keydown', onDebugKey);

  // ------------------------------------------------------------ loop
  let last = performance.now();
  let frames = 0;
  let perfLast = performance.now();

  function loop() {
    if (isDisposed()) return;
    requestFrame(loop);
    if (document.hidden) { last = performance.now(); return; }

    const now = performance.now();
    const deltaSeconds = Math.min(Math.max((now - last) / 1000, 0), 0.05);
    last = now;

    if (app.walk?.update(now, deltaSeconds)) dirty = true;

    if (app.controls) { if (app.controls.update(now)) dirty = true; }

    if (app.interaction) { if (app.interaction.update(now)) dirty = true; }

    if (app.screen) { if (app.screen.update(now)) dirty = true; }

    if (app.coffee?.update(now)) dirty = true;
    if (app.field) {
      app.field.update(now / 1000);
      dirty = true;
    }
    if (dirty) {
      renderer.render(scene, camera);
      // CSS camera updated in the SAME frame as the WebGL one, so the DOM
      // stays locked to the canvas during fly-to and resize.
      if (app.screen) app.screen.render();
      dirty = false;
    }

    frames++;
    if (infoOn && now - perfLast >= 1000) {
      const fps = Math.round((frames * 1000) / (now - perfLast));
      const i = renderer.info;
      console.log(`[perf] ${fps} fps · draw calls ${i.render.calls} · rendered tris ${i.render.triangles} · tex ${i.memory.textures} · geo ${i.memory.geometries}`);
      frames = 0;
      perfLast = now;
    }
  }

  loop();
}

function reportLoadMetrics(debug) {
  if (!debug) return;
  const allEntries = performance.getEntriesByType('resource');
  const unavailableSizes = allEntries.filter((entry) => entry.transferSize === 0 && entry.decodedBodySize === 0).length;
  const entries = allEntries
    .filter((entry) => entry.transferSize > 0)
    .sort((a, b) => b.transferSize - a.transferSize);
  const modelEntry = entries.find((entry) => new URL(entry.name).pathname.endsWith('/computer_desk-opt.glb'));
  const resourceBytes = entries.reduce((sum, entry) => sum + entry.transferSize, 0);
  const totalBytes = resourceBytes + (!modelEntry ? (window.__portfolioModelBytes || 0) : 0);
  const elapsedMs = performance.now() - window.__portfolioLoadStartedAt;
  const largest = entries.slice(0, 8).map((entry) =>
    `${new URL(entry.name).pathname.split('/').pop() || entry.name}: ${(entry.transferSize / 1024).toFixed(1)} KiB`,
  );
  if (!modelEntry && window.__portfolioModelBytes) {
    largest.push(`computer_desk-opt.glb: ${(window.__portfolioModelBytes / 1024).toFixed(1)} KiB (download size)`);
  }
  console.log(
    `[load] ${(totalBytes / 1024).toFixed(1)} KiB observed transfer · ${(elapsedMs / 1000).toFixed(2)} s` +
    (unavailableSizes ? ` · ${unavailableSizes} request size(s) hidden by cache or cross-origin timing policy` : '') +
    (entries.length ? `\n[load] largest requests: ${largest.join(' · ')}` : '\n[load] request transfer sizes unavailable'),
  );
}

export function mountPortfolio(elements) {
  let disposed = false;
  const cleanups = [];
  const timers = new Set();
  const intervals = new Set();
  const frames = new Set();
  const addCleanup = (cleanup) => {
    if (disposed) cleanup();
    else cleanups.push(cleanup);
  };
  const lifecycle = {
    addCleanup,
    addEventListener(target, type, listener, options) {
      target.addEventListener(type, listener, options);
      addCleanup(() => target.removeEventListener(type, listener, options));
    },
    isDisposed: () => disposed,
    requestFrame(callback) {
      let id = 0;
      id = requestAnimationFrame((now) => { frames.delete(id); if (!disposed) callback(now); });
      frames.add(id);
      return id;
    },
    setTimeout(callback, delay) {
      const id = window.setTimeout(() => { timers.delete(id); if (!disposed) callback(); }, delay);
      timers.add(id);
      return id;
    },
    setInterval(callback, delay) {
      const id = window.setInterval(() => { if (!disposed) callback(); }, delay);
      intervals.add(id);
      return id;
    },
  };
  const ready = boot(elements, lifecycle).catch((error) => {
    if (disposed) return;
    console.error('Startup failed:', error);
    if (window.__showPortfolioLoadError) window.__showPortfolioLoadError('Startup failed. Check your connection and try again.');
    else showError('Startup failed. Check your connection and try again.', elements);
  });
  return {
    ready,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const id of frames) cancelAnimationFrame(id);
      for (const id of timers) window.clearTimeout(id);
      for (const id of intervals) window.clearInterval(id);
      for (const cleanup of cleanups.reverse()) {
        try { cleanup(); } catch (error) { console.warn('Scene cleanup failed:', error); }
      }
      document.body.classList.remove('walk-active', 'no-webgl');
    },
  };
}
