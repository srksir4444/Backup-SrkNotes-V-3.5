import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const SPIN_RAD_PER_SEC = (Math.PI * 2) / 6; // 360 degrees in 6 seconds

export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + chunkSize)
    );
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function addStudioLights(scene) {
  const ambient = new THREE.AmbientLight(0xffffff, 0.32);
  scene.add(ambient);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 0.55);
  hemi.position.set(0, 6, 0);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
  keyLight.position.set(4, 6, 5);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
  rimLight.position.set(-5, -3, -4);
  scene.add(rimLight);
}

function applySharedMaterial(root, material) {
  root.traverse((child) => {
    if (child.isMesh) {
      if (child.geometry && !child.geometry.attributes.normal) {
        child.geometry.computeVertexNormals();
      }
      const oldMats = Array.isArray(child.material)
        ? child.material
        : child.material
        ? [child.material]
        : [];
      for (const m of oldMats) {
        if (m && m !== material) {
          for (const key of Object.keys(m)) {
            const val = m[key];
            if (val && typeof val === 'object' && val.isTexture) {
              val.dispose();
            }
          }
          m.dispose?.();
        }
      }
      child.material = material;
    }
  });
}

function normalizeAndWrap(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const normGroup = new THREE.Group();
  normGroup.add(root);

  if (!box.isEmpty()) {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const scale = 2.0 / maxDim;
    normGroup.scale.setScalar(scale);
    normGroup.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
  }

  const pivot = new THREE.Group();
  pivot.add(normGroup);
  return pivot;
}

function createSceneWithObj(objText, colorHex, wireframe = false) {
  const scene = new THREE.Scene();
  addStudioLights(scene);

  const loader = new OBJLoader();
  const root = loader.parse(objText);

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex || '#ffc034'),
    roughness: 0.42,
    metalness: 0.12,
    wireframe: Boolean(wireframe),
    side: THREE.DoubleSide,
  });

  applySharedMaterial(root, material);
  const pivot = normalizeAndWrap(root);
  scene.add(pivot);

  return {
    scene,
    pivot,
    root,
    material,
    mixer: null,
    hasAnimations: false,
    duration: 0,
  };
}

function setMixerToTime(mixer, time, duration) {
  if (!mixer || duration <= 0) return;
  const clamped =
    time >= duration
      ? Math.max(0, duration - 0.001)
      : Math.max(0, time);
  mixer.setTime(clamped);
}

function createSceneWithGlb(glbBuffer, colorHex, wireframe = false, initialTime = 0) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.parse(
      glbBuffer,
      '',
      (gltf) => {
        const scene = new THREE.Scene();
        addStudioLights(scene);

        const root = gltf.scene || (gltf.scenes && gltf.scenes[0]) || new THREE.Group();
        const material = new THREE.MeshStandardMaterial({
          color: new THREE.Color(colorHex || '#ffc034'),
          roughness: 0.42,
          metalness: 0.12,
          wireframe: Boolean(wireframe),
          side: THREE.DoubleSide,
        });

        applySharedMaterial(root, material);

        const animations = Array.isArray(gltf.animations) ? gltf.animations : [];
        const duration = animations.reduce(
          (maxD, clip) => Math.max(maxD, clip.duration || 0),
          0
        );
        const hasAnimations = animations.length > 0 && duration > 0.0001;

        let mixer = null;
        if (hasAnimations) {
          mixer = new THREE.AnimationMixer(root);
          for (const clip of animations) {
            const action = mixer.clipAction(clip);
            action.setLoop(THREE.LoopRepeat, Infinity);
            action.play();
          }
          mixer.setTime(0);
        }

        const pivot = normalizeAndWrap(root);
        scene.add(pivot);

        if (hasAnimations && initialTime > 0) {
          setMixerToTime(mixer, initialTime, duration);
        }

        resolve({
          scene,
          pivot,
          root,
          material,
          mixer,
          hasAnimations,
          duration,
        });
      },
      (err) => reject(err || new Error('Failed to parse GLB'))
    );
  });
}

function disposeSceneResources(root, material, mixer = null) {
  if (mixer) {
    try {
      mixer.stopAllAction();
      if (root) mixer.uncacheRoot(root);
    } catch {}
  }
  if (root) {
    root.traverse((child) => {
      if (child.isMesh && child.geometry) {
        child.geometry.dispose();
      }
    });
  }
  if (material) material.dispose();
}

function positionCamera(camera, orbit) {
  const theta = orbit?.theta ?? 0.65;
  const phi = Math.max(0.08, Math.min(Math.PI - 0.08, orbit?.phi ?? 1.15));
  const dist = Math.max(1.3, Math.min(9, orbit?.distance ?? 3.4));
  camera.position.set(
    dist * Math.sin(phi) * Math.sin(theta),
    dist * Math.cos(phi),
    dist * Math.sin(phi) * Math.cos(theta)
  );
  camera.lookAt(0, 0, 0);
}

let _snapshotRenderer = null;
function getSnapshotRenderer(width, height) {
  if (!_snapshotRenderer) {
    _snapshotRenderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    _snapshotRenderer.setPixelRatio(1);
    _snapshotRenderer.setClearColor(0x000000, 0);
  }
  _snapshotRenderer.setSize(width, height, false);
  return _snapshotRenderer;
}

export function renderObjToSnapshot(
  objText,
  colorHex = '#ffc034',
  orbitState = { theta: 0.65, phi: 1.15, distance: 3.4, wireframe: false },
  width = 512,
  height = 512
) {
  const renderer = getSnapshotRenderer(width, height);
  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
  positionCamera(camera, orbitState);

  const { scene, root, material } = createSceneWithObj(
    objText,
    colorHex,
    orbitState?.wireframe
  );
  renderer.clear();
  renderer.render(scene, camera);
  const dataUrl = renderer.domElement.toDataURL('image/png');

  disposeSceneResources(root, material);
  return dataUrl;
}

export async function renderModelToSnapshot(
  modelSource,
  colorHex = '#ffc034',
  orbitState = { theta: 0.65, phi: 1.15, distance: 3.4, wireframe: false },
  animTime = 0,
  width = 512,
  height = 512
) {
  const isGlb =
    modelSource?.format === 'glb' ||
    Boolean(modelSource?.glbBase64 || modelSource?.glbBuffer);

  let built;
  if (isGlb) {
    const buffer =
      modelSource.glbBuffer ||
      base64ToArrayBuffer(modelSource.glbBase64 || '');
    built = await createSceneWithGlb(
      buffer,
      colorHex,
      orbitState?.wireframe,
      animTime
    );
  } else {
    built = createSceneWithObj(
      modelSource?.objText || '',
      colorHex,
      orbitState?.wireframe
    );
  }

  const renderer = getSnapshotRenderer(width, height);
  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
  positionCamera(camera, orbitState);
  renderer.clear();
  renderer.render(built.scene, camera);
  const dataUrl = renderer.domElement.toDataURL('image/png');

  disposeSceneResources(built.root, built.material, built.mixer);
  return {
    dataUrl,
    hasAnimations: built.hasAnimations,
    duration: built.duration,
  };
}

const _bgPlayers = new Map();

function getModelSourceKey(item) {
  const raw = item.format === 'glb' ? item.glbBase64 || '' : item.objText || '';
  return `${item.format || 'obj'}:${raw.length}:${raw.slice(0, 24)}`;
}

export function disposeBackgroundModel(id) {
  const entry = _bgPlayers.get(id);
  if (!entry) return;
  entry.disposed = true;
  if (entry.built) {
    disposeSceneResources(
      entry.built.root,
      entry.built.material,
      entry.built.mixer
    );
    entry.built = null;
  }
  _bgPlayers.delete(id);
}

export function pruneBackgroundModels(keepIdsSet) {
  for (const id of Array.from(_bgPlayers.keys())) {
    if (!keepIdsSet || !keepIdsSet.has(id)) {
      disposeBackgroundModel(id);
    }
  }
}

export function syncBackgroundModelState(id, orbitState, animState) {
  const entry = _bgPlayers.get(id);
  if (!entry) return;
  if (orbitState) {
    entry.orbit = {
      theta: orbitState.theta ?? entry.orbit.theta,
      phi: orbitState.phi ?? entry.orbit.phi,
      distance: orbitState.distance ?? entry.orbit.distance,
      wireframe: Boolean(orbitState.wireframe),
    };
  }
  if (animState && typeof animState.time === 'number') {
    entry.animTime = animState.time;
    if (entry.built?.mixer && entry.built.duration > 0) {
      setMixerToTime(entry.built.mixer, entry.animTime, entry.built.duration);
    }
  }
  entry.lastAdvanceNow = 0;
}

export function getBackgroundModelLiveState(item) {
  if (!item) return null;
  const entry = _bgPlayers.get(item.id);
  if (!entry) {
    return {
      orbitState: item.orbitState ? { ...item.orbitState } : undefined,
      animState: item.animState ? { ...item.animState } : undefined,
    };
  }
  return {
    orbitState: {
      ...(item.orbitState || {}),
      theta: entry.orbit.theta,
      phi: entry.orbit.phi,
      distance: entry.orbit.distance,
      wireframe: entry.orbit.wireframe,
    },
    animState: item.animState
      ? { ...item.animState, time: entry.animTime }
      : undefined,
  };
}

export function captureBackgroundModelState(item, colorHex) {
  if (!item) return null;
  const entry = _bgPlayers.get(item.id);
  if (!entry || entry.status !== 'ready' || !entry.built) return null;

  const built = entry.built;
  const hex = colorHex || '#ffc034';
  if (entry.lastColorHex !== hex) {
    built.material.color.set(hex);
    entry.lastColorHex = hex;
  }
  const wf = Boolean(item.orbitState?.wireframe ?? entry.orbit.wireframe);
  if (entry.lastWireframe !== wf) {
    built.material.wireframe = wf;
    entry.lastWireframe = wf;
  }
  if (built.mixer && built.duration > 0) {
    setMixerToTime(built.mixer, entry.animTime, built.duration);
  }

  const renderer = getSnapshotRenderer(512, 512);
  entry.camera.aspect = 1;
  entry.camera.updateProjectionMatrix();
  positionCamera(entry.camera, entry.orbit);
  renderer.clear();
  renderer.render(built.scene, entry.camera);
  const src = renderer.domElement.toDataURL('image/png');

  return {
    src,
    orbitState: {
      ...(item.orbitState || {}),
      theta: entry.orbit.theta,
      phi: entry.orbit.phi,
      distance: entry.orbit.distance,
      wireframe: wf,
    },
    animState: item.animState
      ? { ...item.animState, time: entry.animTime }
      : undefined,
  };
}

export function renderBackgroundModelFrame(
  item,
  colorHex,
  now,
  pixelSize = 384,
  onReady = null
) {
  if (!item || item.type !== 'model3d') return null;

  const isSpinning = Boolean(item.orbitState?.spinning);
  const isAnimPlaying = Boolean(
    item.animState?.hasAnimations && item.animState?.playing
  );
  if (!isSpinning && !isAnimPlaying) return null;

  const srcKey = getModelSourceKey(item);
  let entry = _bgPlayers.get(item.id);

  if (entry && entry.sourceKey !== srcKey) {
    disposeBackgroundModel(item.id);
    entry = null;
  }

  if (!entry) {
    entry = {
      id: item.id,
      sourceKey: srcKey,
      status: 'loading',
      disposed: false,
      built: null,
      camera: new THREE.PerspectiveCamera(40, 1, 0.1, 100),
      orbit: {
        theta: item.orbitState?.theta ?? 0.65,
        phi: item.orbitState?.phi ?? 1.15,
        distance: item.orbitState?.distance ?? 3.4,
        wireframe: Boolean(item.orbitState?.wireframe),
      },
      animTime: item.animState?.time || 0,
      lastColorHex: colorHex || '#ffc034',
      lastWireframe: Boolean(item.orbitState?.wireframe),
      lastAdvanceNow: now,
    };
    _bgPlayers.set(item.id, entry);

    if (item.format === 'glb' && item.glbBase64) {
      try {
        const buffer = base64ToArrayBuffer(item.glbBase64);
        createSceneWithGlb(
          buffer,
          entry.lastColorHex,
          entry.lastWireframe,
          entry.animTime
        )
          .then((built) => {
            if (entry.disposed) {
              disposeSceneResources(built.root, built.material, built.mixer);
              return;
            }
            entry.built = built;
            entry.status = 'ready';
            entry.lastAdvanceNow = performance.now();
            onReady?.();
          })
          .catch(() => {
            if (!entry.disposed) entry.status = 'error';
          });
      } catch {
        entry.status = 'error';
      }
      return null;
    } else {
      try {
        entry.built = createSceneWithObj(
          item.objText || '',
          entry.lastColorHex,
          entry.lastWireframe
        );
        entry.status = 'ready';
      } catch {
        entry.status = 'error';
        return null;
      }
    }
  }

  if (entry.status !== 'ready' || !entry.built) return null;

  const built = entry.built;

  let dt = 0;
  if (entry.lastAdvanceNow > 0) {
    const gap = now - entry.lastAdvanceNow;
    if (gap > 0 && gap <= 250) {
      dt = Math.min(0.06, gap / 1000);
    }
  }
  entry.lastAdvanceNow = now;

  entry.orbit.phi = item.orbitState?.phi ?? entry.orbit.phi;
  entry.orbit.distance = item.orbitState?.distance ?? entry.orbit.distance;
  entry.orbit.wireframe = Boolean(item.orbitState?.wireframe);

  if (isSpinning && dt > 0) {
    entry.orbit.theta += SPIN_RAD_PER_SEC * dt;
  }

  if (isAnimPlaying && built.mixer && built.duration > 0 && dt > 0) {
    entry.animTime = (entry.animTime + dt) % built.duration;
    setMixerToTime(built.mixer, entry.animTime, built.duration);
  }

  const hex = colorHex || '#ffc034';
  if (entry.lastColorHex !== hex) {
    built.material.color.set(hex);
    entry.lastColorHex = hex;
  }
  if (entry.lastWireframe !== entry.orbit.wireframe) {
    built.material.wireframe = entry.orbit.wireframe;
    entry.lastWireframe = entry.orbit.wireframe;
  }

  const clampedRes = Math.max(128, Math.min(512, Math.round(pixelSize)));
  const aspect = Math.max(0.25, Math.min(4, (item.w || 1) / (item.h || 1)));
  const rw = aspect >= 1 ? clampedRes : Math.max(96, Math.round(clampedRes * aspect));
  const rh = aspect >= 1 ? Math.max(96, Math.round(clampedRes / aspect)) : clampedRes;

  const renderer = getSnapshotRenderer(rw, rh);
  if (Math.abs(entry.camera.aspect - rw / rh) > 0.001) {
    entry.camera.aspect = rw / rh;
    entry.camera.updateProjectionMatrix();
  }
  positionCamera(entry.camera, entry.orbit);
  renderer.clear();
  renderer.render(built.scene, entry.camera);
  return renderer.domElement;
}

export default function Model3DViewer({
  item,
  screenRect,
  colorHex,
  isDark,
  autoSpin = false,
  initialAutoPlayAnim = false,
  commitRef = null,
  onToggleSpin,
  onCommit,
}) {
  const mountRef = useRef(null);
  const orbitRef = useRef({
    theta: item.orbitState?.theta ?? 0.65,
    phi: item.orbitState?.phi ?? 1.15,
    distance: item.orbitState?.distance ?? 3.4,
    wireframe: Boolean(item.orbitState?.wireframe),
  });
  const [wireframe, setWireframe] = useState(Boolean(item.orbitState?.wireframe));
  const [isLoading, setIsLoading] = useState(item.format === 'glb');

  const [hasAnim, setHasAnim] = useState(Boolean(item.animState?.hasAnimations));
  const [animDuration, setAnimDuration] = useState(item.animState?.duration || 0);
  const [animPlaying, setAnimPlaying] = useState(Boolean(initialAutoPlayAnim));
  const [animUiTime, setAnimUiTime] = useState(item.animState?.time || 0);

  const animPlayingRef = useRef(Boolean(initialAutoPlayAnim));
  const animTimeRef = useRef(item.animState?.time || 0);
  const animDurationRef = useRef(item.animState?.duration || 0);
  const hasAnimRef = useRef(Boolean(item.animState?.hasAnimations));
  const scrubbingRef = useRef(false);

  const autoSpinRef = useRef(autoSpin);
  const colorHexRef = useRef(colorHex);
  const pointersRef = useRef(new Map());
  const pinchDistRef = useRef(null);
  const lastPtrRef = useRef({ x: 0, y: 0 });
  const engineRef = useRef(null);
  const finishCommitRef = useRef(null);

  useEffect(() => {
    autoSpinRef.current = autoSpin;
  }, [autoSpin]);

  useEffect(() => {
    animPlayingRef.current = animPlaying;
  }, [animPlaying]);

  useEffect(() => {
    colorHexRef.current = colorHex;
  }, [colorHex]);

  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;
    const w = Math.max(80, Math.round(screenRect.w));
    const h = Math.max(80, Math.round(screenRect.h));

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
      });
    } catch {
      return;
    }

    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 100);
    let cancelled = false;
    let rafId = null;
    let builtScene = null;

    const startEngine = (built) => {
      if (cancelled) {
        disposeSceneResources(built.root, built.material, built.mixer);
        return;
      }
      builtScene = built;
      setIsLoading(false);

      hasAnimRef.current = built.hasAnimations;
      animDurationRef.current = built.duration;
      setHasAnim(built.hasAnimations);
      setAnimDuration(built.duration);

      if (built.hasAnimations) {
        const clampedStart =
          built.duration > 0
            ? Math.max(0, Math.min(built.duration, animTimeRef.current))
            : 0;
        animTimeRef.current = clampedStart;
        setAnimUiTime(clampedStart);
        setMixerToTime(built.mixer, clampedStart, built.duration);
      } else {
        animPlayingRef.current = false;
        setAnimPlaying(false);
      }

      const renderNow = () => {
        positionCamera(camera, orbitRef.current);
        renderer.render(built.scene, camera);
      };
      renderNow();

      engineRef.current = {
        renderer,
        camera,
        scene: built.scene,
        root: built.root,
        material: built.material,
        mixer: built.mixer,
        hasAnimations: built.hasAnimations,
        duration: built.duration,
        renderNow,
      };

      let lastTime = performance.now();
      let lastUiSync = lastTime;

      const loop = (now) => {
        rafId = requestAnimationFrame(loop);
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;

        let dirty = false;

        if (autoSpinRef.current && pointersRef.current.size === 0) {
          orbitRef.current.theta += SPIN_RAD_PER_SEC * dt;
          dirty = true;
        }

        if (
          animPlayingRef.current &&
          built.mixer &&
          built.duration > 0 &&
          !scrubbingRef.current
        ) {
          animTimeRef.current = (animTimeRef.current + dt) % built.duration;
          setMixerToTime(built.mixer, animTimeRef.current, built.duration);
          dirty = true;

          if (now - lastUiSync >= 40) {
            lastUiSync = now;
            setAnimUiTime(animTimeRef.current);
          }
        }

        if (dirty) {
          renderNow();
        }
      };
      rafId = requestAnimationFrame(loop);
    };

    if (item.format === 'glb' && item.glbBase64) {
      setIsLoading(true);
      try {
        const buffer = base64ToArrayBuffer(item.glbBase64);
        createSceneWithGlb(
          buffer,
          colorHexRef.current,
          orbitRef.current.wireframe,
          animTimeRef.current
        )
          .then(startEngine)
          .catch(() => {
            if (!cancelled) setIsLoading(false);
          });
      } catch {
        setIsLoading(false);
      }
    } else {
      setIsLoading(false);
      try {
        const built = createSceneWithObj(
          item.objText || '',
          colorHexRef.current,
          orbitRef.current.wireframe
        );
        startEngine(built);
      } catch {}
    }

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      engineRef.current = null;
      if (builtScene) {
        disposeSceneResources(
          builtScene.root,
          builtScene.material,
          builtScene.mixer
        );
      }
      renderer.dispose();
      try {
        renderer.forceContextLoss();
      } catch {}
      host.innerHTML = '';
    };
  }, [item.id, item.format, item.objText, item.glbBase64, screenRect.w, screenRect.h]);

  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.material.color.set(colorHex || '#ffc034');
    eng.renderNow();
  }, [colorHex]);

  useEffect(() => {
    orbitRef.current.wireframe = wireframe;
    const eng = engineRef.current;
    if (!eng) return;
    eng.material.wireframe = wireframe;
    eng.renderNow();
  }, [wireframe]);

  const handleScrubChange = (nextTime) => {
    const dur = animDurationRef.current;
    const clamped = Math.max(0, Math.min(dur, nextTime));
    animTimeRef.current = clamped;
    setAnimUiTime(clamped);
    const eng = engineRef.current;
    if (eng?.mixer && dur > 0) {
      setMixerToTime(eng.mixer, clamped, dur);
      eng.renderNow();
    }
  };

  const finishAndCommit = () => {
    const eng = engineRef.current;
    let snap = item.src;
    if (eng) {
      eng.renderNow();
      snap = eng.renderer.domElement.toDataURL('image/png');
    }
    const nextOrbitState = {
      ...orbitRef.current,
      spinning: Boolean(autoSpinRef.current),
    };
    const nextAnimState = hasAnimRef.current
      ? {
          hasAnimations: true,
          duration: animDurationRef.current,
          time: animTimeRef.current,
          playing: Boolean(animPlayingRef.current),
        }
      : item.animState;

    if (nextOrbitState.spinning || nextAnimState?.playing) {
      syncBackgroundModelState(item.id, nextOrbitState, nextAnimState);
    } else {
      disposeBackgroundModel(item.id);
    }

    onCommit(item.id, snap, nextOrbitState, nextAnimState);
  };
  finishCommitRef.current = finishAndCommit;

  useEffect(() => {
    if (commitRef) commitRef.current = () => finishCommitRef.current?.();
    return () => {
      if (commitRef) commitRef.current = null;
    };
  }, [commitRef]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finishCommitRef.current?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const onPointerDown = (e) => {
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 1) {
      lastPtrRef.current = { x: e.clientX, y: e.clientY };
      pinchDistRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.max(
        10,
        Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      );
    }
  };

  const onPointerMove = (e) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    e.stopPropagation();
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(
        10,
        Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      );
      if (pinchDistRef.current) {
        const ratio = pinchDistRef.current / dist;
        orbitRef.current.distance = Math.max(
          1.3,
          Math.min(9, orbitRef.current.distance * ratio)
        );
        engineRef.current?.renderNow();
      }
      pinchDistRef.current = dist;
      return;
    }

    if (pointersRef.current.size === 1) {
      const dx = (e.clientX - lastPtrRef.current.x) * (item.flipX ? -1 : 1);
      const dy = (e.clientY - lastPtrRef.current.y) * (item.flipY ? -1 : 1);
      lastPtrRef.current = { x: e.clientX, y: e.clientY };
      orbitRef.current.theta -= dx * 0.012;
      orbitRef.current.phi = Math.max(
        0.08,
        Math.min(Math.PI - 0.08, orbitRef.current.phi - dy * 0.012)
      );
      engineRef.current?.renderNow();
    }
  };

  const onPointerUp = (e) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    e.stopPropagation();
    pointersRef.current.delete(e.pointerId);
    pinchDistRef.current = null;
    if (pointersRef.current.size === 1) {
      const [remaining] = Array.from(pointersRef.current.values());
      lastPtrRef.current = { x: remaining.x, y: remaining.y };
    }
  };

  const onWheel = (e) => {
    e.stopPropagation();
    orbitRef.current.distance = Math.max(
      1.3,
      Math.min(9, orbitRef.current.distance * (e.deltaY > 0 ? 1.08 : 0.92))
    );
    engineRef.current?.renderNow();
  };

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const boxW = Math.max(80, screenRect.w);
  const boxH = Math.max(80, screenRect.h);
  const ctrlLeft = Math.max(10, Math.min(vw - 124, screenRect.x + boxW + 12));
  const ctrlTop = Math.max(56, Math.min(vh - (hasAnim ? 175 : 135), screenRect.y));

  const scrubW = Math.max(170, Math.min(boxW, vw - 24));
  const scrubLeft = Math.max(
    12,
    Math.min(vw - scrubW - 12, screenRect.x + (boxW - scrubW) * 0.5)
  );
  const scrubTop = Math.max(56, Math.min(vh - 46, screenRect.y + boxH + 10));

  const btnCls = `px-2 py-1.5 rounded-lg text-[11px] font-semibold border backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
    isDark
      ? 'bg-[#1c1c1e]/92 border-white/15 text-white hover:bg-white/15'
      : 'bg-white/95 border-slate-900/15 text-slate-800 hover:bg-slate-100'
  }`;

  return (
    <>
      <div
        className="fixed inset-0 z-20"
        onPointerDown={(e) => {
          e.stopPropagation();
          finishAndCommit();
        }}
      />

      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        style={{
          left: `${screenRect.x}px`,
          top: `${screenRect.y}px`,
          width: `${boxW}px`,
          height: `${boxH}px`,
          transform: item.rotation ? `rotate(${item.rotation}rad)` : undefined,
        }}
        className="fixed z-[25] rounded-lg border-2 border-sky-400/80 cursor-grab active:cursor-grabbing touch-none"
      >
        <div
          ref={mountRef}
          className="w-full h-full pointer-events-none"
          style={{
            transform:
              item.flipX || item.flipY
                ? `scale(${item.flipX ? -1 : 1}, ${item.flipY ? -1 : 1})`
                : undefined,
          }}
        />
        {isLoading && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                isDark
                  ? 'bg-neutral-900/85 text-white/90'
                  : 'bg-white/90 text-slate-800'
              }`}
            >
              Loading 3D...
            </span>
          </div>
        )}
      </div>

      <div
        onPointerDown={(e) => e.stopPropagation()}
        style={{
          left: `${ctrlLeft}px`,
          top: `${ctrlTop}px`,
        }}
        className="fixed z-[25] flex flex-col gap-1.5"
      >
        {hasAnim && (
          <button
            type="button"
            onClick={() => setAnimPlaying((p) => !p)}
            className={`${btnCls} ${
              animPlaying ? 'border-emerald-400 text-emerald-400' : ''
            }`}
            title="Play / Pause Keyframe Animation"
          >
            <span>{animPlaying ? '⏸ Pause Anim' : '▶ Play Anim'}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => onToggleSpin?.()}
          className={`${btnCls} ${
            autoSpin ? 'border-amber-400 text-amber-400' : ''
          }`}
          title="Play / Stop 360° Spin (6s)"
        >
          <span>{autoSpin ? '⏹ Stop Spin' : '▶ Spin 360°'}</span>
        </button>

        <button
          type="button"
          onClick={() => setWireframe((w) => !w)}
          className={`${btnCls} ${
            wireframe ? 'border-sky-400 text-sky-400' : ''
          }`}
          title="Toggle Wireframe"
        >
          <span>{wireframe ? 'Solid' : 'Wireframe'}</span>
        </button>

        <button
          type="button"
          onClick={finishAndCommit}
          className="px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer"
        >
          ✓ Done
        </button>
      </div>

      {hasAnim && animDuration > 0 && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            left: `${scrubLeft}px`,
            top: `${scrubTop}px`,
            width: `${scrubW}px`,
          }}
          className={`fixed z-[25] flex items-center gap-2 px-2.5 py-1.5 rounded-lg border backdrop-blur-md ${
            isDark
              ? 'bg-[#1c1c1e]/92 border-white/15 text-white'
              : 'bg-white/95 border-slate-900/15 text-slate-800'
          }`}
        >
          <input
            type="range"
            min={0}
            max={animDuration}
            step={0.01}
            value={Math.min(animDuration, Math.max(0, animUiTime))}
            onPointerDown={() => {
              scrubbingRef.current = true;
              setAnimPlaying(false);
            }}
            onPointerUp={() => {
              scrubbingRef.current = false;
            }}
            onPointerCancel={() => {
              scrubbingRef.current = false;
            }}
            onChange={(e) => handleScrubChange(parseFloat(e.target.value))}
            className="flex-1 h-1.5 accent-emerald-400 cursor-pointer"
            title="Scrub Animation Timeline"
          />
          <span className="text-[10px] font-semibold tabular-nums opacity-80 whitespace-nowrap">
            {animUiTime.toFixed(1)}s / {animDuration.toFixed(1)}s
          </span>
        </div>
      )}
    </>
  );
}
```

---

### 2. `WhiteboardApp.jsx` — **Part 1 of 2**

```jsx
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Model3DViewer, {
  arrayBufferToBase64,
  captureBackgroundModelState,
  disposeBackgroundModel,
  getBackgroundModelLiveState,
  pruneBackgroundModels,
  renderBackgroundModelFrame,
  renderModelToSnapshot,
  renderObjToSnapshot,
  syncBackgroundModelState,
} from './Model3DViewer';
import ColorWheelPopover from './ColorWheelPopover';

const PREFS_STORAGE_KEY = 'srknotes_v3_prefs';
const RECENT_FILES_KEY = 'srknotes_v3_recent_files';
const HANDLE_DB_NAME = 'srknotes_v3_handles_db';
const HANDLE_STORE_NAME = 'file_handles';
const DOCK_POSITIONS = ['top', 'bottom', 'right', 'left'];
const THEME_ORDER = ['dark-1', 'dark-2', 'light-1', 'light-2'];
const DEFAULT_ZOOM = 0.65;
const SHAPE_TOOL_IDS = ['arrow', 'rect', 'circle', 'coord-grid'];
const DEFAULT_SWATCH_COLORS = {
  yellow: '#ffc034',
  green: '#40c057',
  pink: '#ff8787',
  custom: '#e03131',
};
const isHexColor = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v);
const isModelLivePlaying = (it) =>
  it?.type === 'model3d' &&
  (Boolean(it.orbitState?.spinning) ||
    Boolean(it.animState?.hasAnimations && it.animState?.playing));

const getTauriApi = () => (typeof window !== 'undefined' && window.__TAURI__ ? window.__TAURI__ : null);
const isAndroidDevice = () => typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '');
const getFileNameFromPath = (p) => (!p ? 'Untitled' : String(p).split(/[\\/]/).pop() || 'Untitled');
const getFolderHintFromPath = (p) => { if (!p) return ''; const pts = String(p).split(/[\\/]/); return pts.length <= 1 ? '' : pts.slice(0, -1).join('\\'); };
function dataUrlToUint8Array(u) { const s = atob(u.split(',')[1]), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function getDefaultBoardFileName() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, '0')}_${MONTHS_SHORT[d.getMonth()]}_${String(d.getFullYear()).slice(-2)}.srknotes`;
}
function normalizeLaunchPath(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let fp = raw.trim().replace(/^["']|["']$/g, '');
  if (fp.startsWith('file:///')) {
    fp = decodeURIComponent(fp.slice(8));
    if (!/^[a-zA-Z]:/.test(fp) && !fp.startsWith('/')) fp = '/' + fp;
  } else if (fp.startsWith('file://')) {
    fp = decodeURIComponent(fp.slice(7));
  }
  return fp;
}

async function triggerBrowserDownloadOrShare(blob, fileName, mimeType) {
  if (isAndroidDevice() && typeof navigator !== 'undefined' && navigator.share && navigator.canShare) {
    try {
      const file = new File([blob], fileName, { type: mimeType || 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: fileName });
        return true;
      }
    } catch (err) {
      if (err?.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

function openHandleDb() {
  return new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') return rej(new Error('No IDB'));
    const r = indexedDB.open(HANDLE_DB_NAME, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(HANDLE_STORE_NAME)) r.result.createObjectStore(HANDLE_STORE_NAME); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbPutHandle(id, h) { try { const db = await openHandleDb(); await new Promise((res, rej) => { const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite'); tx.objectStore(HANDLE_STORE_NAME).put(h, id); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); } catch {} }
async function idbGetHandle(id) { try { const db = await openHandleDb(); return await new Promise((res, rej) => { const tx = db.transaction(HANDLE_STORE_NAME, 'readonly'); const r = tx.objectStore(HANDLE_STORE_NAME).get(id); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error); }); } catch { return null; } }
async function idbDeleteHandle(id) { try { const db = await openHandleDb(); await new Promise((res, rej) => { const tx = db.transaction(HANDLE_STORE_NAME, 'readwrite'); tx.objectStore(HANDLE_STORE_NAME).delete(id); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); } catch {} }

const CANVAS_THEMES = {
  'dark-1': { label: 'Dark 1', mode: 'dark', bg: '#161616', gridDot: 'rgba(255,255,255,0.16)', gridLine: 'rgba(255,255,255,0.06)', gridMajorLine: 'rgba(255,255,255,0.13)', eraserTrail: 'rgba(255,92,147,0.6)', selectionStroke: '#38BDF8', selectionFill: 'rgba(56,189,248,0.12)' },
  'dark-2': { label: 'Dark 2', mode: 'dark', bg: '#181e2a', gridDot: 'rgba(255,255,255,0.18)', gridLine: 'rgba(255,255,255,0.07)', gridMajorLine: 'rgba(255,255,255,0.14)', eraserTrail: 'rgba(255,92,147,0.6)', selectionStroke: '#38BDF8', selectionFill: 'rgba(56,189,248,0.12)' },
  'light-1': { label: 'Light 1', mode: 'light', bg: '#F1E8D0', gridDot: 'rgba(100,116,139,0.28)', gridLine: 'rgba(100,116,139,0.10)', gridMajorLine: 'rgba(100,116,139,0.20)', eraserTrail: 'rgba(219,39,119,0.55)', selectionStroke: '#0284C7', selectionFill: 'rgba(2,132,199,0.10)' },
  'light-2': { label: 'Light 2', mode: 'light', bg: '#F5F5F5', gridDot: 'rgba(100,116,139,0.26)', gridLine: 'rgba(100,116,139,0.09)', gridMajorLine: 'rgba(100,116,139,0.18)', eraserTrail: 'rgba(219,39,119,0.55)', selectionStroke: '#0284C7', selectionFill: 'rgba(2,132,199,0.10)' },
};

const ADAPTIVE_PALETTE = [
  { id: 'ink', name: 'White / Black', dark: '#f2f2f2', light: '#101011', key: '1' },
  { id: 'yellow', name: 'Yellow', dark: '#ffc034', light: '#ffc034', key: '2' },
  { id: 'green', name: 'Green', dark: '#40c057', light: '#40c057', key: '3' },
  { id: 'pink', name: 'Coral Pink', dark: '#ff8787', light: '#ff8787', key: '4' },
];
const WHEEL_SWATCHES = [
  { id: 'yellow', name: 'Color 2', key: '2' },
  { id: 'green', name: 'Color 3', key: '3' },
  { id: 'pink', name: 'Color 4', key: '4' },
  { id: 'custom', name: 'Color 5', key: '5' },
];
const PEN_SIZES = [{ id: 's', label: 'S (4px)', value: 4, text: 'S' }, { id: 'm', label: 'M (6px)', value: 6, text: 'M' }, { id: 'l', label: 'L (10px)', value: 10, text: 'L' }];
const DASH_STYLES = [{ id: 'draw', label: 'Draw (Natural)' }, { id: 'dashed', label: 'Dashed' }, { id: 'dotted', label: 'Dotted' }, { id: 'solid', label: 'Solid' }];
const FILL_MODES = [{ id: 'none', label: 'None' }, { id: 'semi', label: 'Semi' }, { id: 'solid', label: 'Solid' }, { id: 'pattern', label: 'Hatch' }];
const RADIAL_PIE_ITEMS = [
  { id: 'draw', label: 'Pen', iconKey: 'draw' }, { id: 'pencil', label: 'Pencil', iconKey: 'pencil' },
  { id: 'laser', label: 'Laser', iconKey: 'laser' }, { id: 'arrow', label: 'Arrow', iconKey: 'arrow' },
  { id: 'rect', label: 'Rectangle', iconKey: 'rect' }, { id: 'circle', label: 'Ellipse', iconKey: 'circle' },
  { id: 'coord-grid', label: 'Coord Grid', iconKey: 'coordGrid' }, { id: 'select', label: 'Lasso', iconKey: 'select' },
];

const isDarkTheme = (tid) => (CANVAS_THEMES[tid]?.mode || 'dark') === 'dark';
const getAdaptiveColor = (cid, tid) => {
  if (isHexColor(cid)) return cid;
  if (cid === 'red' || cid === 'custom') return DEFAULT_SWATCH_COLORS.custom;
  const e = ADAPTIVE_PALETTE.find((c) => c.id === cid) || ADAPTIVE_PALETTE[0];
  return isDarkTheme(tid) ? e.dark : e.light;
};
const getContrastingShapeColor = (pen, pref) => (pref && pref !== pen ? pref : pen === 'ink' ? 'yellow' : pen === 'yellow' ? 'ink' : 'yellow');
const makeId = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
function cloneStrokeItem(s) {
  if (s.type === 'model3d' || s.type === 'image') {
    return {
      ...s,
      orbitState: s.orbitState ? { ...s.orbitState } : undefined,
      animState: s.animState ? { ...s.animState } : undefined,
      bounds: s.bounds ? { ...s.bounds } : undefined,
    };
  }
  return JSON.parse(JSON.stringify(s));
}
const createBlankPage = (title = 'Page 1', sectionId = null) => ({ id: makeId(), title, strokes: [], camera: { x: 0, y: 0, zoom: DEFAULT_ZOOM }, sectionId });

function loadRecentFilesList() { try { const p = JSON.parse(localStorage.getItem(RECENT_FILES_KEY) || '[]'); return Array.isArray(p) ? p.filter((i) => i && i.id && (i.filePath || i.hasHandle)).slice(0, 100) : []; } catch { return []; } }
function saveRecentFilesList(list) { const t = list.filter((i) => i && i.id && (i.filePath || i.hasHandle)).slice(0, 100); try { localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(t)); } catch {} return t; }

function RecentBoardPreview({ entry, isDark }) {
  const hint = entry.filePath ? getFolderHintFromPath(entry.filePath) : 'Local Drive File';
  const dt = entry.updatedAt ? new Date(entry.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
  return (
    <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center gap-1" style={{ backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)' }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={`w-6 h-6 sm:w-7 sm:h-7 ${isDark ? 'text-sky-400/80' : 'text-sky-600/80'}`}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13l2.5 2.5L16 10" /></svg>
      {hint && <span className={`text-[8px] sm:text-[9px] truncate max-w-full opacity-50 ${isDark ? 'text-white' : 'text-slate-700'}`}>{hint}</span>}
      {dt && <span className={`text-[8px] opacity-40 ${isDark ? 'text-white' : 'text-slate-700'}`}>{dt}</span>}
    </div>
  );
}

const TEXT_FONT_FAMILY = 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
let _measureCtx = null;
function measureTextBox(text, fontSize = 24) {
  if (!_measureCtx && typeof document !== 'undefined') _measureCtx = document.createElement('canvas').getContext('2d');
  const lines = String(text || '').split('\n'), lineHeight = fontSize * 1.28; let maxW = 24;
  if (_measureCtx) { _measureCtx.font = `500 ${fontSize}px ${TEXT_FONT_FAMILY}`; for (const l of lines) maxW = Math.max(maxW, _measureCtx.measureText(l || ' ').width); }
  else maxW = Math.max(24, ...lines.map((l) => l.length * fontSize * 0.6));
  return { w: Math.max(24, maxW + 8), h: Math.max(lineHeight, lines.length * lineHeight), lineHeight, lines };
}
const strokeSizeToFontSize = (s) => (s <= 4 ? 22 : s <= 6 ? 30 : 44);

// Geometry, AABB, Hit Testing, Lasso, Groups & Shapes
const isBoxType = (it) => it.type === 'image' || it.type === 'model3d' || it.type === 'text' || it.type === 'coord-grid';
function getBoxCorners(it, scaleBox = 1) {
  const { w, h } = it.type === 'text' ? measureTextBox(it.text, it.fontSize || 24) : { w: it.w, h: it.h };
  const cx = it.x + w * 0.5, cy = it.y + h * 0.5, rot = it.rotation || 0;
  const hw = w * 0.5 * scaleBox, hh = h * 0.5 * scaleBox;
  const raw = [{ x: cx - hw, y: cy - hh }, { x: cx + hw, y: cy - hh }, { x: cx + hw, y: cy + hh }, { x: cx - hw, y: cy + hh }];
  if (Math.abs(rot) < 0.0001) return raw;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  return raw.map((c) => { const dx = c.x - cx, dy = c.y - cy; return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }; });
}
function computeBounds(it) {
  if (isBoxType(it)) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of getBoxCorners(it)) { if (c.x < minX) minX = c.x; if (c.y < minY) minY = c.y; if (c.x > maxX) maxX = c.x; if (c.y > maxY) maxY = c.y; }
    return { minX, minY, maxX, maxY };
  }
  const pts = it.points || []; if (!pts.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) { if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y; if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y; }
  const pad = Math.max(4, (it.size || 6) * (it.type === 'highlighter' ? 1.8 : 0.8));
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
}
function getCombinedBounds(items) {
  if (!items || !items.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const it of items) { const b = it.bounds || computeBounds(it); if (b.minX < minX) minX = b.minX; if (b.minY < minY) minY = b.minY; if (b.maxX > maxX) maxX = b.maxX; if (b.maxY > maxY) maxY = b.maxY; }
  return { minX, minY, maxX, maxY };
}
const boxesIntersect = (a, b) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
function distToSegmentSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, lenSq = dx * dx + dy * dy; if (lenSq === 0) return (px - x1) ** 2 + (py - y1) ** 2;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq)); return (px - (x1 + t * dx)) ** 2 + (py - (y1 + t * dy)) ** 2;
}
function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
  const ccw = (p1x, p1y, p2x, p2y, p3x, p3y) => (p3y - p1y) * (p2x - p1x) - (p2y - p1y) * (p3x - p1x);
  const d1 = ccw(cx, cy, dx, dy, ax, ay), d2 = ccw(cx, cy, dx, dy, bx, by), d3 = ccw(ax, ay, bx, by, cx, cy), d4 = ccw(ax, ay, bx, by, dx, dy);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const onS = (px, py, qx, qy, rx, ry) => rx >= Math.min(px, qx) - 1e-6 && rx <= Math.max(px, qx) + 1e-6 && ry >= Math.min(py, qy) - 1e-6 && ry <= Math.max(py, qy) + 1e-6;
  return (Math.abs(d1) < 1e-6 && onS(cx, cy, dx, dy, ax, ay)) || (Math.abs(d2) < 1e-6 && onS(cx, cy, dx, dy, bx, by)) || (Math.abs(d3) < 1e-6 && onS(ax, ay, bx, by, cx, cy)) || (Math.abs(d4) < 1e-6 && onS(ax, ay, bx, by, dx, dy));
}
function isPointInPolygon(wx, wy, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y; if ((yi > wy) !== (yj > wy) && wx < ((xj - xi) * (wy - yi)) / (yj - yi + 1e-9) + xi) inside = !inside; }
  return inside;
}
function isPointNearStroke(wx, wy, item, th) {
  const b = item.bounds || computeBounds(item);
  if (wx < b.minX - th || wx > b.maxX + th || wy < b.minY - th || wy > b.maxY + th) return false;
  if (isBoxType(item)) {
    const d = item.type === 'text' ? measureTextBox(item.text, item.fontSize || 24) : { w: item.w, h: item.h };
    const cx = item.x + d.w * 0.5, cy = item.y + d.h * 0.5, r = -(item.rotation || 0), cos = Math.cos(r), sin = Math.sin(r), dx = wx - cx, dy = wy - cy;
    const lx = cx + dx * cos - dy * sin, ly = cy + dx * sin + dy * cos;
    if (item.type === 'model3d') {
      // Only central 50% of the actual bounding box is selectable for 3D models
      return Math.abs(lx - cx) <= d.w * 0.25 && Math.abs(ly - cy) <= d.h * 0.25;
    }
    return lx >= item.x - th && lx <= item.x + d.w + th && ly >= item.y - th && ly <= item.y + d.h + th;
  }
  const pts = item.points || []; if (!pts.length) return false;
  const hitSq = (th + (item.size || 6) * (item.type === 'highlighter' ? 1.5 : 0.65)) ** 2;
  if (pts.length === 1) return (wx - pts[0].x) ** 2 + (wy - pts[0].y) ** 2 <= hitSq;
  for (let i = 1; i < pts.length; i++) if (distToSegmentSq(wx, wy, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= hitSq) return true;
  if (item.closed && pts.length > 2 && distToSegmentSq(wx, wy, pts[pts.length - 1].x, pts[pts.length - 1].y, pts[0].x, pts[0].y) <= hitSq) return true;
  return Boolean(item.fill && item.fill !== 'none' && pts.length > 2 && isPointInPolygon(wx, wy, pts));
}
function isItemHitByLasso(item, lPts, lB, tr) {
  if (!lPts || lPts.length < 2) return false;
  if (!boxesIntersect(item.bounds || computeBounds(item), { minX: lB.minX - tr, minY: lB.minY - tr, maxX: lB.maxX + tr, maxY: lB.maxY + tr })) return false;
  const closed = lPts.length >= 3;
  if (isBoxType(item)) {
    const isM = item.type === 'model3d';
    for (const lp of lPts) if (isPointNearStroke(lp.x, lp.y, item, isM ? 0 : tr)) return true;
    const c = getBoxCorners(item, isM ? 0.5 : 1);
    if (closed) { for (const p of c) if (isPointInPolygon(p.x, p.y, lPts)) return true; if (isPointInPolygon((c[0].x + c[2].x) * 0.5, (c[0].y + c[2].y) * 0.5, lPts)) return true; }
    for (let i = 1; i < lPts.length; i++) for (let e = 0; e < 4; e++) if (segmentsIntersect(lPts[i - 1].x, lPts[i - 1].y, lPts[i].x, lPts[i].y, c[e].x, c[e].y, c[(e + 1) % 4].x, c[(e + 1) % 4].y)) return true;
    return false;
  }
  const pts = item.points || []; if (!pts.length) return false;
  const hitSq = (tr + (item.size || 6) * (item.type === 'highlighter' ? 1.4 : 0.65)) ** 2;
  if (closed) for (const p of pts) if (isPointInPolygon(p.x, p.y, lPts)) return true;
  if (item.fill && item.fill !== 'none' && pts.length > 2) for (const lp of lPts) if (isPointInPolygon(lp.x, lp.y, pts)) return true;
  if (pts.length === 1) { for (let i = 1; i < lPts.length; i++) if (distToSegmentSq(pts[0].x, pts[0].y, lPts[i - 1].x, lPts[i - 1].y, lPts[i].x, lPts[i].y) <= hitSq) return true; return false; }
  const sc = item.closed && pts.length > 2 ? pts.length : pts.length - 1;
  for (let i = 0; i < sc; i++) {
    const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
    if (distToSegmentSq(lPts[0].x, lPts[0].y, p1.x, p1.y, p2.x, p2.y) <= hitSq) return true;
    for (let j = 1; j < lPts.length; j++) if (segmentsIntersect(p1.x, p1.y, p2.x, p2.y, lPts[j - 1].x, lPts[j - 1].y, lPts[j].x, lPts[j].y) || distToSegmentSq(lPts[j].x, lPts[j].y, p1.x, p1.y, p2.x, p2.y) <= hitSq) return true;
  }
  return false;
}
function expandSelectionWithGroups(idSet, all) {
  if (!idSet || !idSet.size) return new Set();
  const gids = new Set(); for (const s of all) if (idSet.has(s.id) && s.groupId) gids.add(s.groupId);
  if (!gids.size) return new Set(idSet);
  const out = new Set(idSet); for (const s of all) if (s.groupId && gids.has(s.groupId)) out.add(s.id); return out;
}
function translateItem(it, dx, dy) { const m = isBoxType(it) ? { ...it, x: it.x + dx, y: it.y + dy } : { ...it, points: it.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) }; m.bounds = computeBounds(m); return m; }
function scaleItem(it, ax, ay, sx, sy) {
  if (it.type === 'image' || it.type === 'model3d' || it.type === 'coord-grid') {
    const nw = Math.max(20, it.w * Math.abs(sx)), nh = Math.max(20, it.h * Math.abs(sy));
    const s = {
      ...it,
      x: ax + (it.x + it.w * 0.5 - ax) * sx - nw * 0.5,
      y: ay + (it.y + it.h * 0.5 - ay) * sy - nh * 0.5,
      w: nw,
      h: nh,
      flipX: sx < 0 ? !it.flipX : Boolean(it.flipX),
      flipY: sy < 0 ? !it.flipY : Boolean(it.flipY),
    };
    s.bounds = computeBounds(s);
    return s;
  }
  if (it.type === 'text') {
    const od = measureTextBox(it.text, it.fontSize || 24);
    const nf = Math.max(10, Math.min(240, (it.fontSize || 24) * Math.max(0.2, (Math.abs(sx) + Math.abs(sy)) * 0.5)));
    const nd = measureTextBox(it.text, nf);
    const s = {
      ...it,
      x: ax + (it.x + od.w * 0.5 - ax) * sx - nd.w * 0.5,
      y: ay + (it.y + od.h * 0.5 - ay) * sy - nd.h * 0.5,
      fontSize: nf,
      flipX: sx < 0 ? !it.flipX : Boolean(it.flipX),
      flipY: sy < 0 ? !it.flipY : Boolean(it.flipY),
    };
    s.bounds = computeBounds(s);
    return s;
  }
  const s = { ...it, points: it.points.map((p) => ({ ...p, x: ax + (p.x - ax) * sx, y: ay + (p.y - ay) * sy })) }; s.bounds = computeBounds(s); return s;
}
function rotateItem(it, px, py, da) {
  const cos = Math.cos(da), sin = Math.sin(da);
  if (isBoxType(it)) { const d = it.type === 'text' ? measureTextBox(it.text, it.fontSize || 24) : { w: it.w, h: it.h }, dx = it.x + d.w * 0.5 - px, dy = it.y + d.h * 0.5 - py, r = { ...it, x: px + dx * cos - dy * sin - d.w * 0.5, y: py + dx * sin + dy * cos - d.h * 0.5, rotation: (it.rotation || 0) + da }; r.bounds = computeBounds(r); return r; }
  const r = { ...it, points: it.points.map((p) => { const dx = p.x - px, dy = p.y - py; return { ...p, x: px + dx * cos - dy * sin, y: py + dx * sin + dy * cos }; }) }; r.bounds = computeBounds(r); return r;
}
function samplePolyline(v, steps = 18) {
  const out = []; for (let i = 0; i < v.length - 1; i++) for (let s = 0; s < steps; s++) { const t = s / steps; out.push({ x: v[i].x + (v[i + 1].x - v[i].x) * t, y: v[i].y + (v[i + 1].y - v[i].y) * t, p: 0.56 }); }
  out.push({ x: v[v.length - 1].x, y: v[v.length - 1].y, p: 0.56 }); return out;
}
function buildShapePoints(mode, st, en, shift = false) {
  let dx = en.x - st.x, dy = en.y - st.y;
  if (mode === 'rect') { if (shift) { const s = Math.max(Math.abs(dx), Math.abs(dy)); dx = (dx < 0 ? -1 : 1) * s; dy = (dy < 0 ? -1 : 1) * s; } const x1 = Math.min(st.x, st.x + dx), x2 = Math.max(st.x, st.x + dx), y1 = Math.min(st.y, st.y + dy), y2 = Math.max(st.y, st.y + dy); return samplePolyline([{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }, { x: x1, y: y1 }], 18); }
  if (mode === 'circle') { if (shift) { const s = Math.max(Math.abs(dx), Math.abs(dy)); dx = (dx < 0 ? -1 : 1) * s; dy = (dy < 0 ? -1 : 1) * s; } const cx = st.x + dx * 0.5, cy = st.y + dy * 0.5, rx = Math.max(1, Math.abs(dx) * 0.5), ry = Math.max(1, Math.abs(dy) * 0.5); return Array.from({ length: 72 }, (_, i) => { const a = (i / 72) * Math.PI * 2; return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry, p: 0.56 }; }); }
  if (mode === 'arrow') {
    let tx = en.x, ty = en.y; const rawL = Math.hypot(tx - st.x, ty - st.y); if (rawL < 2) return [{ x: st.x, y: st.y, p: 0.56 }, { x: tx, y: ty, p: 0.56 }];
    if (shift) { const sn = Math.PI / 12, a = Math.round(Math.atan2(ty - st.y, tx - st.x) / sn) * sn; tx = st.x + Math.cos(a) * rawL; ty = st.y + Math.sin(a) * rawL; }
    const fl = Math.hypot(tx - st.x, ty - st.y) || 1, ux = (tx - st.x) / fl, uy = (ty - st.y) / fl, hl = Math.max(14, Math.min(44, fl * 0.18)), ws = hl * 0.52, tip = { x: tx, y: ty };
    return samplePolyline([st, tip, { x: tx - ux * hl - uy * ws, y: ty - uy * hl + ux * ws }, tip, { x: tx - ux * hl + uy * ws, y: ty - uy * hl - ux * ws }], 18);
  }
  return [{ x: st.x, y: st.y, p: 0.56 }, { x: en.x, y: en.y, p: 0.56 }];
}
function rdpSimplify(pts, eps) {
  if (pts.length <= 2) return pts; let md = 0, mi = 0; const f = pts[0], l = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) { const d = distToSegmentSq(pts[i].x, pts[i].y, f.x, f.y, l.x, l.y); if (d > md) { md = d; mi = i; } }
  return Math.sqrt(md) > eps ? rdpSimplify(pts.slice(0, mi + 1), eps).slice(0, -1).concat(rdpSimplify(pts.slice(mi), eps)) : [f, l];
}
function recognizeHeldShape(pts) {
  if (!pts || pts.length < 8) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, pathLen = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i]; if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y; if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y; if (i > 0) pathLen += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y); }
  const w = maxX - minX, h = maxY - minY, diag = Math.hypot(w, h); if (diag < 18 || pathLen < 20) return null;
  const f = pts[0], l = pts[pts.length - 1], chord = Math.hypot(l.x - f.x, l.y - f.y);
  if (chord > 16 && chord / pathLen > 0.89) {
    let md = 0; for (let i = 1; i < pts.length - 1; i++) md = Math.max(md, distToSegmentSq(pts[i].x, pts[i].y, f.x, f.y, l.x, l.y));
    if (Math.sqrt(md) < Math.max(10, chord * 0.08)) {
      let x2 = l.x, y2 = l.y; const a = Math.abs(Math.atan2(y2 - f.y, x2 - f.x)), sr = (6 * Math.PI) / 180;
      if (a < sr || Math.abs(a - Math.PI) < sr) y2 = f.y; else if (Math.abs(a - Math.PI / 2) < sr) x2 = f.x;
      return { label: 'Line', points: samplePolyline([f, { x: x2, y: y2 }], 28) };
    }
  }
  let tipIdx = 0, maxD = 0; for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i].x - f.x, pts[i].y - f.y); if (d > maxD) { maxD = d; tipIdx = i; } }
  if (tipIdx >= 4 && tipIdx <= pts.length - 3 && maxD > 28 && chord > maxD * 0.45) {
    const tip = pts[tipIdx]; let preL = 0, postL = 0, maxHR = 0, back = false;
    for (let i = 1; i <= tipIdx; i++) preL += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    const uxR = (tip.x - f.x) / maxD, uyR = (tip.y - f.y) / maxD;
    for (let i = tipIdx + 1; i < pts.length; i++) { postL += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); maxHR = Math.max(maxHR, Math.hypot(pts[i].x - tip.x, pts[i].y - tip.y)); if ((pts[i].x - tip.x) * -uxR + (pts[i].y - tip.y) * -uyR > Math.max(6, maxD * 0.05)) back = true; }
    if (maxD / Math.max(1, preL) > 0.85 && back && postL >= Math.max(12, maxD * 0.08) && maxHR >= Math.max(8, maxD * 0.06) && maxHR <= maxD * 0.55) {
      let tx = tip.x, ty = tip.y; const a = Math.abs(Math.atan2(ty - f.y, tx - f.x)), sr = (6 * Math.PI) / 180;
      if (a < sr || Math.abs(a - Math.PI) < sr) ty = f.y; else if (Math.abs(a - Math.PI / 2) < sr) tx = f.x;
      const fl = Math.hypot(tx - f.x, ty - f.y) || 1, ux = (tx - f.x) / fl, uy = (ty - f.y) / fl, hl = Math.max(14, Math.min(46, Math.max(maxHR * 0.9, fl * 0.16))), ws = hl * 0.52, tp = { x: tx, y: ty };
      return { label: 'Arrow', points: samplePolyline([f, tp, { x: tx - ux * hl - uy * ws, y: ty - uy * hl + ux * ws }, tp, { x: tx - ux * hl + uy * ws, y: ty - uy * hl - ux * ws }], 18) };
    }
  }
  const isClosed = chord < Math.max(32, diag * 0.28) && pathLen > diag * 1.75;
  if (isClosed && w > 12 && h > 12) {
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, rx = w * 0.5, ry = h * 0.5; let radE = 0, rectE = 0;
    for (const p of pts) { radE += Math.abs(Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1); rectE += Math.min(Math.abs(p.x - minX), Math.abs(p.x - maxX), Math.abs(p.y - minY), Math.abs(p.y - maxY)); }
    const mRad = radE / pts.length, mRect = rectE / pts.length / Math.min(w, h), cTh = Math.min(w, h) * 0.17; let cHit = 0;
    for (const bc of [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }]) if (pts.some((p) => Math.hypot(p.x - bc.x, p.y - bc.y) <= cTh)) cHit++;
    const verts = rdpSimplify(pts, Math.max(6, diag * 0.068)).slice();
    if (verts.length > 2 && Math.hypot(verts[0].x - verts[verts.length - 1].x, verts[0].y - verts[verts.length - 1].y) < Math.max(20, diag * 0.22)) verts.pop();
    if (mRad < 0.24 && (cHit <= 1 || (cHit === 2 && mRad < mRect * 1.25))) {
      const isC = w / h >= 0.76 && w / h <= 1.32, fRx = isC ? (rx + ry) * 0.5 : rx, fRy = isC ? (rx + ry) * 0.5 : ry;
      return { label: isC ? 'Circle' : 'Ellipse', points: Array.from({ length: 72 }, (_, i) => { const a = (i / 72) * Math.PI * 2; return { x: cx + Math.cos(a) * fRx, y: cy + Math.sin(a) * fRy, p: 0.56 }; }), closed: true };
    }
    if (verts.length === 3) return { label: 'Triangle', points: samplePolyline([verts[0], verts[1], verts[2], verts[0]], 20), closed: true };
    if (cHit >= 3 || (verts.length === 4 && mRect < 0.12)) {
      const isSq = w / h >= 0.82 && w / h <= 1.22; let left = minX, right = maxX, top = minY, bottom = maxY;
      if (isSq) { const s = (w + h) * 0.5; left = cx - s * 0.5; right = cx + s * 0.5; top = cy - s * 0.5; bottom = cy + s * 0.5; }
      return { label: isSq ? 'Square' : 'Rectangle', points: samplePolyline([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }, { x: left, y: top }], 18), closed: true };
    }
    if (verts.length >= 3 && verts.length <= 6) return { label: 'Polygon', points: samplePolyline([...verts, verts[0]], 16), closed: true };
  }
  if (!isClosed && w > 18 && h > 18) {
    const sU = rdpSimplify(pts, Math.max(8, diag * 0.08));
    if (f.x - minX < w * 0.3 && f.y - minY < h * 0.35 && maxX - l.x < w * 0.3 && l.y - minY < h * 0.35 && Math.abs(f.y - l.y) < h * 0.38 && sU.length >= 4 && sU.length <= 6 && pts.some((p) => p.x - minX < w * 0.25 && maxY - p.y < h * 0.25) && pts.some((p) => maxX - p.x < w * 0.25 && maxY - p.y < h * 0.25)) {
      const ty = (f.y + l.y) * 0.5; return { label: 'Container', points: samplePolyline([{ x: minX, y: ty }, { x: minX, y: maxY }, { x: maxX, y: maxY }, { x: maxX, y: ty }], 20) };
    }
  }
  if (!isClosed && chord > 14) {
    const cp = rdpSimplify(pts, Math.max(10, diag * 0.075));
    if (cp.length >= 3 && cp.length <= 8) {
      const sm = [], pad = [cp[0], ...cp, cp[cp.length - 1]], segs = pad.length - 3;
      for (let s = 0; s < segs; s++) {
        const [p0, p1, p2, p3] = [pad[s], pad[s + 1], pad[s + 2], pad[s + 3]], sub = Math.max(6, Math.round(48 / segs));
        for (let k = 0; k < sub; k++) { const t = k / sub, t2 = t * t, t3 = t2 * t; sm.push({ x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3), y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3), p: 0.55 }); }
      }
      sm.push({ x: l.x, y: l.y, p: 0.55 }); return { label: 'Curve', points: sm };
    }
  }
  return null;
}

