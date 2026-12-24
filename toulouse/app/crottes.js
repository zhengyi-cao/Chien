/* Crottes et pipi lâchés par l'aigle : chute, éclaboussure au sol, passants touchés.
 * Utilise l'état du jeu défini dans game.js (chargé après). */
"use strict";
const DROP_GRAVITY = 14;       // m/s²
const DROP_LIFE = 45;          // secondes au sol
const drops = { poop: [], pee: [], stain: [] };
let peeStream = null, peeSound = null, poopTimer = 0, peeTimer = 0, poopCount = 0, poopHits = 0;

async function setupDrops() {
  const make = async (kind, count, file, color) => {
    for (let i = 0; i < count; i++) {
      try {
        const opts = { url: `models/${file}.glb`, shadows: Cesium.ShadowMode.DISABLED, show: false };
        if (color) { opts.color = color; opts.colorBlendMode = Cesium.ColorBlendMode.REPLACE; }
        const model = scene.primitives.add(await Cesium.Model.fromGltfAsync(opts));
        drops[kind].push({ model, kind, state: "free", age: 0 });
      } catch (e) { console.warn("Modèle non chargé", file, e); }
    }
  };
  const dot = document.createElement("canvas"); dot.width = dot.height = 32;
  const g = dot.getContext("2d"), grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, "rgba(255,240,120,1)"); grad.addColorStop(0.6, "rgba(245,205,40,0.8)"); grad.addColorStop(1, "rgba(230,180,0,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  peeStream = scene.primitives.add(new Cesium.ParticleSystem({
    image: dot, startColor: Cesium.Color.WHITE, endColor: Cesium.Color.WHITE.withAlpha(0.7),
    startScale: 0.45, endScale: 0.8, particleLife: 3.5, speed: 3,
    // Cesium arrondit cette taille à l'entier inférieur : la taille fine se règle avec startScale / endScale
    imageSize: new Cesium.Cartesian2(2, 2), sizeInMeters: true,
    emissionRate: 0, lifetime: 16, loop: true, emitter: new Cesium.ConeEmitter(Cesium.Math.toRadians(4)),
    updateCallback: (p, dt) => {
      const down = Cesium.Cartesian3.normalize(p.position, new Cesium.Cartesian3());
      let fall = dt;
      if (p.age === 0) { // élan de l'aigle, et léger décalage pour un jet continu plutôt que des paquets
        Cesium.Cartesian3.add(p.velocity, eagleVelocity(), p.velocity);
        const ahead = Math.random() * dt;
        fall += ahead;
        Cesium.Cartesian3.add(p.position, Cesium.Cartesian3.multiplyByScalar(p.velocity, ahead, new Cesium.Cartesian3()), p.position);
      }
      Cesium.Cartesian3.multiplyByScalar(down, -DROP_GRAVITY * fall, down);
      Cesium.Cartesian3.add(p.velocity, down, p.velocity);
    },
  }));
  await Promise.all([make("poop", 24, "crotte"), make("stain", 24, "flaque", Cesium.Color.fromCssColorString("#3d2210")),
    make("pee", 30, "flaque", Cesium.Color.fromCssColorString("#e8c21a"))]);
}

// Vitesse de l'aigle dans le repère terrestre : ce qu'il lâche continue sur son élan.
function eagleVelocity() {
  const enu = Cesium.Transforms.eastNorthUpToFixedFrame(cartesianAt(dog.lon, dog.lat, dog.drawH));
  return Cesium.Matrix4.multiplyByPointAsVector(enu,
    new Cesium.Cartesian3(Math.sin(dog.heading) * dog.speed, Math.cos(dog.heading) * dog.speed, Math.min(0, dog.vz)), new Cesium.Cartesian3());
}

function tailPoint() { // sous la queue de l'aigle
  const w = aigle ? aigle.spread : 1;
  const back = -DOG_SCALE * 0.30, up = DOG_SCALE * Cesium.Math.lerp(0.30, 0.40, w);
  const [lon, lat] = offsetLL(dog.lon, dog.lat, Math.sin(dog.heading) * back, Math.cos(dog.heading) * back);
  return { lon, lat, h: dog.drawH + up };
}

function takeDrop(kind) { // un modèle libre, sinon le plus ancien
  let best = null;
  for (const d of drops[kind]) {
    if (!d.model.ready) continue;
    if (d.state === "free") return d;
    if (!best || d.born < best.born) best = d;
  }
  return best;
}

// Hauteur du point d'impact : premier toit ou sol rencontré sous la trajectoire.
function aimDrop(d) {
  const fall = (h) => { // temps de chute jusqu'à la hauteur h
    const v = -d.vu;
    return (-v + Math.sqrt(v * v + 2 * DROP_GRAVITY * Math.max(0, d.h - h))) / DROP_GRAVITY;
  };
  const t = fall(d.ground);
  const [lon, lat] = offsetLL(d.lon, d.lat, d.ve * t, d.vn * t);
  const g = surfaceBelow(lon, lat, d.h);
  if (g !== undefined) d.ground = g;
}

