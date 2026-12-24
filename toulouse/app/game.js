/* Aigle géant à Toulouse : un aigle 3D vole dans la vraie ville.
 * Moteur : CesiumJS. Ville : Google Photorealistic 3D Tiles (via Cesium ion) ou OSM Buildings.
 * Aigle : modèle original (outils/creer_aigle.py), animé par aigle.js.
 * Passants : pack Ultimate Modular Men de Quaternius (CC0). */
"use strict";
const C = Cesium;

// ---------- Réglages ----------
// Le jeton et les réglages gardent le nom du jeu de Bussy : ils sont ainsi repris sans rien recoller.
const STORE = { token: "bussy.ionToken", mode: "bussy.mode", gkey: "bussy.googleKey", last: "toulouse.lastPos" };
const DOG_SCALE = 9.0;                  // aigle GÉANT : ~22 m d'envergure, ~7 m de haut une fois posé
const CRUISE_ALT = 28;                  // hauteur de vol à l'arrivée et au décollage (m)
const CLEARANCE = 6;                    // marge gardée au-dessus des toits et des rues (m)
const CLIMB_SPEED = 14;                 // m/s
const PEOPLE_FILES = ["business-man", "beach-character", "farmer", "hoodie-character", "worker"];
const PEOPLE_COUNT = IS_TOUCH_EARLY() ? 12 : 24;     // nombre maximum de passants chargés
const PEOPLE_LEVELS = [0, 6, 12, 24];                 // touche P : aucun / peu / moyen / beaucoup
let peopleWanted = Number(localStorage.getItem("toulouse.people") ?? (IS_TOUCH_EARLY() ? 6 : 8));
let rayBudget = 0;                                    // sondages du sol autorisés pour les passants (par image)
function IS_TOUCH_EARLY() { return matchMedia("(pointer: coarse)").matches || "ontouchstart" in window; }
const WALK_SPEED = 15;                  // m/s (~54 km/h, vol tranquille)
const RUN_SPEED = 36;                   // m/s (~130 km/h, vol rapide)
const TURN_RATE = C.Math.toRadians(75);

// Points choisis à découvert (loin des arbres et des toits), d'après les données Overture / OpenStreetMap.
const PLACES = [
  { name: "⛪ Basilique Saint-Sernin (départ)", lat: 43.608084, lon: 1.440999, heading: 66 },
  { name: "🏛️ Place du Capitole", lat: 43.604410, lon: 1.443643, heading: 88 },
  { name: "🌴 Couvent des Jacobins", lat: 43.603347, lon: 1.439543, heading: 74 },
  { name: "🌉 Garonne et Pont-Neuf", lat: 43.601157, lon: 1.438832, heading: 200 },
  { name: "⛪ Cathédrale Saint-Étienne", lat: 43.599896, lon: 1.449402, heading: 90 },
  { name: "🚉 Gare Matabiau", lat: 43.611320, lon: 1.453270, heading: 70 },
  { name: "🚀 Cité de l'Espace", lat: 43.584851, lon: 1.492495, heading: 0 },
];
// Altitude approximative du sol à Toulouse (au-dessus de l'ellipsoïde), en attendant la mesure réelle.
// Trop basse, la caméra démarrerait sous la ville.
const GROUND_GUESS = 200;

const IS_TOUCH = matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
if (IS_TOUCH) document.body.classList.add("is-touch");

// ---------- Éléments de la page ----------
const $ = (id) => document.getElementById(id);
const ui = {
  setup: $("setup"), token: $("tokenInput"), mode: $("modeSelect"), gkey: $("googleKeyInput"),
  setupError: $("setupError"), start: $("startBtn"), loading: $("loading"), loadingText: $("loadingText"),
  hud: $("hud"), help: $("help"), status: $("status"), toast: $("toast"), places: $("placeButtons"),
  settings: $("settingsBtn"), collision: $("collisionState"),
};

function showSetup(errorText) {
  ui.token.value = localStorage.getItem(STORE.token) || "";
  ui.gkey.value = localStorage.getItem(STORE.gkey) || "";
  ui.mode.value = localStorage.getItem(STORE.mode) || "google";
  ui.setupError.textContent = errorText || "";
  ui.setupError.classList.toggle("hidden", !errorText);
  ui.setup.classList.remove("hidden");
  ui.loading.classList.add("hidden");
}

ui.start.addEventListener("click", () => {
  const token = ui.token.value.trim();
  const gkey = ui.gkey.value.trim();
  if (!token && !gkey) {
    ui.setupError.textContent = "Colle d'abord ton jeton Cesium ion (il commence par eyJ).";
    ui.setupError.classList.remove("hidden");
    return;
  }
  localStorage.setItem(STORE.token, token);
  localStorage.setItem(STORE.gkey, gkey);
  localStorage.setItem(STORE.mode, ui.mode.value);
  location.reload();
});
ui.settings.addEventListener("click", () => showSetup());

let toastTimer = null;
function toast(text, ms = 2500) {
  ui.toast.textContent = text;
  ui.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.add("hidden"), ms);
}
function setLoading(text) {
  if (text) { ui.loadingText.textContent = text; ui.loading.classList.remove("hidden"); }
  else ui.loading.classList.add("hidden");
}

// ---------- État du jeu ----------
let viewer, scene, dogModel, aigle, tileset;
const keys = new Set();
const dog = { lon: 0, lat: 0, h: 0, drawH: 0, heading: 0, speed: 0, grounded: false, waitSince: 0, barkUntil: 0,
  flying: true, takeoff: false, vz: 0, turn: 0, bank: 0, pitch: 0, effort: 0,
  surf: 0,          // surface juste dessous (rue ou toit)
  street: 0,        // niveau estimé de la rue, pour les passants
  target: null,     // point de la rue où se poser
  search: null,     // recherche de ce point en cours
  released: false,
  front: Infinity,  // distance du premier obstacle devant
};
const cam = { heading: 0, yawOffset: 0, pitch: C.Math.toRadians(-16), range: 48, targetRange: 48, sky: false };
let collisions = true; // l'aigle évite les immeubles
window.__game = { dog, cam, get scene() { return scene; }, get model() { return dogModel; } };
let walked = 0;
let lastFrame = performance.now();

