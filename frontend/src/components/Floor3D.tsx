import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TState } from "../tracking/tracker";
import { Pt, clampToFloor, tileAt } from "../tracking/grid";

// Scene units are millimetres. Room X -> scene x, room Y -> scene -z (so +Y points "up" on a top view).
// Layers, bottom to top: plinth -> shadowed base slab -> marble tiles (the current one rises and glows) -> grid glow lines -> trail ribbon -> camera-direction cone -> phone with beam and pulse ring.
const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || "#888";
const FOV_DEG = 68; // typical phone main camera, horizontal; only used to draw the direction cone, not for any calculation

function textPlane(lines: string[], w: number, h: number, color: string): THREE.Mesh {
  const c = document.createElement("canvas"); c.width = 256; c.height = Math.round(256 * h / w);
  const g = c.getContext("2d")!; g.fillStyle = color; g.textAlign = "center"; g.textBaseline = "middle";
  lines.forEach((t, i) => { g.font = `${i ? 30 : 56}px system-ui,sans-serif`; g.fillText(t, 128, c.height * (lines.length === 1 ? 0.5 : i ? 0.72 : 0.36)); });
  const tex = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; return m;
}
/** Procedural beige marble: soft gradient, fine noise and a few veins. Purely decorative. */
function marbleTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d")!;
  const gr = g.createLinearGradient(0, 0, 512, 512); gr.addColorStop(0, "#e9dfc9"); gr.addColorStop(0.5, "#f1e9d6"); gr.addColorStop(1, "#dfd3b8"); g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
  let s = 11; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${120 + rnd() * 60},${100 + rnd() * 50},${70 + rnd() * 40},${0.03 + rnd() * 0.05})`; g.fillRect(rnd() * 512, rnd() * 512, 2 + rnd() * 5, 2 + rnd() * 5); }
  for (let v = 0; v < 7; v++) { g.strokeStyle = `rgba(150,128,98,${0.12 + rnd() * 0.18})`; g.lineWidth = 0.7 + rnd() * 1.6; g.beginPath(); let x = rnd() * 512, y = 0; g.moveTo(x, y); while (y < 512) { x += (rnd() - 0.5) * 60; y += 20 + rnd() * 30; g.lineTo(x, y); } g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export default function Floor3D({ t, onPick }: { t: TState; onPick: (p: Pt) => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const stRef = useRef(t); stRef.current = t;
  const pickRef = useRef(onPick); pickRef.current = onPick;
  const view = useRef<(v: "top" | "iso") => void>(() => {});
  const spin = useRef<(on: boolean) => void>(() => {});
  const [err, setErr] = useState(""), [rot, setRot] = useState(false), [cur, setCur] = useState<"top" | "iso">("iso");

  useEffect(() => {
    const el = mount.current!, cfg = stRef.current.cfg, cols = stRef.current.cols, rows = stRef.current.rows;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setErr("3D view is unavailable: this browser could not start WebGL."); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setClearColor(0x000000, 0);
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(); // transparent: the CSS gradient behind the canvas is the backdrop
    const cam = new THREE.PerspectiveCamera(40, 1, 10, 12000);
    scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x1a2230, 1.0));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(900, 1700, 500); sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -1100, right: 1100, top: 1100, bottom: -1100, near: 100, far: 4000 }); sun.shadow.bias = -0.0005;
    scene.add(sun, sun.target);
    const cx = cfg.roomL / 2, cz = -cfg.roomB / 2; sun.target.position.set(cx, 0, cz);
    const ink = css("--ink");

    // layer 0 and 1: plinth and slab
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(cfg.roomL + 260, 10, cfg.roomB + 260), new THREE.MeshStandardMaterial({ color: 0x0f1620, roughness: 0.9 }));
    plinth.position.set(cx, -30, cz); plinth.receiveShadow = true; scene.add(plinth);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(cfg.roomL + 40, 14, cfg.roomB + 40), new THREE.MeshStandardMaterial({ color: 0x1b2533, roughness: 0.6, metalness: 0.3 }));
    slab.position.set(cx, -9, cz); slab.receiveShadow = true; scene.add(slab);
    const rim = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(cfg.roomL + 260, 10, cfg.roomB + 260)), new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 }));
    rim.position.copy(plinth.position); scene.add(rim);

    // layer 2: marble tiles
    const GAP = 10, TH = 16, baseTex = marbleTexture(), tiles: THREE.Mesh[] = [], tilesY: number[] = [];
    const glow: THREE.LineSegments[] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const tex = baseTex.clone(); tex.needsUpdate = true; tex.center.set(0.5, 0.5); tex.rotation = ((r * cols + c) % 4) * (Math.PI / 2);
      const geo = new THREE.BoxGeometry(cfg.tileL - GAP, TH, cfg.tileB - GAP);
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, metalness: 0.05, emissive: 0x000000 }));
      const x = c * cfg.tileL + cfg.tileL / 2, y = r * cfg.tileB + cfg.tileB / 2;
      m.position.set(x, TH / 2, -y); m.castShadow = true; m.receiveShadow = true; scene.add(m); tiles.push(m); tilesY.push(TH / 2);
      const lab = textPlane([`R${r + 1}C${c + 1}`, `Zone ${r * cols + c + 1}`], 360, 180, "#3a3226"); lab.position.set(0, TH / 2 + 1, 0); m.add(lab); // child: rises with the tile
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0 })); m.add(edge); glow.push(edge);
    }
    // layer 3: thin grid lines (the grout) glowing slightly above the tiles
    const gridMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 }), pts: number[] = [];
    for (let i = 0; i <= cols; i++) pts.push(i * cfg.tileL, TH + 0.8, 0, i * cfg.tileL, TH + 0.8, -cfg.roomB);
    for (let j = 0; j <= rows; j++) pts.push(0, TH + 0.8, -j * cfg.tileB, cfg.roomL, TH + 0.8, -j * cfg.tileB);
    const gridGeo = new THREE.BufferGeometry(); gridGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); scene.add(new THREE.LineSegments(gridGeo, gridMat));

    // axis tick labels, in mm
    for (let i = 0; i <= cols; i++) { const l = textPlane([String(i * cfg.tileL)], 120, 60, ink); l.position.set(i * cfg.tileL, 1, 55); scene.add(l); }
    for (let i = 0; i <= rows; i++) { const l = textPlane([String(i * cfg.tileB)], 120, 60, ink); l.position.set(-75, 1, -i * cfg.tileB); scene.add(l); }
    const ax = textPlane(["X (mm)"], 200, 60, ink); ax.position.set(cx, 1, 120); scene.add(ax);
    const ay = textPlane(["Y (mm)"], 200, 60, ink); ay.position.set(-135, 1, cz); ay.rotation.z = Math.PI / 2; scene.add(ay);

    // reference marker: two rings, the outer one pulses
    const startG = new THREE.Group();
    const r1 = new THREE.Mesh(new THREE.RingGeometry(16, 24, 40), new THREE.MeshBasicMaterial({ color: 0xfbbf24, side: THREE.DoubleSide })), r2 = new THREE.Mesh(new THREE.RingGeometry(30, 33, 40), new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }));
    r1.rotation.x = r2.rotation.x = -Math.PI / 2; startG.add(r1, r2); scene.add(startG);
    // uncertainty disc
    const unc = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.14, depthWrite: false }));
    unc.rotation.x = -Math.PI / 2; unc.visible = false; scene.add(unc);
    // layer 4: trail ribbon (older = dim blue, newer = hot orange) plus dots
    const trailMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 });
    const trailMesh = new THREE.Mesh(new THREE.BufferGeometry(), trailMat); trailMesh.visible = false; scene.add(trailMesh);
    // layer 5: phone with camera-direction cone, beam, pulse ring and soft glow
    const phone = new THREE.Group(), hover = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(75, 8, 150), new THREE.MeshStandardMaterial({ color: 0x151a22, roughness: 0.3, metalness: 0.6 })); body.castShadow = true;
    const screen = new THREE.Mesh(new THREE.BoxGeometry(67, 1, 136), new THREE.MeshStandardMaterial({ color: 0x7dd3fc, emissive: 0x0ea5e9, emissiveIntensity: 0.9 })); screen.position.y = 4.2;
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 2, 20), new THREE.MeshBasicMaterial({ color: 0xfde047 })); lens.position.set(0, 5.2, -64);
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 6, -80), 190, 0xfb923c, 60, 44);
    hover.add(body, screen, lens, arrow);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 260, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); beam.position.y = 130;
    const fov = (FOV_DEG * Math.PI) / 180, cone = new THREE.Mesh(new THREE.CircleGeometry(560, 32, Math.PI / 2 - fov / 2, fov), new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    cone.rotation.x = -Math.PI / 2; cone.position.y = -TH - 4 + TH + 3; // flat on the tiles, local to the phone
    const pulse = new THREE.Mesh(new THREE.RingGeometry(46, 50, 48), new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    pulse.rotation.x = -Math.PI / 2; pulse.position.y = cone.position.y + 0.5;
    phone.add(hover, beam, cone, pulse); phone.position.set(cx, TH + 4, cz); phone.visible = false; scene.add(phone);

    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = true; controls.screenSpacePanning = true; controls.maxPolarAngle = Math.PI / 2.05; controls.minDistance = 300; controls.maxDistance = 4500; controls.autoRotateSpeed = 1.2;
    const goal = (v: "top" | "iso") => (v === "top" ? new THREE.Vector3(cx, 2300, cz + 40) : new THREE.Vector3(cx - 900, 1250, cz + 1350));
    let tween: { from: THREE.Vector3; to: THREE.Vector3; t0: number; dur: number } | null = null;
    const setView = (v: "top" | "iso", instant = false) => {
      controls.target.set(cx, 0, cz); setCur(v);
      if (instant) { cam.position.copy(goal(v)); cam.lookAt(controls.target); controls.update(); return; }
      tween = { from: cam.position.clone(), to: goal(v), t0: performance.now(), dur: 900 }; controls.enabled = false;
    };
    view.current = (v) => setView(v); spin.current = (on) => { controls.autoRotate = on; };
    cam.position.copy(goal("iso").multiplyScalar(1.9).setY(2400)); cam.lookAt(cx, 0, cz); // intro: fly in from far away
    setView("iso");

    const resize = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h); cam.aspect = w / Math.max(h, 1); cam.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();

    // tap on the floor (not a drag) selects the start point
    let down: { x: number; y: number; t: number } | null = null;
    const dom = renderer.domElement, ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -TH);
    const pd = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
    const pu = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || performance.now() - down.t > 500) return;
      const b = dom.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), cam);
      const hit = new THREE.Vector3();
      if (ray.ray.intersectPlane(plane, hit) && hit.x >= 0 && hit.x <= cfg.roomL && -hit.z >= 0 && -hit.z <= cfg.roomB) pickRef.current({ x: hit.x, y: -hit.z });
    };
    dom.addEventListener("pointerdown", pd); dom.addEventListener("pointerup", pu);

    const buildTrail = (trail: Pt[]) => {
      const P: THREE.Vector3[] = []; for (const p of trail) { const v = new THREE.Vector3(p.x, TH + 6, -p.y); if (!P.length || P[P.length - 1].distanceTo(v) > 3) P.push(v); }
      trailMesh.geometry.dispose();
      if (P.length < 2) { trailMesh.visible = false; return; }
      try {
        const curve = new THREE.CatmullRomCurve3(P.length > 300 ? P.filter((_, i) => i % Math.ceil(P.length / 300) === 0 || i === P.length - 1) : P), seg = Math.min(600, curve.points.length * 3);
        const geo = new THREE.TubeGeometry(curve, seg, 4.5, 6, false), n = geo.attributes.position.count, col = new Float32Array(n * 3), per = (n / (seg + 1)) | 0;
        const a = new THREE.Color(0x1e3a8a), b = new THREE.Color(0xfb923c), c = new THREE.Color();
        for (let i = 0; i < n; i++) { const f = Math.min(1, Math.floor(i / Math.max(per, 1)) / seg); c.copy(a).lerp(b, f * f); col.set([c.r, c.g, c.b], i * 3); }
        geo.setAttribute("color", new THREE.BufferAttribute(col, 3)); trailMesh.geometry = geo; trailMesh.visible = true;
      } catch { trailMesh.visible = false; }
    };

    let lastTrail: unknown = null, lastIdx = -2, raf = 0, lastRot = 0, lastN = -1;
    const hiTint = new THREE.Color(0xa7f3e6), white = new THREE.Color(0xffffff), t0 = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now(), T = (now - t0) / 1000, s = stRef.current;
      if (tween) { const k = Math.min(1, (now - tween.t0) / tween.dur); cam.position.lerpVectors(tween.from, tween.to, ease(k)); cam.lookAt(controls.target); if (k >= 1) { tween = null; controls.enabled = true; } }
      startG.position.set(s.start.x, TH + 3, -s.start.y); const ps = 1 + 0.35 * ((T % 1.6) / 1.6); r2.scale.set(ps, ps, 1); (r2.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - (T % 1.6) / 1.6);
      const sp = s.pos ? clampToFloor(cfg, s.pos) : null; // the phone, its tile and its uncertainty disc are always drawn ON the floor model, whatever the estimate says
      if (sp) {
        phone.visible = true;
        phone.position.x += (sp.x - phone.position.x) * 0.22; phone.position.z += (-sp.y - phone.position.z) * 0.22; phone.position.y = TH + 4;
        const want = -((s.heading ?? 0) * Math.PI) / 180; let d = want - lastRot; d = Math.atan2(Math.sin(d), Math.cos(d)); lastRot += d * 0.25; phone.rotation.y = lastRot;
        hover.position.y = 10 + Math.sin(T * 2.2) * 3;                     // gentle hover
        const pk = (T % 1.4) / 1.4; pulse.scale.set(1 + pk * 2.2, 1 + pk * 2.2, 1); (pulse.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - pk);
        cone.visible = s.heading !== null; (cone.material as THREE.MeshBasicMaterial).opacity = 0.13 + 0.05 * Math.sin(T * 3);
      } else phone.visible = false;
      const hit = sp ? tileAt(s.cfg, sp.x, sp.y) : null, idx = hit ? hit.row * cols + hit.col : -1;
      if (idx !== lastIdx) lastIdx = idx;
      tiles.forEach((m, i) => {      // the current tile rises, tints teal and pulses; others settle back
        const on = i === idx, mat = m.material as THREE.MeshStandardMaterial, want = TH / 2 + (on ? 14 : 0);
        tilesY[i] += (want - tilesY[i]) * 0.14; m.position.y = tilesY[i];
        mat.color.lerp(on ? hiTint : white, 0.15); mat.emissive.setRGB(0, on ? 0.12 + 0.05 * Math.sin(T * 4) : 0, on ? 0.1 : 0);
        (glow[i].material as THREE.LineBasicMaterial).opacity += ((on ? 0.6 + 0.4 * Math.sin(T * 4) : 0) - (glow[i].material as THREE.LineBasicMaterial).opacity) * 0.2;
      });
      if (s.trail !== lastTrail && (s.trail.length !== lastN || s.trail[s.trail.length - 1] !== undefined)) { lastTrail = s.trail; lastN = s.trail.length; buildTrail(s.trail.map((p) => clampToFloor(cfg, p))); }
      if (s.sigma !== null && sp && s.status !== "not-calibrated") { unc.visible = true; unc.scale.set(s.sigma, s.sigma, 1); unc.position.set(sp.x, TH + 3, -sp.y); } else unc.visible = false;
      controls.update(); renderer.render(scene, cam);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
      dom.removeEventListener("pointerdown", pd); dom.removeEventListener("pointerup", pu);
      renderer.dispose(); if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div>
      <div className="three" ref={mount} />
      {err && <p className="note bad">{err}</p>}
      <div className="row">
        <button className={cur === "top" ? "" : "alt"} onClick={() => view.current("top")}>Top view</button>
        <button className={cur === "iso" ? "" : "alt"} onClick={() => view.current("iso")}>Isometric 3D view</button>
        <button className={rot ? "" : "alt"} onClick={() => { spin.current(!rot); setRot(!rot); }}>{rot ? "Auto-rotate: on" : "Auto-rotate"}</button>
      </div>
      <p className="note">Drag to rotate, pinch or scroll to zoom, two-finger drag (or right-drag) to pan. Tap the floor to choose the start point before calibrating. The cyan cone shows the camera direction (about {FOV_DEG}° wide, drawn from the heading only).</p>
    </div>
  );
}
