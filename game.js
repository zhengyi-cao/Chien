/* Monstre géant à Bussy-Saint-Georges : un monstre 3D crache du feu dans la vraie ville.
 * Moteur : CesiumJS. Ville : Google Photorealistic 3D Tiles (via Cesium ion) ou OSM Buildings.
 * Monstre : « T-Rex » du pack Animated Dinosaurs de Quaternius (CC0), repeint.
 * Passants : pack Ultimate Modular Men de Quaternius (CC0). */
"use strict";
const C = Cesium;

// ---------- Réglages ----------
const STORE = { token: "bussy.ionToken", mode: "bussy.mode", gkey: "bussy.googleKey", last: "bussy.lastPos" };
const DOG_SCALE = 2.2;                  // monstre GÉANT : ~33 m de haut, ~70 m de long
const MOUTH_FWD = 13.8 * DOG_SCALE;     // position de la gueule (devant le centre)
const MOUTH_UP = 11.2 * DOG_SCALE;      // hauteur de la gueule
const ANIM = { Idle: "Armature|TRex_Idle", Walk: "Armature|TRex_Walk", Gallop: "Armature|TRex_Run", Attack: "Armature|TRex_Attack" };
const PEOPLE_FILES = ["business-man", "beach-character", "farmer", "hoodie-character", "worker"];
const PEOPLE_COUNT = IS_TOUCH_EARLY() ? 12 : 24;     // nombre maximum de passants chargés
const PEOPLE_LEVELS = [0, 6, 12, 24];                 // touche P : aucun / peu / moyen / beaucoup
let peopleWanted = Number(localStorage.getItem("bussy.people") ?? (IS_TOUCH_EARLY() ? 6 : 8));
let rayBudget = 0;                                    // sondages du sol autorisés pour les passants (par image)
let moveGroundTimer = 0;
function IS_TOUCH_EARLY() { return matchMedia("(pointer: coarse)").matches || "ontouchstart" in window; }
const DOG_HEADING_OFFSET = C.Math.toRadians(0); // pour que le museau pointe vers l'avant
const WALK_SPEED = 9;                   // m/s (~32 km/h, pas de géant)
const RUN_SPEED = 28;                   // m/s (~100 km/h)
const TURN_RATE = C.Math.toRadians(120);
const STEP_UP = 0.9;                    // marche maximale franchissable (m)

const PLACES = [
  { name: "🚉 Gare RER A", lat: 48.83655, lon: 2.70905, heading: 330 },
  { name: "⛪ Vieux bourg (place du Clos St-Georges)", lat: 48.841426, lon: 2.704343, heading: 0 },
  { name: "🏠 Point de départ", lat: 48.83655, lon: 2.70905, heading: 330 },
];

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
let viewer, scene, dogModel, tileset;
const keys = new Set();
const dog = { lon: 0, lat: 0, h: 0, drawH: 0, heading: 0, speed: 0, grounded: false, waitSince: 0, anim: "", barkUntil: 0 };
const cam = { heading: 0, yawOffset: 0, pitch: C.Math.toRadians(-22), range: 160, targetRange: 160, sky: false };
let collisions = false; // un géant traverse les immeubles
window.__game = { dog, cam, get scene() { return scene; }, get model() { return dogModel; } };
let walked = 0;
let lastFrame = performance.now();
let regroundTimer = 0;