// ---------- Démarrage ----------
async function start() {
  const token = localStorage.getItem(STORE.token) || "";
  const gkey = localStorage.getItem(STORE.gkey) || "";
  const testMode = location.hash === "#test"; // mode d'essai hors-ligne (développement)
  const mode = testMode ? "test" : localStorage.getItem(STORE.mode) || "google";
  if (!token && !gkey && !testMode) return showSetup();
  if (mode === "osm" && !token) return showSetup("Le mode « Légère » a besoin d'un jeton Cesium ion.");

  setLoading("Chargement de Toulouse…");
  if (token) C.Ion.defaultAccessToken = token;

  const opts = {
    animation: false, timeline: false, baseLayerPicker: false, geocoder: false, homeButton: false,
    sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false,
    selectionIndicator: false, msaaSamples: IS_TOUCH ? 1 : 4,
  };
  if (mode === "google") {
    opts.globe = false;
  } else if (mode === "test") {
    opts.baseLayer = false;
  } else {
    opts.baseLayer = C.ImageryLayer.fromProviderAsync(C.IonImageryProvider.fromAssetId(2));
    opts.terrain = C.Terrain.fromWorldTerrain();
  }
  viewer = new C.Viewer("cesiumContainer", opts);
  scene = viewer.scene;
  scene.skyAtmosphere.show = true;
  if (scene.globe) { scene.globe.depthTestAgainstTerrain = true; scene.globe.enableLighting = true; }

  // Midi en France aujourd'hui.
  const today = new Date().toISOString().slice(0, 10);
  viewer.clock.currentTime = C.JulianDate.fromIso8601(`${today}T11:00:00Z`);
  viewer.clock.shouldAnimate = true;
  viewer.clock.multiplier = 1;

  try {
    if (mode === "google") {
      const apiOpts = { onlyUsingWithGoogleGeocoder: true };
      if (gkey) apiOpts.key = gkey;
      tileset = await C.createGooglePhotorealistic3DTileset(apiOpts, { maximumScreenSpaceError: IS_TOUCH ? 24 : 16 });
    } else if (mode === "osm") {
      tileset = await C.createOsmBuildingsAsync();
    }
    if (tileset) scene.primitives.add(tileset);
    else { tileset = { tilesLoaded: true, tileFailed: new C.Event() }; scene.globe.show = false; await addTestCity(); }
  } catch (err) {
    console.error(err);
    viewer.destroy();
    return showSetup(
      "Impossible de charger la ville 3D.\n" +
      "• Vérifie que le jeton est bien copié en entier.\n" +
      "• Dans Cesium ion > Asset Depot, ajoute « Google Photorealistic 3D Tiles » à tes assets.\n" +
      "• Vérifie ta connexion Internet.\n\nDétail : " + (err && err.message ? err.message : err)
    );
  }
  tileset.tileFailed.addEventListener((e) => console.warn("Tuile non chargée", e.message));

  // L'aigle
  dogModel = await C.Model.fromGltfAsync({
    url: "models/aigle.glb", scale: DOG_SCALE, minimumPixelSize: 0,
    shadows: C.ShadowMode.DISABLED, modelMatrix: C.Matrix4.IDENTITY,
  });
  scene.primitives.add(dogModel);
  dogModel.readyEvent.addEventListener(() => { aigle = new Aigle(dogModel); window.__game.aigle = aigle; });
  excludeList.push(dogModel);
  setupFire();
  setupPeople();
  setupDrops();

  // Repère orange au-dessus de l'aigle, visible en vue du ciel.
  viewer.entities.add({
    position: new C.CallbackPositionProperty(() => cartesianAt(dog.lon, dog.lat, dog.drawH + 14), false),
    point: {
      pixelSize: 14, color: C.Color.ORANGE, outlineColor: C.Color.WHITE, outlineWidth: 2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      show: new C.CallbackProperty(() => cam.sky, false),
    },
  });

  // Position de départ : dernière position connue, sinon la basilique Saint-Sernin.
  let startPlace = PLACES[0];
  try {
    const last = JSON.parse(localStorage.getItem(STORE.last) || "null");
    if (last && Math.abs(last.lat - 43.60) < 0.2 && Math.abs(last.lon - 1.44) < 0.2) startPlace = last;
  } catch (_) { /* ignore */ }
  placeDog(startPlace);

  setupControls();
  buildPlaceButtons();
  ui.hud.classList.remove("hidden");
  scene.preUpdate.addEventListener(update);
  setInterval(saveLastPosition, 5000);
}

// Décor d'essai (mode #test uniquement) : volumes simples des vrais bâtiments autour de Saint-Sernin.
async function addTestCity() {
  const H = 195;
  const deg = C.Cartesian3.fromDegreesArray;
  const box = (coords, h0, h1, color) => new C.GeometryInstance({
    geometry: new C.PolygonGeometry({
      polygonHierarchy: new C.PolygonHierarchy(deg(coords)), height: h0, extrudedHeight: h1,
      vertexFormat: C.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color) },
  });
  const list = await (await fetch("../test/toulouse.json")).json();
  const inst = list.map((b) => box(b.c, H, H + b.h, b.s ? C.Color.fromCssColorString("#c4553a") : C.Color.fromCssColorString("#d9a58a")));
  inst.push(box([1.434, 43.602, 1.450, 43.602, 1.450, 43.614, 1.434, 43.614], H - 1, H, C.Color.fromCssColorString("#8d8a80")));
  scene.primitives.add(new C.Primitive({ geometryInstances: inst, asynchronous: false,
    appearance: new C.PerInstanceColorAppearance({ translucent: false, closed: true }) }));
}

