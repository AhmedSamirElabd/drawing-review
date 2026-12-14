import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { Annotation, Vec3 } from '../domain/types.ts';

interface Props {
  /** STL file contents. */
  model: ArrayBuffer | null;
  annotations: Annotation[];
  selectedId: string | null;
  pinningId: string | null;
  onPin(id: string, at: Vec3): void;
  onSelect(id: string): void;
}

interface Scene {
  renderer: THREE.WebGLRenderer;
  labels: CSS2DRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  mesh: THREE.Mesh | null;
  pins: THREE.Group;
  requestRender(): void;
}

/**
 * 3D view of the part with PMI pins: each reviewed callout can be tied to the
 * feature it controls on the model. Renders on demand instead of every frame,
 * so an idle viewer costs nothing.
 */
export function ModelViewer(p: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Scene setup and teardown.
  useEffect(() => {
    const host = hostRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0xf4f5f7);
    host.appendChild(renderer.domElement);

    const labels = new CSS2DRenderer();
    labels.domElement.className = 'labels-layer';
    host.appendChild(labels.domElement);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(1, 2, 3);
    scene.add(sun);
    const pins = new THREE.Group();
    scene.add(pins);

    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
    camera.position.set(150, 120, 150);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    let frame = 0;
    const draw = () => {
      frame = 0;
      // Damping needs a few more frames after the user lets go.
      if (controls.update()) requestRender();
      renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    const requestRender = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    controls.addEventListener('change', requestRender);

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      renderer.setSize(w, h);
      labels.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      requestRender();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    sceneRef.current = { renderer, labels, scene, camera, controls, mesh: null, pins, requestRender };

    return () => {
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
      controls.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
        }
      });
      renderer.dispose();
      host.replaceChildren();
      sceneRef.current = null;
    };
  }, []);

  // Load or replace the model.
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    if (s.mesh) {
      s.scene.remove(s.mesh);
      s.mesh.geometry.dispose();
      (s.mesh.material as THREE.Material).dispose();
      s.mesh = null;
    }
    if (!p.model) {
      s.requestRender();
      return;
    }
    try {
      const geometry = new STLLoader().parse(p.model);
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({ color: 0x9aa4b1, metalness: 0.55, roughness: 0.4 }),
      );
      s.scene.add(mesh);
      s.mesh = mesh;
      frame(s, geometry.boundingSphere!);
      setError(null);
    } catch (err) {
      setError(`Could not read the model: ${err instanceof Error ? err.message : String(err)}`);
    }
    s.requestRender();
  }, [p.model]);

  // Rebuild pins whenever annotations or selection change. Pins are few
  // (one per callout), so a rebuild is cheaper than diffing.
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    for (const child of [...s.pins.children]) {
      s.pins.remove(child);
      child.traverse((o) => {
        if (o instanceof CSS2DObject) o.element.remove();
        if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      });
    }
    const radius = (s.mesh?.geometry.boundingSphere?.radius ?? 50) * 0.02;
    for (const a of p.annotations) {
      if (!a.pin || a.status === 'rejected') continue;
      const selected = a.id === p.selectedId;
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(radius * (selected ? 1.6 : 1), 16, 12),
        new THREE.MeshBasicMaterial({ color: selected ? 0xe50914 : 0x1f6feb, depthTest: false }),
      );
      dot.renderOrder = 10;
      dot.position.set(...a.pin);
      const el = document.createElement('button');
      el.className = `pin-label${selected ? ' selected' : ''}`;
      el.textContent = a.feature.text;
      el.onclick = () => p.onSelect(a.id);
      const label = new CSS2DObject(el);
      label.position.set(0, radius * 3, 0);
      dot.add(label);
      s.pins.add(dot);
    }
    s.requestRender();
  }, [p.annotations, p.selectedId, p.onSelect]);

  // Click to pin.
  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !p.pinningId) return;
    const canvas = s.renderer.domElement;
    canvas.style.cursor = 'crosshair';
    const raycaster = new THREE.Raycaster();
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const onUp = (e: PointerEvent) => {
      // Ignore drags: those are orbiting, not pinning.
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 || !s.mesh) return;
      const box = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1);
      raycaster.setFromCamera(ndc, s.camera);
      const hit = raycaster.intersectObject(s.mesh, false)[0];
      if (hit) p.onPin(p.pinningId!, [hit.point.x, hit.point.y, hit.point.z]);
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    return () => {
      canvas.style.cursor = '';
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
    };
  }, [p.pinningId, p.onPin]);

  return (
    <div className="model-viewer">
      <div className="model-host" ref={hostRef} />
      {!p.model && <div className="model-empty">Open an STL file to review the part in 3D.</div>}
      {p.pinningId && <div className="model-banner">Click the model where this callout applies. Drag to orbit.</div>}
      {error && <div className="model-error">{error}</div>}
    </div>
  );
}

function frame(s: Scene, sphere: THREE.Sphere) {
  const dist = sphere.radius / Math.sin(THREE.MathUtils.degToRad(s.camera.fov / 2)) * 1.15;
  const dir = new THREE.Vector3(1, 0.8, 1).normalize();
  s.camera.position.copy(sphere.center).addScaledVector(dir, dist);
  s.camera.near = dist / 100;
  s.camera.far = dist * 100;
  s.camera.updateProjectionMatrix();
  s.controls.target.copy(sphere.center);
  s.controls.update();
}