// Rendering & Multi-Page PDF Export
const hatchPatternCache = new Map(), pencilPatternCache = new Map();
function getHatchPattern(ctx, hex) {
  if (hatchPatternCache.has(hex)) return hatchPatternCache.get(hex);
  const c = document.createElement('canvas'); c.width = 14; c.height = 14; const g = c.getContext('2d');
  g.strokeStyle = hex; g.globalAlpha = 0.36; g.lineWidth = 1.6; g.beginPath(); g.moveTo(-2, 14); g.lineTo(14, -2); g.moveTo(0, 16); g.lineTo(16, 0); g.stroke();
  const p = ctx.createPattern(c, 'repeat'); hatchPatternCache.set(hex, p); return p;
}
function getPencilPattern(ctx, hex) {
  if (pencilPatternCache.has(hex)) return pencilPatternCache.get(hex);
  const sz = 28, c = document.createElement('canvas'); c.width = sz; c.height = sz; const g = c.getContext('2d'); g.fillStyle = hex;
  let sd = 1337; const rnd = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
  for (let y = 0; y < sz; y++) for (let x = 0; x < sz; x++) { const r = rnd(); if (r > 0.24) { g.globalAlpha = 0.35 + (r - 0.24) * 0.85; g.fillRect(x, y, 1, 1); } }
  const p = ctx.createPattern(c, 'repeat'); pencilPatternCache.set(hex, p); return p;
}
function buildNaturalRibbon(pts, baseSize) {
  const n = pts.length; if (n < 2) return null; const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const curr = pts[i], prev = pts[Math.max(0, i - 1)], next = pts[Math.min(n - 1, i + 1)];
    let dx = next.x - prev.x, dy = next.y - prev.y; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const vel = Math.max(0.68, Math.min(1.18, 1.12 - (i > 0 ? Math.hypot(curr.x - prev.x, curr.y - prev.y) : 0) * 0.012)), press = 0.65 + (typeof curr.p === 'number' ? curr.p : 0.55) * 0.72;
    let taper = 1; const tLen = Math.min(6, Math.floor(n / 3));
    if (tLen > 0) { if (i < tLen) taper = 0.35 + 0.65 * (i / tLen); else if (i > n - 1 - tLen) taper = 0.35 + 0.65 * ((n - 1 - i) / tLen); }
    const r = Math.max(0.8, baseSize * 0.5 * vel * press * taper);
    left.push({ x: curr.x - dy * r, y: curr.y + dx * r }); right.push({ x: curr.x + dy * r, y: curr.y - dx * r });
  }
  return { left, right };
}
function drawCoordinateGrid(ctx, it, tid) {
  const w = Math.max(20, it.w), h = Math.max(20, it.h), hex = getAdaptiveColor(it.colorId, tid), axW = Math.max(2.4, (it.size || 4) * 0.7), grW = Math.max(1, axW * 0.35);
  const arr = Math.max(8, Math.min(18, Math.min(w, h) * 0.085)), tail = Math.min(14, Math.min(w, h) * 0.06);
  const left = -w * 0.5, right = w * 0.5, top = -h * 0.5, bottom = h * 0.5, ox = left + tail, oy = bottom - tail, qW = Math.max(10, right - arr * 1.15 - ox), qH = Math.max(10, oy - (top + arr * 1.15));
  const step = Math.max(10, Math.min(qW, qH) / Math.max(3, Math.min(10, Math.round(Math.min(qW, qH) / 42))));
  ctx.save(); ctx.translate(it.x + w * 0.5, it.y + h * 0.5); if (it.rotation) ctx.rotate(it.rotation);
  if (it.flipX || it.flipY) ctx.scale(it.flipX ? -1 : 1, it.flipY ? -1 : 1);
  ctx.strokeStyle = hex; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const nc = Math.floor(qW / step + 0.001), nr = Math.floor(qH / step + 0.001);
  ctx.lineWidth = grW; ctx.globalAlpha = 0.42; ctx.beginPath();
  for (let c = 1; c <= nc; c++) { const gx = ox + c * step; ctx.moveTo(gx, oy); ctx.lineTo(gx, oy - nr * step); }
  for (let r = 1; r <= nr; r++) { const gy = oy - r * step; ctx.moveTo(ox, gy); ctx.lineTo(ox + nc * step, gy); }
  ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = axW; ctx.beginPath();
  ctx.moveTo(ox, bottom); ctx.lineTo(ox, top); ctx.moveTo(left, oy); ctx.lineTo(right, oy);
  ctx.moveTo(ox - arr * 0.55, top + arr * 0.85); ctx.lineTo(ox, top); ctx.lineTo(ox + arr * 0.55, top + arr * 0.85);
  ctx.moveTo(right - arr * 0.85, oy - arr * 0.55); ctx.lineTo(right, oy); ctx.lineTo(right - arr * 0.85, oy + arr * 0.55);
  ctx.stroke(); ctx.restore();
}
function drawStroke(ctx, it, tid, imgCache, liveCtx = null) {
  if (it.type === 'coord-grid') { drawCoordinateGrid(ctx, it, tid); return; }
  if (it.type === 'image' || it.type === 'model3d') {
    ctx.save(); ctx.translate(it.x + it.w * 0.5, it.y + it.h * 0.5); if (it.rotation) ctx.rotate(it.rotation);
    if (it.flipX || it.flipY) ctx.scale(it.flipX ? -1 : 1, it.flipY ? -1 : 1);
    let drewLive = false;
    if (liveCtx && it.type === 'model3d' && isModelLivePlaying(it)) {
      const pxSize = Math.max(it.w, it.h) * (liveCtx.zoom || 1) * Math.min(window.devicePixelRatio || 1, 1.5);
      const liveCanvas = renderBackgroundModelFrame(
        it,
        getAdaptiveColor(it.colorId, tid),
        liveCtx.now,
        pxSize,
        liveCtx.onReady
      );
      if (liveCanvas) {
        ctx.drawImage(liveCanvas, -it.w * 0.5, -it.h * 0.5, it.w, it.h);
        drewLive = true;
      }
    }
    if (!drewLive) {
      const img = imgCache?.get(it.id);
      if (img && img.complete && img.naturalWidth > 0) ctx.drawImage(img, -it.w * 0.5, -it.h * 0.5, it.w, it.h);
      else { ctx.fillStyle = isDarkTheme(tid) ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)'; ctx.fillRect(-it.w * 0.5, -it.h * 0.5, it.w, it.h); }
    }
    ctx.restore(); return;
  }
  if (it.type === 'text') {
    const fs = it.fontSize || 24, d = measureTextBox(it.text, fs); ctx.save(); ctx.translate(it.x + d.w * 0.5, it.y + d.h * 0.5); if (it.rotation) ctx.rotate(it.rotation);
    if (it.flipX || it.flipY) ctx.scale(it.flipX ? -1 : 1, it.flipY ? -1 : 1);
    ctx.font = `500 ${fs}px ${TEXT_FONT_FAMILY}`; ctx.fillStyle = getAdaptiveColor(it.colorId, tid); ctx.textBaseline = 'top'; ctx.textAlign = 'left';
    for (let i = 0; i < d.lines.length; i++) ctx.fillText(d.lines[i], -d.w * 0.5 + 2, -d.h * 0.5 + i * d.lineHeight);
    ctx.restore(); return;
  }
  const pts = it.points; if (!pts || !pts.length) return;
  const hex = getAdaptiveColor(it.colorId, tid);
  if (it.type === 'pencil') {
    const bs = Math.max(1.8, (it.size || 4) * 1.05), pat = getPencilPattern(ctx, hex); ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (pts.length === 1) { ctx.globalAlpha = 0.82; ctx.fillStyle = pat || hex; ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, bs * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
    ctx.beginPath();
    if (it.closed && pts.length > 2) {
      ctx.moveTo((pts[pts.length - 1].x + pts[0].x) * 0.5, (pts[pts.length - 1].y + pts[0].y) * 0.5);
      for (let i = 0; i < pts.length; i++) { const nx = pts[(i + 1) % pts.length]; ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + nx.x) * 0.5, (pts[i].y + nx.y) * 0.5); }
      ctx.closePath();
    } else {
      ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) * 0.5, (pts[i].y + pts[i + 1].y) * 0.5); ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    }
    ctx.globalAlpha = 0.84; ctx.strokeStyle = pat || hex; ctx.lineWidth = bs; ctx.stroke(); ctx.globalAlpha = 0.3; ctx.strokeStyle = hex; ctx.lineWidth = Math.max(1, bs * 0.52); ctx.stroke(); ctx.restore(); return;
  }
  const isHL = it.type === 'highlighter', bs = isHL ? (it.size || 6) * 3.1 : it.size || 6, dash = it.dash || 'solid', fill = it.fill || 'none', closed = Boolean(it.closed);
  ctx.save(); ctx.globalAlpha = isHL ? 0.34 : 1; ctx.strokeStyle = hex; ctx.fillStyle = hex; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (!isHL && fill !== 'none' && pts.length > 2) {
    ctx.save(); ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); ctx.closePath();
    if (fill === 'semi') { ctx.globalAlpha = 0.22; ctx.fillStyle = hex; ctx.fill(); } else if (fill === 'solid') { ctx.globalAlpha = 0.92; ctx.fillStyle = hex; ctx.fill(); } else if (fill === 'pattern') { ctx.globalAlpha = 1; const p = getHatchPattern(ctx, hex); if (p) { ctx.fillStyle = p; ctx.fill(); } }
    ctx.restore();
  }
  if (pts.length === 1) { ctx.beginPath(); ctx.arc(pts[0].x, pts[0].y, bs * 0.5, 0, Math.PI * 2); ctx.fill(); ctx.restore(); return; }
  if (!isHL && dash === 'draw' && !closed && pts.length >= 3) {
    const rib = buildNaturalRibbon(pts, bs);
    if (rib) {
      const { left, right } = rib; ctx.beginPath(); ctx.moveTo(left[0].x, left[0].y);
      for (let i = 1; i < left.length - 1; i++) ctx.quadraticCurveTo(left[i].x, left[i].y, (left[i].x + left[i + 1].x) * 0.5, (left[i].y + left[i + 1].y) * 0.5);
      ctx.lineTo(left[left.length - 1].x, left[left.length - 1].y); ctx.lineTo(right[right.length - 1].x, right[right.length - 1].y);
      for (let i = right.length - 2; i > 0; i--) ctx.quadraticCurveTo(right[i].x, right[i].y, (right[i].x + right[i - 1].x) * 0.5, (right[i].y + right[i - 1].y) * 0.5);
      ctx.lineTo(right[0].x, right[0].y); ctx.closePath(); ctx.fill(); ctx.restore(); return;
    }
  }
  ctx.lineWidth = bs; if (!isHL) ctx.setLineDash(dash === 'dashed' ? [bs * 2.6, bs * 2.1] : dash === 'dotted' ? [0.1, bs * 2.0] : []);
  ctx.beginPath();
  if (closed && pts.length > 2) {
    ctx.moveTo((pts[pts.length - 1].x + pts[0].x) * 0.5, (pts[pts.length - 1].y + pts[0].y) * 0.5);
    for (let i = 0; i < pts.length; i++) { const nx = pts[(i + 1) % pts.length]; ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + nx.x) * 0.5, (pts[i].y + nx.y) * 0.5); }
    ctx.closePath();
  } else {
    ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) * 0.5, (pts[i].y + pts[i + 1].y) * 0.5); ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
  }
  ctx.stroke(); ctx.restore();
}
function drawGrid(ctx, cam, w, h, gm, tObj) {
  if (gm === 'none') return;
  let step = 32; while (step * cam.zoom < 14) step *= 2; while (step * cam.zoom > 84) step /= 2;
  const wl = -cam.x / cam.zoom, wt = -cam.y / cam.zoom, wr = wl + w / cam.zoom, wb = wt + h / cam.zoom, sx0 = Math.floor(wl / step) * step, sy0 = Math.floor(wt / step) * step;
  ctx.save();
  if (gm === 'dots') {
    ctx.fillStyle = tObj.gridDot; const r = Math.max(1, Math.min(2, cam.zoom * 1.15));
    for (let wx = sx0; wx <= wr; wx += step) { const sx = wx * cam.zoom + cam.x; for (let wy = sy0; wy <= wb; wy += step) ctx.fillRect(sx - r * 0.5, wy * cam.zoom + cam.y - r * 0.5, r, r); }
  } else if (gm === 'lines') {
    const ms = step * 4; ctx.lineWidth = 1;
    for (let wx = sx0; wx <= wr; wx += step) { const sx = Math.round(wx * cam.zoom + cam.x) + 0.5; ctx.strokeStyle = Math.abs(wx % ms) < 0.001 ? tObj.gridMajorLine : tObj.gridLine; ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.stroke(); }
    for (let wy = sy0; wy <= wb; wy += step) { const sy = Math.round(wy * cam.zoom + cam.y) + 0.5; ctx.strokeStyle = Math.abs(wy % ms) < 0.001 ? tObj.gridMajorLine : tObj.gridLine; ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke(); }
  }
  ctx.restore();
}
function buildMultiPagePdfBytes(pageImages) {
  const enc = new TextEncoder(), chunks = [], offsets = [0]; let byteLen = 0;
  const pushStr = (s) => { const b = enc.encode(s); chunks.push(b); byteLen += b.length; };
  const pushBytes = (b) => { chunks.push(b); byteLen += b.length; };
  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');
  offsets.push(byteLen); pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets.push(byteLen); pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageImages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pageImages.length} >>\nendobj\n`);
  pageImages.forEach(({ jpegUrl, width, height }, i) => {
    const imgBytes = dataUrlToUint8Array(jpegUrl), pW = Math.max(300, Math.round(width * 0.75)), pH = Math.max(200, Math.round(height * 0.75));
    const po = 3 + i * 3, io = 4 + i * 3, co = 5 + i * 3;
    offsets.push(byteLen); pushStr(`${po} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pW} ${pH}] /Resources << /XObject << /Im0 ${io} 0 R >> >> /Contents ${co} 0 R >>\nendobj\n`);
    offsets.push(byteLen); pushStr(`${io} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`);
    pushBytes(imgBytes); pushStr('\nendstream\nendobj\n');
    const cs = `q\n${pW} 0 0 ${pH} 0 0 cm\n/Im0 Do\nQ\n`;
    offsets.push(byteLen); pushStr(`${co} 0 obj\n<< /Length ${cs.length} >>\nstream\n${cs}endstream\nendobj\n`);
  });
  const xref = byteLen; pushStr(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i++) pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  pushStr(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const total = new Uint8Array(byteLen); let pos = 0; for (const c of chunks) { total.set(c, pos); pos += c.length; } return total;
}

function PageThumbnail({ page, theme, imageCache }) {
  const cRef = useRef(null);
  useEffect(() => {
    const c = cRef.current; if (!c) return;
    const ctx = c.getContext('2d'), w = 136, h = 84, tObj = CANVAS_THEMES[theme] || CANVAS_THEMES['dark-1'];
    c.width = w; c.height = h; ctx.fillStyle = tObj.bg; ctx.fillRect(0, 0, w, h);
    const items = page.strokes || []; if (!items.length) return;
    const b = getCombinedBounds(items); if (!b) return;
    const sc = Math.min((w - 8) / Math.max(40, b.maxX - b.minX + 32), (h - 8) / Math.max(40, b.maxY - b.minY + 32));
    ctx.save(); ctx.translate(w * 0.5 - (b.minX + b.maxX) * 0.5 * sc, h * 0.5 - (b.minY + b.maxY) * 0.5 * sc); ctx.scale(sc, sc);
    for (const s of items) if (s.type === 'image' || s.type === 'model3d') drawStroke(ctx, s, theme, imageCache);
    for (const s of items) if (s.type === 'highlighter') drawStroke(ctx, s, theme, imageCache);
    for (const s of items) if (s.type !== 'image' && s.type !== 'model3d' && s.type !== 'highlighter') drawStroke(ctx, s, theme, imageCache);
    ctx.restore();
  }, [page, page.strokes, theme, imageCache]);
  return <canvas ref={cRef} className="w-full h-full block rounded" />;
}

// MacDock & Icons
const DockSpringContext = createContext(null);
function MacDock({ children, uiDropShadow, position = 'top' }) {
  const containerRef = useRef(null), itemsMapRef = useRef(new Map()), pointerRef = useRef({ x: -9999, y: -9999, active: false }), rafRef = useRef(null);
  const [isTouchDevice, setIsTouchDevice] = useState(false), [fitScale, setFitScale] = useState(1);
  const isVertical = position === 'left' || position === 'right';
  useEffect(() => {
    const check = () => { setIsTouchDevice(typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches); const vh = typeof window !== 'undefined' ? window.innerHeight : 900, vw = typeof window !== 'undefined' ? window.innerWidth : 1280; setFitScale(isVertical ? Math.max(0.45, Math.min(1, (vh - 36) / 510)) : Math.max(0.42, Math.min(1, (vw - 36) / 940))); };
    check(); window.addEventListener('resize', check); return () => window.removeEventListener('resize', check);
  }, [isVertical]);
  const registerItem = useCallback((id, el, baseWidth, baseHeight) => { if (!el) { itemsMapRef.current.delete(id); return; } const ex = itemsMapRef.current.get(id); itemsMapRef.current.set(id, { el, baseW: baseWidth, baseH: baseHeight, scale: ex ? ex.scale : 1, vel: ex ? ex.vel : 0 }); }, []);
  useEffect(() => {
    const bm = isVertical ? 0 : Math.max(0.5, 2 * fitScale);
    if (isTouchDevice) { itemsMapRef.current.forEach((it) => { it.scale = 1; it.vel = 0; it.el.style.width = `${it.baseW}px`; it.el.style.height = `${it.baseH}px`; it.el.style.transform = ''; it.el.style.zIndex = ''; it.el.style.marginLeft = `${bm}px`; it.el.style.marginRight = `${bm}px`; it.el.style.marginTop = '0px'; it.el.style.marginBottom = '0px'; }); return; }
    const STIFF = 350, DAMP = 28, MASS = 0.5, RAD = 150 * Math.max(0.75, fitScale), CROSS = isVertical ? 160 : 125, MAX_S = isVertical ? 1.8 : fitScale < 0.85 ? 1.75 : 2.15;
    let lastTime = performance.now();
    const step = (now) => {
      rafRef.current = requestAnimationFrame(step); const dt = Math.min(0.032, (now - lastTime) / 1000); lastTime = now;
      const { x: px, y: py, active } = pointerRef.current;
      const cd = active ? (position === 'top' ? py : position === 'bottom' ? window.innerHeight - py : position === 'left' ? px : window.innerWidth - px) : 9999;
      const cc = active && cd >= 0 && cd <= CROSS ? Math.max(0, Math.min(1, Math.cos(((Math.max(0, cd - 24) / (CROSS - 24)) * Math.PI) / 2))) : 0;
      itemsMapRef.current.forEach((it) => {
        let tgt = 1;
        if (cc > 0.005) { const r = it.el.getBoundingClientRect(), d = isVertical ? Math.hypot(px - (r.left + r.width * 0.5), py - (r.top + r.height * 0.5)) : Math.abs(px - (r.left + r.width * 0.5)); if (d < RAD) tgt = 1 + (MAX_S - 1) * 0.5 * (1 + Math.cos((d / RAD) * Math.PI)) * cc; }
        it.vel += ((-STIFF * (it.scale - tgt) - DAMP * it.vel) / MASS) * dt; it.scale += it.vel * dt;
        if (Math.abs(it.scale - tgt) < 0.001 && Math.abs(it.vel) < 0.001) { it.scale = tgt; it.vel = 0; }
        const s = Math.max(1, it.scale);
        if (isVertical) { it.el.style.width = `${it.baseW}px`; it.el.style.height = `${it.baseH}px`; it.el.style.margin = '0px'; it.el.style.transform = s > 1.002 ? `scale(${s.toFixed(3)})` : ''; it.el.style.zIndex = s > 1.05 ? String(Math.round(s * 20)) : ''; }
        else { it.el.style.transform = ''; it.el.style.zIndex = ''; it.el.style.width = `${(it.baseW * s).toFixed(2)}px`; it.el.style.height = `${(it.baseH * s).toFixed(2)}px`; const ex = Number(((s - 1) * 4 * fitScale).toFixed(2)); it.el.style.marginLeft = `${(bm + ex).toFixed(2)}px`; it.el.style.marginRight = `${(bm + ex).toFixed(2)}px`; it.el.style.marginTop = '0px'; it.el.style.marginBottom = '0px'; }
      });
    };
    const onMove = (e) => { if (e.pointerType !== 'touch') pointerRef.current = { x: e.clientX, y: e.clientY, active: true }; }, onLeave = () => { pointerRef.current.active = false; };
    window.addEventListener('pointermove', onMove, { passive: true }); document.addEventListener('mouseleave', onLeave); rafRef.current = requestAnimationFrame(step);
    return () => { window.removeEventListener('pointermove', onMove); document.removeEventListener('mouseleave', onLeave); if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [isTouchDevice, position, isVertical, fitScale]);
  const outer = position === 'top' ? 'fixed top-2 left-0 right-0 z-30 flex justify-center pointer-events-none px-4' : position === 'bottom' ? 'fixed bottom-2 left-0 right-0 z-30 flex justify-center pointer-events-none px-4' : position === 'right' ? 'fixed right-2 top-0 bottom-0 z-30 flex items-center pointer-events-none py-4' : 'fixed left-2 top-0 bottom-0 z-30 flex items-center pointer-events-none py-4';
  const inner = isVertical ? 'pointer-events-auto grid grid-cols-2 gap-x-1.5 gap-y-1 py-1 px-1 justify-items-center items-center overflow-visible' : `pointer-events-auto flex flex-row flex-nowrap py-1 px-1 overflow-visible ${position === 'bottom' ? 'items-end' : 'items-start'}`;
  return <DockSpringContext.Provider value={{ registerItem, isTouchDevice, position, isVertical, fitScale }}><div ref={containerRef} className={outer}><div className={inner} style={{ filter: uiDropShadow }}>{children}</div></div></DockSpringContext.Provider>;
}
function MacDockItem({ id, onClick, onDoubleClick, onHoverEnter, onHoverLeave, buttonRef, suppressTooltip = false, active = false, disabled = false, label, shortcut, isDark, iconColor, accentDotColor, baseWidth = 26, baseHeight = 26, children }) {
  const dock = useContext(DockSpringContext), btnRef = useRef(null), [hovered, setHovered] = useState(false);
  const pos = dock?.position || 'top', isV = dock?.isVertical || false, sc = dock?.fitScale ?? 1;
  const w = isV ? Math.max(12, Math.round(Math.min(baseWidth, baseWidth > 28 ? 30 : 22) * sc)) : Math.max(12, Math.round(baseWidth * sc));
  const h = isV ? Math.max(12, Math.round(Math.min(baseHeight, 22) * sc)) : Math.max(12, Math.round(baseHeight * sc));
  const mx = isV ? 0 : Math.max(0.5, 2 * sc);
  useEffect(() => { if (dock && btnRef.current) dock.registerItem(id, btnRef.current, w, h); return () => { if (dock) dock.registerItem(id, null, w, h); }; }, [dock, id, w, h]);
  const setRefs = useCallback((el) => { btnRef.current = el; if (buttonRef) buttonRef.current = el; }, [buttonRef]);
  const col = iconColor || (isDark ? 'rgba(255,255,255,0.88)' : 'rgba(15,23,42,0.85)'), dot = accentDotColor || col;
  const orig = pos === 'top' ? 'top center' : pos === 'bottom' ? 'bottom center' : pos === 'right' ? 'right center' : 'left center';
  const dotCls = pos === 'top' ? '-bottom-1.5 left-1/2 -translate-x-1/2' : pos === 'bottom' ? '-top-1.5 left-1/2 -translate-x-1/2' : pos === 'right' ? '-left-1.5 top-1/2 -translate-y-1/2' : '-right-1.5 top-1/2 -translate-y-1/2';
  const tipCls = pos === 'top' ? 'top-full mt-2.5 left-1/2 -translate-x-1/2' : pos === 'bottom' ? 'bottom-full mb-2.5 left-1/2 -translate-x-1/2' : pos === 'right' ? 'right-full mr-2.5 top-1/2 -translate-y-1/2' : 'left-full ml-2.5 top-1/2 -translate-y-1/2';
  return (
    <button ref={setRefs} type="button" disabled={disabled} onClick={onClick} onDoubleClick={onDoubleClick} onMouseEnter={(e) => { setHovered(true); onHoverEnter?.(e); }} onMouseLeave={(e) => { setHovered(false); onHoverLeave?.(e); }} aria-label={label} className={`relative shrink-0 flex items-center justify-center bg-transparent border-0 outline-none select-none ${disabled ? 'opacity-30 cursor-not-allowed' : 'cursor-pointer'}`} style={{ width: `${w}px`, height: `${h}px`, marginLeft: `${mx}px`, marginRight: `${mx}px`, color: col, transformOrigin: orig, filter: active || hovered ? `drop-shadow(0 0 6px ${col}66)` : 'none' }}>
      <span className="w-[78%] h-[78%] flex items-center justify-center pointer-events-none">{children}</span>
      {active && <span className={`absolute ${dotCls} w-1 h-1 rounded-full pointer-events-none`} style={{ backgroundColor: dot, boxShadow: `0 0 6px ${dot}` }} />}
      {hovered && label && !suppressTooltip && !dock?.isTouchDevice && <span className={`pointer-events-none absolute ${tipCls} whitespace-nowrap px-2 py-0.5 rounded text-[11px] font-medium tracking-wide z-50 ${isDark ? 'bg-neutral-900/90 text-white' : 'bg-white/95 text-slate-900'}`} style={{ boxShadow: isDark ? '0 4px 12px rgba(0,0,0,0.45)' : '0 4px 12px rgba(15,23,42,0.14)' }}>{label}{shortcut ? <span className="ml-1.5 opacity-60 text-[10px]">{shortcut}</span> : null}</span>}
    </button>
  );
}

const SvgIcon = ({ sw = 1.7, sd, children }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={sd} className="w-full h-full">{children}</svg>;
const Icons = {
  select: <SvgIcon><path d="M5 3l14 9-6.5 1.5L9.5 20 5 3z" /></SvgIcon>,
  hand: <SvgIcon sw={1.6}><path d="M18 11V6a2 2 0 0 0-4 0v4M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" /></SvgIcon>,
  draw: <SvgIcon><path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5ZM15 5l4 4" /></SvgIcon>,
  pencil: <SvgIcon sw={1.6}><path d="M16.5 3.5l4 4L8 20l-5 1 1-5L16.5 3.5ZM13.5 6.5l4 4M4.5 15.5l4 4" /><path d="M11 9l-5 5" strokeDasharray="1.6 1.8" opacity="0.7" /></SvgIcon>,
  highlighter: <SvgIcon><path d="M9 11l-6 6v3h9l3-3M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" /></SvgIcon>,
  eraser: <SvgIcon><path d="M7 21h13M19.5 10.5 13 4a2.12 2.12 0 0 0-3 0L3.5 10.5a2.12 2.12 0 0 0 0 3L9 19h5l5.5-5.5a2.12 2.12 0 0 0 0-3ZM7 11l6 6" /></SvgIcon>,
  laser: <SvgIcon><circle cx="17" cy="7" r="2.2" fill="currentColor" /><path d="M4 20 15 9M17 2v1.5M22 7h-1.5M20.5 3.5l-1 1M20.5 10.5l-1-1" /></SvgIcon>,
  text: <SvgIcon sw={1.8}><path d="M5 6V4h14v2M12 4v16M9 20h6" /></SvgIcon>,
  arrow: <SvgIcon sw={1.8}><path d="M5 19L19 5M11 5h8v8" /></SvgIcon>,
  rect: <SvgIcon sw={1.8}><rect x="4" y="5" width="16" height="14" rx="2" /></SvgIcon>,
  circle: <SvgIcon sw={1.8}><ellipse cx="12" cy="12" rx="8.5" ry="7" /></SvgIcon>,
  coordGrid: <SvgIcon sw={2.1}><path d="M10 19V7M14 19V7M18 19V7M6 15h12M6 11h12M6 7h12" strokeWidth="0.9" opacity="0.55" /><path d="M6 21V3.5M3.5 6L6 3.5 8.5 6M3 19h17.5M18 16.5l2.5 2.5-2.5 2.5" /></SvgIcon>,
  insertSpace: <SvgIcon><path d="M4 12h16" strokeDasharray="2.5 2.5" /><path d="M12 3v5M9.5 5.5L12 3l2.5 2.5M12 21v-5M9.5 18.5L12 21l2.5-2.5" /></SvgIcon>,
  pagePrev: <SvgIcon sw={2}><path d="M15 18l-6-6 6-6" /></SvgIcon>,
  pageNext: <SvgIcon sw={2}><path d="M9 18l6-6-6-6" /></SvgIcon>,
  pageAdd: <SvgIcon sw={1.8}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M12 11v6M9 14h6" /></SvgIcon>,
  pages: <SvgIcon sw={1.6}><rect x="7" y="3" width="13" height="15" rx="2" /><path d="M4 7v12a2 2 0 0 0 2 2h10" /></SvgIcon>,
  hamburger: <SvgIcon sw={1.9}><path d="M4 6h16M4 12h16M4 18h16" /></SvgIcon>,
  dashDraw: <SvgIcon sw={2.4}><path d="M12 4.5c4.6-.4 7.8 3.2 7.5 7.5-.3 4.4-3.7 7.8-7.8 7.4-4.2-.4-7.4-3.6-7.2-7.6.2-4 3.4-7 7.5-7.3Z" /></SvgIcon>,
  dashDashed: <SvgIcon sw={2.2} sd="3.8 3.5"><circle cx="12" cy="12" r="7.5" /></SvgIcon>,
  dashDotted: <SvgIcon sw={2.4} sd="0.2 3.8"><circle cx="12" cy="12" r="7.5" /></SvgIcon>,
  dashSolid: <SvgIcon sw={2.1}><circle cx="12" cy="12" r="7.5" /></SvgIcon>,
  fillNone: <SvgIcon sw={1.6}><rect x="7" y="4.5" width="12" height="12" rx="1.8" opacity="0.55" /><rect x="4.5" y="7.5" width="12" height="12" rx="1.8" /></SvgIcon>,
  fillSemi: <SvgIcon sw={1.6}><rect x="7" y="4.5" width="12" height="12" rx="1.8" opacity="0.55" /><rect x="4.5" y="7.5" width="12" height="12" rx="1.8" fill="currentColor" fillOpacity="0.32" /></SvgIcon>,
  fillSolid: <SvgIcon sw={1.6}><rect x="7" y="4.5" width="12" height="12" rx="1.8" opacity="0.55" /><rect x="4.5" y="7.5" width="12" height="12" rx="1.8" fill="currentColor" fillOpacity="0.88" /></SvgIcon>,
  fillPattern: <SvgIcon sw={1.5}><rect x="7" y="4.5" width="12" height="12" rx="1.8" opacity="0.55" /><rect x="4.5" y="7.5" width="12" height="12" rx="1.8" /><path d="M5.5 14l6-6M7 18.5l8.5-8.5M11.5 18.5l4-4" strokeWidth="1.3" /></SvgIcon>,
  undo: <SvgIcon><path d="M9 14L4 9l5-5M20 20v-7a4 4 0 0 0-4-4H4" /></SvgIcon>,
  redo: <SvgIcon><path d="M15 14l5-5-5-5M4 20v-7a4 4 0 0 1 4-4h12" /></SvgIcon>,
  clear: <SvgIcon sw={1.6}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></SvgIcon>,
  zoomOut: <SvgIcon><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5M8 11h6" /></SvgIcon>,
  zoomIn: <SvgIcon><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5M11 8v6M8 11h6" /></SvgIcon>,
  zoomFit: <SvgIcon><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></SvgIcon>,
  zoomFitSelected: <SvgIcon><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /><rect x="8.5" y="8.5" width="7" height="7" rx="1" strokeDasharray="2 1.5" /></SvgIcon>,
  grid: <SvgIcon sw={1.6}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></SvgIcon>,
  sun: <SvgIcon><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></SvgIcon>,
  moon: <SvgIcon><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></SvgIcon>,
  focus: <SvgIcon sw={1.6}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></SvgIcon>,
  dockTop: <SvgIcon sw={1.6}><rect x="3" y="3" width="18" height="18" rx="2.5" /><path d="M7 7h10" strokeWidth="2.6" /></SvgIcon>,
  dockRight: <SvgIcon sw={1.6}><rect x="3" y="3" width="18" height="18" rx="2.5" /><path d="M17 7v10" strokeWidth="2.6" /></SvgIcon>,
  dockBottom: <SvgIcon sw={1.6}><rect x="3" y="3" width="18" height="18" rx="2.5" /><path d="M7 17h10" strokeWidth="2.6" /></SvgIcon>,
  dockLeft: <SvgIcon sw={1.6}><rect x="3" y="3" width="18" height="18" rx="2.5" /><path d="M7 7v10" strokeWidth="2.6" /></SvgIcon>,
  importMedia: <SvgIcon><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></SvgIcon>,
  newFile: <SvgIcon><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M12 11v6M9 14h6" /></SvgIcon>,
  open: <SvgIcon><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /></SvgIcon>,
  save: <SvgIcon><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8" /></SvgIcon>,
  exportPng: <SvgIcon sw={1.6}><rect x="3" y="3" width="18" height="18" rx="2.5" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" /></SvgIcon>,
  exportPdf: <SvgIcon sw={1.6}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 15h8M8 18h5" /></SvgIcon>,
};

class AppErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div className="w-screen h-screen bg-[#161616] text-white flex flex-col items-center justify-center p-6 text-center gap-3">
          <div className="text-sm font-semibold text-red-400">Whiteboard Error: {String(this.state.error?.message || this.state.error)}</div>
          <button type="button" onClick={() => this.setState({ error: null })} className="px-4 py-1.5 rounded bg-sky-500 text-xs font-semibold cursor-pointer">Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function WhiteboardCanvas() {
  const canvasRef = useRef(null), fileInputRef = useRef(null), mediaInputRef = useRef(null);
  const fileHandleRef = useRef(null), tauriFilePathRef = useRef(null);

  const pagesRef = useRef([createBlankPage('Page 1', null)]);
  const activePageIdxRef = useRef(0);
  const [pagesState, setPagesState] = useState(() => pagesRef.current);
  const [activePageIdx, setActivePageIdx] = useState(0);
  const [sections, setSections] = useState([]);
  const sectionsRef = useRef([]);
  const [pageOverviewOpen, setPageOverviewOpen] = useState(false);
  const pageOverviewOpenRef = useRef(false);
  const [selectedPageIds, setSelectedPageIds] = useState(() => new Set());
  const selectedPageIdsRef = useRef(new Set());
  const lastClickedPageIdRef = useRef(null);
  const sectionRenameStartRef = useRef(null);

  const [panelDrag, setPanelDrag] = useState(null);
  const panelDragRef = useRef(null);
  const suppressPageClickRef = useRef(0);

  const [theme, setTheme] = useState('dark-1');
  const [tool, setTool] = useState('draw');
  const [toolColors, setToolColors] = useState({ draw: 'ink', pencil: 'ink', highlighter: 'yellow', laser: 'red', shape: 'yellow' });
  const [swatchColors, setSwatchColors] = useState({ ...DEFAULT_SWATCH_COLORS });
  const [strokeSize, setStrokeSize] = useState(4);
  const [dashStyle, setDashStyle] = useState('solid');
  const [fillMode, setFillMode] = useState('none');
  const [gridMode, setGridMode] = useState('dots');
  const [dockPosition, setDockPosition] = useState('top');
  const [focusMode, setFocusMode] = useState(false);
  const [isHidingTransformUI, setIsHidingTransformUI] = useState(false);
  const [isMovingSelection, setIsMovingSelection] = useState(false);
  const [, setModelOverlayTick] = useState(0);
  const [zoomPercent, setZoomPercent] = useState(Math.round(DEFAULT_ZOOM * 100));
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [toast, setToast] = useState(null);
  const [showStartModal, setShowStartModal] = useState(true);
  const [startSearch, setStartSearch] = useState('');
  const [showNewBoardPrompt, setShowNewBoardPrompt] = useState(false);
  const [showExportPrompt, setShowExportPrompt] = useState(false);
  const [showClosePrompt, setShowClosePrompt] = useState(false);
  const [pendingImport, setPendingImport] = useState(null);
  const [recentFiles, setRecentFiles] = useState([]);
  const [editingText, setEditingText] = useState(null);

  const [editingModel, setEditingModel] = useState(null);
  const [selectedModelId, setSelectedModelId] = useState(null);
  const [modelAutoSpin, setModelAutoSpin] = useState(false);
  const [modelAutoPlayAnim, setModelAutoPlayAnim] = useState(false);
  const editingModelRef = useRef(null);
  const modelViewerCommitRef = useRef(null);
  const lastModelClickRef = useRef({ id: null, time: 0 });

  const [colorWheelOpen, setColorWheelOpen] = useState(false);
  const [colorWheelAnchor, setColorWheelAnchor] = useState(null);
  const [wheelSlotId, setWheelSlotId] = useState('custom');
  const swatchBtnRefs = useRef({});
  const wheelHoverTimerRef = useRef(null);
  const wheelHistoryPushedRef = useRef(false);
  const glbRecolorTimerRef = useRef(null);

  const [hamburgerOpen, setHamburgerOpen] = useState(false);
  const [hamburgerAnchor, setHamburgerAnchor] = useState(null);
  const hamburgerBtnRef = useRef(null), hamburgerOpenTimerRef = useRef(null), hamburgerCloseTimerRef = useRef(null);

  const [pieMenu, setPieMenu] = useState(null);
  const pieMenuRef = useRef(null), pieSelectTimerRef = useRef(null), piePendingIdxRef = useRef(-1), pieCloseTimerRef = useRef(null);
  const lastPointerPosRef = useRef({ x: 400, y: 300 }), penBarrelDownRef = useRef(false), spacePanLastPosRef = useRef(null);

  const editingTextRef = useRef(null), textAreaRef = useRef(null);
  const currentBoardIdRef = useRef(makeId()), currentBoardNameRef = useRef('Untitled');
  const showStartModalRef = useRef(true), showNewBoardPromptRef = useRef(false), showExportPromptRef = useRef(false);
  const showClosePromptRef = useRef(false), pendingImportRef = useRef(null), bypassCloseConfirmRef = useRef(false);
  const isDirtyRef = useRef(false), isAutoSavingRef = useRef(false);
  const shapeOriginRef = useRef(null), prevToolBeforeOneShotRef = useRef('draw'), ctrlTapCandidateRef = useRef(false);

  const activeColorKey = tool === 'highlighter' ? 'highlighter' : tool === 'laser' ? 'laser' : tool === 'pencil' ? 'pencil' : SHAPE_TOOL_IDS.includes(tool) ? 'shape' : 'draw';
  const colorId = toolColors[activeColorKey] || 'ink';

  const cameraRef = useRef({ x: 0, y: 0, zoom: DEFAULT_ZOOM });
  const strokesRef = useRef([]), activeStrokeRef = useRef(null), selectedIdsRef = useRef(new Set());
  const lassoRef = useRef(null), clipboardRef = useRef([]), pivotRef = useRef(null);
  const transformStateRef = useRef(null), dragOriginalStrokesRef = useRef(null);
  const insertSpaceRef = useRef(null), insertSpaceHoverYRef = useRef(null);
  // Unified chronological document history for strokes, pages & sections
  const docHistoryRef = useRef({ past: [], future: [] });
  const eraserTrailRef = useRef([]), erasedThisDragRef = useRef(false), preEraseSnapshotRef = useRef(null);
  const ctrlTempEraserRef = useRef(false), ctrlPrevToolRef = useRef('draw'), rightMouseEraserRef = useRef(false);
  const laserStrokesRef = useRef([]), activeLaserRef = useRef(null), laserLastActivityRef = useRef(0), laserHoverTrailRef = useRef([]);
  const holdTimerRef = useRef(null), holdAnchorRef = useRef(null);
  const isPanningRef = useRef(false), panStartRef = useRef({ x: 0, y: 0, camX: 0, camY: 0 });
  const activePointersRef = useRef(new Map()), pinchStateRef = useRef(null);
  const imageCacheRef = useRef(new Map()), needsRenderRef = useRef(true), toastTimerRef = useRef(null);

  const stateRef = useRef({ theme, tool, colorId, swatchColors, wheelSlotId, toolColors, strokeSize, dashStyle, fillMode, gridMode, dockPosition, isSpacePressed, focusMode, editingTextId: null, editingModelId: null });

  useEffect(() => {
    editingTextRef.current = editingText; editingModelRef.current = editingModel;
    showStartModalRef.current = showStartModal; showNewBoardPromptRef.current = showNewBoardPrompt;
    showExportPromptRef.current = showExportPrompt; showClosePromptRef.current = showClosePrompt;
    pendingImportRef.current = pendingImport;
    pieMenuRef.current = pieMenu; sectionsRef.current = sections; panelDragRef.current = panelDrag;
    pageOverviewOpenRef.current = pageOverviewOpen; selectedPageIdsRef.current = selectedPageIds;

    stateRef.current = { theme, tool, colorId, swatchColors, wheelSlotId, toolColors, strokeSize, dashStyle, fillMode, gridMode, dockPosition, isSpacePressed, focusMode, editingTextId: editingText && !editingText.isNew ? editingText.id : null, editingModelId: editingModel ? editingModel.id : null };
    if (tool !== 'insert-space') insertSpaceHoverYRef.current = null;
    needsRenderRef.current = true;
  }, [theme, tool, colorId, swatchColors, wheelSlotId, toolColors, strokeSize, dashStyle, fillMode, gridMode, dockPosition, isSpacePressed, focusMode, editingText, editingModel, showStartModal, showNewBoardPrompt, showExportPrompt, showClosePrompt, pendingImport, pieMenu, sections, panelDrag, pageOverviewOpen, selectedPageIds]);

  const bumpModelOverlay = useCallback(() => {
    if (selectedIdsRef.current.size === 1) setModelOverlayTick((t) => (t + 1) % 100000);
  }, []);

  useEffect(() => {
    const onMove = (e) => {
      lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
      if (stateRef.current.isSpacePressed && !showStartModalRef.current && !showNewBoardPromptRef.current && !showExportPromptRef.current && !showClosePromptRef.current && !pendingImportRef.current && !editingTextRef.current && !editingModelRef.current && !(pieMenuRef.current && !pieMenuRef.current.closing)) {
        if (spacePanLastPosRef.current) { cameraRef.current.x += e.clientX - spacePanLastPosRef.current.x; cameraRef.current.y += e.clientY - spacePanLastPosRef.current.y; needsRenderRef.current = true; }
        spacePanLastPosRef.current = { x: e.clientX, y: e.clientY };
      }
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = 'SrkNotes V3';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 44"><rect x="2" y="2" width="60" height="40" rx="4" fill="#161616" stroke="#38BDF8" stroke-width="4"/><path d="M14 28 L26 16 L36 25 L50 13" fill="none" stroke="#ffc034" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    let link = document.querySelector("link[rel~='icon']"); if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
    link.type = 'image/svg+xml'; link.href = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
  }, []);

  const showToast = useCallback((msg) => { setToast(msg); if (toastTimerRef.current) clearTimeout(toastTimerRef.current); toastTimerRef.current = setTimeout(() => setToast(null), 1700); }, []);
  const syncSelectedModelUI = useCallback(() => {
    if (selectedIdsRef.current.size === 1) {
      const onlyId = Array.from(selectedIdsRef.current)[0];
      const found = strokesRef.current.find((s) => s.id === onlyId && s.type === 'model3d');
      setSelectedModelId(found ? found.id : null);
      if (found) setModelOverlayTick((t) => (t + 1) % 100000);
    } else {
      setSelectedModelId(null);
    }
  }, []);
  const syncFlags = useCallback(() => { setCanUndo(docHistoryRef.current.past.length > 0); setCanRedo(docHistoryRef.current.future.length > 0); setZoomPercent(Math.round(cameraRef.current.zoom * 100)); syncSelectedModelUI(); }, [syncSelectedModelUI]);

  const ensureImageLoaded = useCallback((it) => { if ((it.type !== 'image' && it.type !== 'model3d') || !it.src) return; const cached = imageCacheRef.current.get(it.id); if (cached && cached.src === it.src) return; const img = new Image(); img.onload = () => { needsRenderRef.current = true; }; img.src = it.src; imageCacheRef.current.set(it.id, img); }, []);
  const saveToStorage = useCallback(() => { try { localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ theme: stateRef.current.theme, gridMode: stateRef.current.gridMode, dockPosition: stateRef.current.dockPosition, swatchColors: stateRef.current.swatchColors })); } catch {} }, []);

  const captureLiveModelsOnCurrentPage = useCallback(() => {
    let changed = false;
    const curTheme = stateRef.current.theme;
    const next = strokesRef.current.map((s) => {
      if (!isModelLivePlaying(s)) return s;
      const cap = captureBackgroundModelState(s, getAdaptiveColor(s.colorId, curTheme));
      if (!cap) return s;
      changed = true;
      const updated = { ...s, src: cap.src, orbitState: cap.orbitState, animState: cap.animState ?? s.animState };
      ensureImageLoaded(updated);
      return updated;
    });
    if (changed) strokesRef.current = next;
  }, [ensureImageLoaded]);

  const pruneBgModelsToCurrentPage = useCallback(() => {
    const keep = new Set();
    for (const s of strokesRef.current) {
      if (isModelLivePlaying(s)) keep.add(s.id);
    }
    pruneBackgroundModels(keep);
  }, []);

  const openModelEditor = useCallback((m, { spinOverride = null, playOverride = null } = {}) => {
    if (!m) return;
    const live = getBackgroundModelLiveState(m);
    const merged = {
      ...m,
      orbitState: live?.orbitState || m.orbitState,
      animState: live?.animState || m.animState,
    };
    selectedIdsRef.current.clear();
    pivotRef.current = null;
    setSelectedModelId(null);
    setModelAutoSpin(spinOverride !== null ? spinOverride : Boolean(merged.orbitState?.spinning));
    setModelAutoPlayAnim(
      playOverride !== null
        ? playOverride
        : Boolean(merged.animState?.hasAnimations && merged.animState?.playing)
    );
    setEditingModel(merged);
  }, []);

  const selectToolCleanly = useCallback((nextTool) => {
    if (editingModelRef.current) {
      modelViewerCommitRef.current?.();
      selectedIdsRef.current.clear();
      setSelectedModelId(null);
      pivotRef.current = null;
    }
    setTool(nextTool);
    needsRenderRef.current = true;
  }, []);

  useEffect(() => {
    const inkModels = strokesRef.current.filter((s) => s.type === 'model3d' && s.colorId === 'ink');
    if (!inkModels.length) return;
    const hex = getAdaptiveColor('ink', theme);
    let cancelled = false;

    let changedSync = false;
    strokesRef.current = strokesRef.current.map((s) => {
      if (s.type !== 'model3d' || s.colorId !== 'ink' || s.format === 'glb') return s;
      try {
        changedSync = true;
        const next = { ...s, src: renderObjToSnapshot(s.objText, hex, s.orbitState, 512, 512) };
        ensureImageLoaded(next);
        return next;
      } catch {
        return s;
      }
    });
    if (changedSync) needsRenderRef.current = true;

    const inkGlbs = inkModels.filter((s) => s.format === 'glb' && s.glbBase64);
    if (inkGlbs.length) {
      (async () => {
        for (const m of inkGlbs) {
          if (cancelled) return;
          try {
            const live = getBackgroundModelLiveState(m);
            const { dataUrl } = await renderModelToSnapshot(m, hex, live?.orbitState || m.orbitState, live?.animState?.time ?? m.animState?.time ?? 0, 512, 512);
            if (cancelled) return;
            strokesRef.current = strokesRef.current.map((s) => {
              if (s.id !== m.id) return s;
              const next = { ...s, src: dataUrl };
              ensureImageLoaded(next);
              return next;
            });
            needsRenderRef.current = true;
          } catch {}
        }
      })();
    }
    return () => { cancelled = true; };
  }, [theme, ensureImageLoaded]);

  // Unified Document History Helpers (strokes + pages + sections)
  const syncActivePageFromRefs = useCallback(() => {
    const idx = activePageIdxRef.current, pages = pagesRef.current;
    if (pages[idx]) pages[idx] = { ...pages[idx], strokes: strokesRef.current, camera: { ...cameraRef.current } };
  }, []);
  const syncPagesUI = useCallback(() => { setPagesState([...pagesRef.current]); setActivePageIdx(activePageIdxRef.current); }, []);

  const clonePagesMeta = (pages) => pages.map((p) => ({ ...p, camera: p.camera ? { ...p.camera } : { x: 0, y: 0, zoom: DEFAULT_ZOOM } }));
  const cloneSectionsMeta = (secs) => secs.map((s) => ({ ...s }));

  const pushDocHistory = useCallback((entry) => {
    docHistoryRef.current.past.push(entry);
    if (docHistoryRef.current.past.length > 120) docHistoryRef.current.past.shift();
    docHistoryRef.current.future = [];
  }, []);

  const applyStructureSnapshot = useCallback((pagesSnap, activeIdxSnap, secsSnap) => {
    const nextPages = clonePagesMeta(pagesSnap);
    const safeIdx = Math.max(0, Math.min(nextPages.length - 1, activeIdxSnap));
    pagesRef.current = nextPages;
    activePageIdxRef.current = safeIdx;
    const p = nextPages[safeIdx];
    strokesRef.current = p?.strokes || [];
    strokesRef.current.forEach(ensureImageLoaded);
    pruneBgModelsToCurrentPage();
    cameraRef.current = p?.camera ? { ...p.camera } : { x: 0, y: 0, zoom: DEFAULT_ZOOM };
    const nextSecs = cloneSectionsMeta(secsSnap);
    sectionsRef.current = nextSecs;
    setSections(nextSecs);
    selectedIdsRef.current.clear();
    pivotRef.current = null;
    setSelectedPageIds(new Set());
    setEditingText(null); setEditingModel(null); setModelAutoSpin(false); setModelAutoPlayAnim(false);
    isDirtyRef.current = true;
    syncPagesUI();
    syncFlags();
    needsRenderRef.current = true;
  }, [ensureImageLoaded, pruneBgModelsToCurrentPage, syncFlags, syncPagesUI]);

  const switchToPage = useCallback((targetIdx) => {
    const pages = pagesRef.current; if (targetIdx < 0 || targetIdx >= pages.length) return;
    if (editingModelRef.current) modelViewerCommitRef.current?.();
    captureLiveModelsOnCurrentPage();
    syncActivePageFromRefs(); activePageIdxRef.current = targetIdx;
    const p = pages[targetIdx];
    strokesRef.current = p.strokes || []; strokesRef.current.forEach(ensureImageLoaded);
    pruneBgModelsToCurrentPage();
    cameraRef.current = p.camera ? { ...p.camera } : { x: 0, y: 0, zoom: DEFAULT_ZOOM };
    selectedIdsRef.current.clear(); pivotRef.current = null; activeStrokeRef.current = null; lassoRef.current = null;
    setEditingText(null); setEditingModel(null); setModelAutoSpin(false); setModelAutoPlayAnim(false); syncPagesUI(); syncFlags(); needsRenderRef.current = true;
  }, [captureLiveModelsOnCurrentPage, ensureImageLoaded, pruneBgModelsToCurrentPage, syncActivePageFromRefs, syncFlags, syncPagesUI]);

  const handleAddBlankPage = useCallback(() => {
    syncActivePageFromRefs();
    const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
    const curPage = pagesRef.current[prevIdx], insertIdx = prevIdx + 1;
    const newPage = createBlankPage(`Page ${pagesRef.current.length + 1}`, curPage?.sectionId || null);
    const nextPages = [...pagesRef.current.slice(0, insertIdx), newPage, ...pagesRef.current.slice(insertIdx)];
    pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: clonePagesMeta(nextPages), nextActiveIdx: insertIdx, nextSections: prevSecs });
    pagesRef.current = nextPages;
    isDirtyRef.current = true; switchToPage(insertIdx); showToast(`Page ${insertIdx + 1} added`);
  }, [pushDocHistory, showToast, switchToPage, syncActivePageFromRefs]);

  const handlePrevPage = useCallback(() => { if (activePageIdxRef.current > 0) switchToPage(activePageIdxRef.current - 1); }, [switchToPage]);
  const handleNextPage = useCallback(() => { if (activePageIdxRef.current < pagesRef.current.length - 1) switchToPage(activePageIdxRef.current + 1); }, [switchToPage]);

  const handleDuplicatePage = useCallback((pageIdx) => {
    captureLiveModelsOnCurrentPage();
    syncActivePageFromRefs(); const src = pagesRef.current[pageIdx]; if (!src) return;
    const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
    const gMap = new Map();
    const cloned = (src.strokes || []).map((s) => {
      let gid; if (s.groupId) { if (!gMap.has(s.groupId)) gMap.set(s.groupId, `grp_${makeId()}`); gid = gMap.get(s.groupId); }
      const c = { ...cloneStrokeItem(s), id: makeId(), groupId: gid }; c.bounds = computeBounds(c); ensureImageLoaded(c); return c;
    });
    const dup = { id: makeId(), title: `${src.title || `Page ${pageIdx + 1}`} Copy`, strokes: cloned, camera: src.camera ? { ...src.camera } : { x: 0, y: 0, zoom: DEFAULT_ZOOM }, sectionId: src.sectionId || null };
    const ins = pageIdx + 1;
    const nextPages = [...pagesRef.current.slice(0, ins), dup, ...pagesRef.current.slice(ins)];
    pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: clonePagesMeta(nextPages), nextActiveIdx: ins, nextSections: prevSecs });
    pagesRef.current = nextPages;
    isDirtyRef.current = true; switchToPage(ins); showToast('Page Duplicated');
  }, [captureLiveModelsOnCurrentPage, ensureImageLoaded, pushDocHistory, showToast, switchToPage, syncActivePageFromRefs]);

  const handleDeletePagesByIds = useCallback((idsToDeleteSet) => {
    if (!idsToDeleteSet || !idsToDeleteSet.size) return;
    captureLiveModelsOnCurrentPage();
    syncActivePageFromRefs();
    const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
    const activeId = pagesRef.current[prevIdx]?.id;
    let remaining = pagesRef.current.filter((p) => !idsToDeleteSet.has(p.id));
    let nextIdx = 0;
    if (remaining.length === 0) {
      remaining = [createBlankPage('Page 1', null)];
      nextIdx = 0;
    } else if (idsToDeleteSet.has(activeId)) {
      const firstDelIdx = pagesRef.current.findIndex((p) => idsToDeleteSet.has(p.id));
      nextIdx = Math.max(0, Math.min(remaining.length - 1, firstDelIdx));
    } else {
      nextIdx = Math.max(0, remaining.findIndex((p) => p.id === activeId));
    }
    pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: clonePagesMeta(remaining), nextActiveIdx: nextIdx, nextSections: prevSecs });
    pagesRef.current = remaining;
    setSelectedPageIds(new Set());
    lastClickedPageIdRef.current = null;
    isDirtyRef.current = true;
    switchToPage(nextIdx);
    showToast(idsToDeleteSet.size > 1 ? `Deleted ${idsToDeleteSet.size} pages` : 'Page Deleted');
  }, [captureLiveModelsOnCurrentPage, pushDocHistory, showToast, switchToPage, syncActivePageFromRefs]);

  const handleDeletePage = useCallback((pageIdx) => {
    const target = pagesRef.current[pageIdx];
    if (!target) return;
    handleDeletePagesByIds(new Set([target.id]));
  }, [handleDeletePagesByIds]);

  const handleReorderPage = useCallback((sourceId, targetId, targetSectionId = undefined) => {
    if (!sourceId || sourceId === targetId) return;
    syncActivePageFromRefs();
    const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
    const activeId = pagesRef.current[prevIdx]?.id, list = [...pagesRef.current], fromIdx = list.findIndex((p) => p.id === sourceId);
    if (fromIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    const updatedMoved = { ...moved };
    if (targetSectionId !== undefined) updatedMoved.sectionId = targetSectionId;
    if (targetId) {
      const toIdx = list.findIndex((p) => p.id === targetId);
      if (toIdx !== -1) { if (targetSectionId === undefined) updatedMoved.sectionId = list[toIdx].sectionId || null; list.splice(toIdx, 0, updatedMoved); } else list.push(updatedMoved);
    } else list.push(updatedMoved);
    const nextIdx = Math.max(0, list.findIndex((p) => p.id === activeId));
    pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: clonePagesMeta(list), nextActiveIdx: nextIdx, nextSections: prevSecs });
    pagesRef.current = list; activePageIdxRef.current = nextIdx;
    isDirtyRef.current = true; syncPagesUI(); syncFlags();
  }, [pushDocHistory, syncActivePageFromRefs, syncFlags, syncPagesUI]);

  const handleReorderSection = useCallback((sourceSecId, targetSecId) => {
    if (!sourceSecId || !targetSecId || sourceSecId === targetSecId) return;
    syncActivePageFromRefs();
    const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
    const list = [...prevSecs], fromIdx = list.findIndex((s) => s.id === sourceSecId), toIdx = list.findIndex((s) => s.id === targetSecId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1); list.splice(toIdx, 0, moved);
    pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: prevPages, nextActiveIdx: prevIdx, nextSections: cloneSectionsMeta(list) });
    sectionsRef.current = list; setSections(list); isDirtyRef.current = true; syncFlags();
  }, [pushDocHistory, syncActivePageFromRefs, syncFlags]);

  const handleCreateSection = useCallback(() => {
    syncActivePageFromRefs();
    const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
    const nextSecs = [...prevSecs, { id: `sec_${makeId()}`, name: `Section ${prevSecs.length + 1}`, collapsed: false }];
    pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: prevPages, nextActiveIdx: prevIdx, nextSections: cloneSectionsMeta(nextSecs) });
    sectionsRef.current = nextSecs; setSections(nextSecs); isDirtyRef.current = true; syncFlags();
  }, [pushDocHistory, syncActivePageFromRefs, syncFlags]);

  const handleToggleSection = useCallback((secId) => setSections((prev) => prev.map((s) => (s.id === secId ? { ...s, collapsed: !s.collapsed } : s))), []);
  const handleRenameSectionLive = useCallback((secId, name) => { setSections((prev) => prev.map((s) => (s.id === secId ? { ...s, name } : s))); isDirtyRef.current = true; }, []);
  const handleCommitSectionRename = useCallback((secId, finalName) => {
    const startSnap = sectionRenameStartRef.current;
    sectionRenameStartRef.current = null;
    if (!startSnap || startSnap.id !== secId || startSnap.name === finalName) return;
    syncActivePageFromRefs();
    const pagesSnap = clonePagesMeta(pagesRef.current), curIdx = activePageIdxRef.current;
    const prevSecs = cloneSectionsMeta(sectionsRef.current.map((s) => (s.id === secId ? { ...s, name: startSnap.name } : s)));
    const nextSecs = cloneSectionsMeta(sectionsRef.current.map((s) => (s.id === secId ? { ...s, name: finalName } : s)));
    pushDocHistory({ kind: 'structure', prevPages: pagesSnap, prevActiveIdx: curIdx, prevSections: prevSecs, nextPages: pagesSnap, nextActiveIdx: curIdx, nextSections: nextSecs });
    sectionsRef.current = nextSecs; setSections(nextSecs); syncFlags();
  }, [pushDocHistory, syncActivePageFromRefs, syncFlags]);

  const handleDeleteSection = useCallback((secId) => {
    syncActivePageFromRefs();
    const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
    const nextPages = pagesRef.current.map((p) => (p.sectionId === secId ? { ...p, sectionId: null } : p));
    const nextSecs = prevSecs.filter((s) => s.id !== secId);
    pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: clonePagesMeta(nextPages), nextActiveIdx: prevIdx, nextSections: cloneSectionsMeta(nextSecs) });
    pagesRef.current = nextPages; sectionsRef.current = nextSecs; setSections(nextSecs); isDirtyRef.current = true; syncPagesUI(); syncFlags();
  }, [pushDocHistory, syncActivePageFromRefs, syncFlags, syncPagesUI]);

  const handleMovePageToSection = useCallback((pageId, secId) => {
    syncActivePageFromRefs();
    const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
    const nextPages = pagesRef.current.map((p) => (p.id === pageId ? { ...p, sectionId: secId || null } : p));
    pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: clonePagesMeta(nextPages), nextActiveIdx: prevIdx, nextSections: prevSecs });
    pagesRef.current = nextPages; isDirtyRef.current = true; syncPagesUI(); syncFlags();
  }, [pushDocHistory, syncActivePageFromRefs, syncFlags, syncPagesUI]);

  // Pointer-Based Drag & Drop for Pages & Sections
  useEffect(() => {
    if (!panelDrag) return;
    const findDropTarget = (x, y, kind, sourceId) => {
      const els = document.elementsFromPoint(x, y);
      if (kind === 'page') {
        for (const el of els) { const pid = el.getAttribute?.('data-drop-page-id'); if (pid && pid !== sourceId) return { type: 'page', id: pid }; }
        for (const el of els) {
          const sid = el.getAttribute?.('data-drop-section-id'); if (sid) return { type: 'section', id: sid };
          if (el.getAttribute?.('data-drop-ungrouped') === 'true') return { type: 'ungrouped', id: null };
        }
      } else if (kind === 'section') {
        for (const el of els) { const sid = el.getAttribute?.('data-drop-section-id'); if (sid && sid !== sourceId) return { type: 'section', id: sid }; }
      }
      return null;
    };
    const onMove = (e) => {
      const cur = panelDragRef.current; if (!cur) return;
      const isActive = cur.active || Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY) > 6;
      const target = isActive ? findDropTarget(e.clientX, e.clientY, cur.kind, cur.id) : null;
      setPanelDrag((prev) => (prev ? { ...prev, curX: e.clientX, curY: e.clientY, active: isActive, target } : null));
    };
    const onUp = () => {
      const cur = panelDragRef.current; setPanelDrag(null);
      if (!cur || !cur.active) return;
      suppressPageClickRef.current = performance.now();
      if (!cur.target) return;
      if (cur.kind === 'page') {
        if (cur.target.type === 'page') handleReorderPage(cur.id, cur.target.id);
        else if (cur.target.type === 'section') handleReorderPage(cur.id, null, cur.target.id);
        else if (cur.target.type === 'ungrouped') handleReorderPage(cur.id, null, null);
      } else if (cur.kind === 'section' && cur.target.type === 'section') {
        handleReorderSection(cur.id, cur.target.id);
      }
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); };
  }, [Boolean(panelDrag), handleReorderPage, handleReorderSection]);

  const registerRecentFile = useCallback(async ({ name, filePath = null, handle = null }) => {
    if (!filePath && !handle) return;
    const refId = filePath ? `path:${filePath}` : `handle:${name}_${Date.now().toString(36)}`;
    currentBoardNameRef.current = name || getFileNameFromPath(filePath);
    if (handle) await idbPutHandle(refId, handle);
    const entry = { id: refId, name: currentBoardNameRef.current, filePath: filePath || null, hasHandle: Boolean(handle), updatedAt: Date.now() };
    const existing = loadRecentFilesList().filter((it) => !(filePath && it.filePath === filePath) && !(handle && !filePath && it.name === entry.name && it.hasHandle) && it.id !== entry.id);
    setRecentFiles(saveRecentFilesList([entry, ...existing]));
  }, []);
  const removeRecentFile = useCallback(async (id) => { setRecentFiles(saveRecentFilesList(loadRecentFilesList().filter((i) => i.id !== id))); await idbDeleteHandle(id); }, []);
  const refreshRecentFiles = useCallback(async () => {
    const list = loadRecentFilesList(), tauri = getTauriApi(); if (!tauri?.fs?.exists) { setRecentFiles(list); return; }
    const valid = []; for (const it of list) { if (!it.filePath) { valid.push(it); continue; } try { if (await tauri.fs.exists(it.filePath)) valid.push(it); } catch { valid.push(it); } }
    setRecentFiles(saveRecentFilesList(valid));
  }, []);

  const commitStrokes = useCallback((nextStrokes) => {
    const pageId = pagesRef.current[activePageIdxRef.current]?.id;
    pushDocHistory({ kind: 'strokes', pageId, prevStrokes: strokesRef.current, nextStrokes });
    strokesRef.current = nextStrokes;
    if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = nextStrokes;
    isDirtyRef.current = true; needsRenderRef.current = true; syncFlags();
  }, [pushDocHistory, syncFlags]);

  const handleZoomFit = useCallback(() => {
    const b = getCombinedBounds(strokesRef.current);
    if (!b) { cameraRef.current = { x: 0, y: 0, zoom: DEFAULT_ZOOM }; needsRenderRef.current = true; syncFlags(); return; }
    const pad = 80, bw = Math.max(10, b.maxX - b.minX), bh = Math.max(10, b.maxY - b.minY);
    const zoom = Math.max(0.1, Math.min(3, Math.min(Math.max(100, window.innerWidth - pad * 2) / bw, Math.max(100, window.innerHeight - pad * 2) / bh)));
    cameraRef.current = { zoom, x: window.innerWidth * 0.5 - (b.minX + b.maxX) * 0.5 * zoom, y: window.innerHeight * 0.5 - (b.minY + b.maxY) * 0.5 * zoom };
    needsRenderRef.current = true; syncFlags();
  }, [syncFlags]);

  const loadParsedBoard = useCallback((parsed, displayName, { autoFit = false } = {}) => {
    pruneBackgroundModels(new Set());
    if (parsed.theme && CANVAS_THEMES[parsed.theme]) setTheme(parsed.theme);
    if (parsed.gridMode) setGridMode(parsed.gridMode);
    if (DOCK_POSITIONS.includes(parsed.dockPosition)) setDockPosition(parsed.dockPosition);
    const loadedSections = Array.isArray(parsed.sections) ? parsed.sections : [];
    setSections(loadedSections); sectionsRef.current = loadedSections;

    let loadedPages;
    if (Array.isArray(parsed.pages) && parsed.pages.length > 0) {
      loadedPages = parsed.pages.map((p, idx) => ({
        id: p.id || makeId(), title: p.title || `Page ${idx + 1}`, sectionId: p.sectionId || null,
        camera: p.camera && typeof p.camera.zoom === 'number' ? { ...p.camera } : { x: 0, y: 0, zoom: DEFAULT_ZOOM },
        strokes: Array.isArray(p.strokes) ? p.strokes.map((s) => { const it = { ...s, bounds: computeBounds(s) }; ensureImageLoaded(it); return it; }) : [],
      }));
    } else {
      const legacy = Array.isArray(parsed.strokes) ? parsed.strokes.map((s) => { const it = { ...s, bounds: computeBounds(s) }; ensureImageLoaded(it); return it; }) : [];
      loadedPages = [{ id: makeId(), title: 'Page 1', sectionId: null, camera: parsed.camera && typeof parsed.camera.zoom === 'number' ? { ...parsed.camera } : { x: 0, y: 0, zoom: DEFAULT_ZOOM }, strokes: legacy }];
    }
    const startIdx = Math.max(0, Math.min(loadedPages.length - 1, Number(parsed.activePageIndex) || 0));
    pagesRef.current = loadedPages; activePageIdxRef.current = startIdx;
    docHistoryRef.current = { past: [], future: [] };
    strokesRef.current = loadedPages[startIdx].strokes; cameraRef.current = { ...loadedPages[startIdx].camera };
    selectedIdsRef.current.clear(); pivotRef.current = null;
    setSelectedPageIds(new Set()); lastClickedPageIdRef.current = null;
    setEditingModel(null); setModelAutoSpin(false); setModelAutoPlayAnim(false);
    currentBoardIdRef.current = makeId(); currentBoardNameRef.current = displayName || 'Untitled';
    isDirtyRef.current = false; setShowStartModal(false); syncPagesUI();
    if (autoFit) handleZoomFit(); else { syncFlags(); needsRenderRef.current = true; }
    showToast(`Opened: ${currentBoardNameRef.current}`);
  }, [ensureImageLoaded, handleZoomFit, showToast, syncFlags, syncPagesUI]);

  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY) || '{}');
      if (p.theme && CANVAS_THEMES[p.theme]) setTheme(p.theme);
      if (['none', 'dots', 'lines'].includes(p.gridMode)) setGridMode(p.gridMode);
      if (DOCK_POSITIONS.includes(p.dockPosition)) setDockPosition(p.dockPosition);
      if (p.swatchColors && typeof p.swatchColors === 'object') {
        setSwatchColors((prev) => ({
          yellow: isHexColor(p.swatchColors.yellow) ? p.swatchColors.yellow : prev.yellow,
          green: isHexColor(p.swatchColors.green) ? p.swatchColors.green : prev.green,
          pink: isHexColor(p.swatchColors.pink) ? p.swatchColors.pink : prev.pink,
          custom: isHexColor(p.swatchColors.custom) ? p.swatchColors.custom : prev.custom,
        }));
      } else if (isHexColor(p.customColorHex)) {
        setSwatchColors((prev) => ({ ...prev, custom: p.customColorHex }));
      }
    } catch {}
    refreshRecentFiles(); syncFlags(); needsRenderRef.current = true;

    const openDirect = async (rawPayload) => {
      if (!rawPayload) return;
      const tauri = getTauriApi();
      const inv = tauri?.core?.invoke || tauri?.tauri?.invoke;
      let fp = typeof rawPayload === 'string' ? normalizeLaunchPath(rawPayload) : normalizeLaunchPath(rawPayload?.path || '');
      let textContent = typeof rawPayload === 'object' && typeof rawPayload?.content === 'string' ? rawPayload.content : null;

      if (!textContent && fp && tauri?.fs?.readTextFile) {
        try { textContent = await tauri.fs.readTextFile(fp); } catch {}
      }
      if (!textContent && fp && inv) {
        for (const cmd of ['read_opened_file', 'read_file_text', 'get_opened_file_content']) {
          try {
            const res = await inv(cmd, { path: fp }).catch(() => null);
            if (typeof res === 'string' && res.trim().startsWith('{')) { textContent = res; break; }
          } catch {}
        }
      }
      if (!textContent) {
        if (fp) showToast('Could not read opened file');
        return;
      }
      try {
        const parsed = JSON.parse(textContent);
        if (fp) { tauriFilePathRef.current = fp; fileHandleRef.current = null; }
        const name = fp ? getFileNameFromPath(fp) : (rawPayload?.name || 'Opened Board');
        loadParsedBoard(parsed, name, { autoFit: true });
        if (fp) await registerRecentFile({ name, filePath: fp });
      } catch {
        showToast('Invalid .srknotes file');
      }
    };

    if (typeof window !== 'undefined' && window.launchQueue?.setConsumer) {
      window.launchQueue.setConsumer(async (lp) => {
        const h = lp?.files?.[0]; if (!h) return;
        try {
          const parsed = JSON.parse(await (await h.getFile()).text());
          fileHandleRef.current = h; tauriFilePathRef.current = null;
          loadParsedBoard(parsed, h.name, { autoFit: true });
          await registerRecentFile({ name: h.name, handle: h });
        } catch {}
      });
    }

    let unlistenOpen = null, unlistenSingle = null, unlistenClose = null;
    (async () => {
      if (window.__LAUNCH_FILE_CONTENT__) {
        await openDirect({ path: window.__LAUNCH_FILE__ || '', content: window.__LAUNCH_FILE_CONTENT__ });
        return;
      }
      const params = new URLSearchParams(window.location.search);
      const dp = window.__LAUNCH_FILE__ || params.get('file') || params.get('open');
      if (dp) { await openDirect(dp); return; }

      const tauri = getTauriApi(); if (!tauri) return;
      try {
        const inv = tauri.core?.invoke || tauri.tauri?.invoke;
        const p = inv ? await inv('get_opened_file').catch(() => null) : null;
        if (p) { await openDirect(p); return; }
      } catch {}
      try {
        if (tauri.cli?.getMatches) {
          const m = await tauri.cli.getMatches();
          const p = m?.args?.file?.value || m?.args?.path?.value || m?.args?.[0]?.value;
          if (typeof p === 'string' && p.trim()) { await openDirect(p); return; }
        }
      } catch {}
      try {
        if (tauri.event?.listen) {
          unlistenOpen = await tauri.event.listen('open-file', (ev) => {
            const payload = ev.payload;
            if (payload) openDirect(typeof payload === 'string' ? payload : payload?.path ? payload : payload?.file);
          });
          unlistenSingle = await tauri.event.listen('single-instance', (ev) => {
            const args = ev.payload?.args || ev.payload;
            if (Array.isArray(args)) {
              const found = args.find((a) => typeof a === 'string' && /\.(srknotes|json)["']?$/i.test(a.trim()));
              if (found) openDirect(found);
            }
          });
        }
      } catch {}
      try {
        const win = tauri.window?.getCurrentWindow?.() || tauri.webviewWindow?.getCurrentWebviewWindow?.() || tauri.window?.appWindow;
        if (win?.onCloseRequested) {
          unlistenClose = await win.onCloseRequested((event) => {
            if (bypassCloseConfirmRef.current) return;
            if (isDirtyRef.current) {
              event.preventDefault();
              setShowClosePrompt(true);
            }
          });
        }
      } catch {}
    })();

    const onBeforeUnload = (e) => {
      if (bypassCloseConfirmRef.current) return;
      if (isDirtyRef.current) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (typeof unlistenOpen === 'function') unlistenOpen();
      if (typeof unlistenSingle === 'function') unlistenSingle();
      if (typeof unlistenClose === 'function') unlistenClose();
      if (glbRecolorTimerRef.current) clearTimeout(glbRecolorTimerRef.current);
      if (wheelHoverTimerRef.current) clearTimeout(wheelHoverTimerRef.current);
      pruneBackgroundModels(new Set());
    };
  }, [loadParsedBoard, refreshRecentFiles, registerRecentFile, showToast, syncFlags]);

  const performTauriWindowClose = useCallback(async () => {
    bypassCloseConfirmRef.current = true;
    setShowClosePrompt(false);
    const tauri = getTauriApi();
    const win = tauri?.window?.getCurrentWindow?.() || tauri?.webviewWindow?.getCurrentWebviewWindow?.() || tauri?.window?.appWindow;
    if (win?.destroy) { try { await win.destroy(); return; } catch {} }
    if (win?.close) { try { await win.close(); return; } catch {} }
    window.close();
  }, []);

  const resetCanvasState = useCallback(() => {
    pruneBackgroundModels(new Set());
    currentBoardIdRef.current = makeId(); currentBoardNameRef.current = 'Untitled'; fileHandleRef.current = null; tauriFilePathRef.current = null;
    const first = createBlankPage('Page 1', null);
    pagesRef.current = [first]; activePageIdxRef.current = 0; setSections([]); sectionsRef.current = [];
    docHistoryRef.current = { past: [], future: [] };
    strokesRef.current = first.strokes; cameraRef.current = { ...first.camera };
    selectedIdsRef.current.clear(); pivotRef.current = null; isDirtyRef.current = false;
    setSelectedPageIds(new Set()); lastClickedPageIdRef.current = null;
    setPageOverviewOpen(false); setColorWheelOpen(false);
    setEditingModel(null); setModelAutoSpin(false); setModelAutoPlayAnim(false);
    syncPagesUI(); syncFlags(); needsRenderRef.current = true;
  }, [syncFlags, syncPagesUI]);

  const handleCreateNewBoard = useCallback(() => { const wasOn = !showStartModalRef.current; resetCanvasState(); setShowStartModal(false); setShowNewBoardPrompt(false); if (wasOn) showToast('New Board'); }, [resetCanvasState, showToast]);
  const handleResetToStartScreen = useCallback(() => { resetCanvasState(); setShowNewBoardPrompt(false); refreshRecentFiles(); setStartSearch(''); setShowStartModal(true); }, [refreshRecentFiles, resetCanvasState]);
  const handleRequestNewBoard = useCallback(() => { syncActivePageFromRefs(); if (pagesRef.current.some((p) => p.strokes.length > 0) || isDirtyRef.current) setShowNewBoardPrompt(true); else handleResetToStartScreen(); }, [handleResetToStartScreen, syncActivePageFromRefs]);

  const handleOpenRecentBoard = useCallback(async (entry) => {
    if (!entry) return; const tauri = getTauriApi();
    if (entry.filePath && tauri?.fs?.readTextFile) {
      try {
        if (tauri.fs.exists && !(await tauri.fs.exists(entry.filePath))) { await removeRecentFile(entry.id); showToast('File deleted from drive'); return; }
        const parsed = JSON.parse(await tauri.fs.readTextFile(entry.filePath)); tauriFilePathRef.current = entry.filePath; fileHandleRef.current = null;
        const name = getFileNameFromPath(entry.filePath); loadParsedBoard(parsed, name); await registerRecentFile({ name, filePath: entry.filePath }); return;
      } catch { await removeRecentFile(entry.id); showToast('File no longer exists'); return; }
    }
    if (entry.hasHandle) {
      try {
        const handle = await idbGetHandle(entry.id); if (!handle) { await removeRecentFile(entry.id); showToast('File reference expired'); return; }
        if (handle.queryPermission && handle.requestPermission && (await handle.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await handle.requestPermission({ mode: 'readwrite' })) !== 'granted') { showToast('Permission denied'); return; }
        const parsed = JSON.parse(await (await handle.getFile()).text()); fileHandleRef.current = handle; tauriFilePathRef.current = null;
        loadParsedBoard(parsed, handle.name); await registerRecentFile({ name: handle.name, handle }); return;
      } catch { await removeRecentFile(entry.id); showToast('File deleted or moved'); return; }
    }
    await removeRecentFile(entry.id); showToast('File not found');
  }, [loadParsedBoard, registerRecentFile, removeRecentFile, showToast]);

  useEffect(() => { saveToStorage(); }, [theme, gridMode, dockPosition, swatchColors, saveToStorage]);
  const screenToWorld = useCallback((sx, sy) => ({ x: (sx - cameraRef.current.x) / cameraRef.current.zoom, y: (sy - cameraRef.current.y) / cameraRef.current.zoom }), []);

  const activateShapeTool = useCallback((shapeTool, { oneShot = false, toastLabel = null } = {}) => {
    if (editingModelRef.current) {
      modelViewerCommitRef.current?.();
      selectedIdsRef.current.clear();
      setSelectedModelId(null);
      pivotRef.current = null;
    }
    if (oneShot && !['rect', 'circle', 'coord-grid'].includes(stateRef.current.tool)) prevToolBeforeOneShotRef.current = stateRef.current.tool;
    const c = getContrastingShapeColor(stateRef.current.toolColors.draw, stateRef.current.toolColors.shape);
    setToolColors((prev) => (prev.shape === c ? prev : { ...prev, shape: c })); setTool(shapeTool); if (toastLabel) showToast(toastLabel);
  }, [showToast]);

  const clearPieTimers = useCallback(() => { if (pieSelectTimerRef.current) { clearTimeout(pieSelectTimerRef.current); pieSelectTimerRef.current = null; } if (pieCloseTimerRef.current) { clearTimeout(pieCloseTimerRef.current); pieCloseTimerRef.current = null; } piePendingIdxRef.current = -1; }, []);
  const closePieMenuClockwise = useCallback(() => {
    if (pieSelectTimerRef.current) { clearTimeout(pieSelectTimerRef.current); pieSelectTimerRef.current = null; }
    piePendingIdxRef.current = -1; if (!pieMenuRef.current || pieMenuRef.current.closing) return;
    setPieMenu((prev) => (prev ? { ...prev, closing: true } : null));
    if (pieCloseTimerRef.current) clearTimeout(pieCloseTimerRef.current);
    pieCloseTimerRef.current = setTimeout(() => { pieCloseTimerRef.current = null; setPieMenu(null); }, 540);
  }, []);
  const openPieMenuAt = useCallback((x, y, triggeredBy) => {
    if (editingModelRef.current) {
      modelViewerCommitRef.current?.();
      selectedIdsRef.current.clear();
      setSelectedModelId(null);
      pivotRef.current = null;
    }
    clearPieTimers();
    setPieMenu({ x, y, activeIndex: -1, triggeredBy, closing: false, key: Date.now() });
  }, [clearPieTimers]);
  const selectToolFromPie = useCallback((id) => {
    laserHoverTrailRef.current = []; if (activeLaserRef.current) { laserStrokesRef.current.push(activeLaserRef.current); activeLaserRef.current = null; laserLastActivityRef.current = performance.now(); }
    if (id === 'arrow') activateShapeTool('arrow', { oneShot: false, toastLabel: 'Arrow Tool' });
    else if (id === 'rect') activateShapeTool('rect', { oneShot: true, toastLabel: 'Rectangle (1x)' });
    else if (id === 'circle') activateShapeTool('circle', { oneShot: true, toastLabel: 'Ellipse (1x)' });
    else if (id === 'coord-grid') activateShapeTool('coord-grid', { oneShot: true, toastLabel: 'Coordinate Grid' });
    else selectToolCleanly(id);
    needsRenderRef.current = true; closePieMenuClockwise();
  }, [activateShapeTool, closePieMenuClockwise, selectToolCleanly]);
  useEffect(() => () => clearPieTimers(), [clearPieTimers]);

  const clearHamburgerTimers = useCallback(() => { if (hamburgerOpenTimerRef.current) { clearTimeout(hamburgerOpenTimerRef.current); hamburgerOpenTimerRef.current = null; } if (hamburgerCloseTimerRef.current) { clearTimeout(hamburgerCloseTimerRef.current); hamburgerCloseTimerRef.current = null; } }, []);
  const isUserActivelyDrawing = useCallback(() => Boolean(activeStrokeRef.current || activeLaserRef.current || isPanningRef.current || transformStateRef.current || insertSpaceRef.current || lassoRef.current || preEraseSnapshotRef.current !== null || editingTextRef.current), []);
  const openHamburgerAtButton = useCallback(() => { if (hamburgerBtnRef.current) { const r = hamburgerBtnRef.current.getBoundingClientRect(); setHamburgerAnchor({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }); } setHamburgerOpen(true); }, []);
  const handleHamburgerButtonEnter = useCallback((e) => {
    if (hamburgerCloseTimerRef.current) { clearTimeout(hamburgerCloseTimerRef.current); hamburgerCloseTimerRef.current = null; }
    if (hamburgerOpen || e.buttons !== 0 || isUserActivelyDrawing()) return;
    if (hamburgerOpenTimerRef.current) clearTimeout(hamburgerOpenTimerRef.current);
    hamburgerOpenTimerRef.current = setTimeout(() => { hamburgerOpenTimerRef.current = null; if (!isUserActivelyDrawing()) openHamburgerAtButton(); }, 500);
  }, [hamburgerOpen, isUserActivelyDrawing, openHamburgerAtButton]);
  const scheduleHamburgerClose = useCallback(() => {
    if (hamburgerOpenTimerRef.current) { clearTimeout(hamburgerOpenTimerRef.current); hamburgerOpenTimerRef.current = null; }
    if (hamburgerCloseTimerRef.current) clearTimeout(hamburgerCloseTimerRef.current);
    hamburgerCloseTimerRef.current = setTimeout(() => { hamburgerCloseTimerRef.current = null; setHamburgerOpen(false); }, 150);
  }, []);
  const handleHamburgerPanelEnter = useCallback(() => { if (hamburgerCloseTimerRef.current) { clearTimeout(hamburgerCloseTimerRef.current); hamburgerCloseTimerRef.current = null; } }, []);
  const handleHamburgerToggleClick = useCallback(() => { clearHamburgerTimers(); if (hamburgerOpen) setHamburgerOpen(false); else openHamburgerAtButton(); }, [clearHamburgerTimers, hamburgerOpen, openHamburgerAtButton]);
  useEffect(() => { if (focusMode) { clearHamburgerTimers(); setHamburgerOpen(false); setPageOverviewOpen(false); setColorWheelOpen(false); } }, [focusMode, clearHamburgerTimers]);
  useEffect(() => () => clearHamburgerTimers(), [clearHamburgerTimers]);

  const stopModelBackgroundField = useCallback((modelId, field) => {
    const curTheme = stateRef.current.theme;
    const updated = strokesRef.current.map((s) => {
      if (s.id !== modelId || s.type !== 'model3d') return s;
      const cap = captureBackgroundModelState(s, getAdaptiveColor(s.colorId, curTheme));
      const nextOrbit = { ...(cap?.orbitState || s.orbitState || {}) };
      const nextAnim = s.animState ? { ...(cap?.animState || s.animState) } : undefined;
      if (field === 'spin') nextOrbit.spinning = false;
      if (field === 'anim' && nextAnim) nextAnim.playing = false;
      const stillLive = Boolean(nextOrbit.spinning) || Boolean(nextAnim?.hasAnimations && nextAnim?.playing);
      if (stillLive) syncBackgroundModelState(s.id, nextOrbit, nextAnim);
      else disposeBackgroundModel(s.id);
      const next = { ...s, src: cap?.src || s.src, orbitState: nextOrbit, animState: nextAnim };
      ensureImageLoaded(next);
      return next;
    });
    commitStrokes(updated);
    bumpModelOverlay();
    needsRenderRef.current = true;
  }, [bumpModelOverlay, commitStrokes, ensureImageLoaded]);

  const refreshGlbSnapshotsForIds = useCallback((idsToRefresh, colorIdToUse) => {
    if (!idsToRefresh.length) return;
    const hex = getAdaptiveColor(colorIdToUse, stateRef.current.theme);
    (async () => {
      for (const id of idsToRefresh) {
        const target = strokesRef.current.find((s) => s.id === id && s.type === 'model3d' && s.format === 'glb');
        if (!target) continue;
        try {
          const live = getBackgroundModelLiveState(target);
          const { dataUrl } = await renderModelToSnapshot(target, hex, live?.orbitState || target.orbitState, live?.animState?.time ?? target.animState?.time ?? 0, 512, 512);
          strokesRef.current = strokesRef.current.map((s) => {
            if (s.id !== id) return s;
            const next = { ...s, src: dataUrl };
            ensureImageLoaded(next);
            return next;
          });
          needsRenderRef.current = true;
        } catch {}
      }
    })();
  }, [ensureImageLoaded]);

  const applyStyleToSelected = useCallback((patch) => {
    if (!selectedIdsRef.current.size) return;
    let changed = false;
    const glbIdsToRefresh = [];
    const updated = strokesRef.current.map((s) => {
      if (!selectedIdsRef.current.has(s.id) || s.type === 'image') return s;
      if (s.type === 'model3d') {
        if (patch.colorId === undefined) return s;
        changed = true;
        if (s.format === 'glb') {
          if (!isModelLivePlaying(s)) glbIdsToRefresh.push(s.id);
          return { ...s, colorId: patch.colorId };
        }
        if (isModelLivePlaying(s)) return { ...s, colorId: patch.colorId };
        const hex = getAdaptiveColor(patch.colorId, stateRef.current.theme);
        const newSrc = renderObjToSnapshot(s.objText, hex, s.orbitState, 512, 512);
        const n = { ...s, colorId: patch.colorId, src: newSrc };
        ensureImageLoaded(n);
        return n;
      }
      if (s.type === 'text') {
        const tp = {};
        if (patch.colorId !== undefined) tp.colorId = patch.colorId;
        if (patch.size !== undefined) tp.fontSize = strokeSizeToFontSize(patch.size);
        if (!Object.keys(tp).length) return s;
        changed = true;
        const n = { ...s, ...tp }; n.bounds = computeBounds(n); return n;
      }
      if (s.type === 'coord-grid') {
        const gp = {};
        if (patch.colorId !== undefined) gp.colorId = patch.colorId;
        if (patch.size !== undefined) gp.size = patch.size;
        if (!Object.keys(gp).length) return s;
        changed = true;
        const n = { ...s, ...gp }; n.bounds = computeBounds(n); return n;
      }
      changed = true;
      const n = { ...s, ...patch }; n.bounds = computeBounds(n); return n;
    });
    if (changed) {
      commitStrokes(updated);
      if (glbIdsToRefresh.length && patch.colorId !== undefined) refreshGlbSnapshotsForIds(glbIdsToRefresh, patch.colorId);
    }
  }, [commitStrokes, ensureImageLoaded, refreshGlbSnapshotsForIds]);

  const handleGroupSelected = useCallback(() => {
    const sel = selectedIdsRef.current; if (!sel.size) return;
    const items = strokesRef.current.filter((s) => sel.has(s.id)); if (!items.length) return;
    const fg = items[0].groupId;
    if (fg && items.every((s) => s.groupId === fg)) { commitStrokes(strokesRef.current.map((s) => (sel.has(s.id) ? { ...s, groupId: undefined } : s))); showToast('Ungrouped'); return; }
    if (items.length < 2) return;
    const ng = `grp_${makeId()}`; commitStrokes(strokesRef.current.map((s) => (sel.has(s.id) ? { ...s, groupId: ng } : s))); showToast(`Grouped ${items.length} items`);
  }, [commitStrokes, showToast]);
  const handleUngroupSelected = useCallback(() => {
    const sel = selectedIdsRef.current; if (!sel.size || !strokesRef.current.some((s) => sel.has(s.id) && s.groupId)) return;
    commitStrokes(strokesRef.current.map((s) => (sel.has(s.id) && s.groupId ? { ...s, groupId: undefined } : s))); showToast('Ungrouped');
  }, [commitStrokes, showToast]);

  const commitEditingText = useCallback((draft) => {
    if (!draft) return; const trimmed = draft.text.replace(/\s+$/g, '');
    if (!trimmed) { if (!draft.isNew) commitStrokes(strokesRef.current.filter((s) => s.id !== draft.id)); setEditingText(null); return; }
    if (draft.isNew) { const ni = { id: draft.id, type: 'text', text: trimmed, x: draft.x, y: draft.y, fontSize: draft.fontSize, colorId: draft.colorId, rotation: 0 }; ni.bounds = computeBounds(ni); commitStrokes([...strokesRef.current, ni]); }
    else commitStrokes(strokesRef.current.map((s) => { if (s.id !== draft.id) return s; const n = { ...s, text: trimmed }; n.bounds = computeBounds(n); return n; }));
    setEditingText(null); needsRenderRef.current = true;
  }, [commitStrokes]);
  useEffect(() => { if (editingText && textAreaRef.current) { const el = textAreaRef.current; el.focus(); el.setSelectionRange(el.value.length, el.value.length); const raf = requestAnimationFrame(() => textAreaRef.current?.focus()); return () => cancelAnimationFrame(raf); } }, [editingText?.id]);

  const handleSelectColor = useCallback((cid) => {
    const t = stateRef.current.tool;
    const k = t === 'highlighter' ? 'highlighter' : t === 'laser' ? 'laser' : t === 'pencil' ? 'pencil' : SHAPE_TOOL_IDS.includes(t) ? 'shape' : 'draw';
    setToolColors((p) => ({ ...p, [k]: cid }));
    setEditingModel((prev) => (prev ? { ...prev, colorId: cid } : prev));
    if (selectedIdsRef.current.size > 0) applyStyleToSelected({ colorId: cid });
  }, [applyStyleToSelected]);

  const clearWheelHoverTimer = useCallback(() => {
    if (wheelHoverTimerRef.current) { clearTimeout(wheelHoverTimerRef.current); wheelHoverTimerRef.current = null; }
  }, []);

  const openColorWheelForSlot = useCallback((slotId) => {
    const btn = swatchBtnRefs.current[slotId];
    if (btn) {
      const r = btn.getBoundingClientRect();
      setColorWheelAnchor({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    }
    setWheelSlotId(slotId);
    const slotHex = stateRef.current.swatchColors?.[slotId] || DEFAULT_SWATCH_COLORS[slotId] || DEFAULT_SWATCH_COLORS.custom;
    handleSelectColor(slotHex);
    wheelHistoryPushedRef.current = false;
    setColorWheelOpen(true);
  }, [handleSelectColor]);

  const handleWheelSwatchClick = useCallback((slotId) => {
    clearWheelHoverTimer();
    const slotHex = stateRef.current.swatchColors?.[slotId] || DEFAULT_SWATCH_COLORS[slotId] || DEFAULT_SWATCH_COLORS.custom;
    handleSelectColor(slotHex);
    setColorWheelOpen(false);
  }, [clearWheelHoverTimer, handleSelectColor]);

  const handleWheelSwatchDoubleClick = useCallback((slotId) => {
    clearWheelHoverTimer();
    openColorWheelForSlot(slotId);
  }, [clearWheelHoverTimer, openColorWheelForSlot]);

  const handleWheelSwatchEnter = useCallback((slotId, e) => {
    clearWheelHoverTimer();
    if (e.buttons !== 0 || isUserActivelyDrawing()) return;
    wheelHoverTimerRef.current = setTimeout(() => {
      wheelHoverTimerRef.current = null;
      if (!isUserActivelyDrawing()) openColorWheelForSlot(slotId);
    }, 1500);
  }, [clearWheelHoverTimer, isUserActivelyDrawing, openColorWheelForSlot]);

  const handleCustomColorWheelChange = useCallback((hex) => {
    const targetSlot = stateRef.current.wheelSlotId || 'custom';
    setSwatchColors((prev) => ({ ...prev, [targetSlot]: hex }));
    const t = stateRef.current.tool;
    const k = t === 'highlighter' ? 'highlighter' : t === 'laser' ? 'laser' : t === 'pencil' ? 'pencil' : SHAPE_TOOL_IDS.includes(t) ? 'shape' : 'draw';
    setToolColors((p) => ({ ...p, [k]: hex }));
    setEditingModel((prev) => (prev ? { ...prev, colorId: hex } : prev));

    if (selectedIdsRef.current.size > 0) {
      if (!wheelHistoryPushedRef.current) {
        wheelHistoryPushedRef.current = true;
        const pageId = pagesRef.current[activePageIdxRef.current]?.id;
        pushDocHistory({ kind: 'strokes', pageId, prevStrokes: strokesRef.current, nextStrokes: strokesRef.current });
        syncFlags();
      }
      const staticModelIdsToRefresh = [];
      let changed = false;
      const nextStrokes = strokesRef.current.map((s) => {
        if (!selectedIdsRef.current.has(s.id) || s.type === 'image') return s;
        changed = true;
        if (s.type === 'model3d') {
          if (!isModelLivePlaying(s)) staticModelIdsToRefresh.push(s.id);
          return { ...s, colorId: hex };
        }
        return { ...s, colorId: hex };
      });
      if (changed) {
        strokesRef.current = nextStrokes;
        if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = nextStrokes;
        const lastHist = docHistoryRef.current.past[docHistoryRef.current.past.length - 1];
        if (lastHist && lastHist.kind === 'strokes') lastHist.nextStrokes = nextStrokes;
        isDirtyRef.current = true;
        needsRenderRef.current = true;
      }
      if (staticModelIdsToRefresh.length) {
        if (glbRecolorTimerRef.current) clearTimeout(glbRecolorTimerRef.current);
        glbRecolorTimerRef.current = setTimeout(() => {
          glbRecolorTimerRef.current = null;
          const glbIds = [];
          const refreshed = strokesRef.current.map((s) => {
            if (!staticModelIdsToRefresh.includes(s.id) || s.type !== 'model3d') return s;
            if (s.format === 'glb') { glbIds.push(s.id); return s; }
            try {
              const next = { ...s, src: renderObjToSnapshot(s.objText, hex, s.orbitState, 512, 512) };
              ensureImageLoaded(next);
              return next;
            } catch { return s; }
          });
          strokesRef.current = refreshed;
          if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = refreshed;
          needsRenderRef.current = true;
          if (glbIds.length) refreshGlbSnapshotsForIds(glbIds, hex);
        }, 80);
      }
    }
  }, [ensureImageLoaded, pushDocHistory, refreshGlbSnapshotsForIds, syncFlags]);

  const handleSelectSize = useCallback((s) => { setStrokeSize(s); if (selectedIdsRef.current.size > 0) applyStyleToSelected({ size: s }); }, [applyStyleToSelected]);
  const handleCycleDash = useCallback(() => { const n = DASH_STYLES[(DASH_STYLES.findIndex((d) => d.id === stateRef.current.dashStyle) + 1) % DASH_STYLES.length].id; setDashStyle(n); if (selectedIdsRef.current.size > 0) applyStyleToSelected({ dash: n }); }, [applyStyleToSelected]);
  const handleCycleFill = useCallback(() => { const n = FILL_MODES[(FILL_MODES.findIndex((f) => f.id === stateRef.current.fillMode) + 1) % FILL_MODES.length].id; setFillMode(n); if (selectedIdsRef.current.size > 0) applyStyleToSelected({ fill: n }); showToast(`Fill: ${FILL_MODES.find((f) => f.id === n)?.label}`); }, [applyStyleToSelected, showToast]);
  const handleCycleDockPosition = useCallback(() => { const n = DOCK_POSITIONS[(DOCK_POSITIONS.indexOf(stateRef.current.dockPosition) + 1) % DOCK_POSITIONS.length]; setHamburgerOpen(false); setColorWheelOpen(false); setDockPosition(n); showToast(`Dock: ${n.charAt(0).toUpperCase() + n.slice(1)}`); }, [showToast]);
  const handleCycleTheme = useCallback(() => { const n = THEME_ORDER[(THEME_ORDER.indexOf(stateRef.current.theme) + 1) % THEME_ORDER.length]; setTheme(n); showToast(`Theme: ${CANVAS_THEMES[n].label}`); }, [showToast]);

  const handleUndo = useCallback(() => {
    const entry = docHistoryRef.current.past.pop();
    if (!entry) return;
    docHistoryRef.current.future.push(entry);
    if (entry.kind === 'structure') {
      applyStructureSnapshot(entry.prevPages, entry.prevActiveIdx, entry.prevSections);
      return;
    }
    const targetIdx = pagesRef.current.findIndex((p) => p.id === entry.pageId);
    if (targetIdx !== -1 && targetIdx !== activePageIdxRef.current) switchToPage(targetIdx);
    strokesRef.current = entry.prevStrokes;
    if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = entry.prevStrokes;
    strokesRef.current.forEach(ensureImageLoaded);
    pruneBgModelsToCurrentPage();
    selectedIdsRef.current.clear(); pivotRef.current = null;
    isDirtyRef.current = true; needsRenderRef.current = true; syncFlags();
  }, [applyStructureSnapshot, ensureImageLoaded, pruneBgModelsToCurrentPage, switchToPage, syncFlags]);

  const handleRedo = useCallback(() => {
    const entry = docHistoryRef.current.future.pop();
    if (!entry) return;
    docHistoryRef.current.past.push(entry);
    if (entry.kind === 'structure') {
      applyStructureSnapshot(entry.nextPages, entry.nextActiveIdx, entry.nextSections);
      return;
    }
    const targetIdx = pagesRef.current.findIndex((p) => p.id === entry.pageId);
    if (targetIdx !== -1 && targetIdx !== activePageIdxRef.current) switchToPage(targetIdx);
    strokesRef.current = entry.nextStrokes;
    if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = entry.nextStrokes;
    strokesRef.current.forEach(ensureImageLoaded);
    pruneBgModelsToCurrentPage();
    selectedIdsRef.current.clear(); pivotRef.current = null;
    isDirtyRef.current = true; needsRenderRef.current = true; syncFlags();
  }, [applyStructureSnapshot, ensureImageLoaded, pruneBgModelsToCurrentPage, switchToPage, syncFlags]);

  const handleClearCanvas = useCallback(() => { if (!strokesRef.current.length) return; selectedIdsRef.current.clear(); pivotRef.current = null; pruneBackgroundModels(new Set()); commitStrokes([]); showToast('Page Cleared'); }, [commitStrokes, showToast]);

  const zoomAtPoint = useCallback((f, sx, sy) => { const cam = cameraRef.current, nz = Math.max(0.1, Math.min(8, cam.zoom * f)); cam.x = sx - ((sx - cam.x) / cam.zoom) * nz; cam.y = sy - ((sy - cam.y) / cam.zoom) * nz; cam.zoom = nz; needsRenderRef.current = true; syncFlags(); }, [syncFlags]);
  const handleZoomIn = useCallback(() => zoomAtPoint(1.2, window.innerWidth * 0.5, window.innerHeight * 0.5), [zoomAtPoint]);
  const handleZoomOut = useCallback(() => zoomAtPoint(1 / 1.2, window.innerWidth * 0.5, window.innerHeight * 0.5), [zoomAtPoint]);
  const handleZoomReset = useCallback(() => { const cam = cameraRef.current, cx = window.innerWidth * 0.5, cy = window.innerHeight * 0.5; cam.x = cx - (cx - cam.x) / cam.zoom; cam.y = cy - (cy - cam.y) / cam.zoom; cam.zoom = 1; needsRenderRef.current = true; syncFlags(); }, [syncFlags]);
  const handleZoomFitSelected = useCallback(() => {
    const b = getCombinedBounds(strokesRef.current.filter((s) => selectedIdsRef.current.has(s.id))); if (!b) { showToast('Select object(s) first'); return; }
    const pad = Math.max(96, Math.min(window.innerWidth, window.innerHeight) * 0.14), bw = Math.max(10, b.maxX - b.minX), bh = Math.max(10, b.maxY - b.minY);
    const zoom = Math.max(0.1, Math.min(4, Math.min(Math.max(100, window.innerWidth - pad * 2) / bw, Math.max(100, window.innerHeight - pad * 2) / bh)));
    cameraRef.current = { zoom, x: window.innerWidth * 0.5 - (b.minX + b.maxX) * 0.5 * zoom, y: window.innerHeight * 0.5 - (b.minY + b.maxY) * 0.5 * zoom }; needsRenderRef.current = true; syncFlags();
  }, [showToast, syncFlags]);
  const handleDeleteSelected = useCallback(() => {
    if (!selectedIdsRef.current.size) return;
    for (const id of selectedIdsRef.current) disposeBackgroundModel(id);
    const next = strokesRef.current.filter((s) => !selectedIdsRef.current.has(s.id));
    selectedIdsRef.current.clear(); pivotRef.current = null; commitStrokes(next);
  }, [commitStrokes]);

  const readImageFileMeta = useCallback((file) => new Promise((resolve) => {
    const r = new FileReader();
    r.onload = (ev) => {
      if (typeof ev.target?.result !== 'string') return resolve(null);
      const img = new Image();
      img.onload = () => resolve({ dataUrl: ev.target.result, w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = ev.target.result;
    };
    r.onerror = () => resolve(null);
    r.readAsDataURL(file);
  }), []);

  const ensurePdfJsLoaded = useCallback(async () => {
    if (!window.pdfjsLib) {
      await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
        s.onload = res; s.onerror = rej;
        document.head.appendChild(s);
      });
      if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
  }, []);

  const addImageToCanvas = useCallback((dataUrl, nw, nh, offIdx = 0) => {
    const cam = cameraRef.current, sc = Math.min(1, (Math.min(window.innerWidth, window.innerHeight) * 0.65) / Math.max(nw, nh, 1)), w = (nw * sc) / cam.zoom, h = (nh * sc) / cam.zoom, c = screenToWorld(window.innerWidth * 0.5, window.innerHeight * 0.5);
    const item = { id: makeId(), type: 'image', src: dataUrl, x: c.x - w * 0.5 + offIdx * (w * 0.08), y: c.y - h * 0.5 + offIdx * (h + 24 / cam.zoom), w, h, rotation: 0 };
    item.bounds = computeBounds(item); ensureImageLoaded(item); commitStrokes([...strokesRef.current, item]); selectedIdsRef.current = new Set([item.id]); pivotRef.current = null; setTool('select'); needsRenderRef.current = true;
  }, [commitStrokes, ensureImageLoaded, screenToWorld]);

  const importImageFile = useCallback((file) => {
    readImageFileMeta(file).then((meta) => {
      if (!meta) { showToast('Could not read image'); return; }
      addImageToCanvas(meta.dataUrl, meta.w, meta.h, 0);
      showToast('Image Added');
    });
  }, [addImageToCanvas, readImageFileMeta, showToast]);

  const importPdfFile = useCallback(async (file) => {
    try {
      showToast('Importing PDF...');
      await ensurePdfJsLoaded();
      const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise, total = Math.min(pdf.numPages, 24), newItems = [], cam = cameraRef.current, c = screenToWorld(window.innerWidth * 0.5, window.innerHeight * 0.5); let curY = c.y - 240 / cam.zoom;
      for (let p = 1; p <= total; p++) {
        const page = await pdf.getPage(p), vp = page.getViewport({ scale: 1.5 }), off = document.createElement('canvas'); off.width = vp.width; off.height = vp.height;
        await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
        const w = (vp.width * 0.55) / cam.zoom, h = (vp.height * 0.55) / cam.zoom, it = { id: makeId(), type: 'image', src: off.toDataURL('image/jpeg', 0.88), x: c.x - w * 0.5, y: curY, w, h, rotation: 0 };
        it.bounds = computeBounds(it); ensureImageLoaded(it); newItems.push(it); curY += h + 28 / cam.zoom;
      }
      if (newItems.length) { commitStrokes([...strokesRef.current, ...newItems]); showToast(`Imported ${newItems.length} PDF page(s)`); }
    } catch { showToast('PDF import failed'); }
  }, [commitStrokes, ensureImageLoaded, ensurePdfJsLoaded, screenToWorld, showToast]);

  const importObjFile = useCallback(async (file) => {
    try {
      showToast('Loading 3D Model...');
      const objText = await file.text();
      const rawColId = stateRef.current.toolColors.draw || 'ink';
      const colId = rawColId === 'ink' ? 'yellow' : rawColId;
      const colorHex = getAdaptiveColor(colId, stateRef.current.theme);
      const orbitState = { theta: 0.65, phi: 1.15, distance: 3.4, wireframe: false, spinning: false };
      const snapshotUrl = renderObjToSnapshot(objText, colorHex, orbitState, 512, 512);
      const cam = cameraRef.current;
      const size = (Math.min(window.innerWidth, window.innerHeight) * 0.45) / cam.zoom;
      const center = screenToWorld(window.innerWidth * 0.5, window.innerHeight * 0.5);
      const item = {
        id: makeId(), type: 'model3d', format: 'obj', name: file.name || 'model.obj', objText, colorId: colId, orbitState,
        src: snapshotUrl, x: center.x - size * 0.5, y: center.y - size * 0.5, w: size, h: size, rotation: 0,
      };
      item.bounds = computeBounds(item); ensureImageLoaded(item);
      commitStrokes([...strokesRef.current, item]);
      selectedIdsRef.current = new Set([item.id]); setSelectedModelId(item.id); pivotRef.current = null;
      setTool('select'); needsRenderRef.current = true;
      showToast('3D Model Added (Double-click to orbit)');
    } catch { showToast('Could not load .obj file'); }
  }, [commitStrokes, ensureImageLoaded, screenToWorld, showToast]);

  const importGlbFile = useCallback(async (file) => {
    try {
      const sizeMb = file.size / (1024 * 1024);
      showToast(sizeMb > 8 ? `Loading large GLB (${sizeMb.toFixed(1)} MB)...` : 'Loading 3D GLB...');
      const buffer = await file.arrayBuffer();
      const glbBase64 = arrayBufferToBase64(buffer);
      const rawColId = stateRef.current.toolColors.draw || 'ink';
      const colId = rawColId === 'ink' ? 'yellow' : rawColId;
      const colorHex = getAdaptiveColor(colId, stateRef.current.theme);
      const orbitState = { theta: 0.65, phi: 1.15, distance: 3.4, wireframe: false, spinning: false };
      const { dataUrl, hasAnimations, duration } = await renderModelToSnapshot({ format: 'glb', glbBuffer: buffer }, colorHex, orbitState, 0, 512, 512);
      const cam = cameraRef.current;
      const size = (Math.min(window.innerWidth, window.innerHeight) * 0.45) / cam.zoom;
      const center = screenToWorld(window.innerWidth * 0.5, window.innerHeight * 0.5);
      const item = {
        id: makeId(), type: 'model3d', format: 'glb', name: file.name || 'model.glb', glbBase64, colorId: colId, orbitState,
        animState: { hasAnimations, duration, time: 0, playing: false },
        src: dataUrl, x: center.x - size * 0.5, y: center.y - size * 0.5, w: size, h: size, rotation: 0,
      };
      item.bounds = computeBounds(item); ensureImageLoaded(item);
      commitStrokes([...strokesRef.current, item]);
      selectedIdsRef.current = new Set([item.id]); setSelectedModelId(item.id); pivotRef.current = null;
      setTool('select'); needsRenderRef.current = true;
      showToast(hasAnimations ? 'Animated 3D GLB Added (Double-click to play/orbit)' : '3D GLB Added (Double-click to orbit)');
    } catch { showToast('Could not load .glb file'); }
  }, [commitStrokes, ensureImageLoaded, screenToWorld, showToast]);

  const executePendingImport = useCallback(async (mode) => {
    const batch = pendingImportRef.current;
    setPendingImport(null);
    if (!batch) return;
    const { images, pdfs } = batch;

    if (mode === 'current') {
      const addedItems = [];
      let curYOffset = 0;
      const cam = cameraRef.current, center = screenToWorld(window.innerWidth * 0.5, window.innerHeight * 0.5);
      for (let i = 0; i < images.length; i++) {
        const meta = await readImageFileMeta(images[i]);
        if (!meta) continue;
        const sc = Math.min(1, (Math.min(window.innerWidth, window.innerHeight) * 0.65) / Math.max(meta.w, meta.h, 1));
        const w = (meta.w * sc) / cam.zoom, h = (meta.h * sc) / cam.zoom;
        const it = { id: makeId(), type: 'image', src: meta.dataUrl, x: center.x - w * 0.5 + i * (24 / cam.zoom), y: center.y - h * 0.5 + curYOffset, w, h, rotation: 0 };
        it.bounds = computeBounds(it); ensureImageLoaded(it); addedItems.push(it);
        curYOffset += h + 24 / cam.zoom;
      }
      if (pdfs.length) {
        showToast('Importing PDF...');
        await ensurePdfJsLoaded();
        for (const pdfFile of pdfs) {
          try {
            const pdf = await window.pdfjsLib.getDocument({ data: await pdfFile.arrayBuffer() }).promise;
            const total = Math.min(pdf.numPages, 24);
            for (let p = 1; p <= total; p++) {
              const page = await pdf.getPage(p), vp = page.getViewport({ scale: 1.5 }), off = document.createElement('canvas');
              off.width = vp.width; off.height = vp.height;
              await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
              const w = (vp.width * 0.55) / cam.zoom, h = (vp.height * 0.55) / cam.zoom;
              const it = { id: makeId(), type: 'image', src: off.toDataURL('image/jpeg', 0.88), x: center.x - w * 0.5, y: center.y - 240 / cam.zoom + curYOffset, w, h, rotation: 0 };
              it.bounds = computeBounds(it); ensureImageLoaded(it); addedItems.push(it);
              curYOffset += h + 28 / cam.zoom;
            }
          } catch {}
        }
      }
      if (addedItems.length) {
        commitStrokes([...strokesRef.current, ...addedItems]);
        selectedIdsRef.current = new Set(addedItems.map((x) => x.id));
        pivotRef.current = null; setTool('select'); needsRenderRef.current = true;
        showToast(`Imported ${addedItems.length} item(s) on current page`);
      }
      return;
    }

    // Separate pages mode: create 1 page per image and 1 page per PDF page
    const newPages = [];
    const curSecId = pagesRef.current[activePageIdxRef.current]?.sectionId || null;
    const baseZoom = DEFAULT_ZOOM;
    const fitPageCam = (w, h) => ({
      zoom: Math.max(0.2, Math.min(1.5, Math.min((window.innerWidth - 140) / w, (window.innerHeight - 140) / h))),
      x: window.innerWidth * 0.5,
      y: window.innerHeight * 0.5,
    });

    for (let i = 0; i < images.length; i++) {
      const meta = await readImageFileMeta(images[i]);
      if (!meta) continue;
      const sc = Math.min(1, (Math.min(window.innerWidth, window.innerHeight) * 0.72) / Math.max(meta.w, meta.h, 1));
      const w = (meta.w * sc) / baseZoom, h = (meta.h * sc) / baseZoom;
      const it = { id: makeId(), type: 'image', src: meta.dataUrl, x: -w * 0.5, y: -h * 0.5, w, h, rotation: 0 };
      it.bounds = computeBounds(it); ensureImageLoaded(it);
      newPages.push({ id: makeId(), title: images[i].name.replace(/\.[^.]+$/, '') || `Image ${i + 1}`, strokes: [it], camera: fitPageCam(w, h), sectionId: curSecId });
    }
    if (pdfs.length) {
      showToast('Importing PDF pages...');
      await ensurePdfJsLoaded();
      for (const pdfFile of pdfs) {
        try {
          const pdf = await window.pdfjsLib.getDocument({ data: await pdfFile.arrayBuffer() }).promise;
          const total = Math.min(pdf.numPages, 32);
          const baseName = pdfFile.name.replace(/\.pdf$/i, '') || 'PDF';
          for (let p = 1; p <= total; p++) {
            const page = await pdf.getPage(p), vp = page.getViewport({ scale: 1.5 }), off = document.createElement('canvas');
            off.width = vp.width; off.height = vp.height;
            await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
            const w = (vp.width * 0.65) / baseZoom, h = (vp.height * 0.65) / baseZoom;
            const it = { id: makeId(), type: 'image', src: off.toDataURL('image/jpeg', 0.88), x: -w * 0.5, y: -h * 0.5, w, h, rotation: 0 };
            it.bounds = computeBounds(it); ensureImageLoaded(it);
            newPages.push({ id: makeId(), title: `${baseName} p.${p}`, strokes: [it], camera: fitPageCam(w, h), sectionId: curSecId });
          }
        } catch {}
      }
    }

    if (newPages.length) {
      captureLiveModelsOnCurrentPage();
      syncActivePageFromRefs();
      const prevPages = clonePagesMeta(pagesRef.current), prevIdx = activePageIdxRef.current, prevSecs = cloneSectionsMeta(sectionsRef.current);
      const insIdx = prevIdx + 1;
      const nextPages = [...pagesRef.current.slice(0, insIdx), ...newPages, ...pagesRef.current.slice(insIdx)];
      pushDocHistory({ kind: 'structure', prevPages, prevActiveIdx: prevIdx, prevSections: prevSecs, nextPages: clonePagesMeta(nextPages), nextActiveIdx: insIdx, nextSections: prevSecs });
      pagesRef.current = nextPages;
      isDirtyRef.current = true;
      switchToPage(insIdx);
      showToast(`Imported ${newPages.length} separate page(s)`);
    }
  }, [captureLiveModelsOnCurrentPage, commitStrokes, ensureImageLoaded, ensurePdfJsLoaded, pushDocHistory, readImageFileMeta, screenToWorld, showToast, switchToPage, syncActivePageFromRefs]);

  const processIncomingFiles = useCallback((filesList) => {
    const files = Array.from(filesList || []);
    if (!files.length) return;
    const objs = [], glbs = [], pdfs = [], imgs = [];
    for (const f of files) {
      const lower = (f.name || '').toLowerCase();
      if (lower.endsWith('.glb')) glbs.push(f);
      else if (lower.endsWith('.obj')) objs.push(f);
      else if (f.type === 'application/pdf' || lower.endsWith('.pdf')) pdfs.push(f);
      else if (f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(lower)) imgs.push(f);
    }
    objs.forEach((f) => importObjFile(f));
    glbs.forEach((f) => importGlbFile(f));
    if (pdfs.length === 0 && imgs.length === 1) {
      importImageFile(imgs[0]);
      return;
    }
    if (pdfs.length > 0 || imgs.length > 1) {
      setPendingImport({ images: imgs, pdfs });
    }
  }, [importGlbFile, importImageFile, importObjFile]);

  const handleUnifiedMediaChange = useCallback((e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    processIncomingFiles(files);
  }, [processIncomingFiles]);

  const buildBoardJson = useCallback(() => {
    captureLiveModelsOnCurrentPage();
    syncActivePageFromRefs();
    const serializedPages = pagesRef.current.map(({ id, title, strokes, camera, sectionId }) => ({ id, title, strokes, camera, sectionId: sectionId || null }));
    return JSON.stringify({ version: 4, app: 'SrkNotes V3', savedAt: new Date().toISOString(), theme: stateRef.current.theme, gridMode: stateRef.current.gridMode, dockPosition: stateRef.current.dockPosition, activePageIndex: activePageIdxRef.current, sections: sectionsRef.current, pages: serializedPages, camera: cameraRef.current, strokes: strokesRef.current }, null, 2);
  }, [captureLiveModelsOnCurrentPage, syncActivePageFromRefs]);

  const handleSaveBoard = useCallback(async () => {
    const json = buildBoardJson(), tauri = getTauriApi(), defaultName = getDefaultBoardFileName();
    if (tauri?.dialog?.save && tauri?.fs?.writeTextFile) {
      try {
        let tp = tauriFilePathRef.current;
        if (!tp) {
          tp = await tauri.dialog.save({ defaultPath: defaultName, filters: [{ name: 'SrkNotes V3 File', extensions: ['srknotes', 'json'] }] });
          if (!tp) return false;
          tauriFilePathRef.current = tp;
        }
        await tauri.fs.writeTextFile(tp, json); isDirtyRef.current = false;
        const name = getFileNameFromPath(tp); await registerRecentFile({ name, filePath: tp }); showToast(`Saved: ${name}`); return true;
      } catch {
        tauriFilePathRef.current = null;
        if (!isAndroidDevice()) { showToast('Save failed'); return false; }
      }
    }
    if (tauri?.fs?.writeTextFile && isAndroidDevice()) {
      try {
        const baseDir = tauri.fs.BaseDirectory?.Download ?? tauri.fs.BaseDirectory?.Document;
        if (baseDir !== undefined) {
          await tauri.fs.writeTextFile(defaultName, json, { baseDir });
          isDirtyRef.current = false;
          showToast(`Saved: ${defaultName}`);
          return true;
        }
      } catch {}
    }
    try {
      if (window.showSaveFilePicker) {
        if (!fileHandleRef.current) fileHandleRef.current = await window.showSaveFilePicker({ suggestedName: defaultName, types: [{ description: 'SrkNotes V3 File', accept: { 'application/json': ['.srknotes', '.json'] } }] });
        const w = await fileHandleRef.current.createWritable(); await w.write(json); await w.close();
        isDirtyRef.current = false; await registerRecentFile({ name: fileHandleRef.current.name, handle: fileHandleRef.current }); showToast(`Saved: ${fileHandleRef.current.name}`); return true;
      }
    } catch (err) { if (err?.name === 'AbortError') return false; fileHandleRef.current = null; }
    const ok = await triggerBrowserDownloadOrShare(new Blob([json], { type: 'application/json' }), defaultName, 'application/json');
    if (ok) { isDirtyRef.current = false; showToast(`Saved: ${defaultName}`); }
    return ok;
  }, [buildBoardJson, registerRecentFile, showToast]);

  useEffect(() => {
    const id = setInterval(async () => {
      const tauri = getTauriApi(), hasT = Boolean(tauri?.fs?.writeTextFile && tauriFilePathRef.current), hasB = !hasT && Boolean(fileHandleRef.current);
      if ((!hasT && !hasB) || !isDirtyRef.current || isAutoSavingRef.current || activeStrokeRef.current || activeLaserRef.current || transformStateRef.current || insertSpaceRef.current) return;
      isAutoSavingRef.current = true;
      try { const json = buildBoardJson(); if (hasT) { await tauri.fs.writeTextFile(tauriFilePathRef.current, json); isDirtyRef.current = false; } else if (hasB) { const w = await fileHandleRef.current.createWritable(); await w.write(json); await w.close(); isDirtyRef.current = false; } } catch {} finally { isAutoSavingRef.current = false; }
    }, 5000);
    return () => clearInterval(id);
  }, [buildBoardJson]);

  const handleOpenBoardClick = useCallback(async () => {
    const tauri = getTauriApi();
    if (tauri?.dialog?.open && tauri?.fs?.readTextFile && !isAndroidDevice()) {
      try {
        const sel = await tauri.dialog.open({ multiple: false, directory: false, filters: [{ name: 'SrkNotes V3 File', extensions: ['srknotes', 'json'] }] });
        if (!sel || Array.isArray(sel)) return;
        const parsed = JSON.parse(await tauri.fs.readTextFile(sel)); tauriFilePathRef.current = sel; fileHandleRef.current = null;
        const name = getFileNameFromPath(sel); loadParsedBoard(parsed, name); await registerRecentFile({ name, filePath: sel });
      } catch { showToast('Could not open board file'); }
      return;
    }
    try {
      if (window.showOpenFilePicker) {
        const [handle] = await window.showOpenFilePicker({ types: [{ description: 'SrkNotes V3 File', accept: { 'application/json': ['.srknotes', '.json'] } }] });
        fileHandleRef.current = handle; tauriFilePathRef.current = null;
        loadParsedBoard(JSON.parse(await (await handle.getFile()).text()), handle.name); await registerRecentFile({ name: handle.name, handle }); return;
      }
    } catch (err) { if (err?.name === 'AbortError') return; }
    fileInputRef.current?.click();
  }, [loadParsedBoard, registerRecentFile, showToast]);

  const handleFallbackOpenFile = useCallback((e) => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
    const r = new FileReader();
    r.onload = (ev) => {
      try {
        fileHandleRef.current = null; tauriFilePathRef.current = null;
        loadParsedBoard(JSON.parse(String(ev.target?.result || '{}')), file.name);
      } catch { showToast('Invalid board file'); }
    };
    r.readAsText(file);
  }, [loadParsedBoard, showToast]);

  const getOrderedExportPages = useCallback(() => {
    captureLiveModelsOnCurrentPage();
    syncActivePageFromRefs();
    const allPages = pagesRef.current, secs = sectionsRef.current, ordered = [];
    const nonEmptySecs = secs.filter((sec) => allPages.some((p) => p.sectionId === sec.id));
    nonEmptySecs.forEach((sec, sIdx) => {
      const secPages = allPages.filter((p) => p.sectionId === sec.id);
      secPages.forEach((page, pIdx) => {
        ordered.push({ page, isSectionStart: pIdx === 0, sectionName: sec.name || `Section ${sIdx + 1}`, sectionPageNum: pIdx + 1, sectionTotalPages: secPages.length, sectionNum: sIdx + 1, totalSections: nonEmptySecs.length });
      });
    });
    allPages.filter((p) => !p.sectionId || !secs.some((s) => s.id === p.sectionId)).forEach((page) => {
      ordered.push({ page, isSectionStart: false, sectionName: null, sectionPageNum: 0, sectionTotalPages: 0, sectionNum: 0, totalSections: nonEmptySecs.length });
    });
    const total = ordered.length;
    return ordered.map((entry, idx) => ({ ...entry, globalPageNum: idx + 1, totalPages: total }));
  }, [captureLiveModelsOnCurrentPage, syncActivePageFromRefs]);

  const renderExportPageCanvas = useCallback((entry, scaleOverride = null) => {
    const items = entry.page.strokes || [], bounds = getCombinedBounds(items), pad = 52;
    const topHeaderH = entry.isSectionStart && entry.sectionName ? 84 : 0, bottomFooterH = 44;
    const contentW = bounds ? Math.max(800, Math.ceil(bounds.maxX - bounds.minX + pad * 2)) : window.innerWidth;
    const contentH = bounds ? Math.max(540, Math.ceil(bounds.maxY - bounds.minY + pad * 2)) : window.innerHeight;
    const exportW = contentW, exportH = topHeaderH + contentH + bottomFooterH;
    const scale = scaleOverride ?? Math.min(2, 3200 / Math.max(exportW, exportH));

    const off = document.createElement('canvas'); off.width = Math.round(exportW * scale); off.height = Math.round(exportH * scale);
    const ctx = off.getContext('2d'), tObj = CANVAS_THEMES[stateRef.current.theme] || CANVAS_THEMES['dark-1'];
    const inkColor = isDarkTheme(stateRef.current.theme) ? '#f2f2f2' : '#101011';
    ctx.fillStyle = tObj.bg; ctx.fillRect(0, 0, off.width, off.height);

    ctx.save(); ctx.scale(scale, scale);
    drawGrid(ctx, { zoom: 1, x: bounds ? -bounds.minX + pad : 0, y: topHeaderH + (bounds ? -bounds.minY + pad : 0) }, exportW, exportH, stateRef.current.gridMode, tObj);

    ctx.save();
    ctx.translate(bounds ? -bounds.minX + pad : 0, topHeaderH + (bounds ? -bounds.minY + pad : 0));
    for (const s of items) if (s.type === 'image' || s.type === 'model3d') drawStroke(ctx, s, stateRef.current.theme, imageCacheRef.current);
    for (const s of items) if (s.type === 'highlighter') drawStroke(ctx, s, stateRef.current.theme, imageCacheRef.current);
    for (const s of items) if (s.type !== 'image' && s.type !== 'model3d' && s.type !== 'highlighter') drawStroke(ctx, s, stateRef.current.theme, imageCacheRef.current);
    ctx.restore();

    if (topHeaderH > 0) {
      ctx.save();
      ctx.fillStyle = tObj.bg; ctx.globalAlpha = 0.92; ctx.fillRect(0, 0, exportW, topHeaderH - 4);
      ctx.globalAlpha = 1; ctx.fillStyle = inkColor; ctx.font = `700 32px ${TEXT_FONT_FAMILY}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      ctx.fillText(entry.sectionName, 36, topHeaderH * 0.48);
      ctx.font = `500 14px ${TEXT_FONT_FAMILY}`; ctx.globalAlpha = 0.65; ctx.textAlign = 'right';
      ctx.fillText(`Section ${entry.sectionNum}/${entry.totalSections}`, exportW - 36, topHeaderH * 0.52);
      ctx.strokeStyle = inkColor; ctx.globalAlpha = 0.18; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(32, topHeaderH - 8); ctx.lineTo(exportW - 32, topHeaderH - 8); ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = inkColor; ctx.globalAlpha = 0.72; ctx.font = `600 15px ${TEXT_FONT_FAMILY}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    const label = entry.sectionName ? `${entry.sectionName} (${entry.sectionPageNum}/${entry.sectionTotalPages})   •   ${entry.globalPageNum}/${entry.totalPages}` : `${entry.globalPageNum}/${entry.totalPages}`;
    ctx.fillText(label, exportW - 28, exportH - bottomFooterH * 0.45);
    ctx.restore();

    ctx.restore();
    return off;
  }, []);

  const handleExportPng = useCallback(async () => {
    const ordered = getOrderedExportPages(), baseCanvases = ordered.map((e) => renderExportPageCanvas(e, 1.25));
    const maxW = Math.max(...baseCanvases.map((c) => c.width)), rawTotalH = baseCanvases.reduce((acc, c) => acc + c.height, 0);
    const fitScale = Math.min(1, 16000 / Math.max(1, rawTotalH), 2400 / Math.max(1, maxW));
    const master = document.createElement('canvas'); master.width = Math.max(1, Math.round(maxW * fitScale)); master.height = Math.max(1, Math.round(rawTotalH * fitScale));
    const mCtx = master.getContext('2d'), tObj = CANVAS_THEMES[stateRef.current.theme] || CANVAS_THEMES['dark-1'];
    mCtx.fillStyle = tObj.bg; mCtx.fillRect(0, 0, master.width, master.height);
    let y = 0;
    baseCanvases.forEach((c, idx) => {
      const dw = Math.round(c.width * fitScale), dh = Math.round(c.height * fitScale), dx = Math.round((master.width - dw) * 0.5);
      mCtx.drawImage(c, dx, y, dw, dh);
      if (idx > 0) { mCtx.save(); mCtx.strokeStyle = isDarkTheme(stateRef.current.theme) ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.22)'; mCtx.lineWidth = 2; mCtx.beginPath(); mCtx.moveTo(0, y + 0.5); mCtx.lineTo(master.width, y + 0.5); mCtx.stroke(); mCtx.restore(); }
      y += dh;
    });
    const url = master.toDataURL('image/png'), bytes = dataUrlToUint8Array(url), fileName = `SrkNotes-${Date.now()}.png`, tauri = getTauriApi();
    if (tauri?.dialog?.save && tauri?.fs?.writeFile && !isAndroidDevice()) {
      try { const tp = await tauri.dialog.save({ defaultPath: fileName, filters: [{ name: 'PNG Image', extensions: ['png'] }] }); if (!tp) return; await tauri.fs.writeFile(tp, bytes); showToast(`Exported ${ordered.length}-page PNG`); } catch { showToast('PNG export failed'); }
      return;
    }
    await triggerBrowserDownloadOrShare(new Blob([bytes], { type: 'image/png' }), fileName, 'image/png');
    showToast(`Exported ${ordered.length}-page PNG`);
  }, [getOrderedExportPages, renderExportPageCanvas, showToast]);

  const handleExportPdf = useCallback(async () => {
    const ordered = getOrderedExportPages();
    const pageImages = ordered.map((e) => { const c = renderExportPageCanvas(e); return { jpegUrl: c.toDataURL('image/jpeg', 0.92), width: c.width, height: c.height }; });
    const pdfBytes = buildMultiPagePdfBytes(pageImages), fileName = `SrkNotes-${Date.now()}.pdf`, tauri = getTauriApi();
    if (tauri?.dialog?.save && tauri?.fs?.writeFile && !isAndroidDevice()) {
      try { const tp = await tauri.dialog.save({ defaultPath: fileName, filters: [{ name: 'PDF Document', extensions: ['pdf'] }] }); if (!tp) return; await tauri.fs.writeFile(tp, pdfBytes); showToast(`Exported ${pageImages.length}-page PDF`); } catch { showToast('PDF export failed'); }
      return;
    }
    await triggerBrowserDownloadOrShare(new Blob([pdfBytes], { type: 'application/pdf' }), fileName, 'application/pdf');
    showToast(`Exported ${pageImages.length}-page PDF`);
  }, [getOrderedExportPages, renderExportPageCanvas, showToast]);

  const minViewport = typeof window !== 'undefined' ? Math.min(window.innerWidth, window.innerHeight) : 800;
  const pieRadius = Math.max(66, Math.min(104, Math.round(minViewport * 0.125))), pieItemSize = Math.max(36, Math.min(44, Math.round(pieRadius * 0.44)));

  useEffect(() => {
    if (!pieMenu || pieMenu.closing) return;
    const selectThreshold = Math.round(pieRadius * 0.72);
    const getSectorIndex = (cx, cy, px, py) => { const dx = px - cx, dy = py - cy; if (Math.hypot(dx, dy) < 18) return -1; return Math.floor((((((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360) + 22.5) % 360) / 45) % 8; };
    const onMove = (e) => {
      const cur = pieMenuRef.current; if (!cur || cur.closing) return;
      const dist = Math.hypot(e.clientX - cur.x, e.clientY - cur.y), idx = getSectorIndex(cur.x, cur.y, e.clientX, e.clientY);
      if (idx !== cur.activeIndex) setPieMenu((prev) => (prev && !prev.closing ? { ...prev, activeIndex: idx } : prev));
      if (idx !== -1 && dist >= selectThreshold) {
        if (piePendingIdxRef.current !== idx) {
          if (pieSelectTimerRef.current) clearTimeout(pieSelectTimerRef.current);
          piePendingIdxRef.current = idx;
          pieSelectTimerRef.current = setTimeout(() => { pieSelectTimerRef.current = null; piePendingIdxRef.current = -1; const l = pieMenuRef.current; if (l && !l.closing) { penBarrelDownRef.current = false; selectToolFromPie(RADIAL_PIE_ITEMS[idx].id); } }, 200);
        }
      } else { if (pieSelectTimerRef.current) { clearTimeout(pieSelectTimerRef.current); pieSelectTimerRef.current = null; } piePendingIdxRef.current = -1; }
      if (cur.triggeredBy === 'pen-hover' && e.pointerType === 'pen' && (e.buttons & 2) === 0 && (e.buttons & 32) === 0) { penBarrelDownRef.current = false; if (idx !== -1) selectToolFromPie(RADIAL_PIE_ITEMS[idx].id); else closePieMenuClockwise(); }
    };
    const onUp = (e) => { const cur = pieMenuRef.current; if (!cur || cur.closing) return; if (cur.triggeredBy === 'pen' && (e.button === 2 || e.button === 5)) { const idx = getSectorIndex(cur.x, cur.y, e.clientX, e.clientY); if (idx !== -1) selectToolFromPie(RADIAL_PIE_ITEMS[idx].id); else closePieMenuClockwise(); } };
    window.addEventListener('pointermove', onMove, { passive: true }); window.addEventListener('pointerup', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); if (pieSelectTimerRef.current) { clearTimeout(pieSelectTimerRef.current); pieSelectTimerRef.current = null; } piePendingIdxRef.current = -1; };
  }, [Boolean(pieMenu && !pieMenu.closing), pieRadius, selectToolFromPie, closePieMenuClockwise]);

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    const resize = () => { const dpr = window.devicePixelRatio || 1; canvas.width = Math.round(window.innerWidth * dpr); canvas.height = Math.round(window.innerHeight * dpr); canvas.style.width = `${window.innerWidth}px`; canvas.style.height = `${window.innerHeight}px`; needsRenderRef.current = true; };
    const onVisChange = () => { if (!document.hidden) needsRenderRef.current = true; };
    resize(); window.addEventListener('resize', resize); window.addEventListener('orientationchange', resize); window.visualViewport?.addEventListener('resize', resize); document.addEventListener('visibilitychange', onVisChange);

    let rafId = null;
    let lastLive3DFrame = 0;
    const onBgModelReady = () => { needsRenderRef.current = true; };

    const renderFrame = () => {
      rafId = requestAnimationFrame(renderFrame);
      const now = performance.now();
      const width = window.innerWidth, height = window.innerHeight, cam = cameraRef.current;
      const vb = { minX: -cam.x / cam.zoom - 40, minY: -cam.y / cam.zoom - 40, maxX: (width - cam.x) / cam.zoom + 40, maxY: (height - cam.y) / cam.zoom + 40 };

      const hasE = eraserTrailRef.current.length > 0, hasL = laserStrokesRef.current.length > 0 || activeLaserRef.current !== null, hasLH = laserHoverTrailRef.current.length > 0;
      const docVisible = typeof document === 'undefined' || !document.hidden;
      const hasVisibleLive3D =
        docVisible &&
        strokesRef.current.some(
          (s) =>
            isModelLivePlaying(s) &&
            s.id !== stateRef.current.editingModelId &&
            boxesIntersect(s.bounds || computeBounds(s), vb)
        );
      const dueForLive3D = hasVisibleLive3D && now - lastLive3DFrame >= 32;

      if (!needsRenderRef.current && !hasE && !hasL && !hasLH && !dueForLive3D) return;
      needsRenderRef.current = false;
      if (hasVisibleLive3D) lastLive3DFrame = now;

      const dpr = window.devicePixelRatio || 1, curTheme = stateRef.current.theme, tObj = CANVAS_THEMES[curTheme] || CANVAS_THEMES['dark-1'];
      ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = tObj.bg; ctx.fillRect(0, 0, width, height);
      drawGrid(ctx, cam, width, height, stateRef.current.gridMode, tObj);

      ctx.save(); ctx.translate(cam.x, cam.y); ctx.scale(cam.zoom, cam.zoom);

      const strokes = strokesRef.current, active = activeStrokeRef.current, selSet = selectedIdsRef.current;
      const liveCtx = docVisible ? { now, zoom: cam.zoom, onReady: onBgModelReady } : null;

      for (const s of strokes) if ((s.type === 'image' || s.type === 'model3d') && !(s.type === 'model3d' && s.id === stateRef.current.editingModelId) && boxesIntersect(s.bounds || computeBounds(s), vb)) drawStroke(ctx, s, curTheme, imageCacheRef.current, liveCtx);
      for (const s of strokes) if (s.type === 'highlighter' && boxesIntersect(s.bounds || computeBounds(s), vb)) drawStroke(ctx, s, curTheme, imageCacheRef.current);
      if (active && active.type === 'highlighter') drawStroke(ctx, active, curTheme, imageCacheRef.current);
      for (const s of strokes) if (s.type !== 'highlighter' && s.type !== 'image' && s.type !== 'model3d' && !(s.type === 'text' && s.id === stateRef.current.editingTextId) && boxesIntersect(s.bounds || computeBounds(s), vb)) drawStroke(ctx, s, curTheme, imageCacheRef.current);

      if (active && active.type !== 'highlighter') drawStroke(ctx, active, curTheme, imageCacheRef.current);

      if (insertSpaceRef.current) {
        const { startY, currentY } = insertSpaceRef.current, dy = currentY - startY;
        ctx.save(); ctx.fillStyle = dy >= 0 ? 'rgba(56,189,248,0.14)' : 'rgba(244,114,182,0.14)'; ctx.fillRect(vb.minX, Math.min(startY, currentY), vb.maxX - vb.minX, Math.abs(dy));
        ctx.strokeStyle = dy >= 0 ? tObj.selectionStroke : '#F472B6'; ctx.lineWidth = 1.6 / cam.zoom;
        ctx.setLineDash([6 / cam.zoom, 5 / cam.zoom]); ctx.beginPath(); ctx.moveTo(vb.minX, startY); ctx.lineTo(vb.maxX, startY); ctx.stroke();
        ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(vb.minX, currentY); ctx.lineTo(vb.maxX, currentY); ctx.stroke(); ctx.restore();
      } else if (stateRef.current.tool === 'insert-space' && insertSpaceHoverYRef.current !== null) {
        ctx.save(); ctx.strokeStyle = tObj.selectionStroke; ctx.globalAlpha = 0.6; ctx.lineWidth = 1.4 / cam.zoom; ctx.setLineDash([6 / cam.zoom, 5 / cam.zoom]);
        ctx.beginPath(); ctx.moveTo(vb.minX, insertSpaceHoverYRef.current); ctx.lineTo(vb.maxX, insertSpaceHoverYRef.current); ctx.stroke(); ctx.restore();
      }

      const isTrans = transformStateRef.current?.mode === 'scale' || transformStateRef.current?.mode === 'rotate' || transformStateRef.current?.mode === 'move';
      if (selSet.size > 0 && !isTrans) {
        const sb = getCombinedBounds(strokes.filter((s) => selSet.has(s.id)));
        if (sb) {
          const pad = 8 / cam.zoom, x1 = sb.minX - pad, y1 = sb.minY - pad, x2 = sb.maxX + pad, y2 = sb.maxY + pad, cx = (x1 + x2) * 0.5, cy = (y1 + y2) * 0.5, rotY = y1 - 28 / cam.zoom, hs = 7.5 / cam.zoom;
          // 50% selection outline opacity for all objects
          ctx.save(); ctx.globalAlpha = 0.5;
          ctx.strokeStyle = tObj.selectionStroke; ctx.fillStyle = tObj.selectionFill; ctx.lineWidth = 1.4 / cam.zoom;
          ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom]); ctx.fillRect(x1, y1, x2 - x1, y2 - y1); ctx.strokeRect(x1, y1, x2 - x1, y2 - y1); ctx.setLineDash([]);
          ctx.beginPath(); ctx.moveTo(cx, y1); ctx.lineTo(cx, rotY); ctx.stroke();
          ctx.fillStyle = tObj.bg; ctx.beginPath(); ctx.arc(cx, rotY, (5 / cam.zoom) * 1.15, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          for (const h of [{ x: x1, y: y1 }, { x: cx, y: y1 }, { x: x2, y: y1 }, { x: x2, y: cy }, { x: x2, y: y2 }, { x: cx, y: y2 }, { x: x1, y: y2 }, { x: x1, y: cy }]) { ctx.fillRect(h.x - hs * 0.5, h.y - hs * 0.5, hs, hs); ctx.strokeRect(h.x - hs * 0.5, h.y - hs * 0.5, hs, hs); }
          const px = pivotRef.current ? pivotRef.current.x : cx, py = pivotRef.current ? pivotRef.current.y : cy, pr = 6.5 / cam.zoom;
          ctx.strokeStyle = '#F59E0B'; ctx.fillStyle = 'rgba(245,158,11,0.25)'; ctx.lineWidth = 1.6 / cam.zoom;
          ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(px - pr * 1.5, py); ctx.lineTo(px + pr * 1.5, py); ctx.moveTo(px, py - pr * 1.5); ctx.lineTo(px, py + pr * 1.5); ctx.stroke(); ctx.restore();
        }
      }

      if (lassoRef.current && lassoRef.current.points.length >= 2) {
        const lPts = lassoRef.current.points;
        ctx.save(); ctx.fillStyle = tObj.selectionFill; ctx.strokeStyle = tObj.selectionStroke; ctx.lineWidth = 1.5 / cam.zoom; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom]);
        ctx.beginPath(); ctx.moveTo(lPts[0].x, lPts[0].y); for (let i = 1; i < lPts.length; i++) ctx.lineTo(lPts[i].x, lPts[i].y); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
      }

      if (hasL) {
        // 1.8 seconds total fade for laser drawing
        const idle = activeLaserRef.current ? 0 : now - laserLastActivityRef.current;
        if (idle > 1800) laserStrokesRef.current = [];
        else {
          const a = idle <= 1350 ? 1 : Math.max(0, 1 - (idle - 1350) / 450);
          for (const ls of activeLaserRef.current ? [...laserStrokesRef.current, activeLaserRef.current] : laserStrokesRef.current) {
            const pts = ls.points; if (!pts || pts.length < 2) continue; const hex = getAdaptiveColor(ls.colorId, curTheme);
            ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.globalAlpha = a * 0.42; ctx.strokeStyle = hex; ctx.shadowColor = hex; ctx.shadowBlur = 14; ctx.lineWidth = 7 / cam.zoom;
            ctx.beginPath();
            if (ls.closed && pts.length > 2) {
              ctx.moveTo((pts[pts.length - 1].x + pts[0].x) * 0.5, (pts[pts.length - 1].y + pts[0].y) * 0.5);
              for (let k = 0; k < pts.length; k++) { const nx = pts[(k + 1) % pts.length]; ctx.quadraticCurveTo(pts[k].x, pts[k].y, (pts[k].x + nx.x) * 0.5, (pts[k].y + nx.y) * 0.5); }
              ctx.closePath();
            } else {
              ctx.moveTo(pts[0].x, pts[0].y); for (let k = 1; k < pts.length - 1; k++) ctx.quadraticCurveTo(pts[k].x, pts[k].y, (pts[k].x + pts[k + 1].x) * 0.5, (pts[k].y + pts[k + 1].y) * 0.5); ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
            }
            ctx.stroke();
            ctx.shadowBlur = 0; ctx.globalAlpha = a * 0.96; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2.4 / cam.zoom; ctx.stroke(); ctx.restore();
          }
        }
      }
      ctx.restore();

      if (hasE) {
        const tr = eraserTrailRef.current.filter((pt) => now - pt.t < 240); eraserTrailRef.current = tr;
        if (tr.length > 1) { ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; for (let i = 1; i < tr.length; i++) { const l = 1 - (now - tr[i].t) / 240; ctx.strokeStyle = tObj.eraserTrail; ctx.globalAlpha = Math.max(0, l * 0.85); ctx.lineWidth = Math.max(1.5, l * 10); ctx.beginPath(); ctx.moveTo(tr[i - 1].x, tr[i - 1].y); ctx.lineTo(tr[i].x, tr[i].y); ctx.stroke(); } ctx.restore(); }
      }

      if (hasLH) {
        const isLT = laserHoverTrailRef.current[laserHoverTrailRef.current.length - 1]?.kind !== 'draw', LIFE = isLT ? 580 : 480;
        const ht = laserHoverTrailRef.current.filter((pt) => now - pt.t < LIFE); laserHoverTrailRef.current = ht;
        if (ht.length > 0) {
          const hex = isLT ? getAdaptiveColor(stateRef.current.toolColors.laser, curTheme) : getAdaptiveColor(stateRef.current.toolColors.draw, curTheme);
          ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
          for (let i = 1; i < ht.length; i++) {
            const p0 = ht[i - 1], p1 = ht[i]; if (p0.kind !== p1.kind) continue; const l = Math.max(0, 1 - (now - p1.t) / LIFE), ez = l * l;
            if (isLT) { ctx.strokeStyle = hex; ctx.globalAlpha = ez * 0.65; ctx.lineWidth = Math.max(0.8, ez * 8.5); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); if (l > 0.35) { ctx.strokeStyle = '#FFFFFF'; ctx.globalAlpha = ez * 0.9; ctx.lineWidth = Math.max(0.5, ez * 2.6); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); } }
            else { ctx.strokeStyle = hex; ctx.globalAlpha = ez * 0.18; ctx.lineWidth = Math.max(1.2, ez * Math.min(9, Math.max(5.5, (stateRef.current.strokeSize || 4) * 1.3))); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); }
          }
          const tip = ht[ht.length - 1], tl = Math.max(0, 1 - (now - tip.t) / LIFE);
          if (tl > 0.08) {
            if (isLT) { ctx.strokeStyle = hex; ctx.globalAlpha = tl * 0.85; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(tip.x, tip.y, 9.5, 0, Math.PI * 2); ctx.stroke(); ctx.fillStyle = hex; ctx.shadowColor = hex; ctx.shadowBlur = 14; ctx.globalAlpha = tl; ctx.beginPath(); ctx.arc(tip.x, tip.y, 4.4 * tl, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; ctx.fillStyle = '#FFFFFF'; ctx.beginPath(); ctx.arc(tip.x, tip.y, 1.8 * tl, 0, Math.PI * 2); ctx.fill(); }
            else { ctx.fillStyle = hex; ctx.globalAlpha = tl * 0.27; ctx.beginPath(); ctx.arc(tip.x, tip.y, Math.max(2.6, (stateRef.current.strokeSize || 4) * 0.56), 0, Math.PI * 2); ctx.fill(); }
          }
          ctx.restore();
        }
      }
      ctx.restore();
    };
    rafId = requestAnimationFrame(renderFrame);
    return () => { if (rafId) cancelAnimationFrame(rafId); window.removeEventListener('resize', resize); window.removeEventListener('orientationchange', resize); window.visualViewport?.removeEventListener('resize', resize); document.removeEventListener('visibilitychange', onVisChange); };
  }, []);

  const clearHoldTimer = useCallback(() => { if (holdTimerRef.current) { clearTimeout(holdTimerRef.current); holdTimerRef.current = null; } }, []);
  const scheduleHoldRecognition = useCallback((wp) => {
    clearHoldTimer(); holdAnchorRef.current = { x: wp.x, y: wp.y };
    holdTimerRef.current = setTimeout(() => {
      const curLaser = activeLaserRef.current;
      if (curLaser && !curLaser.snapped) {
        const res = recognizeHeldShape(curLaser.points);
        if (res) {
          curLaser.points = res.points;
          curLaser.closed = Boolean(res.closed);
          curLaser.snapped = true;
          laserLastActivityRef.current = performance.now();
          needsRenderRef.current = true;
          showToast(`Laser Snapped: ${res.label}`);
        }
        return;
      }
      const cur = activeStrokeRef.current; if (!cur || (cur.type !== 'draw' && cur.type !== 'pencil') || cur.snapped) return;
      const res = recognizeHeldShape(cur.points);
      if (res) {
        cur.points = res.points;
        cur.closed = Boolean(res.closed);
        cur.snapped = true;
        if (['Arrow', 'Rectangle', 'Square', 'Circle', 'Ellipse'].includes(res.label)) {
          cur.colorId = getContrastingShapeColor(stateRef.current.toolColors[cur.type] || stateRef.current.toolColors.draw, stateRef.current.toolColors.shape);
        }
        // Default snapping fill for rectangle/square only -> semi fill
        if ((res.label === 'Rectangle' || res.label === 'Square') && (!cur.fill || cur.fill === 'none')) {
          cur.fill = 'semi';
        }
        cur.bounds = computeBounds(cur);
        needsRenderRef.current = true;
        showToast(`Snapped: ${res.label}`);
      }
    }, 875);
  }, [clearHoldTimer, showToast]);

  const handlePointerDown = useCallback((e) => {
    ctrlTapCandidateRef.current = false; clearHamburgerTimers(); clearWheelHoverTimer(); setHamburgerOpen(false); setPageOverviewOpen(false); setColorWheelOpen(false);
    if (e.pointerType === 'pen' && (e.button === 2 || e.button === 5)) { e.preventDefault(); clearHoldTimer(); if (editingTextRef.current) commitEditingText(editingTextRef.current); openPieMenuAt(e.clientX, e.clientY, 'pen'); return; }
    if (pieMenuRef.current && !pieMenuRef.current.closing) { closePieMenuClockwise(); return; }

    const canvas = canvasRef.current; if (!canvas) return;

    // Right-mouse drag acts as temporary eraser (excludes 3D models)
    if (e.button === 2 && e.pointerType !== 'pen') {
      e.preventDefault();
      clearHoldTimer();
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      rightMouseEraserRef.current = true;
      erasedThisDragRef.current = false;
      preEraseSnapshotRef.current = strokesRef.current;
      eraserTrailRef.current.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      const wpR = screenToWorld(e.clientX, e.clientY);
      const thR = 12 / cameraRef.current.zoom;
      const remR = strokesRef.current.filter((s) => !(s.type !== 'model3d' && isPointNearStroke(wpR.x, wpR.y, s, thR)));
      if (remR.length !== strokesRef.current.length) {
        erasedThisDragRef.current = true;
        strokesRef.current = remR;
        if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = remR;
        selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null;
        needsRenderRef.current = true;
      }
      return;
    }

    const { tool: curTool, isSpacePressed: spaceDown } = stateRef.current;
    if (spaceDown) return;
    if (editingTextRef.current) { e.preventDefault(); commitEditingText(editingTextRef.current); if (curTool === 'text') return; }

    if (curTool === 'text' && e.button !== 1) {
      e.preventDefault(); const wp = screenToWorld(e.clientX, e.clientY), th = 10 / cameraRef.current.zoom;
      let hitText = null; for (let i = strokesRef.current.length - 1; i >= 0; i--) { const it = strokesRef.current[i]; if (it.type === 'text' && isPointNearStroke(wp.x, wp.y, it, th)) { hitText = it; break; } }
      if (hitText) setEditingText({ id: hitText.id, text: hitText.text, x: hitText.x, y: hitText.y, fontSize: hitText.fontSize || 24, colorId: hitText.colorId, isNew: false, openedAt: performance.now() });
      else { const fs = strokeSizeToFontSize(stateRef.current.strokeSize); setEditingText({ id: makeId(), text: '', x: wp.x, y: wp.y - fs * 0.55, fontSize: fs, colorId: stateRef.current.toolColors.draw, isNew: true, openedAt: performance.now() }); }
      return;
    }

    canvas.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointersRef.current.size === 2) {
        clearHoldTimer(); activeStrokeRef.current = null; activeLaserRef.current = null; lassoRef.current = null; insertSpaceRef.current = null;
        const pts = Array.from(activePointersRef.current.values());
        pinchStateRef.current = { startDist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)), startZoom: cameraRef.current.zoom, lastMidX: (pts[0].x + pts[1].x) * 0.5, lastMidY: (pts[0].y + pts[1].y) * 0.5 };
        return;
      }
    }

    if (e.button === 1 || curTool === 'hand') { if (e.button === 1) e.preventDefault(); isPanningRef.current = true; panStartRef.current = { x: e.clientX, y: e.clientY, camX: cameraRef.current.x, camY: cameraRef.current.y }; return; }
    const wp = screenToWorld(e.clientX, e.clientY), cam = cameraRef.current;

    if (curTool === 'insert-space') {
      selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null; const startY = wp.y, aff = new Set();
      for (const it of strokesRef.current) if ((it.bounds || computeBounds(it)).minY >= startY - 2) aff.add(it.id);
      insertSpaceRef.current = { startY, currentY: startY, originalStrokes: strokesRef.current, affectedIds: aff }; insertSpaceHoverYRef.current = null; needsRenderRef.current = true; return;
    }

    if (curTool === 'select') {
      if (selectedIdsRef.current.size > 0) {
        const sb = getCombinedBounds(strokesRef.current.filter((s) => selectedIdsRef.current.has(s.id)));
        if (sb) {
          const pad = 8 / cam.zoom, x1 = sb.minX - pad, y1 = sb.minY - pad, x2 = sb.maxX + pad, y2 = sb.maxY + pad, cx = (x1 + x2) * 0.5, cy = (y1 + y2) * 0.5, rotY = y1 - 28 / cam.zoom, hh = 12 / cam.zoom;
          const px = pivotRef.current ? pivotRef.current.x : cx, py = pivotRef.current ? pivotRef.current.y : cy;
          if (Math.hypot(wp.x - px, wp.y - py) <= hh) { transformStateRef.current = { mode: 'pivot' }; return; }
          if (Math.hypot(wp.x - cx, wp.y - rotY) <= hh) {
            if (!pivotRef.current) pivotRef.current = { x: cx, y: cy };
            transformStateRef.current = { mode: 'rotate', pivot: { x: px, y: py }, startAngle: Math.atan2(wp.y - py, wp.x - px) };
            dragOriginalStrokesRef.current = strokesRef.current.map((s) => (selectedIdsRef.current.has(s.id) ? cloneStrokeItem(s) : s));
            setIsHidingTransformUI(true); needsRenderRef.current = true; return;
          }
          const hitScale = [{ name: 'tl', x: x1, y: y1 }, { name: 't', x: cx, y: y1 }, { name: 'tr', x: x2, y: y1 }, { name: 'r', x: x2, y: cy }, { name: 'br', x: x2, y: y2 }, { name: 'b', x: cx, y: y2 }, { name: 'bl', x: x1, y: y2 }, { name: 'l', x: x1, y: cy }].find((h) => Math.hypot(wp.x - h.x, wp.y - h.y) <= hh);
          if (hitScale) {
            transformStateRef.current = { mode: 'scale', handle: hitScale.name, origBox: { x1, y1, x2, y2 }, origPivot: pivotRef.current ? { ...pivotRef.current } : null };
            dragOriginalStrokesRef.current = strokesRef.current.map((s) => (selectedIdsRef.current.has(s.id) ? cloneStrokeItem(s) : s));
            setIsHidingTransformUI(true); needsRenderRef.current = true; return;
          }
        }
      }
      const th = 10 / cam.zoom; let hitItem = null;
      for (let i = strokesRef.current.length - 1; i >= 0; i--) if (isPointNearStroke(wp.x, wp.y, strokesRef.current[i], th)) { hitItem = strokesRef.current[i]; break; }
      if (hitItem) {
        if (hitItem.type === 'model3d') {
          const now = performance.now();
          const isDbl = e.detail >= 2 || (lastModelClickRef.current.id === hitItem.id && now - lastModelClickRef.current.time < 400);
          lastModelClickRef.current = { id: hitItem.id, time: now };
          if (isDbl) {
            e.preventDefault(); try { canvas.releasePointerCapture(e.pointerId); } catch {}
            openModelEditor(hitItem); return;
          }
        }
        if (hitItem.type === 'text' && e.detail >= 2) {
          e.preventDefault(); try { canvas.releasePointerCapture(e.pointerId); } catch {}
          selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null;
          setEditingText({ id: hitItem.id, text: hitItem.text, x: hitItem.x, y: hitItem.y, fontSize: hitItem.fontSize || 24, colorId: hitItem.colorId, isNew: false, openedAt: performance.now() }); return;
        }
        const members = hitItem.groupId ? strokesRef.current.filter((s) => s.groupId === hitItem.groupId).map((s) => s.id) : [hitItem.id];
        if (e.shiftKey) { if (selectedIdsRef.current.has(hitItem.id)) members.forEach((id) => selectedIdsRef.current.delete(id)); else members.forEach((id) => selectedIdsRef.current.add(id)); pivotRef.current = null; }
        else if (!selectedIdsRef.current.has(hitItem.id)) { selectedIdsRef.current = new Set(members); pivotRef.current = null; }
        transformStateRef.current = { mode: 'move', startX: wp.x, startY: wp.y, origPivot: pivotRef.current ? { ...pivotRef.current } : null };
        dragOriginalStrokesRef.current = strokesRef.current; setIsMovingSelection(true); syncSelectedModelUI(); needsRenderRef.current = true;
      } else {
        const baseSelection = e.shiftKey ? new Set(selectedIdsRef.current) : new Set();
        if (!e.shiftKey) { selectedIdsRef.current.clear(); pivotRef.current = null; }
        lassoRef.current = { points: [{ x: wp.x, y: wp.y }], bounds: { minX: wp.x, minY: wp.y, maxX: wp.x, maxY: wp.y }, baseSelection }; syncSelectedModelUI(); needsRenderRef.current = true;
      }
      return;
    }

    if (curTool === 'eraser') {
      erasedThisDragRef.current = false; preEraseSnapshotRef.current = strokesRef.current; eraserTrailRef.current.push({ x: e.clientX, y: e.clientY, t: performance.now() });
      // Eraser does not affect 3D models
      const rem = strokesRef.current.filter((s) => !(s.type !== 'model3d' && isPointNearStroke(wp.x, wp.y, s, 12 / cam.zoom)));
      if (rem.length !== strokesRef.current.length) {
        erasedThisDragRef.current = true;
        strokesRef.current = rem;
        if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = rem;
        selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null; needsRenderRef.current = true;
      }
      return;
    }
    if (curTool === 'laser') {
      laserHoverTrailRef.current = [];
      laserLastActivityRef.current = performance.now();
      activeLaserRef.current = { id: makeId(), colorId: stateRef.current.toolColors.laser, points: [{ x: wp.x, y: wp.y }], snapped: false, closed: false, createdAt: performance.now() };
      scheduleHoldRecognition(wp);
      needsRenderRef.current = true;
      return;
    }
    if (curTool === 'coord-grid') {
      selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null; shapeOriginRef.current = { x: wp.x, y: wp.y };
      const g = { id: makeId(), type: 'coord-grid', shapeMode: 'coord-grid', x: wp.x, y: wp.y, w: 24, h: 24, colorId: stateRef.current.toolColors.shape || 'yellow', size: stateRef.current.strokeSize, rotation: 0 };
      g.bounds = computeBounds(g); activeStrokeRef.current = g; needsRenderRef.current = true; return;
    }
    if (curTool === 'rect' || curTool === 'circle' || curTool === 'arrow') {
      selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null; shapeOriginRef.current = { x: wp.x, y: wp.y }; const closed = curTool === 'rect' || curTool === 'circle';
      const ns = { id: makeId(), type: 'draw', shapeMode: curTool, colorId: stateRef.current.toolColors.shape || 'yellow', size: stateRef.current.strokeSize, dash: stateRef.current.dashStyle, fill: closed ? stateRef.current.fillMode : 'none', closed, snapped: true, points: buildShapePoints(curTool, wp, wp, e.shiftKey) };
      ns.bounds = computeBounds(ns); activeStrokeRef.current = ns; needsRenderRef.current = true; return;
    }
    if (curTool === 'draw' || curTool === 'pencil' || curTool === 'highlighter') {
      selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null;
      activeStrokeRef.current = { id: makeId(), type: curTool, colorId: curTool === 'highlighter' ? stateRef.current.toolColors.highlighter : curTool === 'pencil' ? stateRef.current.toolColors.pencil : stateRef.current.toolColors.draw, size: stateRef.current.strokeSize, dash: curTool === 'draw' ? stateRef.current.dashStyle : 'solid', fill: curTool === 'draw' ? stateRef.current.fillMode : 'none', closed: false, snapped: false, points: [{ x: wp.x, y: wp.y, p: e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.56 }] };
      if (curTool === 'draw' || curTool === 'pencil') scheduleHoldRecognition(wp); needsRenderRef.current = true;
    }
  }, [clearHamburgerTimers, clearHoldTimer, clearWheelHoverTimer, closePieMenuClockwise, commitEditingText, openModelEditor, openPieMenuAt, scheduleHoldRecognition, screenToWorld, syncSelectedModelUI]);

  const handlePointerMove = useCallback((e) => {
    if (e.pointerType === 'pen') {
      const bp = (e.buttons & 2) !== 0 || (e.buttons & 32) !== 0;
      if (bp && !penBarrelDownRef.current && !(pieMenuRef.current && !pieMenuRef.current.closing)) { penBarrelDownRef.current = true; clearHamburgerTimers(); setHamburgerOpen(false); clearHoldTimer(); openPieMenuAt(e.clientX, e.clientY, 'pen-hover'); return; }
      else if (!bp && penBarrelDownRef.current) penBarrelDownRef.current = false;
    }
    if ((pieMenuRef.current && !pieMenuRef.current.closing) || stateRef.current.isSpacePressed) return;

    if (rightMouseEraserRef.current) {
      if ((e.buttons & 2) === 0) {
        rightMouseEraserRef.current = false;
        if (preEraseSnapshotRef.current !== null) {
          if (erasedThisDragRef.current) {
            const pageId = pagesRef.current[activePageIdxRef.current]?.id;
            pushDocHistory({ kind: 'strokes', pageId, prevStrokes: preEraseSnapshotRef.current, nextStrokes: strokesRef.current });
            isDirtyRef.current = true; syncFlags();
          }
          preEraseSnapshotRef.current = null; erasedThisDragRef.current = false;
        }
        return;
      }
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e], th = 12 / cameraRef.current.zoom, now = performance.now();
      for (const ev of evs) {
        eraserTrailRef.current.push({ x: ev.clientX, y: ev.clientY, t: now });
        const p = screenToWorld(ev.clientX, ev.clientY);
        const rem = strokesRef.current.filter((s) => !(s.type !== 'model3d' && isPointNearStroke(p.x, p.y, s, th)));
        if (rem.length !== strokesRef.current.length) {
          erasedThisDragRef.current = true;
          strokesRef.current = rem;
          if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = rem;
          selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null;
        }
      }
      needsRenderRef.current = true;
      return;
    }

    if (e.pointerType === 'touch' && activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (activePointersRef.current.size === 2 && pinchStateRef.current) {
        const pts = Array.from(activePointersRef.current.values()), ps = pinchStateRef.current, cam = cameraRef.current;
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y), mx = (pts[0].x + pts[1].x) * 0.5, my = (pts[0].y + pts[1].y) * 0.5, tz = Math.max(0.1, Math.min(8, ps.startZoom * (dist / ps.startDist)));
        cam.x = mx - ((ps.lastMidX - cam.x) / cam.zoom) * tz; cam.y = my - ((ps.lastMidY - cam.y) / cam.zoom) * tz; cam.zoom = tz; ps.lastMidX = mx; ps.lastMidY = my; needsRenderRef.current = true; syncFlags(); return;
      }
    }

    if (isPanningRef.current) {
      if (e.pointerType === 'mouse' && e.buttons === 0) { isPanningRef.current = false; bumpModelOverlay(); return; }
      cameraRef.current.x = panStartRef.current.camX + (e.clientX - panStartRef.current.x); cameraRef.current.y = panStartRef.current.camY + (e.clientY - panStartRef.current.y); needsRenderRef.current = true; return;
    }

    const wp = screenToWorld(e.clientX, e.clientY);
    if (insertSpaceRef.current) {
      const dy = wp.y - insertSpaceRef.current.startY;
      insertSpaceRef.current.currentY = wp.y;
      const next = insertSpaceRef.current.originalStrokes.map((s) => (insertSpaceRef.current.affectedIds.has(s.id) ? translateItem(s, 0, dy) : s));
      strokesRef.current = next;
      if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = next;
      needsRenderRef.current = true; return;
    }
    if (stateRef.current.tool === 'insert-space' && e.buttons === 0) { insertSpaceHoverYRef.current = wp.y; needsRenderRef.current = true; return; }

    if (transformStateRef.current) {
      const ts = transformStateRef.current;
      if (ts.mode === 'pivot') { pivotRef.current = { x: wp.x, y: wp.y }; needsRenderRef.current = true; return; }
      if (ts.mode === 'rotate' && dragOriginalStrokesRef.current) {
        let d = Math.atan2(wp.y - ts.pivot.y, wp.x - ts.pivot.x) - ts.startAngle; if (e.shiftKey) d = Math.round(d / ((15 * Math.PI) / 180)) * ((15 * Math.PI) / 180);
        const next = dragOriginalStrokesRef.current.map((s) => (selectedIdsRef.current.has(s.id) ? rotateItem(s, ts.pivot.x, ts.pivot.y, d) : s));
        strokesRef.current = next;
        if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = next;
        needsRenderRef.current = true; return;
      }
      if (ts.mode === 'scale' && dragOriginalStrokesRef.current) {
        const { x1, y1, x2, y2 } = ts.origBox, bw = Math.max(8, x2 - x1), bh = Math.max(8, y2 - y1), h = ts.handle;
        let ax = (x1 + x2) * 0.5, ay = (y1 + y2) * 0.5, sx = 1, sy = 1;
        // Bypass positive-only clamp so dragging past opposite edge flips X, Y, or both
        if (h.includes('r')) { ax = x1; sx = (wp.x - x1) / bw; } else if (h.includes('l')) { ax = x2; sx = (x2 - wp.x) / bw; }
        if (h.includes('b')) { ay = y1; sy = (wp.y - y1) / bh; } else if (h.includes('t')) { ay = y2; sy = (y2 - wp.y) / bh; }
        if (Math.abs(sx) < 0.05) sx = sx < 0 ? -0.05 : 0.05;
        if (Math.abs(sy) < 0.05) sy = sy < 0 ? -0.05 : 0.05;
        if (e.shiftKey && h.length === 2) {
          const u = (Math.abs(sx) + Math.abs(sy)) * 0.5;
          sx = (sx < 0 ? -1 : 1) * u;
          sy = (sy < 0 ? -1 : 1) * u;
        }
        const next = dragOriginalStrokesRef.current.map((s) => (selectedIdsRef.current.has(s.id) ? scaleItem(s, ax, ay, sx, sy) : s));
        strokesRef.current = next;
        if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = next;
        if (ts.origPivot) pivotRef.current = { x: ax + (ts.origPivot.x - ax) * sx, y: ay + (ts.origPivot.y - ay) * sy }; needsRenderRef.current = true; return;
      }
      if (ts.mode === 'move' && dragOriginalStrokesRef.current) {
        const dx = wp.x - ts.startX, dy = wp.y - ts.startY;
        const next = dragOriginalStrokesRef.current.map((s) => (selectedIdsRef.current.has(s.id) ? translateItem(s, dx, dy) : s));
        strokesRef.current = next;
        if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = next;
        if (ts.origPivot) pivotRef.current = { x: ts.origPivot.x + dx, y: ts.origPivot.y + dy }; needsRenderRef.current = true; return;
      }
    }

    if (lassoRef.current) {
      const l = lassoRef.current, last = l.points[l.points.length - 1];
      if (!last || Math.hypot(wp.x - last.x, wp.y - last.y) >= 3.5 / cameraRef.current.zoom) {
        l.points.push({ x: wp.x, y: wp.y });
        if (wp.x < l.bounds.minX) l.bounds.minX = wp.x; if (wp.y < l.bounds.minY) l.bounds.minY = wp.y; if (wp.x > l.bounds.maxX) l.bounds.maxX = wp.x; if (wp.y > l.bounds.maxY) l.bounds.maxY = wp.y;
        const tr = 6 / cameraRef.current.zoom, hits = new Set(l.baseSelection);
        for (const s of strokesRef.current) if (!hits.has(s.id) && isItemHitByLasso(s, l.points, l.bounds, tr)) hits.add(s.id);
        selectedIdsRef.current = expandSelectionWithGroups(hits, strokesRef.current); pivotRef.current = null; needsRenderRef.current = true;
      }
      return;
    }

    if (stateRef.current.tool === 'eraser' && preEraseSnapshotRef.current !== null) {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e], th = 12 / cameraRef.current.zoom, now = performance.now();
      for (const ev of evs) {
        eraserTrailRef.current.push({ x: ev.clientX, y: ev.clientY, t: now });
        const p = screenToWorld(ev.clientX, ev.clientY);
        const rem = strokesRef.current.filter((s) => !(s.type !== 'model3d' && isPointNearStroke(p.x, p.y, s, th)));
        if (rem.length !== strokesRef.current.length) {
          erasedThisDragRef.current = true;
          strokesRef.current = rem;
          if (pagesRef.current[activePageIdxRef.current]) pagesRef.current[activePageIdxRef.current].strokes = rem;
          selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null;
        }
      }
      needsRenderRef.current = true; return;
    }

    if (activeLaserRef.current) {
      if (activeLaserRef.current.snapped) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e], pts = activeLaserRef.current.points;
      for (const ev of evs) { const p = screenToWorld(ev.clientX, ev.clientY), last = pts[pts.length - 1]; if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1.2) pts.push({ x: p.x, y: p.y }); }
      if (holdAnchorRef.current && Math.hypot(wp.x - holdAnchorRef.current.x, wp.y - holdAnchorRef.current.y) > 6 / cameraRef.current.zoom) scheduleHoldRecognition(wp);
      laserLastActivityRef.current = performance.now(); needsRenderRef.current = true; return;
    }

    if ((stateRef.current.tool === 'laser' || stateRef.current.tool === 'draw') && e.buttons === 0) {
      const kind = stateRef.current.tool, now = performance.now(), trail = laserHoverTrailRef.current, last = trail[trail.length - 1];
      if (last && last.kind === kind) {
        const dist = Math.hypot(e.clientX - last.x, e.clientY - last.y);
        if (dist > 1.5) { const steps = Math.min(40, Math.max(1, Math.ceil(dist / 2.5))); for (let s = 1; s <= steps; s++) { const t = s / steps; trail.push({ x: last.x + (e.clientX - last.x) * t, y: last.y + (e.clientY - last.y) * t, t: last.t + (now - last.t) * t, kind }); } }
      } else laserHoverTrailRef.current = [{ x: e.clientX, y: e.clientY, t: now, kind }];
      needsRenderRef.current = true; return;
    }

    if (activeStrokeRef.current) {
      const cur = activeStrokeRef.current;
      if (cur.shapeMode === 'coord-grid' && shapeOriginRef.current) {
        let dx = wp.x - shapeOriginRef.current.x, dy = wp.y - shapeOriginRef.current.y;
        if (e.shiftKey) { const side = Math.max(Math.abs(dx), Math.abs(dy)); dx = (dx < 0 ? -1 : 1) * side; dy = (dy < 0 ? -1 : 1) * side; }
        cur.x = Math.min(shapeOriginRef.current.x, shapeOriginRef.current.x + dx); cur.y = Math.min(shapeOriginRef.current.y, shapeOriginRef.current.y + dy);
        cur.w = Math.max(20, Math.abs(dx)); cur.h = Math.max(20, Math.abs(dy)); cur.bounds = computeBounds(cur); needsRenderRef.current = true; return;
      }
      if (cur.shapeMode && shapeOriginRef.current) { cur.points = buildShapePoints(cur.shapeMode, shapeOriginRef.current, wp, e.shiftKey); cur.bounds = computeBounds(cur); needsRenderRef.current = true; return; }
      if (cur.snapped) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e], pts = cur.points;
      for (const ev of evs) { const p = screenToWorld(ev.clientX, ev.clientY), last = pts[pts.length - 1]; if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1.1 / cameraRef.current.zoom) pts.push({ x: p.x, y: p.y, p: ev.pointerType === 'pen' && ev.pressure > 0 ? e.pressure : 0.56 }); }
      if ((cur.type === 'draw' || cur.type === 'pencil') && holdAnchorRef.current && Math.hypot(wp.x - holdAnchorRef.current.x, wp.y - holdAnchorRef.current.y) > 6 / cameraRef.current.zoom) scheduleHoldRecognition(wp);
      needsRenderRef.current = true;
    }
  }, [bumpModelOverlay, clearHamburgerTimers, clearHoldTimer, openPieMenuAt, pushDocHistory, scheduleHoldRecognition, screenToWorld, syncFlags]);

  const handlePointerUp = useCallback((e) => {
    clearHoldTimer();
    if (rightMouseEraserRef.current) {
      rightMouseEraserRef.current = false;
      if (preEraseSnapshotRef.current !== null) {
        if (erasedThisDragRef.current) {
          const pageId = pagesRef.current[activePageIdxRef.current]?.id;
          pushDocHistory({ kind: 'strokes', pageId, prevStrokes: preEraseSnapshotRef.current, nextStrokes: strokesRef.current });
          isDirtyRef.current = true; syncFlags();
        }
        preEraseSnapshotRef.current = null; erasedThisDragRef.current = false;
      }
      return;
    }
    if (e.pointerType === 'touch') { activePointersRef.current.delete(e.pointerId); if (activePointersRef.current.size < 2) pinchStateRef.current = null; }
    if (isPanningRef.current) { isPanningRef.current = false; bumpModelOverlay(); return; }
    if (insertSpaceRef.current) {
      const { startY, currentY, originalStrokes, affectedIds } = insertSpaceRef.current; insertSpaceRef.current = null;
      if (Math.abs(currentY - startY) > 0.5 && affectedIds.size > 0) {
        const pageId = pagesRef.current[activePageIdxRef.current]?.id;
        pushDocHistory({ kind: 'strokes', pageId, prevStrokes: originalStrokes, nextStrokes: strokesRef.current });
        isDirtyRef.current = true; syncFlags();
      }
      needsRenderRef.current = true; return;
    }
    if (transformStateRef.current) {
      const mode = transformStateRef.current.mode; transformStateRef.current = null;
      if (mode === 'move') setIsMovingSelection(false);
      else setIsHidingTransformUI(false);
      if (mode !== 'pivot' && dragOriginalStrokesRef.current && strokesRef.current !== dragOriginalStrokesRef.current) {
        const pageId = pagesRef.current[activePageIdxRef.current]?.id;
        pushDocHistory({ kind: 'strokes', pageId, prevStrokes: dragOriginalStrokesRef.current, nextStrokes: strokesRef.current });
        isDirtyRef.current = true; syncFlags();
      }
      dragOriginalStrokesRef.current = null; bumpModelOverlay(); needsRenderRef.current = true; return;
    }
    if (lassoRef.current) { lassoRef.current = null; syncSelectedModelUI(); needsRenderRef.current = true; return; }
    if (preEraseSnapshotRef.current !== null) {
      if (erasedThisDragRef.current) {
        const pageId = pagesRef.current[activePageIdxRef.current]?.id;
        pushDocHistory({ kind: 'strokes', pageId, prevStrokes: preEraseSnapshotRef.current, nextStrokes: strokesRef.current });
        isDirtyRef.current = true; syncFlags();
      }
      preEraseSnapshotRef.current = null; erasedThisDragRef.current = false; return;
    }
    if (activeLaserRef.current) { laserStrokesRef.current.push(activeLaserRef.current); activeLaserRef.current = null; laserLastActivityRef.current = performance.now(); needsRenderRef.current = true; return; }
    if (activeStrokeRef.current) {
      const f = activeStrokeRef.current, sm = f.shapeMode; shapeOriginRef.current = null; activeStrokeRef.current = null;
      if (sm) {
        const b = computeBounds(f);
        if (Math.hypot(b.maxX - b.minX, b.maxY - b.minY) > 10) { f.bounds = b; if (sm === 'coord-grid') delete f.shapeMode; commitStrokes([...strokesRef.current, f]); } else needsRenderRef.current = true;
        if (['rect', 'circle', 'coord-grid'].includes(sm)) setTool(prevToolBeforeOneShotRef.current || 'draw');
      } else { f.bounds = computeBounds(f); commitStrokes([...strokesRef.current, f]); }
    }
  }, [bumpModelOverlay, clearHoldTimer, commitStrokes, pushDocHistory, syncFlags, syncSelectedModelUI]);

  const handleWheel = useCallback((e) => { ctrlTapCandidateRef.current = false; e.preventDefault(); if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) zoomAtPoint(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY); }, [zoomAtPoint]);
  const handleDrop = useCallback((e) => { e.preventDefault(); processIncomingFiles(e.dataTransfer?.files); }, [processIncomingFiles]);
  useEffect(() => { const onPaste = (e) => { for (const it of e.clipboardData?.items || []) if (it.type.startsWith('image/')) { const b = it.getAsFile(); if (b) { e.preventDefault(); importImageFile(b); return; } } }; window.addEventListener('paste', onPaste); return () => window.removeEventListener('paste', onPaste); }, [importImageFile]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key !== 'Control') ctrlTapCandidateRef.current = false;
      if (showClosePromptRef.current) { if (e.key === 'Escape') { e.preventDefault(); setShowClosePrompt(false); } return; }
      if (pendingImportRef.current) { if (e.key === 'Escape') { e.preventDefault(); setPendingImport(null); } return; }
      if (showExportPromptRef.current) { if (e.key === 'Escape') { e.preventDefault(); setShowExportPrompt(false); } return; }
      if (showStartModalRef.current) { if (e.key === 'Escape') { e.preventDefault(); handleCreateNewBoard(); } return; }
      if (showNewBoardPromptRef.current) { if (e.key === 'Escape') { e.preventDefault(); setShowNewBoardPrompt(false); } return; }

      const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();

      if (editingModelRef.current) {
        if (e.key === 'Alt' && !e.repeat && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          clearHamburgerTimers(); setHamburgerOpen(false); clearHoldTimer();
          openPieMenuAt(lastPointerPosRef.current.x, lastPointerPosRef.current.y, 'alt');
          return;
        }
        if ((e.key === 'Tab' || e.code === 'Backquote' || e.key === '`') && !mod && !e.altKey) {
          e.preventDefault();
          selectToolCleanly(stateRef.current.tool === 'draw' ? 'laser' : 'draw');
          return;
        }
        if (!mod && !e.shiftKey && !e.altKey) {
          const dm = e.code.match(/^(?:Digit|Numpad)([1-5])$/);
          if (dm) {
            const idx = Number(dm[1]) - 1;
            if (idx === 0) handleSelectColor('ink');
            else {
              const slot = WHEEL_SWATCHES[idx - 1];
              if (slot) handleSelectColor(stateRef.current.swatchColors?.[slot.id] || DEFAULT_SWATCH_COLORS[slot.id]);
            }
            return;
          }
          if (key === 'd') selectToolCleanly('draw');
          else if (key === 'p') selectToolCleanly('pencil');
          else if (key === 'm') selectToolCleanly('highlighter');
          else if (key === 'e') selectToolCleanly('eraser');
          else if (key === 'l') { laserHoverTrailRef.current = []; selectToolCleanly('laser'); }
          else if (key === 't') selectToolCleanly('text');
          else if (key === 'v') selectToolCleanly('select');
          else if (key === 'h') selectToolCleanly('hand');
          else if (key === 'i') { selectToolCleanly('insert-space'); showToast('Insert Space'); }
          else if (key === 'a') activateShapeTool('arrow', { oneShot: false, toastLabel: 'Arrow Line' });
          else if (key === 'r') activateShapeTool('rect', { oneShot: true, toastLabel: 'Rectangle (1x)' });
          else if (key === 'c') activateShapeTool('circle', { oneShot: true, toastLabel: 'Circle (1x)' });
          else if (key === 'q') activateShapeTool('coord-grid', { oneShot: true, toastLabel: 'Coordinate Grid' });
        }
        return;
      }

      if (e.altKey && key === 'g') { e.preventDefault(); closePieMenuClockwise(); handleUngroupSelected(); return; }

      if (e.key === 'Alt') {
        e.preventDefault();
        if (!e.repeat && !e.ctrlKey && !e.metaKey) {
          if (pieMenuRef.current && !pieMenuRef.current.closing) closePieMenuClockwise();
          else { clearHamburgerTimers(); setHamburgerOpen(false); clearHoldTimer(); openPieMenuAt(lastPointerPosRef.current.x, lastPointerPosRef.current.y, 'alt'); }
        }
        return;
      }

      if (pieMenuRef.current && !pieMenuRef.current.closing) { if (e.key === 'Escape') { e.preventDefault(); closePieMenuClockwise(); } return; }

      if (e.key === 'Control' && !e.repeat) {
        if (SHAPE_TOOL_IDS.includes(stateRef.current.tool)) { ctrlTapCandidateRef.current = true; return; }
        if ((stateRef.current.tool === 'draw' || stateRef.current.tool === 'pencil') && !ctrlTempEraserRef.current) {
          ctrlPrevToolRef.current = stateRef.current.tool;
          ctrlTempEraserRef.current = true;
          if (activeStrokeRef.current) { clearHoldTimer(); const f = activeStrokeRef.current; f.bounds = computeBounds(f); activeStrokeRef.current = null; commitStrokes([...strokesRef.current, f]); erasedThisDragRef.current = false; preEraseSnapshotRef.current = strokesRef.current; }
          setTool('eraser'); needsRenderRef.current = true;
        }
        return;
      }

      if ((e.key === 'Tab' || e.code === 'Backquote' || e.key === '`') && !mod && !e.altKey) {
        e.preventDefault(); ctrlTempEraserRef.current = false;
        if (activeLaserRef.current) { laserStrokesRef.current.push(activeLaserRef.current); activeLaserRef.current = null; laserLastActivityRef.current = performance.now(); }
        laserHoverTrailRef.current = []; setTool((p) => (p === 'draw' ? 'laser' : 'draw')); needsRenderRef.current = true; return;
      }

      if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) { spacePanLastPosRef.current = { x: lastPointerPosRef.current.x, y: lastPointerPosRef.current.y }; setIsSpacePressed(true); } return; }

      if (e.key === 'Escape') {
        e.preventDefault(); setHamburgerOpen(false); setPageOverviewOpen(false); setColorWheelOpen(false);
        const { tool: curTool, focusMode: inFocus, fillMode: curFill, dashStyle: curDash } = stateRef.current;
        const hasSel = selectedIdsRef.current.size > 0, hasLaser = laserStrokesRef.current.length > 0 || activeLaserRef.current !== null;
        if (inFocus || hasSel || hasLaser) { setFocusMode(false); selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null; laserStrokesRef.current = []; activeLaserRef.current = null; setTool('select'); setFillMode('none'); setDashStyle('solid'); }
        else if (curTool === 'select') { if (curFill !== 'none' || curDash !== 'solid') { setFillMode('none'); setDashStyle('solid'); } else { setTool('draw'); setDashStyle('solid'); } }
        else { setTool('select'); setFillMode('none'); setDashStyle('solid'); }
        needsRenderRef.current = true; return;
      }

      if (mod && key === 'f') { e.preventDefault(); setFocusMode((p) => !p); return; }
      if (mod && key === 'n') { e.preventDefault(); handleRequestNewBoard(); return; }
      if (mod && key === 'e') { e.preventDefault(); setShowExportPrompt(true); return; }
      if (mod && key === 'g') { e.preventDefault(); if (e.shiftKey) handleUngroupSelected(); else handleGroupSelected(); return; }
      if (mod && key === 's') { e.preventDefault(); handleSaveBoard(); return; }
      if (mod && key === 'o') { e.preventDefault(); handleOpenBoardClick(); return; }
      if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) handleRedo(); else handleUndo(); return; }
      if (mod && key === 'y') { e.preventDefault(); handleRedo(); return; }
      if (mod && key === 'a') { e.preventDefault(); ctrlTempEraserRef.current = false; setTool('select'); selectedIdsRef.current = new Set(strokesRef.current.map((s) => s.id)); pivotRef.current = null; syncSelectedModelUI(); needsRenderRef.current = true; return; }
      if (mod && key === 'c') { if (selectedIdsRef.current.size > 0) { clipboardRef.current = strokesRef.current.filter((s) => selectedIdsRef.current.has(s.id)).map((s) => cloneStrokeItem(s)); showToast(`Copied ${clipboardRef.current.length} item(s)`); } return; }
      if (mod && (key === 'v' || key === 'd')) {
        if (key === 'd') e.preventDefault();
        const src = key === 'v' ? clipboardRef.current : strokesRef.current.filter((s) => selectedIdsRef.current.has(s.id)); if (!src.length) return;
        const offset = 24 / cameraRef.current.zoom, gMap = new Map();
        const cloned = src.map((s) => { let gid; if (s.groupId) { if (!gMap.has(s.groupId)) gMap.set(s.groupId, `grp_${makeId()}`); gid = gMap.get(s.groupId); } const c = translateItem({ ...cloneStrokeItem(s), id: makeId(), groupId: gid }, offset, offset); ensureImageLoaded(c); return c; });
        selectedIdsRef.current = new Set(cloned.map((s) => s.id)); pivotRef.current = null; commitStrokes([...strokesRef.current, ...cloned]); return;
      }
      if (mod && key === '0') { e.preventDefault(); handleZoomReset(); return; }
      if (e.shiftKey && !mod && (e.key === '!' || e.code === 'Digit1')) { e.preventDefault(); handleZoomFit(); return; }
      if (e.shiftKey && !mod && (e.key === '@' || e.code === 'Digit2')) { e.preventDefault(); handleZoomFitSelected(); return; }
      if (e.shiftKey && !mod && !e.altKey && key === 'n') { e.preventDefault(); handleAddBlankPage(); return; }
      if (e.shiftKey && !mod && !e.altKey && key === 't') { e.preventDefault(); handleCycleTheme(); return; }
      if (e.shiftKey && !mod && !e.altKey && key === 'd') { e.preventDefault(); handleCycleDockPosition(); return; }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (pageOverviewOpenRef.current && selectedPageIdsRef.current.size > 0) {
          e.preventDefault();
          handleDeletePagesByIds(selectedPageIdsRef.current);
          return;
        }
        if (selectedIdsRef.current.size > 0) {
          e.preventDefault();
          handleDeleteSelected();
          return;
        }
      }

      if (!mod && !e.shiftKey && !e.altKey) {
        const dm = e.code.match(/^(?:Digit|Numpad)([1-5])$/);
        if (dm) {
          const i = Number(dm[1]) - 1;
          if (i === 0) { handleSelectColor('ink'); return; }
          const slot = WHEEL_SWATCHES[i - 1];
          if (slot) { handleSelectColor(stateRef.current.swatchColors?.[slot.id] || DEFAULT_SWATCH_COLORS[slot.id]); return; }
        }
        if (activeLaserRef.current) { laserStrokesRef.current.push(activeLaserRef.current); activeLaserRef.current = null; laserLastActivityRef.current = performance.now(); }

        if (key === 'v') setTool('select');
        else if (key === 'a') activateShapeTool('arrow', { oneShot: false, toastLabel: 'Arrow Line' });
        else if (key === 'r') activateShapeTool('rect', { oneShot: true, toastLabel: 'Rectangle (1x)' });
        else if (key === 'c') activateShapeTool('circle', { oneShot: true, toastLabel: 'Circle (1x)' });
        else if (key === 'q') activateShapeTool('coord-grid', { oneShot: true, toastLabel: 'Coordinate Grid' });
        else if (key === 'h') setTool('hand');
        else if (key === 'p') setTool('pencil');
        else if (key === 'i') { setTool('insert-space'); showToast('Insert Space'); }
        else if (key === 'f' || key === 'b') handleCycleFill();
        else if (key === 'd') { if (stateRef.current.tool !== 'draw') setTool('draw'); else { const n = DASH_STYLES[(DASH_STYLES.findIndex((d) => d.id === stateRef.current.dashStyle) + 1) % DASH_STYLES.length]; handleCycleDash(); showToast(`Stroke: ${n.label}`); } }
        else if (key === 'm') setTool('highlighter');
        else if (key === 'e') setTool('eraser');
        else if (key === 'l') { laserHoverTrailRef.current = []; setTool((p) => (p === 'laser' ? 'draw' : 'laser')); }
        else if (key === 't') setTool('text');
        else if (key === 'g') setGridMode((p) => (p === 'dots' ? 'lines' : p === 'lines' ? 'none' : 'dots'));
        else if (key === '=' || key === '+') { e.preventDefault(); handleZoomIn(); }
        else if (key === '-') { e.preventDefault(); handleZoomOut(); }
        else if (key === '[' || e.key === 'PageUp' || e.key === 'ArrowLeft') { e.preventDefault(); handlePrevPage(); }
        else if (key === ']' || e.key === 'PageDown' || e.key === 'ArrowRight') { e.preventDefault(); handleNextPage(); }
        else if (key === 'o') { e.preventDefault(); syncActivePageFromRefs(); syncPagesUI(); setPageOverviewOpen((p) => !p); }
      }
    };

    const restoreFromCtrlEraser = () => {
      ctrlTapCandidateRef.current = false; if (!ctrlTempEraserRef.current) return; ctrlTempEraserRef.current = false;
      if (preEraseSnapshotRef.current !== null) {
        if (erasedThisDragRef.current) {
          const pageId = pagesRef.current[activePageIdxRef.current]?.id;
          pushDocHistory({ kind: 'strokes', pageId, prevStrokes: preEraseSnapshotRef.current, nextStrokes: strokesRef.current });
          isDirtyRef.current = true; syncFlags();
        }
        preEraseSnapshotRef.current = null; erasedThisDragRef.current = false;
      }
      setTool(ctrlPrevToolRef.current || 'draw'); needsRenderRef.current = true;
    };
    const onKeyUp = (e) => {
      if (e.code === 'Space') { spacePanLastPosRef.current = null; setIsSpacePressed(false); bumpModelOverlay(); }
      if (e.key === 'Alt') { e.preventDefault(); return; }
      if (e.key === 'Control') {
        if (ctrlTapCandidateRef.current && SHAPE_TOOL_IDS.includes(stateRef.current.tool)) {
          ctrlTapCandidateRef.current = false;
          const sw = stateRef.current.swatchColors || DEFAULT_SWATCH_COLORS;
          const cycleIds = ['ink', sw.yellow, sw.green, sw.pink, sw.custom];
          const curIdx = cycleIds.indexOf(stateRef.current.toolColors.shape);
          const nextId = cycleIds[(curIdx + 1) % cycleIds.length];
          setToolColors((prev) => ({ ...prev, shape: nextId }));
          showToast(`Shape Color: ${nextId === 'ink' ? 'White / Black' : nextId.toUpperCase()}`);
          needsRenderRef.current = true;
          return;
        }
        restoreFromCtrlEraser();
      }
    };
    const onBlur = () => { spacePanLastPosRef.current = null; setIsSpacePressed(false); clearPieTimers(); setPieMenu(null); restoreFromCtrlEraser(); };
    window.addEventListener('keydown', onKeyDown); window.addEventListener('keyup', onKeyUp); window.addEventListener('blur', onBlur);
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur); };
  }, [activateShapeTool, bumpModelOverlay, clearHamburgerTimers, clearHoldTimer, clearPieTimers, closePieMenuClockwise, commitStrokes, ensureImageLoaded, handleAddBlankPage, handleCreateNewBoard, handleCycleDash, handleCycleDockPosition, handleCycleFill, handleCycleTheme, handleDeletePagesByIds, handleDeleteSelected, handleGroupSelected, handleNextPage, handleOpenBoardClick, handlePrevPage, handleRedo, handleRequestNewBoard, handleSaveBoard, handleSelectColor, handleUndo, handleUngroupSelected, handleZoomFit, handleZoomFitSelected, handleZoomIn, handleZoomOut, handleZoomReset, openPieMenuAt, pushDocHistory, selectToolCleanly, showToast, syncActivePageFromRefs, syncFlags, syncPagesUI, syncSelectedModelUI]);

  const getCursorClass = () => isHidingTransformUI ? 'cursor-none' : isSpacePressed ? 'cursor-grabbing' : tool === 'hand' ? 'cursor-grab active:cursor-grabbing' : tool === 'select' ? 'cursor-default' : tool === 'insert-space' ? 'cursor-ns-resize' : tool === 'eraser' ? 'cursor-cell' : tool === 'text' ? 'cursor-text' : 'cursor-crosshair';

  const isDark = isDarkTheme(theme), isVerticalDock = dockPosition === 'left' || dockPosition === 'right';
  const dockDividerClass = isVerticalDock ? 'col-span-2 h-px w-8 my-0.5 mx-auto shrink-0 opacity-25' : 'w-px h-4 mx-1 mt-1 shrink-0 opacity-25';
  const dockPosIcon = dockPosition === 'right' ? Icons.dockRight : dockPosition === 'bottom' ? Icons.dockBottom : dockPosition === 'left' ? Icons.dockLeft : Icons.dockTop;
  const currentThemeObj = CANVAS_THEMES[theme] || CANVAS_THEMES['dark-1'];
  const activeDrawHex = getAdaptiveColor(toolColors.draw, theme), activePencilHex = getAdaptiveColor(toolColors.pencil, theme), activeHighlighterHex = getAdaptiveColor(toolColors.highlighter, theme), activeLaserHex = getAdaptiveColor(toolColors.laser, theme);
  const activeShapeHex = getAdaptiveColor(toolColors.shape || getContrastingShapeColor(toolColors.draw, toolColors.shape), theme);
  const dashIcon = dashStyle === 'draw' ? Icons.dashDraw : dashStyle === 'dashed' ? Icons.dashDashed : dashStyle === 'dotted' ? Icons.dashDotted : Icons.dashSolid;
  const fillIcon = fillMode === 'semi' ? Icons.fillSemi : fillMode === 'solid' ? Icons.fillSolid : fillMode === 'pattern' ? Icons.fillPattern : Icons.fillNone;

  const uiDropShadow = isDark ? 'drop-shadow(0 2px 3px rgba(0,0,0,0.98)) drop-shadow(0 6px 14px rgba(0,0,0,0.92)) drop-shadow(0 0 8px rgba(0,0,0,0.85))' : 'drop-shadow(0 2px 3px rgba(15,23,42,0.45)) drop-shadow(0 6px 14px rgba(15,23,42,0.32)) drop-shadow(0 0 5px rgba(255,255,255,0.9))';
  const laserCursorUrl = `url("data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'><circle cx='14' cy='14' r='9' fill='none' stroke='${activeLaserHex}' stroke-width='1.8' stroke-dasharray='3 2'/><circle cx='14' cy='14' r='3.5' fill='${activeLaserHex}'/><circle cx='14' cy='14' r='1.3' fill='#ffffff'/></svg>`)}") 14 14, crosshair`;

  const getHamburgerPanelStyle = () => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280, vh = typeof window !== 'undefined' ? window.innerHeight : 800, panelW = 236, panelH = 420;
    const a = hamburgerAnchor || { left: vw - 48, right: vw - 16, top: 12, bottom: 40 };
    const base = { width: `${panelW}px`, transition: 'opacity 210ms cubic-bezier(0.22,1,0.36,1), transform 220ms cubic-bezier(0.22,1,0.36,1)', opacity: hamburgerOpen ? 1 : 0, pointerEvents: hamburgerOpen ? 'auto' : 'none' };
    if (dockPosition === 'bottom') return { ...base, left: `${Math.max(12, Math.min(vw - panelW - 12, a.right - panelW))}px`, bottom: `${Math.max(12, vh - a.top + 8)}px`, transformOrigin: 'bottom right', transform: hamburgerOpen ? 'translateY(0) scaleY(1)' : 'translateY(12px) scaleY(0.86)' };
    if (dockPosition === 'left') return { ...base, left: `${Math.min(vw - panelW - 12, a.right + 10)}px`, top: `${Math.max(12, Math.min(vh - panelH - 12, a.bottom - panelH))}px`, transformOrigin: 'left bottom', transform: hamburgerOpen ? 'translateX(0) scaleX(1)' : 'translateX(-12px) scaleX(0.86)' };
    if (dockPosition === 'right') return { ...base, right: `${Math.max(12, vw - a.left + 10)}px`, top: `${Math.max(12, Math.min(vh - panelH - 12, a.bottom - panelH))}px`, transformOrigin: 'right bottom', transform: hamburgerOpen ? 'translateX(0) scaleX(1)' : 'translateX(12px) scaleX(0.86)' };
    return { ...base, left: `${Math.max(12, Math.min(vw - panelW - 12, a.right - panelW))}px`, top: `${Math.min(vh - panelH - 12, a.bottom + 8)}px`, transformOrigin: 'top right', transform: hamburgerOpen ? 'translateY(0) scaleY(1)' : 'translateY(-12px) scaleY(0.86)' };
  };

  const getPieItemColor = (id) => id === 'draw' ? activeDrawHex : id === 'pencil' ? activePencilHex : id === 'laser' ? activeLaserHex : SHAPE_TOOL_IDS.includes(id) ? activeShapeHex : id === 'select' ? (isDark ? '#38BDF8' : '#0284C7') : (isDark ? '#FFFFFF' : '#0F172A');
  const hamburgerRowClass = `w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${isDark ? 'hover:bg-white/10 text-white/90 disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed' : 'hover:bg-slate-900/8 text-slate-800 disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed'}`;
  const MenuBtn = ({ icon, color, label, shortcut, disabled, onClick }) => (
    <button type="button" disabled={disabled} onClick={onClick} className={hamburgerRowClass}>
      <span className="flex items-center gap-2.5"><span className="w-4 h-4 shrink-0" style={{ color }}>{icon}</span><span>{label}</span></span>
      {shortcut ? <span className="text-[10px] opacity-55">{shortcut}</span> : null}
    </button>
  );

  // Visual order of pages in overview panel for accurate Shift+Click range selection
  const visualPageOrderIds = [];
  sections.forEach((sec) => {
    pagesState.forEach((p) => { if (p.sectionId === sec.id) visualPageOrderIds.push(p.id); });
  });
  pagesState.forEach((p) => { if (!p.sectionId || !sections.some((s) => s.id === p.sectionId)) visualPageOrderIds.push(p.id); });

  const renderPageCard = (p, globalIdx) => {
    const isAct = globalIdx === activePageIdx;
    const isMultiSel = selectedPageIds.has(p.id);
    const isBeingDragged = panelDrag?.active && panelDrag.kind === 'page' && panelDrag.id === p.id;
    const isDropOver = panelDrag?.active && panelDrag.kind === 'page' && panelDrag.target?.type === 'page' && panelDrag.target.id === p.id;
    return (
      <div
        key={p.id}
        data-drop-page-id={p.id}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.target.closest('button, select, input')) return;
          e.stopPropagation();
          setPanelDrag({ kind: 'page', id: p.id, label: `${globalIdx + 1}. ${p.title || `Page ${globalIdx + 1}`}`, startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY, active: false, target: null });
        }}
        onClick={(e) => {
          if (performance.now() - suppressPageClickRef.current < 150) return;
          if (e.shiftKey && lastClickedPageIdRef.current) {
            const a = visualPageOrderIds.indexOf(lastClickedPageIdRef.current);
            const b = visualPageOrderIds.indexOf(p.id);
            if (a !== -1 && b !== -1) {
              const lo = Math.min(a, b), hi = Math.max(a, b);
              const nextSel = new Set(selectedPageIdsRef.current);
              for (let k = lo; k <= hi; k++) nextSel.add(visualPageOrderIds[k]);
              setSelectedPageIds(nextSel);
              return;
            }
          }
          if (e.ctrlKey || e.metaKey) {
            const nextSel = new Set(selectedPageIdsRef.current);
            if (nextSel.has(p.id)) nextSel.delete(p.id);
            else nextSel.add(p.id);
            setSelectedPageIds(nextSel);
            lastClickedPageIdRef.current = p.id;
            return;
          }
          setSelectedPageIds(new Set([p.id]));
          lastClickedPageIdRef.current = p.id;
          switchToPage(globalIdx);
        }}
        className={`group relative rounded-xl border p-1.5 cursor-grab active:cursor-grabbing transition-all touch-none ${isBeingDragged ? 'opacity-40 scale-95' : ''} ${isDropOver ? 'border-amber-400 ring-2 ring-amber-400/70' : isMultiSel ? 'border-sky-400 ring-2 ring-sky-400/75 bg-sky-500/15' : isAct ? 'border-sky-400/80 ring-1 ring-sky-400/50 bg-sky-500/5' : isDark ? 'border-white/15 hover:border-white/35 bg-white/[0.06]' : 'border-slate-900/12 hover:border-slate-900/30 bg-white/55'}`}
      >
        <div className="w-full h-20 rounded-lg overflow-hidden border border-black/15 pointer-events-none"><PageThumbnail page={p} theme={theme} imageCache={imageCacheRef.current} /></div>
        <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
          <span className="font-semibold truncate">{globalIdx + 1}. {p.title || `Page ${globalIdx + 1}`}</span>
          <div className="flex items-center gap-1 opacity-85">
            {sections.length > 0 && (
              <select value={p.sectionId || ''} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onChange={(e) => handleMovePageToSection(p.id, e.target.value || null)} title="Assign to Section" className={`text-[9px] rounded px-1 py-0.5 outline-none cursor-pointer ${isDark ? 'bg-neutral-800/85 text-white/85' : 'bg-white/90 text-slate-700'}`}>
                <option value="">None</option>
                {sections.map((sec) => <option key={sec.id} value={sec.id}>{sec.name}</option>)}
              </select>
            )}
            <button type="button" title="Duplicate Page" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); handleDuplicatePage(globalIdx); }} className={`px-1 py-0.5 rounded text-[9px] cursor-pointer ${isDark ? 'hover:bg-white/15 text-sky-300' : 'hover:bg-slate-200/80 text-sky-700'}`}>Dup</button>
            <button type="button" title="Delete Page" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); handleDeletePage(globalIdx); }} className={`px-1 py-0.5 rounded text-[9px] cursor-pointer ${isDark ? 'hover:bg-red-500/30 text-red-300' : 'hover:bg-red-100/80 text-red-700'}`}>Del</button>
          </div>
        </div>
      </div>
    );
  };

  const normalizedSearch = startSearch.trim().toLowerCase();
  const filteredRecentFiles = normalizedSearch
    ? recentFiles.filter((f) => (f.name || '').toLowerCase().includes(normalizedSearch) || (f.filePath || '').toLowerCase().includes(normalizedSearch))
    : recentFiles;

  const activeWheelColorHex = swatchColors[wheelSlotId] || DEFAULT_SWATCH_COLORS.custom;
  const androidMode = isAndroidDevice();

  return (
    <div className="relative w-screen h-[100dvh] overflow-hidden select-none" style={{ backgroundColor: currentThemeObj.bg }} onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
      <style>{`
        @keyframes srkPiePopOut { 0% { opacity: 0; transform: translate(-50%,-50%) translate(0px,0px) scale(0.25); } 100% { opacity: 1; transform: translate(-50%,-50%) translate(var(--pie-tx),var(--pie-ty)) scale(1); } }
        @keyframes srkPieFadeOut { 0% { opacity: 1; transform: translate(-50%,-50%) translate(var(--pie-tx),var(--pie-ty)) scale(1); } 100% { opacity: 0; transform: translate(-50%,-50%) translate(0px,0px) scale(0.25); } }
        @keyframes srkPieHubIn { 0% { opacity: 0; transform: translate(-50%,-50%) scale(0.5); } 100% { opacity: 1; transform: translate(-50%,-50%) scale(1); } }
        @keyframes srkPieHubOut { 0% { opacity: 1; transform: translate(-50%,-50%) scale(1); } 100% { opacity: 0; transform: translate(-50%,-50%) scale(0.5); } }
      `}</style>

      <canvas
        ref={canvasRef}
        onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }} onAuxClick={(e) => e.preventDefault()}
        onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp}
        onPointerLeave={() => { if (insertSpaceHoverYRef.current !== null) { insertSpaceHoverYRef.current = null; needsRenderRef.current = true; } }}
        onWheel={handleWheel} onContextMenu={(e) => e.preventDefault()}
        className={`block w-full h-full touch-none ${getCursorClass()}`}
        style={!isHidingTransformUI && !isSpacePressed && tool === 'laser' ? { cursor: laserCursorUrl } : undefined}
      />

      {editingText && (
        <textarea
          ref={textAreaRef} autoFocus value={editingText.text}
          onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
          onChange={(e) => setEditingText((prev) => (prev ? { ...prev, text: e.target.value } : null))}
          onBlur={() => { if (performance.now() - (editingText.openedAt || 0) < 180) { textAreaRef.current?.focus(); return; } commitEditingText(editingText); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) { e.preventDefault(); commitEditingText(editingText); } }}
          placeholder="Type text..." rows={Math.max(1, editingText.text.split('\n').length)}
          className="fixed z-40 bg-transparent outline-none resize-none overflow-hidden p-0.5 border border-dashed rounded select-text"
          style={{ left: `${editingText.x * cameraRef.current.zoom + cameraRef.current.x}px`, top: `${editingText.y * cameraRef.current.zoom + cameraRef.current.y}px`, fontSize: `${editingText.fontSize * cameraRef.current.zoom}px`, lineHeight: 1.28, fontWeight: 500, fontFamily: TEXT_FONT_FAMILY, color: getAdaptiveColor(editingText.colorId, theme), borderColor: currentThemeObj.selectionStroke, width: `${Math.max(140, (measureTextBox(editingText.text || 'Type text...', editingText.fontSize).w + 24) * cameraRef.current.zoom)}px` }}
        />
      )}

      {!editingModel && !isHidingTransformUI && !isMovingSelection && selectedModelId && (() => {
        const m = strokesRef.current.find((s) => s.id === selectedModelId && s.type === 'model3d');
        if (!m) return null;
        const hasAnim = Boolean(m.animState?.hasAnimations);
        const isAnimPlaying = Boolean(hasAnim && m.animState?.playing);
        const isSpinning = Boolean(m.orbitState?.spinning);
        const cam = cameraRef.current;
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
        const sx = m.x * cam.zoom + cam.x;
        const sy = m.y * cam.zoom + cam.y;
        const sw = m.w * cam.zoom;
        const btnLeft = Math.max(10, Math.min(vw - 124, sx + sw + 14));
        const btnTop = Math.max(56, Math.min(vh - (hasAnim ? 136 : 96), sy));
        const btnCls = `px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap shadow-lg ${isDark ? 'bg-[#1c1c1e]/92 border-white/15 text-white hover:bg-white/15' : 'bg-white/95 border-slate-900/15 text-slate-800 hover:bg-slate-100'}`;
        return (
          <div onPointerDown={(e) => e.stopPropagation()} style={{ left: `${btnLeft}px`, top: `${btnTop}px` }} className="fixed z-[25] flex flex-col gap-1.5">
            {hasAnim && (
              <button type="button" onClick={() => { if (isAnimPlaying) stopModelBackgroundField(m.id, 'anim'); else openModelEditor(m, { playOverride: true }); }} className={`${btnCls} border-emerald-400/70 text-emerald-400`}>
                {isAnimPlaying ? '⏸ Stop Anim' : '▶ Play Anim'}
              </button>
            )}
            <button type="button" onClick={() => openModelEditor(m)} className={btnCls}>⟳ Orbit 3D</button>
            <button type="button" onClick={() => { if (isSpinning) stopModelBackgroundField(m.id, 'spin'); else openModelEditor(m, { spinOverride: true }); }} className={`${btnCls} border-amber-400/70 text-amber-400`}>
              {isSpinning ? '⏹ Stop Spin' : '▶ Spin 360°'}
            </button>
          </div>
        );
      })()}

      {editingModel && (
        <Model3DViewer
          item={editingModel}
          screenRect={{
            x: editingModel.x * cameraRef.current.zoom + cameraRef.current.x,
            y: editingModel.y * cameraRef.current.zoom + cameraRef.current.y,
            w: editingModel.w * cameraRef.current.zoom,
            h: editingModel.h * cameraRef.current.zoom,
          }}
          colorHex={getAdaptiveColor(editingModel.colorId, theme)}
          isDark={isDark}
          autoSpin={modelAutoSpin}
          initialAutoPlayAnim={modelAutoPlayAnim}
          commitRef={modelViewerCommitRef}
          onToggleSpin={() => setModelAutoSpin((p) => !p)}
          onCommit={(id, newSnapshot, newOrbit, newAnimState) => {
            const updated = strokesRef.current.map((s) => {
              if (s.id !== id) return s;
              const next = { ...s, src: newSnapshot, orbitState: newOrbit, animState: newAnimState ?? s.animState, colorId: editingModel.colorId || s.colorId };
              ensureImageLoaded(next);
              return next;
            });
            const staysLive = Boolean(newOrbit?.spinning) || Boolean(newAnimState?.hasAnimations && newAnimState?.playing);
            commitStrokes(updated);
            setEditingModel(null); setModelAutoSpin(false); setModelAutoPlayAnim(false);
            if (staysLive) { selectedIdsRef.current.clear(); setSelectedModelId(null); pivotRef.current = null; }
            else { selectedIdsRef.current = new Set([id]); setSelectedModelId(id); }
            needsRenderRef.current = true;
          }}
        />
      )}

      <input ref={fileInputRef} type="file" accept={androidMode ? '*/*' : '.srknotes,.json'} onChange={handleFallbackOpenFile} className="hidden" />
      <input ref={mediaInputRef} type="file" accept={androidMode ? '*/*' : 'image/*,.pdf,application/pdf,.obj,.glb'} multiple onChange={handleUnifiedMediaChange} className="hidden" />

      {!focusMode && (
        <MacDock uiDropShadow={uiDropShadow} position={dockPosition}>
          <MacDockItem id="tool-select" onClick={() => selectToolCleanly('select')} active={tool === 'select'} label="Lasso Select" shortcut="V" isDark={isDark} iconColor={isDark ? '#38BDF8' : '#0284C7'}>{Icons.select}</MacDockItem>
          <MacDockItem id="tool-hand" onClick={() => selectToolCleanly('hand')} active={tool === 'hand'} label="Hand Pan" shortcut="H" isDark={isDark} iconColor={isDark ? '#A78BFA' : '#7C3AED'}>{Icons.hand}</MacDockItem>
          <MacDockItem id="tool-draw" onClick={() => selectToolCleanly('draw')} active={tool === 'draw'} label="Pen" shortcut="D" isDark={isDark} iconColor={activeDrawHex}>{Icons.draw}</MacDockItem>
          <MacDockItem id="tool-pencil" onClick={() => selectToolCleanly('pencil')} active={tool === 'pencil'} label="Pencil" shortcut="P" isDark={isDark} iconColor={activePencilHex}>{Icons.pencil}</MacDockItem>
          <MacDockItem id="tool-highlighter" onClick={() => selectToolCleanly('highlighter')} active={tool === 'highlighter'} label="Highlighter" shortcut="M" isDark={isDark} iconColor={activeHighlighterHex}>{Icons.highlighter}</MacDockItem>
          <MacDockItem id="tool-eraser" onClick={() => selectToolCleanly('eraser')} active={tool === 'eraser'} label="Swipe Eraser" shortcut="E" isDark={isDark} iconColor={isDark ? '#F472B6' : '#DB2777'}>{Icons.eraser}</MacDockItem>
          <MacDockItem id="tool-laser" onClick={() => selectToolCleanly('laser')} active={tool === 'laser'} label="Laser Pointer" shortcut="L" isDark={isDark} iconColor={activeLaserHex}>{Icons.laser}</MacDockItem>
          <MacDockItem id="tool-text" onClick={() => selectToolCleanly('text')} active={tool === 'text'} label="Text" shortcut="T" isDark={isDark} iconColor={isDark ? '#34D399' : '#059669'}>{Icons.text}</MacDockItem>
          <span className={dockDividerClass} style={{ backgroundColor: isDark ? '#FFFFFF' : '#0F172A' }} />

          {/* Swatch 1: White / Black (no color wheel) */}
          {(() => {
            const sw = ADAPTIVE_PALETTE[0], hex = isDark ? sw.dark : sw.light, act = colorId === sw.id;
            return (
              <MacDockItem key={sw.id} id={`color-${sw.id}`} onClick={() => { clearWheelHoverTimer(); setColorWheelOpen(false); handleSelectColor(sw.id); }} active={act} label={sw.name} shortcut={sw.key} isDark={isDark} iconColor={hex} accentDotColor={hex} baseWidth={22} baseHeight={22}>
                <span className="w-[74%] h-[74%] rounded-full block" style={{ backgroundColor: hex, boxShadow: act ? `0 0 0 1.5px ${isDark ? '#161616' : '#FFFFFF'}, 0 0 8px ${hex}` : 'none' }} />
              </MacDockItem>
            );
          })()}

          {/* Swatches 2-5: Tap once to use immediately, hover 1.5s or double-click to open Color Wheel */}
          {WHEEL_SWATCHES.map((sw) => {
            const hex = swatchColors[sw.id] || DEFAULT_SWATCH_COLORS[sw.id];
            const isLegacyMatch = sw.id !== 'custom' && colorId === sw.id && hex.toLowerCase() === DEFAULT_SWATCH_COLORS[sw.id].toLowerCase();
            const isCustomLegacyMatch = sw.id === 'custom' && colorId === 'red';
            const act = colorId === hex || isLegacyMatch || isCustomLegacyMatch;
            const isWheelOpenHere = colorWheelOpen && wheelSlotId === sw.id;
            return (
              <MacDockItem
                key={sw.id}
                id={`color-${sw.id}`}
                buttonRef={(el) => { swatchBtnRefs.current[sw.id] = el; }}
                onClick={() => handleWheelSwatchClick(sw.id)}
                onDoubleClick={() => handleWheelSwatchDoubleClick(sw.id)}
                onHoverEnter={(e) => handleWheelSwatchEnter(sw.id, e)}
                onHoverLeave={clearWheelHoverTimer}
                active={act}
                suppressTooltip={isWheelOpenHere}
                label={`${sw.name} (2x click / 1.5s hover = Wheel)`}
                shortcut={sw.key}
                isDark={isDark}
                iconColor={hex}
                accentDotColor={hex}
                baseWidth={22}
                baseHeight={22}
              >
                {sw.id === 'custom' ? (
                  <span
                    className="w-[82%] h-[82%] rounded-full flex items-center justify-center p-[2.2px]"
                    style={{
                      background: 'conic-gradient(#ff3b30, #ffcc00, #34c759, #00c7be, #007aff, #af52de, #ff2d55, #ff3b30)',
                      boxShadow: act ? `0 0 0 1.5px ${isDark ? '#161616' : '#FFFFFF'}, 0 0 8px ${hex}` : 'none',
                    }}
                  >
                    <span className="w-full h-full rounded-full block" style={{ backgroundColor: hex, boxShadow: `inset 0 0 0 1px ${isDark ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.7)'}` }} />
                  </span>
                ) : (
                  <span className="w-[74%] h-[74%] rounded-full block" style={{ backgroundColor: hex, boxShadow: act ? `0 0 0 1.5px ${isDark ? '#161616' : '#FFFFFF'}, 0 0 8px ${hex}` : 'none' }} />
                )}
              </MacDockItem>
            );
          })}

          <span className={dockDividerClass} style={{ backgroundColor: isDark ? '#FFFFFF' : '#0F172A' }} />
          {PEN_SIZES.map((ps) => <MacDockItem key={ps.id} id={`size-${ps.id}`} onClick={() => handleSelectSize(ps.value)} active={strokeSize === ps.value} label={`Size: ${ps.label}`} isDark={isDark} iconColor={isDark ? '#E2E8F0' : '#1E293B'} baseWidth={22} baseHeight={22}><span className="text-[11px] font-bold tracking-tight leading-none">{ps.text}</span></MacDockItem>)}
          <MacDockItem id="style-dash" onClick={handleCycleDash} active={dashStyle !== 'solid'} label={`Stroke: ${DASH_STYLES.find((d) => d.id === dashStyle)?.label || dashStyle}`} shortcut="D" isDark={isDark} iconColor={isDark ? '#60A5FA' : '#2563EB'}>{dashIcon}</MacDockItem>
          <MacDockItem id="style-fill" onClick={handleCycleFill} active={fillMode !== 'none'} label={`Fill: ${FILL_MODES.find((f) => f.id === fillMode)?.label || fillMode}`} shortcut="F" isDark={isDark} iconColor={isDark ? '#C084FC' : '#9333EA'}>{fillIcon}</MacDockItem>
          <span className={dockDividerClass} style={{ backgroundColor: isDark ? '#FFFFFF' : '#0F172A' }} />
          <MacDockItem id="zoom-out" onClick={handleZoomOut} label="Zoom Out" shortcut="-" isDark={isDark} iconColor={isDark ? '#2DD4BF' : '#0D9488'}>{Icons.zoomOut}</MacDockItem>
          <MacDockItem id="zoom-reset" onClick={handleZoomReset} label="Reset Zoom (100%)" shortcut="Ctrl+0" isDark={isDark} iconColor={isDark ? '#E2E8F0' : '#1E293B'} baseWidth={34} baseHeight={24}><span className="text-[10px] font-semibold tabular-nums leading-none">{zoomPercent}%</span></MacDockItem>
          <MacDockItem id="zoom-in" onClick={handleZoomIn} label="Zoom In" shortcut="+" isDark={isDark} iconColor={isDark ? '#2DD4BF' : '#0D9488'}>{Icons.zoomIn}</MacDockItem>
          <MacDockItem id="zoom-fit" onClick={handleZoomFit} label="Zoom to Fit" shortcut="Shift+1" isDark={isDark} iconColor={isDark ? '#2DD4BF' : '#0D9488'}>{Icons.zoomFit}</MacDockItem>
          <MacDockItem id="zoom-fit-selected" onClick={handleZoomFitSelected} label="Fit to Selected" shortcut="Shift+2" isDark={isDark} iconColor={isDark ? '#38BDF8' : '#0284C7'}>{Icons.zoomFitSelected}</MacDockItem>
          <MacDockItem id="tool-insert-space" onClick={() => selectToolCleanly('insert-space')} active={tool === 'insert-space'} label="Insert Space" shortcut="I" isDark={isDark} iconColor={isDark ? '#F59E0B' : '#D97706'}>{Icons.insertSpace}</MacDockItem>
          <span className={dockDividerClass} style={{ backgroundColor: isDark ? '#FFFFFF' : '#0F172A' }} />
          <MacDockItem id="page-prev" onClick={handlePrevPage} disabled={activePageIdx <= 0} label="Previous Page" shortcut="← / [" isDark={isDark} iconColor={isDark ? '#E2E8F0' : '#1E293B'} baseWidth={20} baseHeight={24}>{Icons.pagePrev}</MacDockItem>
          <MacDockItem id="page-overview" onClick={() => { syncActivePageFromRefs(); syncPagesUI(); setPageOverviewOpen((p) => !p); }} active={pageOverviewOpen} label={`Pages (${activePageIdx + 1}/${pagesState.length})`} shortcut="O" isDark={isDark} iconColor={isDark ? '#38BDF8' : '#0284C7'} baseWidth={42} baseHeight={24}>
            <span className="flex items-center gap-0.5 text-[10px] font-semibold tabular-nums leading-none"><span className="w-3.5 h-3.5">{Icons.pages}</span><span>{activePageIdx + 1}/{pagesState.length}</span></span>
          </MacDockItem>
          <MacDockItem id="page-next" onClick={handleNextPage} disabled={activePageIdx >= pagesState.length - 1} label="Next Page" shortcut="→ / ]" isDark={isDark} iconColor={isDark ? '#E2E8F0' : '#1E293B'} baseWidth={20} baseHeight={24}>{Icons.pageNext}</MacDockItem>
          <MacDockItem id="page-add" onClick={handleAddBlankPage} label="Add Blank Page (After Current)" shortcut="Shift+N" isDark={isDark} iconColor={isDark ? '#4ADE80' : '#16A34A'} baseWidth={24} baseHeight={24}>{Icons.pageAdd}</MacDockItem>
          <span className={dockDividerClass} style={{ backgroundColor: isDark ? '#FFFFFF' : '#0F172A' }} />
          <MacDockItem id="menu-hamburger" buttonRef={hamburgerBtnRef} onClick={handleHamburgerToggleClick} onHoverEnter={handleHamburgerButtonEnter} onHoverLeave={scheduleHamburgerClose} suppressTooltip={hamburgerOpen} active={hamburgerOpen} label="Menu" isDark={isDark} iconColor={isDark ? '#E2E8F0' : '#1E293B'}>{Icons.hamburger}</MacDockItem>
        </MacDock>
      )}

      {!focusMode && (
        <ColorWheelPopover
          open={colorWheelOpen}
          anchorRect={colorWheelAnchor}
          dockPosition={dockPosition}
          colorHex={activeWheelColorHex}
          isDark={isDark}
          onChange={handleCustomColorWheelChange}
          onClose={() => {
            wheelHistoryPushedRef.current = false;
            setColorWheelOpen(false);
          }}
        />
      )}

      {!focusMode && pageOverviewOpen && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className={`fixed z-40 rounded-2xl border p-3 backdrop-blur-2xl backdrop-saturate-150 flex flex-col gap-2.5 ${isDark ? 'bg-[#1c1c1e]/68 border-white/20 text-white' : 'bg-white/68 border-white/75 text-slate-900'}`}
          style={{
            width: '328px',
            maxHeight: '72vh',
            top: dockPosition === 'bottom' ? 'auto' : '58px',
            bottom: dockPosition === 'bottom' ? '58px' : 'auto',
            right: dockPosition === 'right' ? '72px' : '16px',
            left: dockPosition === 'left' ? '72px' : 'auto',
            boxShadow: isDark
              ? 'inset 0 1px 0 rgba(255,255,255,0.18), 0 24px 60px rgba(0,0,0,0.68)'
              : 'inset 0 1px 0 rgba(255,255,255,0.85), 0 24px 60px rgba(15,23,42,0.18)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold tracking-wide">
              Pages ({pagesState.length})
              {selectedPageIds.size > 1 ? <span className="ml-1.5 text-[10px] text-sky-400">({selectedPageIds.size} sel)</span> : null}
            </span>
            <div className="flex items-center gap-1.5">
              {selectedPageIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => handleDeletePagesByIds(selectedPageIds)}
                  title="Delete Selected Pages (Del / Backspace)"
                  className={`px-2 py-1 rounded-lg text-[10px] font-semibold cursor-pointer ${isDark ? 'bg-red-500/25 hover:bg-red-500/40 text-red-200' : 'bg-red-500/15 hover:bg-red-500/25 text-red-700'}`}
                >
                  Del ({selectedPageIds.size})
                </button>
              )}
              <button type="button" onClick={handleCreateSection} className={`px-2 py-1 rounded-lg text-[10px] font-medium cursor-pointer ${isDark ? 'bg-white/12 hover:bg-white/20 text-amber-300' : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-800'}`}>+ Section</button>
              <button type="button" onClick={handleAddBlankPage} className="px-2 py-1 rounded-lg text-[10px] font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer">+ Page</button>
              <button type="button" onClick={() => setPageOverviewOpen(false)} className={`px-1.5 py-1 rounded-lg text-[10px] cursor-pointer ${isDark ? 'hover:bg-white/12 text-white/75' : 'hover:bg-slate-900/10 text-slate-600'}`}>✕</button>
            </div>
          </div>

          <div className="overflow-y-auto pr-0.5 space-y-2.5 flex-1">
            {sections.map((sec) => {
              const secPages = pagesState.map((p, idx) => ({ p, idx })).filter(({ p }) => p.sectionId === sec.id);
              const isSecDragging = panelDrag?.active && panelDrag.kind === 'section' && panelDrag.id === sec.id;
              const isSecDropTarget = panelDrag?.active && panelDrag.target?.type === 'section' && panelDrag.target.id === sec.id;
              return (
                <div
                  key={sec.id}
                  data-drop-section-id={sec.id}
                  className={`rounded-xl border p-2 transition-all backdrop-blur-md ${isSecDragging ? 'opacity-45' : ''} ${isSecDropTarget ? 'border-amber-400 ring-2 ring-amber-400/60 bg-amber-500/12' : isDark ? 'border-white/14 bg-white/[0.06]' : 'border-slate-900/10 bg-white/45'}`}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-1.5">
                    <span
                      title="Drag to reorder section"
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        setPanelDrag({ kind: 'section', id: sec.id, label: sec.name, startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY, active: false, target: null });
                      }}
                      className="text-[12px] opacity-55 hover:opacity-100 cursor-grab active:cursor-grabbing select-none px-1 touch-none"
                    >
                      ⋮⋮
                    </span>
                    <button type="button" onClick={() => handleToggleSection(sec.id)} className="text-[11px] opacity-75 cursor-pointer px-0.5">{sec.collapsed ? '▸' : '▾'}</button>
                    <input
                      value={sec.name}
                      onFocus={() => { sectionRenameStartRef.current = { id: sec.id, name: sec.name }; }}
                      onChange={(e) => handleRenameSectionLive(sec.id, e.target.value)}
                      onBlur={(e) => handleCommitSectionRename(sec.id, e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
                      className={`flex-1 min-w-0 bg-transparent text-[11px] font-semibold outline-none border-b border-transparent focus:border-sky-400 ${isDark ? 'text-amber-300' : 'text-amber-700'}`}
                    />
                    <span className="text-[9px] opacity-50">{secPages.length}</span>
                    <button type="button" title="Remove Section (keeps pages)" onClick={() => handleDeleteSection(sec.id)} className="text-[10px] opacity-55 hover:opacity-100 px-1 cursor-pointer">✕</button>
                  </div>
                  {!sec.collapsed && (secPages.length > 0 ? <div className="grid grid-cols-2 gap-1.5">{secPages.map(({ p, idx }) => renderPageCard(p, idx))}</div> : <div className="text-[10px] opacity-45 text-center py-2 border border-dashed rounded-lg border-current/20">Drop pages here</div>)}
                </div>
              );
            })}

            <div data-drop-ungrouped="true" className={`rounded-xl p-1.5 transition-all ${panelDrag?.active && panelDrag.target?.type === 'ungrouped' ? 'ring-2 ring-sky-400/70 bg-sky-500/10' : ''}`}>
              {sections.length > 0 && <div className="text-[10px] font-semibold opacity-60 mb-1.5 px-0.5">Ungrouped Pages</div>}
              {pagesState.some((p) => !p.sectionId || !sections.some((s) => s.id === p.sectionId)) ? (
                <div className="grid grid-cols-2 gap-1.5">{pagesState.map((p, idx) => (!p.sectionId || !sections.some((s) => s.id === p.sectionId) ? renderPageCard(p, idx) : null))}</div>
              ) : sections.length > 0 ? (
                <div className="text-[10px] opacity-45 text-center py-2 border border-dashed rounded-lg border-current/20">Drop here to remove from section</div>
              ) : null}
            </div>
          </div>
          <div className="text-[9px] opacity-55 text-center">Shift+Click to multi-select • Del/Backspace to delete • Drag to reorder</div>
        </div>
      )}

      {panelDrag?.active && (
        <div
          className={`fixed z-50 pointer-events-none px-2.5 py-1 rounded-lg text-[11px] font-semibold border shadow-xl ${isDark ? 'bg-[#1c1c1e]/95 border-sky-400/70 text-white' : 'bg-white/95 border-sky-600/70 text-slate-900'}`}
          style={{ left: `${panelDrag.curX + 12}px`, top: `${panelDrag.curY + 12}px` }}
        >
          {panelDrag.kind === 'section' ? `Section: ${panelDrag.label}` : panelDrag.label}
        </div>
      )}

      {!focusMode && (
        <div
          onMouseEnter={handleHamburgerPanelEnter} onMouseLeave={scheduleHamburgerClose} onPointerDown={(e) => e.stopPropagation()}
          className={`fixed z-40 rounded-xl border p-2 backdrop-blur-md ${isDark ? 'bg-[#1c1c1e]/95 border-white/12 text-white' : 'bg-white/95 border-slate-900/12 text-slate-900'}`}
          style={{ ...getHamburgerPanelStyle(), boxShadow: isDark ? '0 16px 42px rgba(0,0,0,0.65)' : '0 16px 42px rgba(15,23,42,0.16)' }}
        >
          <div className="space-y-0.5">
            <MenuBtn icon={Icons.undo} color={isDark ? '#FBBF24' : '#D97706'} label="Undo" shortcut="Ctrl+Z" disabled={!canUndo} onClick={handleUndo} />
            <MenuBtn icon={Icons.redo} color={isDark ? '#FBBF24' : '#D97706'} label="Redo" shortcut="Ctrl+Y" disabled={!canRedo} onClick={handleRedo} />
            <MenuBtn icon={Icons.clear} color={isDark ? '#F87171' : '#DC2626'} label="Clear Page" onClick={() => { handleClearCanvas(); setHamburgerOpen(false); }} />
          </div>
          <div className={`my-1.5 h-px ${isDark ? 'bg-white/10' : 'bg-slate-900/10'}`} />
          <div className="space-y-0.5">
            <MenuBtn icon={Icons.grid} color={isDark ? '#818CF8' : '#4F46E5'} label={`Grid: ${gridMode}`} shortcut="G" onClick={() => setGridMode((p) => (p === 'dots' ? 'lines' : p === 'lines' ? 'none' : 'dots'))} />
            <MenuBtn icon={isDark ? Icons.sun : Icons.moon} color={isDark ? '#FBBF24' : '#4F46E5'} label={`Theme: ${currentThemeObj.label}`} shortcut="Shift+T" onClick={handleCycleTheme} />
            <MenuBtn icon={dockPosIcon} color={isDark ? '#38BDF8' : '#0284C7'} label={`Dock: ${dockPosition.charAt(0).toUpperCase() + dockPosition.slice(1)}`} shortcut="Shift+D" onClick={handleCycleDockPosition} />
            <MenuBtn icon={Icons.focus} color={isDark ? '#34D399' : '#059669'} label="Focus Mode" shortcut="Ctrl+F" onClick={() => { setHamburgerOpen(false); setFocusMode(true); }} />
          </div>
          <div className={`my-1.5 h-px ${isDark ? 'bg-white/10' : 'bg-slate-900/10'}`} />
          <div className="space-y-0.5">
            <MenuBtn icon={Icons.importMedia} color={isDark ? '#38BDF8' : '#0284C7'} label="Import Media" onClick={() => { setHamburgerOpen(false); mediaInputRef.current?.click(); }} />
            <MenuBtn icon={Icons.newFile} color={isDark ? '#38BDF8' : '#0284C7'} label="New File" shortcut="Ctrl+N" onClick={() => { setHamburgerOpen(false); handleRequestNewBoard(); }} />
            <MenuBtn icon={Icons.open} color={isDark ? '#FDBA74' : '#EA580C'} label="Open Board" shortcut="Ctrl+O" onClick={() => { setHamburgerOpen(false); handleOpenBoardClick(); }} />
            <MenuBtn icon={Icons.save} color={isDark ? '#4ADE80' : '#16A34A'} label="Save Board" shortcut="Ctrl+S" onClick={() => { setHamburgerOpen(false); handleSaveBoard(); }} />
            <MenuBtn icon={Icons.exportPng} color={isDark ? '#F472B6' : '#DB2777'} label="Export PNG (All Pages)" shortcut="Ctrl+E" onClick={() => { setHamburgerOpen(false); handleExportPng(); }} />
            <MenuBtn icon={Icons.exportPdf} color={isDark ? '#FB7185' : '#E11D48'} label="Export PDF (All Pages)" shortcut="Ctrl+E" onClick={() => { setHamburgerOpen(false); handleExportPdf(); }} />
          </div>
        </div>
      )}

      {pieMenu && (
        <div key={pieMenu.key} className="fixed inset-0 z-50 pointer-events-none" onContextMenu={(e) => e.preventDefault()}>
          <svg width={(pieRadius + pieItemSize) * 2} height={(pieRadius + pieItemSize) * 2} className="fixed pointer-events-none" style={{ left: `${pieMenu.x}px`, top: `${pieMenu.y}px`, transform: 'translate(-50%,-50%)', opacity: pieMenu.closing ? 0 : 1, transition: 'opacity 320ms ease' }}>
            <circle cx={pieRadius + pieItemSize} cy={pieRadius + pieItemSize} r={pieRadius} fill="none" stroke={isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)'} strokeWidth="1.5" strokeDasharray="4 4" />
            {pieMenu.activeIndex >= 0 && (() => {
              const c = pieRadius + pieItemSize, rOut = pieRadius + pieItemSize * 0.56, rIn = 18, sR = ((pieMenu.activeIndex * 45 - 90 - 22.5) * Math.PI) / 180, eR = ((pieMenu.activeIndex * 45 - 90 + 22.5) * Math.PI) / 180, col = getPieItemColor(RADIAL_PIE_ITEMS[pieMenu.activeIndex].id);
              return <path d={`M ${c + Math.cos(sR) * rIn} ${c + Math.sin(sR) * rIn} L ${c + Math.cos(sR) * rOut} ${c + Math.sin(sR) * rOut} A ${rOut} ${rOut} 0 0 1 ${c + Math.cos(eR) * rOut} ${c + Math.sin(eR) * rOut} L ${c + Math.cos(eR) * rIn} ${c + Math.sin(eR) * rIn} A ${rIn} ${rIn} 0 0 0 ${c + Math.cos(sR) * rIn} ${c + Math.sin(sR) * rIn} Z`} fill={col} fillOpacity={isDark ? 0.16 : 0.14} stroke={col} strokeOpacity="0.45" strokeWidth="1.2" />;
            })()}
          </svg>
          <div className={`fixed flex items-center justify-center rounded-full border text-[10px] font-semibold tracking-wide pointer-events-none ${isDark ? 'bg-[#1c1c1e]/92 border-white/15 text-white/90' : 'bg-white/95 border-slate-900/15 text-slate-800'}`} style={{ left: `${pieMenu.x}px`, top: `${pieMenu.y}px`, width: `${Math.max(48, Math.round(pieRadius * 0.6))}px`, height: `${Math.max(48, Math.round(pieRadius * 0.6))}px`, animation: pieMenu.closing ? 'srkPieHubOut 260ms cubic-bezier(0.4,0,0.2,1) 180ms both' : 'srkPieHubIn 180ms cubic-bezier(0.34,1.56,0.64,1) both', boxShadow: isDark ? '0 6px 20px rgba(0,0,0,0.6)' : '0 6px 20px rgba(15,23,42,0.16)' }}>
            <span className="truncate px-1 text-center">{pieMenu.activeIndex >= 0 ? RADIAL_PIE_ITEMS[pieMenu.activeIndex].label : 'Tools'}</span>
          </div>
          {RADIAL_PIE_ITEMS.map((item, idx) => {
            const rad = ((idx * 45 - 90) * Math.PI) / 180, isHi = pieMenu.activeIndex === idx, col = getPieItemColor(item.id);
            return (
              <button key={item.id} type="button" onPointerDown={(e) => { if (pieMenu.closing) return; e.stopPropagation(); selectToolFromPie(item.id); }} aria-label={item.label} className={`fixed flex items-center justify-center rounded-full border outline-none transition-colors ${pieMenu.closing ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer'} ${isDark ? 'bg-[#1c1c1e]/95 border-white/15' : 'bg-white/95 border-slate-900/15'}`} style={{ left: `${pieMenu.x}px`, top: `${pieMenu.y}px`, width: `${pieItemSize}px`, height: `${pieItemSize}px`, color: col, '--pie-tx': `${(Math.cos(rad) * pieRadius).toFixed(1)}px`, '--pie-ty': `${(Math.sin(rad) * pieRadius).toFixed(1)}px`, animation: pieMenu.closing ? `srkPieFadeOut 200ms cubic-bezier(0.4,0,0.2,1) ${idx * 45}ms both` : `srkPiePopOut 240ms cubic-bezier(0.34,1.56,0.64,1) ${idx * 65}ms both`, borderColor: isHi || tool === item.id ? col : undefined, boxShadow: isHi ? `0 0 0 2px ${col}, 0 6px 22px ${col}66` : isDark ? '0 4px 14px rgba(0,0,0,0.55)' : '0 4px 14px rgba(15,23,42,0.16)' }}>
                <span className="w-[54%] h-[54%] flex items-center justify-center pointer-events-none transition-transform" style={{ transform: isHi ? 'scale(1.18)' : 'scale(1)' }}>{Icons[item.iconKey]}</span>
              </button>
            );
          })}
        </div>
      )}

      {toast && <div className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-40 px-3 py-1 rounded-full text-xs font-medium tracking-wide pointer-events-none ${isDark ? 'bg-neutral-900/90 text-white' : 'bg-white/95 text-slate-900'}`} style={{ boxShadow: isDark ? '0 4px 16px rgba(0,0,0,0.45)' : '0 4px 16px rgba(15,23,42,0.14)' }}>{toast}</div>}

      {pendingImport && (
        <div onClick={() => setPendingImport(null)} className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.56)' : 'rgba(15,23,42,0.3)', backdropFilter: 'blur(3px)' }}>
          <div onClick={(e) => e.stopPropagation()} className={`w-full max-w-xs rounded-xl p-5 border ${isDark ? 'bg-[#1c1c1e] border-white/12 text-white' : 'bg-white border-slate-900/12 text-slate-900'}`} style={{ boxShadow: isDark ? '0 20px 60px rgba(0,0,0,0.72)' : '0 20px 60px rgba(15,23,42,0.18)' }}>
            <h2 className="text-sm font-semibold tracking-wide mb-1.5">Import Placement</h2>
            <p className={`text-xs mb-4 ${isDark ? 'text-white/65' : 'text-slate-600'}`}>
              Choose how to import {pendingImport.pdfs.length > 0 ? `${pendingImport.pdfs.length} PDF(s)` : ''}{pendingImport.pdfs.length > 0 && pendingImport.images.length > 0 ? ' and ' : ''}{pendingImport.images.length > 0 ? `${pendingImport.images.length} image(s)` : ''}:
            </p>
            <div className="flex flex-col gap-2">
              <button type="button" onClick={() => executePendingImport('current')} className="w-full px-3.5 py-2 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer">
                Import All on Current Page
              </button>
              <button type="button" onClick={() => executePendingImport('separate')} className="w-full px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-white cursor-pointer">
                Import Each on Separate Pages
              </button>
              <button type="button" onClick={() => setPendingImport(null)} className={`w-full px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${isDark ? 'bg-white/10 hover:bg-white/15 text-white/80' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {showClosePrompt && (
        <div onClick={() => setShowClosePrompt(false)} className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.56)' : 'rgba(15,23,42,0.3)', backdropFilter: 'blur(3px)' }}>
          <div onClick={(e) => e.stopPropagation()} className={`w-full max-w-sm rounded-xl p-5 border ${isDark ? 'bg-[#1c1c1e] border-white/12 text-white' : 'bg-white border-slate-900/12 text-slate-900'}`} style={{ boxShadow: isDark ? '0 20px 60px rgba(0,0,0,0.72)' : '0 20px 60px rgba(15,23,42,0.18)' }}>
            <h2 className="text-sm font-semibold tracking-wide mb-1.5">Unsaved Changes</h2>
            <p className={`text-xs mb-5 ${isDark ? 'text-white/65' : 'text-slate-600'}`}>Your board has unsaved work. Do you want to save before closing?</p>
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setShowClosePrompt(false)} className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${isDark ? 'bg-white/10 hover:bg-white/15 text-white/85' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>Cancel</button>
              <button type="button" onClick={performTauriWindowClose} className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${isDark ? 'bg-red-500/20 hover:bg-red-500/30 text-red-300' : 'bg-red-50 hover:bg-red-100 text-red-700'}`}>Close Without Saving</button>
              <button type="button" onClick={async () => { if (await handleSaveBoard()) await performTauriWindowClose(); }} className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer">Save &amp; Exit</button>
            </div>
          </div>
        </div>
      )}

      {showExportPrompt && (
        <div onClick={() => setShowExportPrompt(false)} className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.56)' : 'rgba(15,23,42,0.3)', backdropFilter: 'blur(3px)' }}>
          <div onClick={(e) => e.stopPropagation()} className={`w-full max-w-xs rounded-xl p-5 border ${isDark ? 'bg-[#1c1c1e] border-white/12 text-white' : 'bg-white border-slate-900/12 text-slate-900'}`} style={{ boxShadow: isDark ? '0 20px 60px rgba(0,0,0,0.72)' : '0 20px 60px rgba(15,23,42,0.18)' }}>
            <h2 className="text-sm font-semibold tracking-wide mb-1.5">Export Notebook</h2>
            <p className={`text-xs mb-4 ${isDark ? 'text-white/65' : 'text-slate-600'}`}>Export all {pagesState.length} page(s) in section order with headers and page numbers.</p>
            <div className="flex flex-col gap-2">
              <button type="button" onClick={() => { setShowExportPrompt(false); handleExportPng(); }} className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-pink-500 hover:bg-pink-400 text-white cursor-pointer">
                <span className="w-4 h-4">{Icons.exportPng}</span><span>Export as PNG (All Pages Stacked)</span>
              </button>
              <button type="button" onClick={() => { setShowExportPrompt(false); handleExportPdf(); }} className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-rose-500 hover:bg-rose-400 text-white cursor-pointer">
                <span className="w-4 h-4">{Icons.exportPdf}</span><span>Export as PDF (All Pages)</span>
              </button>
              <button type="button" onClick={() => setShowExportPrompt(false)} className={`w-full px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${isDark ? 'bg-white/10 hover:bg-white/15 text-white/80' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {showNewBoardPrompt && (
        <div onClick={() => setShowNewBoardPrompt(false)} className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.56)' : 'rgba(15,23,42,0.3)', backdropFilter: 'blur(3px)' }}>
          <div onClick={(e) => e.stopPropagation()} className={`w-full max-w-sm rounded-xl p-5 border ${isDark ? 'bg-[#1c1c1e] border-white/12 text-white' : 'bg-white border-slate-900/12 text-slate-900'}`} style={{ boxShadow: isDark ? '0 20px 60px rgba(0,0,0,0.72)' : '0 20px 60px rgba(15,23,42,0.18)' }}>
            <h2 className="text-sm font-semibold tracking-wide mb-1.5">Save changes before creating a new board?</h2>
            <p className={`text-xs mb-5 ${isDark ? 'text-white/65' : 'text-slate-600'}`}>Your current notebook has content. Choose whether to save it to a file before returning to the start screen.</p>
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setShowNewBoardPrompt(false)} className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${isDark ? 'bg-white/10 hover:bg-white/15 text-white/85' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}>Cancel</button>
              <button type="button" onClick={handleResetToStartScreen} className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${isDark ? 'bg-red-500/20 hover:bg-red-500/30 text-red-300' : 'bg-red-50 hover:bg-red-100 text-red-700'}`}>Don&apos;t Save</button>
              <button type="button" onClick={async () => { if (await handleSaveBoard()) handleResetToStartScreen(); }} className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer">Save</button>
            </div>
          </div>
        </div>
      )}

      {showStartModal && (
        <div onClick={handleCreateNewBoard} className="fixed inset-0 z-50 flex items-center justify-center p-2" style={{ backgroundColor: isDark ? 'rgba(0,0,0,0.45)' : 'rgba(15,23,42,0.22)', backdropFilter: 'blur(3px)' }}>
          <div onClick={(e) => e.stopPropagation()} className={`rounded-2xl p-3 flex flex-col gap-2.5 border backdrop-blur-xl ${isDark ? 'bg-[#1c1c1e]/92 border-white/15 text-white' : 'bg-white/92 border-slate-900/12 text-slate-900'}`} style={{ width: 'min(92vw, 540px)', height: 'min(72vh, 460px)', boxShadow: isDark ? '0 20px 60px rgba(0,0,0,0.72)' : '0 20px 60px rgba(15,23,42,0.18)' }}>
            {/* Search Bar + Quick Actions */}
            <div className="flex items-center gap-2">
              <div className={`flex-1 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border ${isDark ? 'bg-black/30 border-white/12 text-white' : 'bg-slate-100/80 border-slate-900/10 text-slate-900'}`}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="w-3.5 h-3.5 opacity-55 shrink-0"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" /></svg>
                <input
                  type="text"
                  value={startSearch}
                  onChange={(e) => setStartSearch(e.target.value)}
                  placeholder="Search files..."
                  className="flex-1 min-w-0 bg-transparent text-xs outline-none placeholder:opacity-50"
                />
                {startSearch && (
                  <button type="button" onClick={() => setStartSearch('')} className="text-[10px] opacity-60 hover:opacity-100 cursor-pointer px-1">✕</button>
                )}
              </div>
              <button type="button" onClick={handleCreateNewBoard} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed text-xs font-semibold cursor-pointer transition-colors ${isDark ? 'border-sky-400/50 bg-sky-500/15 hover:bg-sky-500/25 text-sky-300' : 'border-sky-600/45 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700'}`}>
                <span>+ New</span>
              </button>
              <button type="button" onClick={handleOpenBoardClick} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed text-xs font-semibold cursor-pointer transition-colors ${isDark ? 'border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 text-amber-300' : 'border-amber-600/45 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700'}`}>
                <span>Open</span>
              </button>
            </div>

            {/* Scrollable List of All Matching Files */}
            <div className="flex-1 overflow-y-auto pr-0.5">
              {filteredRecentFiles.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {filteredRecentFiles.map((entry) => (
                    <div key={entry.id} className={`group relative flex flex-col overflow-hidden rounded-lg border transition-all text-left h-24 ${isDark ? 'border-white/12 hover:border-sky-400/70 bg-black/30' : 'border-slate-900/12 hover:border-sky-600/70 bg-slate-100/70'}`}>
                      <button type="button" onClick={() => handleOpenRecentBoard(entry)} title={entry.filePath || entry.name} className="flex-1 flex flex-col w-full h-full cursor-pointer text-left">
                        <div className="flex-1 w-full overflow-hidden"><RecentBoardPreview entry={entry} isDark={isDark} /></div>
                        <div className={`w-full px-2 py-1 text-[10px] font-medium truncate ${isDark ? 'bg-neutral-900/85 text-white/90' : 'bg-white/90 text-slate-800'}`}>{entry.name || 'Untitled'}</div>
                      </button>
                      <button
                        type="button"
                        title="Remove from list"
                        onClick={(e) => { e.stopPropagation(); removeRecentFile(entry.id); }}
                        className={`opacity-0 group-hover:opacity-100 absolute top-1 right-1 w-4 h-4 rounded-full flex items-center justify-center text-[9px] transition-opacity cursor-pointer ${isDark ? 'bg-black/65 text-white/80 hover:bg-red-500/80' : 'bg-white/85 text-slate-700 hover:bg-red-500 hover:text-white'}`}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center text-xs opacity-55 gap-1">
                  <span>{recentFiles.length === 0 ? 'No saved boards yet' : 'No matching files'}</span>
                  <span className="text-[10px] opacity-75">Click + New or Open to get started</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <WhiteboardCanvas />
    </AppErrorBoundary>
  );
}
