"""Fabrique app/models/aigle.glb : un aigle original (tête et queue blanches), plumes en nœuds séparés.
Repère glTF : +Z avant, +Y haut, +X gauche. Les poses (vol, plané, posé) sont calculées dans game.js."""
import json, struct, sys, numpy as np
rng = np.random.default_rng(4)
lin = lambda h: np.array([(int(h[i:i+2], 16) / 255) ** 2.2 for i in (1, 3, 5)])
BROWN, DARK, TAN, WHITE = lin("#6b4629"), lin("#2a1b12"), lin("#8a6038"), lin("#f4f0e6")
YELLOW, BLACK = lin("#f2b01e"), lin("#15120f")

class Mesh:
    def __init__(s): s.v, s.c, s.f = [], [], []
    def add(s, v, c, f):
        k = sum(map(len, s.v)); v = np.asarray(v, float)
        s.v.append(v); s.c.append(np.broadcast_to(c, v.shape).astype(float)); s.f.append(np.asarray(f, int) + k)
    def arrays(s):
        v, c, f = np.vstack(s.v), np.vstack(s.c), np.vstack(s.f)
        n = np.zeros_like(v); t = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        for k in range(3): np.add.at(n, f[:, k], t)
        return v, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9), np.clip(c, 0, 1), f

def grid(a, b, closed):
    return [q for i in range(a - 1) for j in range(b if closed else b - 1)
            for p, r in [((i * b + j), i * b + (j + 1) % b)] for q in ((p, r, p + b), (r, r + b, p + b))]

def loft(m, rings, color, n=16):
    """rings : (centre xyz, rayon horizontal, rayon vertical), le long de Z."""
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    v = np.vstack([np.c_[c[0] + rx * np.cos(a), c[1] + ry * np.sin(a), np.full(n, c[2])] for c, rx, ry in rings])
    m.add(v, color, grid(len(rings), n, True))

def tube(m, pts, radii, color, n=8):
    pts = np.asarray(pts, float); a = np.linspace(0, 2 * np.pi, n, endpoint=False); v = []
    for i, (p, r) in enumerate(zip(pts, radii)):
        d = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]; d /= np.linalg.norm(d)
        u = np.cross(d, [1, 0, 0] if abs(d[0]) < .9 else [0, 1, 0]); u /= np.linalg.norm(u); w = np.cross(d, u)
        v.append(p + r * (np.cos(a)[:, None] * u + np.sin(a)[:, None] * w))
    m.add(np.vstack(v), color, grid(len(pts), n, True))

def feather(m, L, W, base, tip=None, origin=(0, 0, 0), d=(0, 0, -1), up=(0, 1, 0), n=7, camber=.05, finger=0, bars=0):
    """Plume : ruban arrondi, axe légèrement en relief, dégradé vers la pointe."""
    d = np.asarray(d, float); d /= np.linalg.norm(d); up = np.asarray(up, float)
    side = np.cross(up, d); side /= np.linalg.norm(side); up = np.cross(d, side)
    tip = base if tip is None else tip; v, c = [], []; j = rng.uniform(.82, 1.18)
    for t in np.linspace(0, 1, n):
        w = W * min(1, .45 + 2.2 * t) * np.sqrt(max(0, 1 - max(0, (t - .72) / .28) ** 2)) * (1 - finger * max(0, t - .45))
        col = (base * (1 - t ** 2) + tip * t ** 2) * j * (1 - bars * (.5 + .5 * np.sin(t * 38)))
        for k, x in enumerate((-1, 0, 1)):
            v.append(np.asarray(origin) + d * L * t + side * x * w / 2 + up * (camber * L * (t * (1 - t)) * 1.5 + (0 if x else W * .06)))
            c.append(col * (.72 if x == 0 else 1.0))
    m.add(v, np.array(c), grid(n, 3, False))

nodes = []  # (nom, parent, translation, Mesh|None)
def node(name, parent, t, mesh=None): nodes.append((name, parent, list(map(float, t)), mesh))

# --- corps
prof = np.array([(-.42, .045, .035, .0), (-.32, .085, .07, .0), (-.18, .125, .115, -.01), (0, .155, .15, -.02),
                 (.14, .16, .16, -.02), (.26, .125, .13, 0), (.36, .085, .09, .03), (.41, .07, .075, .04)])  # z, rx, ry, y
def at(z): return [np.interp(z, prof[:, 0], prof[:, k]) for k in (1, 2, 3)]
body = Mesh()
loft(body, [((0, at(z)[2], z), at(z)[0], at(z)[1]) for z in np.linspace(-.42, .41, 22)], BROWN * .7)
for z in np.arange(.40, -.40, -.036):
    rx, ry, y = at(z); cnt = max(8, int(2 * np.pi * rx / .036)); off = rng.uniform(0, 1)
    for i in range(cnt):
        a = 2 * np.pi * (i + off) / cnt; nrm = np.array([np.cos(a), np.sin(a), 0.])
        col = WHITE * .95 if z > .335 else (BROWN * .55 + TAN * .45 if rng.random() < .25 else BROWN)
        feather(body, .085, .05, col, col * (1.0 if z > .335 else 1.5), (rx * .99 * nrm[0], y + ry * .99 * nrm[1], z + .02),
                (nrm[0] * .10, nrm[1] * .10, -1), nrm, n=5)
