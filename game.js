/* Promenade à Bussy-Saint-Georges : un chien en 3D dans la vraie ville.
 * Moteur : CesiumJS. Ville : Google Photorealistic 3D Tiles (via Cesium ion) ou OSM Buildings.
 * Chien : « Shiba Inu » du pack Ultimate Animated Animals de Quaternius (CC0). */
"use strict";
const C = Cesium;

// ---------- Réglages ----------
const STORE = { token: "bussy.ionToken", mode: "bussy.mode", gkey: "bussy.googleKey", last: "bussy.lastPos" };
const DOG_SCALE = 7;                    // chien GÉANT : ~22 m de haut à la tête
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
const cam = { heading: 0, yawOffset: 0, pitch: C.Math.toRadians(-16), range: 70, targetRange: 70, sky: false };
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
      tileset = await C.createGooglePhotorealistic3DTileset(apiOpts, { maximumScreenSpaceError: IS_TOUCH ? 24 : 12 });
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
    url: "models/chien.glb", scale: DOG_SCALE, minimumPixelSize: 0,
    shadows: C.ShadowMode.DISABLED, modelMatrix: C.Matrix4.IDENTITY,
  });
  scene.primitives.add(dogModel);
  dogModel.readyEvent.addEventListener(() => setAnim("Idle"));

  // Repère orange au-dessus du chien, visible en vue du ciel.
  viewer.entities.add({
    position: new C.CallbackPositionProperty(() => cartesianAt(dog.lon, dog.lat, dog.drawH + 28), false),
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
        cam.targetRange = cam.targetRange < 50 ? 70 : cam.targetRange < 100 ? 150 : 40;
        cam.yawOffset = 0; cam.pitch = C.Math.toRadians(-16); cam.sky = false;
        break;
      case "b":
        collisions = !collisions;
        ui.collision.textContent = collisions ? "activés" : "désactivés";
        toast(collisions ? "Le chien ne traverse plus les murs" : "Le chien peut traverser les murs");
        break;
      case "h": ui.help.classList.toggle("hidden"); break;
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
  if (cam.sky) cam.skyRange = C.Math.clamp((cam.skyRange || 600) * f, 150, 4000);
  else cam.targetRange = C.Math.clamp(cam.targetRange * f, 25, 600);
}

// Boutons tactiles : maintenir = touche enfoncée.
function setupTouch() {
  document.querySelectorAll("#pad .tbtn").forEach((btn) => {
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
    name, multiplier,
    loop: loop ? C.ModelAnimationLoop.REPEAT : C.ModelAnimationLoop.NONE,
  });
}

let audioCtx = null;
function bark() {
  dog.barkUntil = performance.now() + 1300;
  setAnim("Attack", 0.9, false);
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = audioCtx.currentTime;
    [0, 0.45].forEach((delay) => {
      const t = t0 + delay;
      const osc = audioCtx.createOscillator();
      const filter = audioCtx.createBiquadFilter();
      const gain = audioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(190, t);
      osc.frequency.exponentialRampToValueAtTime(60, t + 0.3);
      filter.type = "lowpass"; filter.frequency.value = 700; filter.Q.value = 6;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      osc.connect(filter).connect(gain).connect(audioCtx.destination);
      osc.start(t); osc.stop(t + 0.36);
    });
  } catch (_) { /* pas de son, tant pis */ }
}

// ---------- Sol et murs ----------
const scratchRay = new C.Ray();
function cartesianAt(lon, lat, h, result) { return C.Cartesian3.fromRadians(lon, lat, h, C.Ellipsoid.WGS84, result); }

function pickRay(origin, direction) {
  C.Cartesian3.clone(origin, scratchRay.origin);
  C.Cartesian3.normalize(direction, scratchRay.direction);
  try { return scene.pickFromRay(scratchRay, [dogModel], 0.15); } catch (_) { return undefined; }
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
  try { h = scene.sampleHeight(new C.Cartographic(lon, lat), [dogModel], 0.3); } catch (_) { return undefined; }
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
  const g = groundAt(nLon, nLat, dog.h);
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
    if (now < dog.barkUntil) { /* on laisse finir l'aboiement */ }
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
  const target = cartesianAt(dog.lon, dog.lat, dog.drawH + 12);
  if (cam.sky) {
    viewer.camera.lookAt(target, new C.HeadingPitchRange(cam.heading + cam.yawOffset, C.Math.toRadians(-60), cam.skyRange || 600));
  } else {
    viewer.camera.lookAt(target, new C.HeadingPitchRange(cam.heading + cam.yawOffset, cam.pitch, cam.range));
  }
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
let statusTimer = 0;
function updateStatus() {
  if (++statusTimer % 10) return;
  const deg = (C.Math.toDegrees(dog.heading) % 360 + 360) % 360;
  const dir = COMPASS[Math.round(deg / 45) % 8];
  const kmh = Math.abs(dog.speed) * 3.6;
  const dist = walked < 1000 ? `${walked.toFixed(0)} m` : `${(walked / 1000).toFixed(2)} km`;
  ui.status.innerHTML =
    `🐾 ${kmh.toFixed(1)} km/h · cap ${dir}<br>` +
    `Distance parcourue : ${dist}<br>` +
    `<span class="small">${C.Math.toDegrees(dog.lat).toFixed(5)}, ${C.Math.toDegrees(dog.lon).toFixed(5)}</span>`;
}

start().catch((err) => {
  console.error(err);
  showSetup("Erreur au démarrage : " + (err && err.message ? err.message : err));
});