// ---------- Démarrage ----------
async function start() {
  const token = localStorage.getItem(STORE.token) || "";
  const gkey = localStorage.getItem(STORE.gkey) || "";
  const testMode = location.hash === "#test"; // mode d'essai hors-ligne (développement)
  const mode = testMode ? "test" : localStorage.getItem(STORE.mode) || "google";
  if (!token && !gkey && !testMode) return showSetup();
  if (mode === "osm" && !token) return showSetup("Le mode « Légère » a besoin d'un jeton Cesium ion.");

  setLoading("Chargement de Bussy-Saint-Georges…");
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

  // Midi en France aujourd'hui : belle lumière pour le chien.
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
    else { tileset = { tilesLoaded: true, tileFailed: new C.Event() }; scene.globe.show = false; addTestWall(); }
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

  // Le chien
  dogModel = await C.Model.fromGltfAsync({
    url: "models/monstre.glb", scale: DOG_SCALE, minimumPixelSize: 0,
    shadows: C.ShadowMode.DISABLED, modelMatrix: C.Matrix4.IDENTITY,
  });
  scene.primitives.add(dogModel);
  dogModel.readyEvent.addEventListener(() => setAnim("Idle"));
  excludeList.push(dogModel);
  setupFire();
  setupPeople();

  // Repère orange au-dessus du chien, visible en vue du ciel.
  viewer.entities.add({
    position: new C.CallbackPositionProperty(() => cartesianAt(dog.lon, dog.lat, dog.drawH + 45), false),
    point: {
      pixelSize: 14, color: C.Color.ORANGE, outlineColor: C.Color.WHITE, outlineWidth: 2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      show: new C.CallbackProperty(() => cam.sky, false),
    },
  });

  // Position de départ : dernière position connue, sinon la gare.
  let startPlace = PLACES[0];
  try {
    const last = JSON.parse(localStorage.getItem(STORE.last) || "null");
    if (last && Math.abs(last.lat - 48.84) < 0.2 && Math.abs(last.lon - 2.70) < 0.2) startPlace = last;
  } catch (_) { /* ignore */ }
  placeDog(startPlace);

  setupControls();
  buildPlaceButtons();
  ui.hud.classList.remove("hidden");
  scene.preUpdate.addEventListener(update);
  setInterval(saveLastPosition, 5000);
}

// Mur d'essai (mode #test uniquement) : 4 m au nord du point de départ.
function addTestWall() {
  const p = PLACES[0];
  viewer.entities.add({ // sol plat
    position: C.Cartesian3.fromDegrees(p.lon, p.lat, -0.5),
    box: { dimensions: new C.Cartesian3(300, 300, 1), material: C.Color.DARKOLIVEGREEN },
  });
  viewer.entities.add({ // marche de 40 cm, 8 m à l'est
    position: C.Cartesian3.fromDegrees(p.lon + 8 / 73300, p.lat, 0.2),
    box: { dimensions: new C.Cartesian3(4, 30, 0.4), material: C.Color.GRAY },
  });
  viewer.entities.add({
    position: C.Cartesian3.fromDegrees(p.lon, p.lat + 4 / 111320, 1.5),
    box: { dimensions: new C.Cartesian3(20, 0.5, 3), material: C.Color.BROWN },
  });
}

function placeDog(p) {
  dog.lon = C.Math.toRadians(p.lon);
  dog.lat = C.Math.toRadians(p.lat);
  dog.heading = C.Math.toRadians(p.heading || 0);
  dog.h = p.h !== undefined ? p.h : 80; // provisoire, en attendant le sol
  dog.drawH = dog.h;
  dog.speed = 0;
  dog.grounded = false;
  dog.waitSince = performance.now();
  cam.heading = dog.heading;
  cam.yawOffset = 0;
  setLoading("Le chien arrive à " + (p.name || "sa dernière position") + "…");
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
        toast(cam.sky ? "Vue du ciel (double-clic pour déplacer le chien)" : "Vue du chien");
        break;
      case "c":
        cam.targetRange = cam.targetRange < 120 ? 160 : cam.targetRange < 250 ? 320 : 100;
        cam.yawOffset = 0; cam.pitch = C.Math.toRadians(-22); cam.sky = false;
        break;
      case "b":
        collisions = !collisions;
        ui.collision.textContent = collisions ? "activés" : "désactivés";
        toast(collisions ? "Le chien ne traverse plus les murs" : "Le chien peut traverser les murs");
        break;
      case "h": ui.help.classList.toggle("hidden"); break;
      case "p": {
        const i = PEOPLE_LEVELS.indexOf(peopleWanted);
        peopleWanted = PEOPLE_LEVELS[(i + 1) % PEOPLE_LEVELS.length];
        if (peopleWanted > PEOPLE_COUNT) peopleWanted = 0;
        localStorage.setItem("bussy.people", String(peopleWanted));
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
    dog.grounded = true; dog.speed = 0;
    toast("Hop ! Le chien est arrivé 🐕");
  });
  canvas.setAttribute("tabindex", "0");
  canvas.focus();
}