function placeDog(p) {
  dog.lon = C.Math.toRadians(p.lon);
  dog.lat = C.Math.toRadians(p.lat);
  dog.heading = C.Math.toRadians(p.heading || 0);
  dog.h = p.h !== undefined ? p.h : GROUND_GUESS; // provisoire, en attendant le sol
  dog.drawH = dog.h;
  Object.assign(dog, { speed: 0, vz: 0, turn: 0, bank: 0, pitch: 0, front: Infinity, flying: true, takeoff: false, target: null, search: null });
  dog.grounded = false;
  dog.waitSince = performance.now();
  cam.heading = dog.heading;
  cam.yawOffset = 0;
  setLoading("L'aigle arrive : " + (p.name || "dernière position") + "…");
}

function saveLastPosition() {
  if (!dog.grounded) return;
  localStorage.setItem(STORE.last, JSON.stringify({
    lon: C.Math.toDegrees(dog.lon), lat: C.Math.toDegrees(dog.lat), heading: C.Math.toDegrees(dog.heading),
  }));
}

function buildPlaceButtons() {
  PLACES.forEach((p) => {
    const b = document.createElement("button");
    b.className = "place";
    b.textContent = p.name;
    b.addEventListener("click", () => { placeDog(p); b.blur(); });
    ui.places.appendChild(b);
  });
}

// ---------- Commandes ----------
function setupControls() {
  const ctrl = scene.screenSpaceCameraController;
  ctrl.enableInputs = false;
  viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(C.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
  viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(C.ScreenSpaceEventType.LEFT_CLICK);

  window.addEventListener("keydown", (e) => {
    if (document.activeElement && ["INPUT", "SELECT"].includes(document.activeElement.tagName)) return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
    keys.add(e.key.length === 1 ? e.key.toLowerCase() : e.key);
    if (e.repeat) return;
    keyAction(e.key);
  });
  window.addEventListener("keyup", (e) => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
  window.addEventListener("blur", () => keys.clear());
  setupTouch();

  function keyAction(key) {
    switch (key.toLowerCase()) {
      case " ": bark(); break;
      case "v":
        cam.sky = !cam.sky;
        toast(cam.sky ? "Vue du ciel (double-clic pour déplacer l'aigle)" : "Vue de l'aigle");
        break;
      case "c":
        cam.targetRange = cam.targetRange < 40 ? 48 : cam.targetRange < 80 ? 110 : 30;
        cam.yawOffset = 0; cam.pitch = C.Math.toRadians(-16); cam.sky = false;
        break;
      case "b":
        collisions = !collisions;
        ui.collision.textContent = collisions ? "activé" : "désactivé";
        toast(collisions ? "L'aigle évite les immeubles" : "L'aigle peut traverser les immeubles");
        break;
      case "h": ui.help.classList.toggle("hidden"); break;
      case "p": {
        const i = PEOPLE_LEVELS.indexOf(peopleWanted);
        peopleWanted = PEOPLE_LEVELS[(i + 1) % PEOPLE_LEVELS.length];
        if (peopleWanted > PEOPLE_COUNT) peopleWanted = 0;
        localStorage.setItem("toulouse.people", String(peopleWanted));
        toast(peopleWanted ? `${peopleWanted} passants` : "Aucun passant (plus fluide)");
        break;
      }
    }
  }
  window.__keyAction = keyAction;

  const canvas = viewer.canvas;
  let drag = null;
  const pinch = new Map();
  let pinchDist = 0;
  canvas.addEventListener("pointerdown", (e) => {
    pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    drag = pinch.size === 1 ? { x: e.clientX, y: e.clientY } : null;
  });
  const endPointer = (e) => { pinch.delete(e.pointerId); drag = null; pinchDist = 0; };
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);
  window.addEventListener("pointermove", (e) => {
    if (pinch.has(e.pointerId)) pinch.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.size === 2) { // pincer pour zoomer
      const [a, b] = [...pinch.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist) zoomBy(pinchDist / d);
      pinchDist = d;
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY };
    cam.yawOffset += dx * 0.005;
    cam.pitch = C.Math.clamp(cam.pitch - dy * 0.004, C.Math.toRadians(-89), C.Math.toRadians(-1));
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoomBy(Math.exp(e.deltaY * 0.0012));
  }, { passive: false });
  canvas.addEventListener("dblclick", (e) => {
    const rect = canvas.getBoundingClientRect();
    const pos = scene.pickPosition(new C.Cartesian2(e.clientX - rect.left, e.clientY - rect.top));
    if (!pos) return;
    const carto = C.Cartographic.fromCartesian(pos);
    dog.lon = carto.longitude; dog.lat = carto.latitude; dog.h = carto.height; dog.drawH = carto.height;
    Object.assign(dog, { grounded: true, flying: false, takeoff: false, speed: 0, vz: 0, surf: carto.height, target: null, search: null, front: Infinity });
    toast("L'aigle s'est posé 🦅");
  });
  canvas.setAttribute("tabindex", "0");
  canvas.focus();
}

function zoomBy(f) {
  if (cam.sky) cam.skyRange = C.Math.clamp((cam.skyRange || 900) * f, 200, 4000);
  else cam.targetRange = C.Math.clamp(cam.targetRange * f, 18, 600);
}

// Boutons tactiles : maintenir = touche enfoncée.
function setupTouch() {
  document.querySelectorAll("#touch [data-key]").forEach((btn) => {
    const k = btn.dataset.key;
    const down = (e) => { e.preventDefault(); keys.add(k); btn.classList.add("active"); unlockAudio(); };
    const up = (e) => { e.preventDefault(); keys.delete(k); btn.classList.remove("active"); };
    btn.addEventListener("pointerdown", down);
    btn.addEventListener("pointerup", up);
    btn.addEventListener("pointercancel", up);
    btn.addEventListener("pointerleave", up);
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
  });
  document.querySelectorAll("#actions [data-tap]").forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => { e.preventDefault(); unlockAudio(); window.__keyAction(btn.dataset.tap); });
  });
  const runBtn = $("runBtn");
  runBtn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (keys.has("Shift")) { keys.delete("Shift"); runBtn.classList.remove("active"); }
    else { keys.add("Shift"); runBtn.classList.add("active"); }
  });
  $("menuBtn").addEventListener("pointerdown", (e) => { e.preventDefault(); $("places").classList.toggle("open"); });
  ui.places.addEventListener("click", () => $("places").classList.remove("open"));
}