node("corps", "racine", (0, .5, 0), body)

# --- tête
hd = Mesh(); H = np.array([(-.03, .07, .075, 0), (.03, .078, .083, .012), (.09, .078, .08, .02), (.14, .062, .064, .018), (.18, .04, .042, .008)])
loft(hd, [((0, h[3], h[0]), h[1], h[2]) for h in H] + [((0, 0, .195), .015, .015)], WHITE * .9)
for z in np.arange(.15, -.04, -.024):
    rx, ry, y = [np.interp(z, H[:, 0], H[:, k]) for k in (1, 2, 3)]
    for i in range(16):
        a = 2 * np.pi * (i + rng.random() * .6) / 16; nrm = np.array([np.cos(a), np.sin(a), 0.])
        feather(hd, .055, .034, WHITE, WHITE, (rx * nrm[0], y + ry * nrm[1], z + .015), (nrm[0] * .13, nrm[1] * .13, -1), nrm, n=4)
loft(hd, [((0, .012, .150), .034, .040), ((0, .014, .185), .031, .036), ((0, .008, .220), .026, .031), ((0, -.006, .250), .019, .025),
          ((0, -.028, .270), .012, .020), ((0, -.055, .277), .005, .012), ((0, -.070, .275), .001, .002)], YELLOW, 12)
loft(hd, [((0, -.022, .150), .026, .012), ((0, -.022, .20), .020, .010), ((0, -.026, .235), .008, .005)], YELLOW * .75, 10)
for s in (1, -1):
    for r, x, col in ((.0155, .055, YELLOW), (.0095, .0645, BLACK)):
        a = np.linspace(0, np.pi, 7)
        loft(hd, [((s * x, .034, .118 - r * np.cos(q)), max(r * np.sin(q), 1e-4), max(r * np.sin(q), 1e-4)) for q in a], col, 10)
    tube(hd, [(s * .045, .056, .155), (s * .062, .056, .125), (s * .066, .050, .09)], [.006, .011, .004], WHITE * .55, 6)
node("tete", "corps", (0, .04, .40), hd)

# --- queue
node("queue", "corps", (0, .0, -.38))
for i in range(11):
    m = Mesh(); feather(m, .40 - .012 * abs(i - 5), .085, WHITE * .92, WHITE, n=9, camber=.02)
    node(f"queue{i}", "queue", (.006 * (i - 5), .004 * (5 - abs(i - 5)), 0), m)

# --- ailes (3 segments, comme un vrai oiseau) ; plumes de vol une par une
def flip(m):
    for v in m.v: v[:, 0] *= -1
    m.f = [f[:, ::-1] for f in m.f]
    return m
def segment(L, r0, r1, x0=0.):
    """Renvoie l'os et, à part, ses couvertures (tassées quand l'aile se replie)."""
    os_, m = Mesh(), Mesh(); tube(os_, [(x, 0, 0) for x in np.linspace(-.01, L, 6)], np.linspace(r0, r1, 6), BROWN * .7, 8)
    for row, (z, y, l) in enumerate([(.018, .020, .11), (-.03, .017, .13), (-.075, .012, .15), (-.12, .006, .16)]):
        for x in np.arange(-.01, L + .01, .034):   # couvertures du dessus puis du dessous
            col = BROWN * (.8 + .12 * row) if rng.random() > .2 else TAN
            feather(m, l, .055, col, col * 1.45, (x, y, z), (.12, -.05, -1), (0, 1, 0), n=5)
            if row in (0, 2): feather(m, l + .04, .06, DARK * 1.6, BROWN, (x, -y - .004, z), (.12, .04, -1), (0, -1, 0), n=4)
    return os_, m