function zoomBy(f) {
  if (cam.sky) cam.skyRange = C.Math.clamp((cam.skyRange || 900) * f, 200, 4000);
  else cam.targetRange = C.Math.clamp(cam.targetRange * f, 50, 900);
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

// ---------- Animations et aboiement ----------
function setAnim(name, multiplier = 1, loop = true) {
  if (!dogModel || !dogModel.ready) return;
  const key = name + ":" + multiplier.toFixed(1);
  if (dog.anim === key) return;
  dog.anim = key;
  dogModel.activeAnimations.removeAll();
  dogModel.activeAnimations.add({
    name: ANIM[name] || name, multiplier,
    loop: loop ? C.ModelAnimationLoop.REPEAT : C.ModelAnimationLoop.NONE,
  });
}

let audioCtx = null;
function bark() { // rugissement
  dog.barkUntil = performance.now() + 1600;
  setAnim("Attack", 0.8, false);
  scarePeople(160);
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t = audioCtx.currentTime;
    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuffer();
    const osc = audioCtx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(110, t);
    osc.frequency.linearRampToValueAtTime(160, t + 0.5);
    osc.frequency.exponentialRampToValueAtTime(45, t + 1.6);
    const filter = audioCtx.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = 900; filter.Q.value = 3;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.7, t + 0.15);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    const ng = audioCtx.createGain(); ng.gain.value = 0.5;
    osc.connect(filter); noise.connect(ng).connect(filter);
    filter.connect(gain).connect(audioCtx.destination);
    osc.start(t); osc.stop(t + 1.7); noise.start(t); noise.stop(t + 1.7);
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
    startScale: 1.0, endScale: 7.0,
    minimumParticleLife: 0.8, maximumParticleLife: 1.3,
    minimumSpeed: 40, maximumSpeed: 55,
    imageSize: new C.Cartesian2(5, 5), sizeInMeters: true,
    emissionRate: 0, lifetime: 16, loop: true,
    emitter: new C.ConeEmitter(C.Math.toRadians(9)),
  }));
}
function isFiring() { return keys.has("f") && dog.grounded; }
const scratchM3 = new C.Matrix3();
function updateFire() {
  if (!fire) return;
  const on = isFiring();
  fire.emissionRate = on ? (IS_TOUCH ? 90 : 160) : 0;
  // gueule du monstre
  const enu = C.Transforms.eastNorthUpToFixedFrame(cartesianAt(dog.lon, dog.lat, dog.drawH));
  const sh = Math.sin(dog.heading), ch = Math.cos(dog.heading);
  const local = new C.Cartesian3(sh * MOUTH_FWD, ch * MOUTH_FWD, MOUTH_UP);
  const mouth = C.Matrix4.multiplyByPoint(enu, local, new C.Cartesian3());
  C.Transforms.eastNorthUpToFixedFrame(mouth, C.Ellipsoid.WGS84, fire.modelMatrix);
  // le cône (axe +Z) vise devant et un peu vers le bas
  const z = C.Cartesian3.normalize(new C.Cartesian3(sh, ch, -0.3), new C.Cartesian3());
  const x = C.Cartesian3.normalize(C.Cartesian3.cross(z, C.Cartesian3.UNIT_Z, new C.Cartesian3()), new C.Cartesian3());
  const y = C.Cartesian3.cross(z, x, new C.Cartesian3());
  C.Matrix3.setColumn(scratchM3, 0, x, scratchM3);
  C.Matrix3.setColumn(scratchM3, 1, y, scratchM3);
  C.Matrix3.setColumn(scratchM3, 2, z, scratchM3);
  fire.emitterModelMatrix = C.Matrix4.fromRotationTranslation(scratchM3, C.Cartesian3.ZERO);
  if (on) {
    if (!dog.anim.startsWith("Attack")) setAnim("Attack", 0.5, true);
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
function enuDelta(p) { // vecteur (est, nord) du monstre vers le passant, en mètres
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
  // devant le monstre de préférence, entre 60 et 260 m
  const ang = dog.heading + (Math.random() - 0.5) * Math.PI * 1.6;
  const dist = 60 + Math.random() * 200;
  const [lon, lat] = offsetLL(dog.lon, dog.lat, Math.sin(ang) * dist, Math.cos(ang) * dist);
  const g = groundAt(lon, lat, dog.h);
  if (g === undefined || Math.abs(g - dog.h) > 10) return false; // pas dans une rue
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
  for (const p of people) {
    if (p.state === "hidden" || p.state === "down") continue;
    const [e, n] = enuDelta(p);
    const fwd = e * Math.sin(dog.heading) + n * Math.cos(dog.heading);
    const side = Math.abs(e * Math.cos(dog.heading) - n * Math.sin(dog.heading));
    if (fwd > MOUTH_FWD * 0.6 && fwd < MOUTH_FWD + 90 && side < 6 + (fwd - MOUTH_FWD) * 0.2) knockDown(p);
    else if (Math.hypot(e, n) < 200 && p.state !== "flee") p.state = "flee";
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
    if (d > 380) { p.state = "hidden"; p.model.show = false; continue; }
    // écrasé sous les pattes ?
    if (p.state !== "down" && d < 9 * DOG_SCALE && Math.abs(dog.speed) > 0.5) knockDown(p);
    if (p.state === "down") {
      p.timer -= dt;
      if (p.timer < 0) { p.state = "hidden"; p.model.show = false; }
    } else {
      if (p.state === "walk" || p.state === "idle") {
        if (d < 110) p.state = "flee";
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
        if (d > 260) p.state = "walk";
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

function pickRay(origin, direction) {
  C.Cartesian3.clone(origin, scratchRay.origin);
  C.Cartesian3.normalize(direction, scratchRay.direction);
  try { return scene.pickFromRay(scratchRay, excludeList, 0.15); } catch (_) { return undefined; }
}

// Cherche le sol sous (lon, lat) en partant juste au-dessus de la hauteur actuelle :
// le chien passe ainsi sous les arbres au lieu de grimper dessus.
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

// Sol « vu du ciel » (le plus haut), utilisé quand on arrive à un nouvel endroit.
function topGroundAt(lon, lat) {
  let h;
  try { h = scene.sampleHeight(new C.Cartographic(lon, lat), excludeList, 0.3); } catch (_) { return undefined; }
  // Bussy est entre ~80 et ~200 m au-dessus de l'ellipsoïde : on ignore les valeurs absurdes.
  return h !== undefined && h > -200 && h < 1500 ? h : undefined;
}

function blockedByWall(dirSign) {
  const origin = cartesianAt(dog.lon, dog.lat, dog.h + 3);
  const enu = C.Transforms.eastNorthUpToFixedFrame(origin);
  const local = new C.Cartesian3(Math.sin(dog.heading) * dirSign, Math.cos(dog.heading) * dirSign, 0);
  const dir = C.Matrix4.multiplyByPointAsVector(enu, local, new C.Cartesian3());
  const hit = pickRay(origin, dir);
  if (!hit || !hit.position) return false;
  return C.Cartesian3.distance(hit.position, origin) < 10 + Math.abs(dog.speed) * 0.05;
}

function tryMove(dist) {
  const sign = Math.sign(dist);
  if (collisions && blockedByWall(sign)) { dog.speed = 0; return; }
  const R = 6378137;
  const north = Math.cos(dog.heading) * dist;
  const east = Math.sin(dog.heading) * dist;
  const nLat = dog.lat + north / R;
  const nLon = dog.lon + east / (R * Math.cos(dog.lat));
  // le sol sous le monstre n'est sondé que ~7 fois par seconde (opération coûteuse)
  moveGroundTimer += Math.abs(dist) / Math.max(Math.abs(dog.speed), 0.1);
  let g;
  if (moveGroundTimer > 0.15) { moveGroundTimer = 0; g = groundAt(nLon, nLat, dog.h); }
  if (g !== undefined) {
    if (collisions && g - dog.h > STEP_UP) { dog.speed = 0; return; }
    dog.h = g;
  }
  dog.lon = nLon; dog.lat = nLat;
  walked += Math.abs(dist);
}

// ---------- Boucle principale ----------
function update() {
  const now = performance.now();
  const dt = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (!dogModel) return;

  if (!dog.grounded) {
    // On attend que la ville soit chargée sous le chien.
    const waited = now - dog.waitSince;
    if (waited > 1500 && (tileset.tilesLoaded || waited > 12000)) {
      const g = topGroundAt(dog.lon, dog.lat);
      if (g !== undefined) {
        dog.h = g; dog.drawH = g; dog.grounded = true;
        setLoading(null);
      } else if (waited > 25000) {
        setLoading(null);
        toast("Le sol n'est pas encore chargé… vérifie ta connexion.", 4000);
        dog.waitSince = now - 10000;
      }
    }
  } else {
    // Clavier
    const run = keys.has("Shift");
    if (keys.has("ArrowLeft")) dog.heading -= TURN_RATE * dt;
    if (keys.has("ArrowRight")) dog.heading += TURN_RATE * dt;
    let target = 0;
    if (keys.has("ArrowUp")) target = run ? RUN_SPEED : WALK_SPEED;
    else if (keys.has("ArrowDown")) target = -WALK_SPEED * 0.6;
    const accel = target === 0 ? 10 : 6;
    dog.speed += C.Math.clamp(target - dog.speed, -accel * dt, accel * dt);
    if (Math.abs(dog.speed) > 0.02) tryMove(dog.speed * dt);
    else dog.speed = target === 0 ? 0 : dog.speed;

    // Recale régulièrement le chien sur le sol (les tuiles s'affinent en chargeant).
    regroundTimer += dt;
    if (regroundTimer > 0.4) {
      regroundTimer = 0;
      const g = groundAt(dog.lon, dog.lat, dog.h);
      if (g !== undefined && Math.abs(g - dog.h) < 3) dog.h = g;
    }
    dog.drawH += (dog.h - dog.drawH) * Math.min(1, dt * 12);

    // Animation selon la vitesse
    const turning = keys.has("ArrowLeft") || keys.has("ArrowRight");
    if (now < dog.barkUntil || isFiring()) { /* rugissement ou feu en cours */ }
    else if (dog.speed > WALK_SPEED + 0.5) setAnim("Gallop", 1);
    else if (dog.speed > 0.1) setAnim("Walk", 1.0);
    else if (dog.speed < -0.1) setAnim("Walk", 0.8);
    else if (turning) setAnim("Walk", 0.6);
    else setAnim("Idle", 1);
  }

  // Place le modèle
  const pos = cartesianAt(dog.lon, dog.lat, dog.drawH);
  const hpr = new C.HeadingPitchRoll(dog.heading - Math.PI / 2 + DOG_HEADING_OFFSET, 0, 0);
  C.Transforms.headingPitchRollToFixedFrame(pos, hpr, C.Ellipsoid.WGS84, undefined, dogModel.modelMatrix);

  updateFire();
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

function updateCamera(dt) {
  const moving = Math.abs(dog.speed) > 0.1;
  if (moving) cam.yawOffset *= Math.max(0, 1 - dt * 1.2);
  cam.heading = lerpAngle(cam.heading, dog.heading, Math.min(1, dt * 3));
  cam.range += (cam.targetRange - cam.range) * Math.min(1, dt * 6);
  const target = cartesianAt(dog.lon, dog.lat, dog.drawH + 30);
  if (cam.sky) {
    viewer.camera.lookAt(target, new C.HeadingPitchRange(cam.heading + cam.yawOffset, C.Math.toRadians(-60), cam.skyRange || 900));
  } else {
    viewer.camera.lookAt(target, new C.HeadingPitchRange(cam.heading + cam.yawOffset, cam.pitch, cam.range));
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
  ui.status.innerHTML =
    `🦖 ${kmh.toFixed(1)} km/h · cap ${dir} · 🔥 ${burned} passant${burned > 1 ? "s" : ""} renversé${burned > 1 ? "s" : ""}<br>` +
    `Distance parcourue : ${dist} · ${fps.toFixed(0)} img/s<br>` +
    `<span class="small">${C.Math.toDegrees(dog.lat).toFixed(5)}, ${C.Math.toDegrees(dog.lon).toFixed(5)}</span>`;
}

start().catch((err) => {
  console.error(err);
  showSetup("Erreur au démarrage : " + (err && err.message ? err.message : err));
});
