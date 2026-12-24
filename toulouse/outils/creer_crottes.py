"""Fabrique app/models/crotte.glb et app/models/flaque.glb (modèles originaux, unité = mètre)."""
import json, struct, sys, numpy as np
def write(path, v, f, color, rough):
    v, f = np.asarray(v, "<f4"), np.asarray(f, "<u4")
    n = np.zeros_like(v); t = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for k in range(3): np.add.at(n, f[:, k], t)
    n = (n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)).astype("<f4")
    parts = [v.tobytes(), n.tobytes(), f.tobytes()]; off = np.cumsum([0] + [len(p) for p in parts])
    js = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
          "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1}, "indices": 2, "material": 0}]}],
          "materials": [{"doubleSided": True, "pbrMetallicRoughness": {"baseColorFactor": color, "metallicFactor": 0, "roughnessFactor": rough}}],
          "accessors": [{"bufferView": 0, "componentType": 5126, "count": len(v), "type": "VEC3", "min": v.min(0).tolist(), "max": v.max(0).tolist()},
                        {"bufferView": 1, "componentType": 5126, "count": len(v), "type": "VEC3"},
                        {"bufferView": 2, "componentType": 5125, "count": f.size, "type": "SCALAR"}],
          "bufferViews": [{"buffer": 0, "byteOffset": int(off[i]), "byteLength": len(parts[i])} for i in range(3)], "buffers": [{"byteLength": int(off[3])}]}
    b = b"".join(parts); j = json.dumps(js).encode(); j += b" " * (-len(j) % 4)
    open(path, "wb").write(struct.pack("<4sII", b"glTF", 2, 28 + len(j) + len(b)) + struct.pack("<I4s", len(j), b"JSON") + j + struct.pack("<I4s", len(b), b"BIN\0") + b)
def quads(a, b): return [q for i in range(a - 1) for j in range(b) for p, r in [(i * b + j, i * b + (j + 1) % b)] for q in ((p, p + b, r), (r, p + b, r + b))]
# crotte : boudin en spirale qui s'affine vers le haut (diamètre ~1, hauteur ~1)
N, K = 90, 12; v = []
for t in np.linspace(0, 1, N):
    a = t * 2 * np.pi * 3.1; R = .36 * (1 - t) ** .8; r = .20 * (1 - t) ** .6 * min(1, .3 + t * 14) + .004
    c = np.array([R * np.cos(a), .16 + .78 * t, R * np.sin(a)]); out = np.array([np.cos(a), 0, np.sin(a)])
    v += [c + r * (np.cos(q) * out + np.sin(q) * np.array([0, 1, 0])) for q in np.linspace(0, 2 * np.pi, K, endpoint=False)]
write(sys.argv[1] + "/crotte.glb", v, quads(N, K), [.16, .065, .02, 1], .45)
# flaque : disque irrégulier légèrement bombé (rayon ~1)
rng = np.random.default_rng(2); K = 40; q = np.linspace(0, 2 * np.pi, K, endpoint=False)
edge = 1 + sum(rng.uniform(.04, .12) * np.cos(k * q + rng.uniform(0, 6)) for k in (2, 3, 5, 7)); v = []
for s, y in ((.02, .10), (.5, .09), (.85, .06), (1, -.05)): v += list(np.c_[s * edge * np.cos(q), np.full(K, y), s * edge * np.sin(q)])
write(sys.argv[1] + "/flaque.glb", v, quads(4, K), [1, 1, 1, 1], .15)
