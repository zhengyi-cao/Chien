/* Pose de l'aigle, calculée à chaque image : battement d'ailes, vol plané, ailes repliées au sol.
 * Le modèle (models/aigle.glb) est créé par outils/creer_aigle.py ; chaque plume de vol est un nœud. */
"use strict";
class Aigle {
  // Angles des ailes [épaule, coude, poignet] ouvertes et repliées (rotation dans le plan de l'aile).
  static OPEN = [0.10, -0.24, 0.20];
  static FOLD = [1.35, -2.55, 2.62];

  constructor(model) {
    this.model = model;
    this.nodes = {};
    this.phase = 0;
    this.spread = 0;   // 0 = ailes repliées, 1 = ailes ouvertes
    this.amp = 0;      // amplitude du battement
    this.time = 0;
    this.headYaw = 0;
    this.turn = 0;
  }

  set(name, rx, ry, rz, move, scaleZ) {
    const C = Cesium;
    let n = this.nodes[name];
    if (!n) {
      const node = this.model.getNode(name);
      const o = C.Matrix4.getTranslation(node.originalMatrix, new C.Cartesian3());
      n = this.nodes[name] = { node, o };
    }
    const M = C.Matrix3;
    const r = M.fromRotationZ(rz);
    M.multiply(r, M.fromRotationY(ry), r);
    M.multiply(r, M.fromRotationX(rx), r);
    const t = move ? C.Cartesian3.add(n.o, move, new C.Cartesian3()) : n.o;
    if (scaleZ !== undefined) M.multiplyByScale(r, new C.Cartesian3(1, 1, scaleZ), r);
    n.node.matrix = C.Matrix4.fromRotationTranslation(r, t);
  }

  /** s : { flying, effort (0 plané … 1 battement fort), turn (-1…1), cry } */
  update(dt, s) {
    const C = Cesium, mix = C.Math.lerp, ease = (k) => 1 - Math.exp(-dt * k);
    this.time += dt;
    this.spread += ((s.flying ? 1 : 0) - this.spread) * ease(5);
    this.amp += ((s.flying ? 0.05 + 0.6 * s.effort : 0) - this.amp) * ease(3);
    this.turn += (s.turn - this.turn) * ease(4);
    this.phase += dt * (3.2 + 4.2 * s.effort);
    const w = this.spread, a = this.amp, ph = this.phase;

    // Corps et tête : penché vers l'avant en vol, redressé une fois posé.
    const pitch = -0.55 * (1 - w);
    const bob = -Math.sin(ph) * a * 0.05 * w;
    this.set("corps", pitch, 0, 0, new C.Cartesian3(0, bob, 0));
    const look = w < 0.5 ? 0.7 * Math.sin(this.time * 0.7) * Math.round(0.5 + 0.5 * Math.sin(this.time * 0.31)) : 0;
    this.headYaw += (look - this.turn * 0.5 - this.headYaw) * ease(6);
    this.set("tete", -pitch * 0.9 + 0.08 * w - (s.cry ? 0.35 : 0), this.headYaw, 0);

    // Queue : elle s'ouvre en éventail pour freiner et tourner.
    this.set("queue", 0.12 * (1 - w) + 0.12 * s.effort * w, 0, this.turn * 0.35 * w);
    const fan = 0.025 + (0.055 + 0.03 * s.effort) * w;
    for (let i = 0; i < 11; i++) this.set("queue" + i, 0, -(i - 5) * fan, 0);

    const O = Aigle.OPEN, F = Aigle.FOLD;
    const chain = (T, k) => T.slice(0, k + 1).reduce((x, y) => x + y, 0);
    const up = Math.max(0, Math.cos(ph)) * a; // l'aile se plie un peu en remontant
    for (const [S, m] of [["G", 1], ["D", -1]]) {
      const flap = [0.10 + a * Math.sin(ph), 0.02 + a * 0.45 * Math.sin(ph - 0.5), 0.05 + a * 0.75 * Math.sin(ph - 1.0)];
      const bend = [up * 0.15, -up * 0.45, up * 0.75];
      const j = [0, 1, 2].map((k) => mix(F[k], O[k] + bend[k], w));
      this.set("bras" + S, 0, m * j[0], m * mix(-1.30, flap[0], w), new C.Cartesian3(m * 0.055 * (1 - w), 0.02 * (1 - w), 0));
      this.set("avantbras" + S, 0, m * j[1], m * flap[1] * w);
      this.set("main" + S, 0, m * j[2], m * flap[2] * w);
      // Les petites plumes se tassent quand l'aile est repliée.
      [["bras", 0.35], ["avantbras", 0.55], ["main", 0.7]].forEach(([nom, k]) => this.set("couv_" + nom + S, 0, 0, 0, undefined, mix(k, 1, w)));
      const plumes = (nom, n, seg, ouvert, plie) => {
        for (let i = 0; i < n; i++) {
          const local = mix(plie(i) - chain(F, seg), ouvert(i) - chain(O, seg), w);
          this.set(nom + S + i, 0, m * local, 0);
        }
      };
      plumes("ter", 4, 0, () => 0.02, (i) => 0.05 - 0.02 * i);
      plumes("sec", 9, 1, (i) => -0.02 - 0.022 * i, (i) => 0.10 - 0.015 * i);
      plumes("pri", 10, 2, (i) => -0.24 - 0.125 * i, (i) => 0.06 - 0.008 * i);
      // Pattes repliées vers l'arrière en vol.
      this.set("patte" + S, 1.35 * w, 0, 0, new C.Cartesian3(0, 0.09 * w, -0.04 * w));
    }
  }
}