// Sur iPhone, le son doit être « débloqué » par un premier appui.
function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch (_) { /* ignore */ }
}

// ---------- Cri de l'aigle ----------
let audioCtx = null;
function bark() {
  dog.barkUntil = performance.now() + 1300;
  scarePeople(90);
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = audioCtx.currentTime;
    [[0, 0.75], [0.62, 0.3], [0.92, 0.3]].forEach(([d, len]) => { // un long cri perçant, puis deux courts
      const t = t0 + d;
      const osc = audioCtx.createOscillator(), vib = audioCtx.createOscillator(), vg = audioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(1900, t);
      osc.frequency.linearRampToValueAtTime(2900, t + len * 0.2);
      osc.frequency.exponentialRampToValueAtTime(1700, t + len);
      vib.frequency.value = 38; vg.gain.value = 130; vib.connect(vg).connect(osc.frequency);
      const f = audioCtx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 2600; f.Q.value = 1.5;
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      osc.connect(f).connect(g).connect(audioCtx.destination);
      osc.start(t); osc.stop(t + len); vib.start(t); vib.stop(t + len);
    });
  } catch (_) { /* pas de son, tant pis */ }
}

let _noise = null;
function noiseBuffer() {
  if (_noise) return _noise;
  _noise = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
  const d = _noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return _noise;
}

// ---------- Souffle de feu ----------
const FIRE_SLOPE = -0.45; // le feu part vers l'avant et vers le bas
let fire = null, fireSound = null, burned = 0;
function fireImage() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255,255,220,1)");
  grad.addColorStop(0.3, "rgba(255,200,60,0.9)");
  grad.addColorStop(0.7, "rgba(255,80,0,0.45)");
  grad.addColorStop(1, "rgba(120,20,0,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return c;
}
function setupFire() {
  fire = scene.primitives.add(new C.ParticleSystem({
    image: fireImage(),
    startColor: new C.Color(1.0, 0.95, 0.6, 0.95),
    endColor: new C.Color(0.6, 0.05, 0.0, 0.0),
    startScale: 1.0, endScale: 6.0,
    minimumParticleLife: 0.8, maximumParticleLife: 1.3,
    minimumSpeed: 34, maximumSpeed: 46,
    imageSize: new C.Cartesian2(2, 2), sizeInMeters: true,
    emissionRate: 0, lifetime: 16, loop: true,
    emitter: new C.ConeEmitter(C.Math.toRadians(9)),
  }));
}
function beak() {
  const w = aigle ? aigle.spread : 1;
  return { fwd: DOG_SCALE * C.Math.lerp(0.62, 0.70, w), up: DOG_SCALE * (C.Math.lerp(0.76, 0.52, w) + 0.7 * Math.sin(dog.pitch)) };
}
function isFiring() { return keys.has("f") && dog.grounded; }
const scratchM3 = new C.Matrix3();
function updateFire() {
  if (!fire) return;
  const on = isFiring();
  fire.emissionRate = on ? (IS_TOUCH ? 90 : 160) : 0;
  // bec de l'aigle (plus haut et plus en arrière quand il est posé)
  const enu = C.Transforms.eastNorthUpToFixedFrame(cartesianAt(dog.lon, dog.lat, dog.drawH));
  const sh = Math.sin(dog.heading), ch = Math.cos(dog.heading);
  const { fwd, up } = beak();
  const local = new C.Cartesian3(sh * fwd, ch * fwd, up);
  const mouth = C.Matrix4.multiplyByPoint(enu, local, new C.Cartesian3());
  C.Transforms.eastNorthUpToFixedFrame(mouth, C.Ellipsoid.WGS84, fire.modelMatrix);
  // le cône (axe +Z) vise devant et un peu vers le bas
  const z = C.Cartesian3.normalize(new C.Cartesian3(sh, ch, FIRE_SLOPE), new C.Cartesian3());
  const x = C.Cartesian3.normalize(C.Cartesian3.cross(z, C.Cartesian3.UNIT_Z, new C.Cartesian3()), new C.Cartesian3());
  const y = C.Cartesian3.cross(z, x, new C.Cartesian3());
  C.Matrix3.setColumn(scratchM3, 0, x, scratchM3);
  C.Matrix3.setColumn(scratchM3, 1, y, scratchM3);
  C.Matrix3.setColumn(scratchM3, 2, z, scratchM3);
  fire.emitterModelMatrix = C.Matrix4.fromRotationTranslation(scratchM3, C.Cartesian3.ZERO);
  if (on) {
    burnPeople();
    startFireSound();
  } else stopFireSound();
}
function startFireSound() {
  if (fireSound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createBufferSource(); src.buffer = noiseBuffer(); src.loop = true;
    const f = audioCtx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 500; f.Q.value = 0.7;
    const g = audioCtx.createGain(); g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.5, audioCtx.currentTime + 0.2);
    src.connect(f).connect(g).connect(audioCtx.destination); src.start();
    fireSound = { src, g };
  } catch (_) { /* ignore */ }
}
function stopFireSound() {
  if (!fireSound) return;
  const { src, g } = fireSound; fireSound = null;
  try { g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.3); src.stop(audioCtx.currentTime + 0.35); } catch (_) { /* ignore */ }
}

