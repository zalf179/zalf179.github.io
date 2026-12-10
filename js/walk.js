import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { CONFIG } from './config.js';

const EYE_HEIGHT = 1.6;
const PLAYER_RADIUS = 0.28;
const SPEED = 1.9;
const SPRINT_SPEED = 2.7;
const RETURN_MS = 700;

export function createWalk({ camera, canvas, orbitControls, model, ground, deskBounds, monitor, screenHole, button, crosshair, helpPanel }) {
  const pointerControls = new PointerLockControls(camera, document.body);
  const groundRay = new THREE.Raycaster();
  const centerRay = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const step = new THREE.Vector3();
  const keys = new Set();
  const lookTarget = new THREE.Vector3();
  const deskCenter = deskBounds.getCenter(new THREE.Vector3());
  const obstacles = [];
  const mode = { active: false, suspended: false, returning: null, saved: null, onMonitor: null, distance: 0, time: 0 };

  for (const name of ['Desk_Desk_0', 'Chair_Chair_0']) {
    const object = model.getObjectByName(name);
    if (!object) continue;
    object.updateWorldMatrix(true, false);
    obstacles.push(new THREE.Box3().setFromObject(object));
  }

  function groundHeight(x, z) {
    if (!ground) return CONFIG.field.groundY;
    groundRay.set(new THREE.Vector3(x, deskCenter.y + 12, z), down);
    groundRay.far = 30;
    const hit = groundRay.intersectObject(ground, false)[0];
    return hit ? hit.point.y : CONFIG.field.groundY;
  }

  function collides(x, z, floorY) {
    const headY = floorY + EYE_HEIGHT;
    return obstacles.some((box) => {
      if (box.max.y < floorY || box.min.y > headY) return false;
      const dx = Math.max(box.min.x - x, 0, x - box.max.x);
      const dz = Math.max(box.min.z - z, 0, z - box.max.z);
      return dx * dx + dz * dz < PLAYER_RADIUS * PLAYER_RADIUS;
    });
  }

  function setModeVisible(visible) {
    if (crosshair) crosshair.hidden = !visible;
    if (button) button.hidden = visible;
    if (helpPanel) {
      helpPanel.hidden = !visible;
      document.body.classList.toggle('walk-active', visible);
    }
  }

  function clearKeys() { keys.clear(); }

  function enter() {
    if (mode.active || mode.returning || !ground) return;
    mode.active = true;
    mode.suspended = false;
    mode.saved = {
      position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov,
      target: orbitControls.controls.target.clone(),
    };
    orbitControls.setEnabled(false);
    const spawnZ = deskBounds.max.z + 2.6;
    const spawnX = THREE.MathUtils.clamp(deskCenter.x, deskCenter.x - 6, deskCenter.x + 6);
    const floorY = groundHeight(spawnX, spawnZ);
    camera.position.set(spawnX, floorY + EYE_HEIGHT, spawnZ);
    lookTarget.set(deskCenter.x, floorY + EYE_HEIGHT - 0.4, deskCenter.z);
    camera.lookAt(lookTarget);
    camera.fov = CONFIG.camera.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    mode.distance = 0;
    mode.time = 0;
    clearKeys();
    setModeVisible(true);
    pointerControls.lock();
  }

  function finishReturn() {
    mode.returning = null;
    const saved = mode.saved;
    mode.saved = null;
    if (saved) {
      camera.position.copy(saved.position);
      camera.quaternion.copy(saved.quaternion);
      camera.fov = saved.fov;
      camera.updateProjectionMatrix();
      const damping = orbitControls.controls.enableDamping;
      orbitControls.controls.enableDamping = false;
      orbitControls.controls.target.copy(saved.target);
      orbitControls.controls.update();
      orbitControls.controls.enableDamping = damping;
    }
    orbitControls.setEnabled(true);
    if (button) button.hidden = false;
  }

  function exit() {
    if (!mode.active || mode.suspended) return;
    mode.active = false;
    mode.suspended = false;
    clearKeys();
    setModeVisible(false);
    if (pointerControls.isLocked) pointerControls.unlock();
    orbitControls.setEnabled(false);
    mode.returning = {
      started: performance.now(),
      fromPosition: camera.position.clone(),
      fromQuaternion: camera.quaternion.clone(),
      fromFov: camera.fov,
    };
  }

  function suspendForScreen() {
    if (!mode.active || mode.suspended) return null;
    mode.suspended = true;
    clearKeys();
    if (crosshair) crosshair.hidden = true;
    if (helpPanel) {
      helpPanel.hidden = true;
      document.body.classList.remove('walk-active');
    }
    if (pointerControls.isLocked) pointerControls.unlock();
    const target = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(4).add(camera.position);
    return { position: camera.position.clone(), quaternion: camera.quaternion.clone(), target, fov: camera.fov };
  }

  function resume() {
    if (!mode.active || !mode.suspended) return;
    mode.suspended = false;
    clearKeys();
    setModeVisible(true);
    pointerControls.lock();
  }

  function handlePointerLockChange() {
    if (!mode.active || mode.suspended || pointerControls.isLocked) return;
    clearKeys();
    // Browsers release pointer lock when the tab loses focus. Preserve Walk
    // state in that case; clicking the canvas after returning relocks it.
    if (document.hidden || !document.hasFocus()) return;
    exit();
  }

  function tryRelock(event) {
    if (!mode.active || mode.suspended || pointerControls.isLocked) return;
    event.preventDefault();
    pointerControls.lock();
  }

  function clickMonitor(event) {
    if (!mode.active || mode.suspended || event.button !== 0) return;
    if (!pointerControls.isLocked) { tryRelock(event); return; }
    camera.updateMatrixWorld(true);
    centerRay.setFromCamera(new THREE.Vector2(0, 0), camera);
    centerRay.far = 3.2;
    const targets = [screenHole, monitor].filter(Boolean);
    const hit = centerRay.intersectObjects(targets, false)[0];
    if (hit && hit.distance <= 3.2 && mode.onMonitor) mode.onMonitor();
  }

  function keyDown(event) {
    if (!mode.active || mode.suspended) return;
    if (event.code === 'Escape') {
      event.preventDefault();
      exit();
      return;
    }
    if (!pointerControls.isLocked) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
      keys.add(event.code);
      event.preventDefault();
    }
  }
  function keyUp(event) { keys.delete(event.code); }
  function releaseKeys() { clearKeys(); }

  document.addEventListener('pointerlockchange', handlePointerLockChange);
  document.addEventListener('keydown', keyDown);
  document.addEventListener('keyup', keyUp);
  window.addEventListener('blur', releaseKeys);
  const onVisibilityChange = () => { if (document.hidden) releaseKeys(); };
  document.addEventListener('visibilitychange', onVisibilityChange);
  document.addEventListener('mousedown', clickMonitor);
  button?.addEventListener('click', enter);
  canvas.addEventListener('click', tryRelock);

  function update(now, deltaSeconds) {
    if (mode.returning) {
      const t = Math.min(1, (now - mode.returning.started) / RETURN_MS);
      const eased = t * t * (3 - 2 * t);
      camera.position.lerpVectors(mode.returning.fromPosition, mode.saved.position, eased);
      camera.quaternion.copy(mode.returning.fromQuaternion).slerp(mode.saved.quaternion, eased);
      camera.fov = THREE.MathUtils.lerp(mode.returning.fromFov, mode.saved.fov, eased);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      if (t >= 1) finishReturn();
      return true;
    }
    if (!mode.active || mode.suspended || !pointerControls.isLocked) return false;

    const dt = Math.min(Math.max(deltaSeconds || 0, 0), 0.05);
    let forwardInput = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    let sideInput = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    const moving = forwardInput !== 0 || sideInput !== 0;
    if (moving) {
      const length = Math.hypot(forwardInput, sideInput);
      forwardInput /= length;
      sideInput /= length;
      camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      right.y = 0;
      right.normalize();
      const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? SPRINT_SPEED : SPEED;
      step.copy(forward).multiplyScalar(forwardInput * speed * dt)
        .addScaledVector(right, sideInput * speed * dt);
      const maxRadius = 8;
      const nextX = camera.position.x + step.x;
      const nextZ = camera.position.z + step.z;
      const candidateX = new THREE.Vector2(nextX - deskCenter.x, camera.position.z - deskCenter.z);
      if (candidateX.length() <= maxRadius) {
        const y = groundHeight(nextX, camera.position.z);
        if (!collides(nextX, camera.position.z, y)) camera.position.x = nextX;
      }
      const candidateZ = new THREE.Vector2(camera.position.x - deskCenter.x, nextZ - deskCenter.z);
      if (candidateZ.length() <= maxRadius) {
        const y = groundHeight(camera.position.x, nextZ);
        if (!collides(camera.position.x, nextZ, y)) camera.position.z = nextZ;
      }
      mode.distance += speed * dt;
      mode.time += dt;
      const floorY = groundHeight(camera.position.x, camera.position.z);
      camera.position.y = floorY + EYE_HEIGHT + Math.sin(mode.time * 7) * 0.008;
    } else {
      camera.position.y = groundHeight(camera.position.x, camera.position.z) + EYE_HEIGHT;
    }
    camera.updateMatrixWorld(true);
    return moving;
  }

  return {
    enter, exit, suspendForScreen, resume, update,
    setOnMonitor(fn) { mode.onMonitor = fn; },
    get active() { return mode.active; },
    get suspended() { return mode.suspended; },
    get transitioning() { return !!mode.returning; },
    dispose() {
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
      document.removeEventListener('keydown', keyDown);
      document.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', releaseKeys);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('mousedown', clickMonitor);
      canvas.removeEventListener('click', tryRelock);
      button?.removeEventListener('click', enter);
      if (pointerControls.isLocked) pointerControls.unlock();
      clearKeys();
      setModeVisible(false);
      pointerControls.dispose();
    },
  };
}