LH, LF, LM = .20, .34, .24
for s, S in ((1, "G"), (-1, "D")):
    st = rng.bit_generator.state
    M = (lambda m: m) if s == 1 else flip
    o, c = segment(LH, .045, .036); node(f"bras{S}", "corps", (s * .10, .07, .17), M(o)); node(f"couv_bras{S}", f"bras{S}", (0, 0, 0), M(c))
    o, c = segment(LF, .036, .026); node(f"avantbras{S}", f"bras{S}", (s * LH, 0, 0), M(o)); node(f"couv_avantbras{S}", f"avantbras{S}", (0, 0, 0), M(c))
    o, c = segment(LM, .026, .010); node(f"main{S}", f"avantbras{S}", (s * LF, 0, 0), M(o)); node(f"couv_main{S}", f"main{S}", (0, 0, 0), M(c))
    for i in range(4):
        m = Mesh(); feather(m, .34, .085, BROWN * .8, DARK * 1.4, n=8, bars=.12); node(f"ter{S}{i}", f"bras{S}", (s * (.02 + .05 * i), -.004 - .0012 * i, -.03), M(m))
    for i in range(9):
        m = Mesh(); feather(m, .36 + .006 * i, .075, BROWN * .75, DARK * 1.2, n=8, bars=.15); node(f"sec{S}{i}", f"avantbras{S}", (s * (.02 + .037 * i), -.009 - .0012 * i, -.025), M(m))
    for i in range(10):
        m = Mesh(); feather(m, .42 + .16 * np.sin(np.pi * min(1, (i + 2) / 11)), .066, DARK * 1.5, BLACK, n=10, finger=.75, bars=.1)
        node(f"pri{S}{i}", f"main{S}", (s * (.01 + .0245 * i), -.020 - .0012 * i, -.018), M(m))
    # --- patte
    m = Mesh(); tube(m, [(0, .06, 0), (0, -.02, .0), (0, -.12, .005), (0, -.20, 0)], [.05, .07, .05, .024], BROWN * .8, 10)
    for y in np.arange(.02, -.19, -.032):
        r = np.interp(-y, [-.06, .02, .12, .20], [.05, .07, .05, .024])
        for a in np.arange(0, 6.2, .7):
            feather(m, .075, .045, BROWN, TAN, (r * np.cos(a), y + .015, r * np.sin(a)), (np.cos(a) * .08, -1, np.sin(a) * .08), (np.cos(a), 0, np.sin(a)), n=4)
    tube(m, [(0, -.18, 0), (0, -.29, -.005)], [.017, .015], YELLOW * .9, 8)
    for ang, l in ((-.45, .09), (0, .105), (.45, .09), (np.pi, .065)):
        dx, dz = np.sin(ang), np.cos(ang)
        tube(m, [(0, -.285, 0), (dx * l * .5, -.288, dz * l * .5), (dx * l, -.303, dz * l)], [.014, .013, .010], YELLOW * .9, 6)
        tube(m, [(dx * l, -.300, dz * l), (dx * (l + .022), -.300, dz * (l + .022)), (dx * (l + .034), -.316, dz * (l + .034))], [.009, .006, .001], BLACK, 6)
    node(f"patte{S}", "racine", (s * .075, .318, -.03), m)
    if s == 1: rng.bit_generator.state = st   # deux ailes symétriques

# --- écriture GLB
buf = bytearray(); views, accs, meshes, gn = [], [], [], [{"name": "racine", "children": []}]; idx = {"racine": 0}
def acc(a, ct, typ, target):
    while len(buf) % 4: buf.append(0)
    views.append({"buffer": 0, "byteOffset": len(buf), "byteLength": a.nbytes, "target": target}); buf.extend(a.tobytes())
    d = {"bufferView": len(views) - 1, "componentType": ct, "count": len(a) if typ != "SCALAR" else a.size, "type": typ}
    if typ == "VEC3": d.update(min=a.min(0).tolist(), max=a.max(0).tolist())
    accs.append(d); return len(accs) - 1
tri = 0
for name, parent, t, m in nodes:
    g = {"name": name, "translation": t}; idx[name] = len(gn)
    if m:
        v, n, c, f = m.arrays(); tri += len(f)
        at_ = {"POSITION": acc(v.astype("<f4"), 5126, "VEC3", 34962), "NORMAL": acc(n.astype("<f4"), 5126, "VEC3", 34962),
               "COLOR_0": acc(np.c_[c, np.ones(len(c))].astype("<f4"), 5126, "VEC4", 34962)}
        meshes.append({"primitives": [{"attributes": at_, "indices": acc(f.astype("<u4").ravel(), 5125, "SCALAR", 34963), "material": 0}]})
        g["mesh"] = len(meshes) - 1
    gn.append(g); gn[idx[parent]].setdefault("children", []).append(idx[name])
while len(buf) % 4: buf.append(0)
js = {"asset": {"version": "2.0", "generator": "creer_aigle.py"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": gn, "meshes": meshes,
      "materials": [{"name": "plumes", "doubleSided": True, "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": .85}}],
      "accessors": accs, "bufferViews": views, "buffers": [{"byteLength": len(buf)}]}
j = json.dumps(js, separators=(",", ":")).encode(); j += b" " * (-len(j) % 4)
open(sys.argv[1], "wb").write(struct.pack("<4sII", b"glTF", 2, 28 + len(j) + len(buf)) + struct.pack("<I4s", len(j), b"JSON") + j + struct.pack("<I4s", len(buf), b"BIN\0") + buf)
print(len(nodes), "noeuds", tri, "triangles", len(buf) // 1024, "Ko")