// ---------- Passants ----------
const people = [];
const excludeList = [];
let peopleTick = 0;
const R_EARTH = 6378137;
function offsetLL(lon, lat, east, north) {
  return [lon + east / (R_EARTH * Math.cos(lat)), lat + north / R_EARTH];
}
function enuDelta(p) { // vecteur (est, nord) de l'aigle vers le passant, en mètres
  return [(p.lon - dog.lon) * R_EARTH * Math.cos(dog.lat), (p.lat - dog.lat) * R_EARTH];
}
async function setupPeople() {
  for (let i = 0; i < PEOPLE_COUNT; i++) {
    const file = PEOPLE_FILES[i % PEOPLE_FILES.length];
    try {
      const model = await C.Model.fromGltfAsync({ url: `models/passants/${file}.glb`, scale: 1.0, shadows: C.ShadowMode.DISABLED });
      model.show = false;
      scene.primitives.add(model);
      excludeList.push(model);
      const p = { model, lon: 0, lat: 0, h: 0, heading: 0, speed: 1.3, state: "hidden", anim: "", timer: 0, check: 0 };
      model.readyEvent.addEventListener(() => { p.ready = true; });
      people.push(p);
    } catch (e) { console.warn("Passant non chargé", e); }
  }
}
function personAnim(p, name, loop = true, mult = 1) {
  if (!p.ready || p.anim === name) return;
  p.anim = name;
  p.model.activeAnimations.removeAll();
  p.model.activeAnimations.add({ name: "CharacterArmature|" + name, multiplier: mult,
    loop: loop ? C.ModelAnimationLoop.REPEAT : C.ModelAnimationLoop.NONE });
}
function trySpawn(p) {
  // devant l'aigle de préférence, entre 30 et 170 m
  const ang = dog.heading + (Math.random() - 0.5) * Math.PI * 1.6;
  const dist = 30 + Math.random() * 140;
  const [lon, lat] = offsetLL(dog.lon, dog.lat, Math.sin(ang) * dist, Math.cos(ang) * dist);
  const g = groundAt(lon, lat, dog.street + 1);
  if (g === undefined || Math.abs(g - dog.street) > 5) return false; // pas dans une rue
  Object.assign(p, { lon, lat, h: g, heading: Math.random() * Math.PI * 2, speed: 1.3, state: "walk", timer: 2 + Math.random() * 6 });
  p.model.show = true;
  return true;
}
function scarePeople(radius) {
  for (const p of people) {
    if (p.state !== "walk" && p.state !== "idle") continue;
    const [e, n] = enuDelta(p);
    if (Math.hypot(e, n) < radius) p.state = "flee";
  }
}
function knockDown(p) {
  p.state = "down"; p.timer = 4; burned++;
  personAnim(p, "Death", false);
}
function burnPeople() {
  const { fwd: bf, up: bu } = beak();
  const norm = Math.hypot(1, FIRE_SLOPE);
  for (const p of people) {
    if (p.state === "hidden" || p.state === "down") continue;
    const [e, n] = enuDelta(p);
    // position du passant par rapport au bec, le long du jet et en travers
    const x = e * Math.sin(dog.heading) + n * Math.cos(dog.heading) - bf;
    const y = e * Math.cos(dog.heading) - n * Math.sin(dog.heading);
    const z = p.h + 1 - (dog.drawH + bu);
    const along = (x + z * FIRE_SLOPE) / norm;
    const across = Math.sqrt(Math.max(0, x * x + y * y + z * z - along * along));
    if (along > 0 && along < 60 && across < 4 + along * 0.2) knockDown(p);
    else if (Math.hypot(e, n) < 90 && p.state !== "flee") p.state = "flee";
  }
}
function updatePeople(dt) {
  if (!dog.grounded) return;
  let checks = 0, spawns = 0;
  peopleTick++;
  for (let i = 0; i < people.length; i++) {
    const p = people[i];
    if (!p.ready) continue;
    if (i >= peopleWanted) { // passant en trop : on le cache
      if (p.state !== "hidden") { p.state = "hidden"; p.model.show = false; }
      continue;
    }
    if (p.state === "hidden") {
      if (rayBudget > 0 && (peopleTick + i) % 20 === 0) { rayBudget--; trySpawn(p); }
      continue;
    }
    const [e, n] = enuDelta(p);
    const d = Math.hypot(e, n);
    if (d > 230) { p.state = "hidden"; p.model.show = false; continue; }
    // renversé par l'aigle qui passe en rase-mottes ou se pose ?
    const above = dog.h - p.h;
    if (p.state !== "down" && d < 5 && above < 4 && (dog.speed > 0.5 || dog.vz < -1)) knockDown(p);
    if (p.state === "down") {
      p.timer -= dt;
      if (p.timer < 0) { p.state = "hidden"; p.model.show = false; }
    } else {
      if (p.state === "walk" || p.state === "idle") {
        if (d < 40 && above < 35) p.state = "flee";
        p.timer -= dt;
        if (p.timer < 0) {
          p.state = p.state === "walk" && Math.random() < 0.3 ? "idle" : "walk";
          p.idleAnim = Math.random() < 0.5 ? "Wave" : "Idle";
          p.timer = 2 + Math.random() * 6;
          if (p.state === "walk") p.heading += (Math.random() - 0.5) * 2;
        }
      }
      if (p.state === "flee") {
        const away = Math.atan2(e, n);
        p.heading = lerpAngle(p.heading, away, Math.min(1, dt * 4));
        if (d > 90) p.state = "walk";
      }
      p.speed = p.state === "flee" ? 4.8 : p.state === "walk" ? 1.3 : 0;
      personAnim(p, p.state === "flee" ? "Run" : p.state === "walk" ? "Walk" : (p.idleAnim || "Idle"));
      if (p.speed > 0) {
        const [nlon, nlat] = offsetLL(p.lon, p.lat, Math.sin(p.heading) * p.speed * dt, Math.cos(p.heading) * p.speed * dt);
        p.check -= dt;
        if (p.check <= 0 && rayBudget > 0) { // vérifie le trottoir devant (un seul sondage par image)
          rayBudget--; p.check = 1.0 + Math.random() * 0.5;
          const [alon, alat] = offsetLL(p.lon, p.lat, Math.sin(p.heading) * 1.2, Math.cos(p.heading) * 1.2);
          const g = groundAt(alon, alat, p.h);
          if (g === undefined || Math.abs(g - p.h) > 0.8) {
            p.heading += Math.PI * (0.5 + Math.random());
            continue;
          }
          p.h = g;
        }
        p.lon = nlon; p.lat = nlat;
      }
    }
    const pos = cartesianAt(p.lon, p.lat, p.h);
    C.Transforms.headingPitchRollToFixedFrame(pos, new C.HeadingPitchRoll(p.heading - Math.PI / 2, 0, 0), C.Ellipsoid.WGS84, undefined, p.model.modelMatrix);
  }
}