function release(kind, size) {
  const d = takeDrop(kind);
  if (!d) return;
  const p = tailPoint();
  Object.assign(d, p, {
    state: "fall", born: performance.now(), age: 0, size, spin: Math.random() * 6.28, aimed: false,
    ve: Math.sin(dog.heading) * dog.speed, vn: Math.cos(dog.heading) * dog.speed, vu: Math.min(0, dog.vz) - 2, ground: dog.surf,
  });
  aimDrop(d);
  d.model.show = kind === "poop"; // la flaque n'apparaît qu'à l'impact (le jet est en particules)
}

function land(d) {
  d.state = "ground"; d.age = 0; d.h = d.ground; d.model.show = true;
  const reach = d.kind === "poop" ? 3.5 : 2;
  for (const p of people) {
    if (p.state === "hidden" || p.state === "down") continue;
    const e = (p.lon - d.lon) * R_EARTH * Math.cos(d.lat), n = (p.lat - d.lat) * R_EARTH;
    const dist = Math.hypot(e, n);
    if (dist < reach && Math.abs(p.h - d.h) < 3) {
      poopHits++;
      if (d.kind === "poop") { p.state = "down"; p.timer = 4; personAnim(p, "Death", false); toast("💩 En plein dans le mille !"); }
      else { p.state = "flee"; toast("💦 Un passant est trempé !"); }
    } else if (dist < 15) p.state = "flee";
  }
  if (d.kind !== "poop") return;
  splatSound();
  const s = takeDrop("stain");
  if (s) {
    Object.assign(s, { state: "ground", born: performance.now(), age: 0, lon: d.lon, lat: d.lat, h: d.h, size: d.size * 1.25, spin: d.spin });
    s.model.show = true;
  }
}

function updateDrops(dt) {
  if (!dog.grounded) return;
  poopTimer -= dt; peeTimer -= dt;
  if (keys.has("x") && poopTimer <= 0) {
    poopTimer = 0.45; poopCount++;
    release("poop", 1.6 + Math.random() * 0.8);
    plopSound();
  }
  const peeing = keys.has("w");
  if (peeing && peeTimer <= 0) { peeTimer = 0.35; release("pee", 1.1 + Math.random() * 0.7); }
  if (peeStream) {
    peeStream.emissionRate = peeing ? 140 : 0;
    const p = tailPoint();
    Cesium.Transforms.eastNorthUpToFixedFrame(cartesianAt(p.lon, p.lat, p.h), Cesium.Ellipsoid.WGS84, peeStream.modelMatrix);
    peeStream.emitterModelMatrix = Cesium.Matrix4.fromRotationTranslation(Cesium.Matrix3.fromRotationX(Math.PI), Cesium.Cartesian3.ZERO);
  }
  setPeeSound(peeing);

  for (const d of [...drops.poop, ...drops.pee, ...drops.stain]) {
    if (d.state === "free") continue;
    d.age += dt;
    let flat = 1, wide = 1;
    if (d.state === "fall") {
      d.vu -= DROP_GRAVITY * dt;
      [d.lon, d.lat] = offsetLL(d.lon, d.lat, d.ve * dt, d.vn * dt);
      d.h += d.vu * dt;
      if (!d.aimed && d.age > 0.6) { d.aimed = true; aimDrop(d); } // on revise à mi-chute
      if (d.h <= d.ground) land(d);
    }
    if (d.state === "ground") {
      if (d.age > DROP_LIFE) { d.state = "free"; d.model.show = false; continue; }
      const grow = 1 - Math.exp(-d.age * 7), end = Math.min(1, (DROP_LIFE - d.age) / 2); // s'étale, puis disparaît
      if (d.kind === "poop") { flat = Cesium.Math.lerp(1.1, 0.7, grow) * end; wide = Cesium.Math.lerp(0.9, 1.15, grow) * end; }
      else { wide = (0.2 + 0.8 * grow) * end; flat = end; }
    }
    if (!d.model.show) continue;
    const m = Cesium.Transforms.headingPitchRollToFixedFrame(cartesianAt(d.lon, d.lat, d.h), new Cesium.HeadingPitchRoll(d.spin, 0, 0));
    const w = Math.max(0.01, d.size * wide), z = Math.max(0.01, d.size * flat);
    d.model.modelMatrix = Cesium.Matrix4.multiplyByScale(m, new Cesium.Cartesian3(w, w, z), m);
  }
}

// ---------- Sons ----------
function tone(from, to, len, vol, type = "sine") {
  try {
    unlockAudio();
    const t = audioCtx.currentTime, o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + len);
  } catch (_) { /* pas de son, tant pis */ }
}
function plopSound() { tone(130, 70, 0.28, 0.25, "sawtooth"); }
function splatSound() { tone(320, 60, 0.18, 0.4); }
function setPeeSound(on) {
  if (on === !!peeSound) return;
  try {
    if (on) {
      unlockAudio();
      const src = audioCtx.createBufferSource(); src.buffer = noiseBuffer(); src.loop = true;
      const f = audioCtx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 3500;
      const g = audioCtx.createGain(); g.gain.value = 0.06;
      src.connect(f).connect(g).connect(audioCtx.destination); src.start(); peeSound = src;
    } else { peeSound.stop(); peeSound = null; }
  } catch (_) { peeSound = on ? peeSound : null; }
}