// ---------- Sol et murs ----------
const scratchRay = new C.Ray();
function cartesianAt(lon, lat, h, result) { return C.Cartesian3.fromRadians(lon, lat, h, C.Ellipsoid.WGS84, result); }

// Cache l'aigle, le feu, le pipi et les crottes pendant une mesure : ils ne sont ni le sol ni un mur.
function withoutEagle(measure) {
  const hidden = [dogModel, fire, peeStream, ...drops.poop.map((d) => d.model), ...drops.pee.map((d) => d.model), ...drops.stain.map((d) => d.model)]
    .filter((o) => o && o.show);
  hidden.forEach((o) => { o.show = false; });
  try { return measure(); } finally { hidden.forEach((o) => { o.show = true; }); }
}

// Première surface (toit, arbre, rue) sous un point.
function surfaceBelow(lon, lat, h) {
  const origin = cartesianAt(lon, lat, h);
  const hit = pickRay(origin, C.Cartesian3.negate(C.Ellipsoid.WGS84.geodeticSurfaceNormal(origin), new C.Cartesian3()));
  return hit && hit.position ? C.Cartographic.fromCartesian(hit.position).height : undefined;
}

function pickRay(origin, direction) {
  C.Cartesian3.clone(origin, scratchRay.origin);
  C.Cartesian3.normalize(direction, scratchRay.direction);
  return withoutEagle(() => { try { return scene.pickFromRay(scratchRay, excludeList, 0.15); } catch (_) { return undefined; } });
}

// Cherche le sol sous (lon, lat) en partant juste au-dessus de la hauteur actuelle :
// les passants restent ainsi sous les arbres au lieu de grimper dessus.
function groundAt(lon, lat, refH) {
  const origin = cartesianAt(lon, lat, refH + 1.2);
  const down = C.Cartesian3.negate(C.Ellipsoid.WGS84.geodeticSurfaceNormal(origin), new C.Cartesian3());
  const hit = pickRay(origin, down);
  if (hit && hit.position) {
    const h = C.Cartographic.fromCartesian(hit.position).height;
    if (h > refH - 15) return h;
  }
  return undefined;
}

// Sol « vu du ciel », utilisé quand on arrive à un nouvel endroit. On sonde le centre et quatre points
// autour, et on garde le plus bas : l'aigle ne se pose pas sur un arbre ou un toit voisin.
// Avec highest = true, renvoie au contraire le plus haut des cinq points.
function topGroundAt(lon, lat, highest = false) {
  let low;
  for (const [e, n] of [[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]]) {
    const [lo, la] = offsetLL(lon, lat, e, n);
    let h;
    try { h = withoutEagle(() => scene.sampleHeight(new C.Cartographic(lo, la), excludeList, 0.3)); } catch (_) { continue; }
    if (h !== undefined && h > 100 && h < 500 && (low === undefined || (highest ? h > low : h < low))) low = h; // Toulouse : ~160 à 330 m
  }
  return low;
}

// Sonde alternativement devant et dessous (opération coûteuse : ~7 fois par seconde au plus).
let probeTimer = 0, probeFront = false;
function probe(dt) {
  dog.front -= dog.speed * dt; // entre deux mesures, l'obstacle se rapproche
  probeTimer += dt;
  if (probeTimer < 0.14) return;
  probeTimer = 0;
  probeFront = !probeFront;
  if (probeFront) {
    if (!collisions || !dog.flying) { dog.front = Infinity; return; }
    const origin = cartesianAt(dog.lon, dog.lat, dog.h + DOG_SCALE * 0.4);
    const enu = C.Transforms.eastNorthUpToFixedFrame(origin);
    const dir = C.Matrix4.multiplyByPointAsVector(enu,
      new C.Cartesian3(Math.sin(dog.heading), Math.cos(dog.heading), 0), new C.Cartesian3());
    const hit = pickRay(origin, dir);
    dog.front = hit && hit.position ? C.Cartesian3.distance(hit.position, origin) : Infinity;
  } else {
    // un peu en avant, pour anticiper les toits
    const lead = dog.speed * 0.25;
    const [lon, lat] = offsetLL(dog.lon, dog.lat, Math.sin(dog.heading) * lead, Math.cos(dog.heading) * lead);
    const g = surfaceBelow(lon, lat, dog.h + (dog.flying ? 2 : 4));
    if (g === undefined) return;
    dog.surf = g;
    // La rue : on descend tout de suite, on ne monte que lentement (sinon c'est un toit).
    if (dog.surf < dog.street + 3) dog.street = dog.surf;
    else if (dog.speed > 3) dog.street += 0.1;
  }
}

function moveForward(dist) {
  [dog.lon, dog.lat] = offsetLL(dog.lon, dog.lat, Math.sin(dog.heading) * dist, Math.cos(dog.heading) * dist);
  walked += Math.abs(dist);
}

// Cherche le coin de rue dégagé le plus proche (un essai par image), pour descendre d'un toit ou d'un arbre.
function* streetSpots() {
  for (let r = 8; r <= 120; r += 8) {
    const n = Math.max(8, Math.round(r / 3));
    for (let i = 0; i < n; i++) {
      const a = dog.heading + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2 * Math.PI / n;
      yield offsetLL(dog.lon, dog.lat, Math.sin(a) * r, Math.cos(a) * r);
    }
  }
}
function searchStreet() {
  const next = dog.search.next();
  if (next.done) { dog.search = null; toast("Pas de rue dégagée tout près : vole un peu plus loin."); return; }
  const [lon, lat] = next.value;
  const top = surfaceBelow(lon, lat, dog.h + 60);
  if (top === undefined || Math.abs(top - dog.street) > 2.5) return;
  const g = topGroundAt(lon, lat, true); // les alentours aussi doivent être au niveau de la rue
  if (g === undefined || g - dog.street > 2.5) return;
  dog.search = null;
  dog.target = { lon, lat };
  dog.flying = true;
}

// Vol : la flèche haut décolle et avance, la flèche bas freine puis pose l'aigle.
function fly(dt) {
  const up = keys.has("ArrowUp"), down = keys.has("ArrowDown"), climb = keys.has("a"), dive = keys.has("q");
  const turn = (keys.has("ArrowRight") ? 1 : 0) - (keys.has("ArrowLeft") ? 1 : 0);
  const approach = (v, target, rate) => v + C.Math.clamp(target - v, -rate * dt, rate * dt);
  probe(dt);
  dog.turn = approach(dog.turn, turn, 4);
  dog.heading += dog.turn * TURN_RATE * dt;

  if (!dog.flying) {
    dog.speed = 0; dog.vz = 0; dog.effort = 0;
    dog.h = dog.surf;
    if (up || climb) { dog.flying = true; dog.takeoff = true; dog.search = null; }
    // Posé sur un toit ou un arbre : un nouvel appui vers le bas descend jusqu'à la rue.
    if (!down && !dive) dog.released = true;
    else if (dog.released && !dog.search && dog.surf - dog.street > 2.5) { dog.search = streetSpots(); dog.released = false; }
    if (dog.search) searchStreet();
  }
  if (dog.target && (up || climb || turn)) dog.target = null; // le joueur reprend la main
  if (dog.flying) {
    const agl = dog.h - dog.surf;
    let speed = up ? (keys.has("Shift") ? RUN_SPEED : WALK_SPEED) : 0;
    if (down || (dive && agl < 14)) speed = 0; // près du sol, descendre veut dire se poser
    let vz = climb ? CLIMB_SPEED : dive ? -CLIMB_SPEED : 0;
    let landing = (down || dive) && !climb && dog.speed < 7;
    if (dog.target) { // descente automatique vers la rue
      const [e, n] = enuDelta(dog.target);
      const d = Math.hypot(e, n);
      landing = d < 1.5;
      if (!landing) {
        const want = Math.atan2(e, n);
        dog.heading = lerpAngle(dog.heading, want, Math.min(1, dt * 5));
        speed = Math.cos(want - dog.heading) > 0.9 ? Math.min(12, d * 1.2 + 0.5) : 0;
      }
    }
    if (landing) vz = -Math.min(CLIMB_SPEED, 1.5 + agl * 0.9); // de plus en plus doucement, jusqu'à toucher le sol
    if (dog.takeoff) {
      if (agl > CRUISE_ALT - 2 || down || dive) dog.takeoff = false;
      else { vz = CLIMB_SPEED; speed *= Math.min(1, 0.3 + agl / 15); }
    }
    if (!landing && agl < CLEARANCE) vz = Math.max(vz, 8);
    // Immeuble devant : l'aigle monte, et ralentit s'il est trop près.
    // Pas pendant l'atterrissage : sinon il remonterait sans cesse dans une rue étroite.
    if (!landing && (speed > 0 || dog.speed > 3) && dog.front < dog.speed * 1.8 + 14) {
      vz = Math.max(vz, CLIMB_SPEED + 4);
      speed = Math.min(speed, Math.max(0, (dog.front - 9) * 0.9));
    }
    dog.speed = approach(dog.speed, speed, speed < dog.speed ? 22 : 12);
    dog.vz = approach(dog.vz, vz, 30);
    dog.h += dog.vz * dt;
    if (landing && dog.h <= dog.surf + 0.2) {
      Object.assign(dog, { flying: false, takeoff: false, h: dog.surf, vz: 0, speed: 0, target: null, released: false });
      toast(dog.surf - dog.street > 2.5 ? "Posé en hauteur. Appuie encore sur ⬇️ pour descendre dans la rue." : "L'aigle est au sol 🦅");
    }
    else dog.h = C.Math.clamp(dog.h, dog.surf + 0.2, dog.street + 600);
    if (dog.speed > 0.02) moveForward(dog.speed * dt);
    // Il bat fort des ailes pour monter ou rester sur place, et plane quand il va vite ou descend.
    const hover = 1 - Math.min(1, dog.speed / WALK_SPEED);
    dog.effort = C.Math.clamp(0.25 + 0.55 * hover + dog.vz / CLIMB_SPEED * 0.7
      + (speed > dog.speed + 1 ? 0.4 : 0) - (dog.speed > WALK_SPEED + 4 ? 0.2 : 0), 0, 1);
  }
  const k = Math.min(1, dt * 4);
  dog.bank += ((dog.flying ? dog.turn * (0.15 + 0.5 * Math.min(1, dog.speed / WALK_SPEED)) : 0) - dog.bank) * k;
  dog.pitch += ((dog.flying ? C.Math.clamp(dog.vz / 45 + 0.12 * (1 - Math.min(1, dog.speed / WALK_SPEED)), -0.35, 0.45) : 0) - dog.pitch) * k;
  dog.drawH += (dog.h - dog.drawH) * Math.min(1, dt * 12);
}

// ---------- Boucle principale ----------
function update() {
  const now = performance.now();
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (!dogModel) return;

  if (!dog.grounded) {
    // On attend que la ville soit chargée sous l'aigle.
    const waited = now - dog.waitSince;
    if (waited > 1500 && (tileset.tilesLoaded || waited > 12000)) {
      const g = topGroundAt(dog.lon, dog.lat);
      if (g !== undefined) {
        dog.surf = dog.street = g;
        dog.h = dog.drawH = g + CRUISE_ALT; dog.grounded = true;
        setLoading(null);
      } else if (waited > 25000) {
        setLoading(null);
        toast("Le sol n'est pas encore chargé… vérifie ta connexion.", 4000);
        dog.waitSince = now - 10000;
      }
    }
  } else {
    fly(dt);
  }

  // Place le modèle
  const pos = cartesianAt(dog.lon, dog.lat, dog.drawH);
  const hpr = new C.HeadingPitchRoll(dog.heading - Math.PI / 2, -dog.pitch, dog.bank);
  C.Transforms.headingPitchRollToFixedFrame(pos, hpr, C.Ellipsoid.WGS84, undefined, dogModel.modelMatrix);

  if (aigle) aigle.update(dt, { flying: dog.flying, effort: dog.effort, turn: dog.turn, cry: now < dog.barkUntil || isFiring() });

  updateFire();
  updateDrops(dt);
  rayBudget = peopleTick % 2 === 0 ? 1 : 0; // un sondage toutes les deux images au plus
  updatePeople(dt);
  fps = fps * 0.95 + (1 / Math.max(dt, 0.001)) * 0.05;
  updateCamera(dt);
  updateStatus();
}

function lerpAngle(a, b, t) {
  const d = C.Math.negativePiToPi(b - a);
  return a + d * t;
}

// Si un immeuble cache l'aigle, la caméra se relève par paliers jusqu'à le voir, puis redescend dès que c'est possible.
const LIFT_STEP = C.Math.toRadians(14);
let lift = 0, liftGoal = 0, liftTimer = 0, liftTestLower = false;
function hiddenAt(target, pitch) {
  const heading = cam.heading + cam.yawOffset;
  const enu = C.Transforms.eastNorthUpToFixedFrame(target);
  const back = Math.cos(pitch);
  const dir = C.Matrix4.multiplyByPointAsVector(enu,
    new C.Cartesian3(-Math.sin(heading) * back, -Math.cos(heading) * back, -Math.sin(pitch)), new C.Cartesian3());
  const hit = pickRay(target, dir);
  return !!(hit && hit.position && C.Cartesian3.distance(hit.position, target) < cam.range);
}
function liftCamera(dt, target, basePitch) {
  liftTimer += dt;
  if (dog.drawH - dog.street > 60) liftGoal = 0;
  else if (dog.grounded && liftTimer > 0.22) {
    liftTimer = 0;
    const max = Math.max(0, C.Math.toRadians(88) + basePitch);
    if (!liftTestLower) {
      if (hiddenAt(target, basePitch - liftGoal)) liftGoal = Math.min(max, liftGoal + LIFT_STEP);
      else liftTestLower = liftGoal > 0;
    } else {
      if (!hiddenAt(target, basePitch - Math.max(0, liftGoal - LIFT_STEP))) liftGoal = Math.max(0, liftGoal - LIFT_STEP);
      liftTestLower = false;
    }
  }
  lift += (liftGoal - lift) * Math.min(1, dt * 4);
}

function updateCamera(dt) {
  const moving = Math.abs(dog.speed) > 0.1;
  if (moving) cam.yawOffset *= Math.max(0, 1 - dt * 1.2);
  cam.heading = lerpAngle(cam.heading, dog.heading, Math.min(1, dt * 3));
  cam.range += (cam.targetRange - cam.range) * Math.min(1, dt * 6);
  const target = cartesianAt(dog.lon, dog.lat, dog.drawH + 4.5);
  // Près du sol, la caméra passe au-dessus des toits au lieu d'entrer dans l'immeuble de derrière.
  const low = 1 - C.Math.clamp((dog.drawH - dog.street) / 25, 0, 1);
  const base = cam.pitch - low * C.Math.toRadians(20);
  if (!cam.sky) liftCamera(dt, target, base);
  const pitch = Math.max(base - lift, C.Math.toRadians(-89));
  if (cam.sky) {
    viewer.camera.lookAt(target, new C.HeadingPitchRange(cam.heading + cam.yawOffset, C.Math.toRadians(-60), cam.skyRange || 900));
  } else {
    viewer.camera.lookAt(target, new C.HeadingPitchRange(cam.heading + cam.yawOffset, pitch, cam.range));
  }
}

let fps = 60;
const COMPASS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
let statusTimer = 0;
function updateStatus() {
  if (++statusTimer % 10) return;
  const deg = (C.Math.toDegrees(dog.heading) % 360 + 360) % 360;
  const dir = COMPASS[Math.round(deg / 45) % 8];
  const kmh = Math.abs(dog.speed) * 3.6;
  const dist = walked < 1000 ? `${walked.toFixed(0)} m` : `${(walked / 1000).toFixed(2)} km`;
  const alt = dog.flying ? `${Math.max(0, dog.h - dog.street).toFixed(0)} m de haut` : "posé";
  ui.status.innerHTML =
    `🦅 ${kmh.toFixed(0)} km/h · ${alt} · cap ${dir} · 🔥 ${burned} · 💩 ${poopCount} (${poopHits} passant${poopHits > 1 ? "s" : ""} touché${poopHits > 1 ? "s" : ""})<br>` +
    `Distance parcourue : ${dist} · ${fps.toFixed(0)} img/s<br>` +
    `<span class="small">${C.Math.toDegrees(dog.lat).toFixed(5)}, ${C.Math.toDegrees(dog.lon).toFixed(5)}</span>`;
}

start().catch((err) => {
  console.error(err);
  showSetup("Erreur au démarrage : " + (err && err.message ? err.message : err));
});
