"""Build detailed miniature landmark buildings for the buyer city and export GLB files.

    blender -b -P tools/blender/build_landmarks.py

Template frame (Blender, Z up): x in [-1, 1] (W=2), y in [-.75, .75] (D=1.5) with the
street front at +y, walls up to z=2.8. imported-buildings.js scales this frame to each
surveyed parcel, so every model keeps the same footprint and wall height.
Parts are merged per material: one model is a handful of draw calls, and the GLB is
Draco-compressed. Materials named window_glass* are swapped for physical glass in JS,
warm_light* glows more at night.
"""
import bpy, bmesh, math, random
from mathutils import Matrix, Vector, Euler
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'static/spacepilot/models'
BLEND = Path(__file__).resolve().parent / 'blend'
W, D, H = 2.0, 1.5, 2.8

# name: (sRGB hex, roughness, metallic, emission hex, emission strength)
PALETTE = {
    # 성수 톤: 붉은 벽돌, 노출 콘크리트, 검은 철제, 짙은 녹색 차양, 가을 가로수.
    'brick': ('#BD6545', .85), 'brick_dark': ('#A0553C', .85), 'brick_light': ('#CC7C5C', .85),
    'mortar': ('#E2D8CC', .9), 'stone': ('#E8DECF', .7), 'ivory': ('#F5F1E8', .6),
    'render': ('#F0E6D2', .85), 'render_cafe': ('#F3EEE6', .85), 'paint_white': ('#F6F4EF', .8),
    'concrete': ('#D3CFC6', .9), 'shopfront': ('#2F4A40', .45), 'teal': ('#355258', .45),
    'mint': ('#4A7D62', .7), 'awning_cream': ('#F4ECDC', .8), 'awning_green': ('#2F6B50', .8),
    'brass': ('#C79C4E', .35, .6), 'iron': ('#2F3437', .45, .3), 'steel': ('#2A2F33', .4, .4),
    'oak': ('#C48E5B', .6), 'oak_dark': ('#94653F', .6), 'deck': ('#D3A979', .75),
    'roof_tile': ('#9C573F', .7), 'roof_tile_dark': ('#844634', .7), 'roof_membrane': ('#CCC8BF', .9),
    'roof_metal': ('#9AA6AB', .45, .3), 'leaf': ('#5A9A45', .8), 'leaf_light': ('#8DBE5E', .8),
    'flower_pink': ('#E0809A', .7), 'flower_yellow': ('#E8C04F', .7), 'flower_white': ('#F4F2EC', .7),
    'pot': ('#B8704F', .8), 'fin': ('#E9EAE7', .4), 'slab': ('#DDDFDC', .7), 'core': ('#D3D6D4', .8),
    'furniture': ('#B7BCBE', .7), 'marble': ('#ECEAE5', .3), 'rattan': ('#BE9461', .8),
    'banner': ('#C95A3C', .8), 'umbrella': ('#F4ECDC', .8),
    'interior': ('#53656E', .9), 'window_glass': ('#86AFC6', .15),
    'warm_light': ('#FFEAC0', .5, 0, '#FFD08A', 2.0),
}


def lin(hexstr):
    h = hexstr.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c)


# (center x, center y, normal x, normal y, rotation about z, face length)
FACES = {
    'front': (0, D / 2, 0, 1, 0.0, W), 'back': (0, -D / 2, 0, -1, math.pi, W),
    'right': (W / 2, 0, 1, 0, -math.pi / 2, D), 'left': (-W / 2, 0, -1, 0, math.pi / 2, D),
}


def fpt(face, along, out):
    cx, cy, nx, ny, th, _ = FACES[face]
    return cx + math.cos(th) * along + nx * out, cy + math.sin(th) * along + ny * out


class Model:
    def __init__(self, name):
        self.name, self.parts, self.rng = name, {}, random.Random(name)

    def _merge(self, mat, tmp, matrix):
        bm = self.parts.setdefault(mat, bmesh.new())
        tmp.transform(matrix)
        tmp.verts.index_update()
        verts = [bm.verts.new(v.co) for v in tmp.verts]
        for f in tmp.faces:
            bm.faces.new([verts[v.index] for v in f.verts])
        tmp.free()

    def box(self, mat, size, loc, rot=(0, 0, 0), bevel=0, seg=1):
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        bmesh.ops.scale(tmp, vec=Vector(size), verts=tmp.verts)
        if bevel:
            bmesh.ops.bevel(tmp, geom=tmp.verts[:] + tmp.edges[:], offset=min(bevel, min(size) * .45),
                            offset_type='OFFSET', segments=seg, profile=.5, affect='EDGES', clamp_overlap=True)
        self._merge(mat, tmp, Matrix.Translation(loc) @ Euler(rot, 'XYZ').to_matrix().to_4x4())

    def cyl(self, mat, r, depth, loc, rot=(0, 0, 0), seg=12, r2=None):
        tmp = bmesh.new()
        bmesh.ops.create_cone(tmp, cap_ends=True, cap_tris=False, segments=seg, radius1=r,
                              radius2=r if r2 is None else r2, depth=depth)
        self._merge(mat, tmp, Matrix.Translation(loc) @ Euler(rot, 'XYZ').to_matrix().to_4x4())

    def ball(self, mat, r, loc, subdiv=1, squash=1.0):
        tmp = bmesh.new()
        bmesh.ops.create_icosphere(tmp, subdivisions=subdiv, radius=r)
        self._merge(mat, tmp, Matrix.Translation(loc) @ Matrix.Diagonal((1, 1, squash, 1)))

    def prism_y(self, mat, profile, y0, y1):
        """Closed solid: an x-z profile extruded along y."""
        tmp = bmesh.new()
        a = [tmp.verts.new((x, y0, z)) for x, z in profile]
        b = [tmp.verts.new((x, y1, z)) for x, z in profile]
        tmp.faces.new(a[::-1]); tmp.faces.new(b)
        n = len(profile)
        for i in range(n):
            j = (i + 1) % n
            tmp.faces.new((a[i], a[j], b[j], b[i]))
        bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
        self._merge(mat, tmp, Matrix.Identity(4))

    def fbox(self, mat, face, along, z, w, h, depth, out, tilt=0, bevel=0):
        x, y = fpt(face, along, out)
        self.box(mat, (w, depth, h), (x, y, z), (tilt, 0, FACES[face][4]), bevel)

    # ── reusable facade pieces ───────────────────────────────────────────
    def window(self, face, along, z, w, h, frame='ivory', sill='stone', head=None, cross=True,
               shutters=None, flowers=False, grid=None, backing=True):
        if backing:
            self.fbox('interior', face, along, z, w, h, .01, .003)
        for s in (-1, 1):
            self.fbox(frame, face, along + s * (w / 2 + .012), z, .025, h + .05, .016, .012)
            self.fbox(frame, face, along, z + s * (h / 2 + .012), w + .05, .025, .016, .012)
        self.fbox('window_glass', face, along, z, w, h, .01, .01)
        if grid:
            cols, rows = grid
            for i in range(1, cols):
                self.fbox(frame, face, along - w / 2 + w * i / cols, z, .012, h, .01, .02)
            for j in range(1, rows):
                self.fbox(frame, face, along, z - h / 2 + h * j / rows, w, .012, .01, .02)
        elif cross:
            self.fbox(frame, face, along, z, .014, h, .01, .02)
            self.fbox(frame, face, along, z + h * .2, w, .014, .01, .02)
        if sill:
            self.fbox(sill, face, along, z - h / 2 - .03, w + .08, .024, .06, .03)
        if head:
            self.fbox(head, face, along, z + h / 2 + .04, w + .07, .045, .03, .012)
        if shutters:
            for s in (-1, 1):
                a = along + s * (w / 2 + .065)
                self.fbox(shutters, face, a, z, .1, h + .02, .016, .012)
                for k in range(5):
                    self.fbox(shutters, face, a, z - h / 2 + (k + .5) * h / 5, .09, .01, .012, .022)
        if flowers:
            self.fbox('oak_dark', face, along, z - h / 2 - .075, w * .95, .06, .075, .065)
            n = max(3, int(w / .045))
            for k in range(n):
                x, y = fpt(face, along - w * .42 + w * .84 * k / (n - 1), .07)
                self.ball('leaf' if k % 2 else 'leaf_light', .03, (x, y, z - h / 2 - .035))
                if k % 2 == 0:
                    self.ball(self.rng.choice(['flower_pink', 'flower_yellow', 'flower_white']), .02,
                              (x, y + 0, z - h / 2 - .005))

    def railing(self, face, along, z, w, out, mat='iron', posts=None):
        self.fbox(mat, face, along, z + .11, w, .012, .012, out)
        self.fbox(mat, face, along, z + .015, w, .01, .01, out)
        n = posts or max(3, int(w / .045))
        for k in range(n + 1):
            self.fbox(mat, face, along - w / 2 + w * k / n, z + .06, .007, .1, .007, out)

    def awning(self, face, along, z, w, depth, colors, tilt=.36, strips=10, scallop=False):
        out = .02 + depth / 2 * math.cos(tilt)
        for k in range(strips):
            a = along - w / 2 + (k + .5) * w / strips
            self.fbox(colors[k % 2], face, a, z - depth / 2 * math.sin(tilt), w / strips + .001, .012, depth, out, tilt=-tilt)
            fz, fo = z - depth * math.sin(tilt), .02 + depth * math.cos(tilt)
            if scallop:
                x, y = fpt(face, a, fo)
                self.cyl(colors[k % 2], w / strips / 2, .01, (x, y, fz - .02), (math.pi / 2, 0, FACES[face][4]), seg=12)
            else:
                self.fbox(colors[k % 2], face, a, fz - .03, w / strips + .001, .06, .01, fo)
        for s in (-1, 1):
            x0, y0 = fpt(face, along + s * w * .47, .02)
            x1, y1 = fpt(face, along + s * w * .47, .02 + depth * math.cos(tilt))
            self.box('iron', (.01, math.hypot(x1 - x0, y1 - y0) + .02, .01),
                     ((x0 + x1) / 2, (y0 + y1) / 2, z - depth * math.sin(tilt) / 2 - .03),
                     (-tilt * .4, 0, FACES[face][4]))

    def shrub(self, x, y, z, r=.07):
        self.ball('leaf', r, (x, y, z + r * .8), 1, .9)
        self.ball('leaf_light', r * .7, (x + r * .35, y - r * .3, z + r * 1.25), 1)

    def planter(self, x, y, z, w=.18, d=.1):
        self.box('pot', (w, d, .07), (x, y, z + .035), bevel=.006)
        for k in range(3):
            self.shrub(x + (k - 1) * w * .3, y, z + .05, .045 + .01 * (k % 2))

    def potted_tree(self, x, y, z=0, s=1.0):
        self.cyl('pot', .05 * s, .08 * s, (x, y, z + .04 * s), seg=12, r2=.04 * s)
        self.cyl('oak_dark', .008 * s, .2 * s, (x, y, z + .18 * s), seg=6)
        self.ball('leaf', .085 * s, (x, y, z + .3 * s), 1)
        self.ball('leaf_light', .06 * s, (x + .03 * s, y + .02 * s, z + .37 * s), 1)

    def bistro(self, x, y, z=0, top='marble', chair='rattan'):
        self.cyl(top, .06, .012, (x, y, z + .14), seg=16)
        self.cyl('iron', .006, .13, (x, y, z + .07), seg=6)
        self.cyl('iron', .03, .006, (x, y, z + .003), seg=10)
        for a in (0, math.pi):
            cx, cy = x + math.cos(a) * .1, y + math.sin(a) * .1
            self.box(chair, (.055, .055, .012), (cx, cy, z + .085), bevel=.004)
            self.box(chair, (.055, .01, .07), (cx + math.cos(a) * .028, cy + math.sin(a) * .028, z + .125), (0, 0, a + math.pi / 2))
            for lx in (-1, 1):
                for ly in (-1, 1):
                    self.box('iron', (.005, .005, .08), (cx + lx * .022, cy + ly * .022, z + .04))

    def umbrella(self, x, y, z, r=.17, colors=('umbrella', 'mint')):
        self.cyl('iron', .006, .3, (x, y, z + .15), seg=6)
        self.cyl(colors[0], r, .07, (x, y, z + .32), seg=16, r2=.01)
        self.cyl(colors[1], r + .005, .012, (x, y, z + .285), seg=16)

    def string_lights(self, p0, p1, sag=.05, n=9):
        for k in range(n):
            t = (k + .5) / n
            x, y = p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t
            z = p0[2] + (p1[2] - p0[2]) * t - sag * 4 * t * (1 - t)
            self.ball('warm_light', .012, (x, y, z), 1)

    def export(self):
        bpy.ops.object.select_all(action='SELECT')
        bpy.ops.object.delete(use_global=False)
        for block in (bpy.data.meshes, bpy.data.materials):
            for item in list(block):
                if not item.users:
                    block.remove(item)
        tris = 0
        for name, bm in self.parts.items():
            spec = PALETTE[name]
            m = bpy.data.materials.new(name)
            m.use_nodes = True
            bs = m.node_tree.nodes.get('Principled BSDF')
            m.diffuse_color = (*lin(spec[0]), 1)
            bs.inputs['Base Color'].default_value = (*lin(spec[0]), 1)
            bs.inputs['Roughness'].default_value = spec[1]
            bs.inputs['Metallic'].default_value = spec[2] if len(spec) > 2 else 0
            if len(spec) > 3:
                bs.inputs['Emission Color'].default_value = (*lin(spec[3]), 1)
                bs.inputs['Emission Strength'].default_value = spec[4]
            mesh = bpy.data.meshes.new(name)
            bm.to_mesh(mesh)
            tris += sum(len(p.vertices) - 2 for p in mesh.polygons)
            bm.free()
            mesh.materials.append(m)
            obj = bpy.data.objects.new(name, mesh)
            bpy.context.collection.objects.link(obj)
        BLEND.mkdir(parents=True, exist_ok=True)
        OUT.mkdir(parents=True, exist_ok=True)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(BLEND / f'{self.name}.blend'))
        bpy.ops.export_scene.gltf(filepath=str(OUT / f'{self.name}.glb'), export_format='GLB', use_selection=False,
                                  export_yup=True, export_draco_mesh_compression_enable=True,
                                  export_draco_mesh_compression_level=7)
        print(f'{self.name}: {len(self.parts)} materials, {tris} triangles')


def brick_courses(m, z0, z1, faces=('front', 'back', 'left', 'right')):
    """Mortar joints and a scatter of darker/lighter bricks read as masonry at miniature scale."""
    for face in faces:
        L = FACES[face][5]
        z = z0 + .045
        while z < z1:
            m.fbox('mortar', face, 0, z, L, .007, .006, .002)
            z += .09
        for _ in range(int(L * 26)):
            row = m.rng.randrange(int((z1 - z0) / .09))
            m.fbox(m.rng.choice(['brick_dark', 'brick_light']), face, m.rng.uniform(-L / 2 + .06, L / 2 - .06),
                   z0 + .09 * row + .09, .1, .075, .006, .004)


def parapet(m, z, h, wall, coping, inset=0):
    w, d, t = W - inset * 2, D - inset * 2, .05
    for y in (d / 2 - t / 2, -d / 2 + t / 2):
        m.box(wall, (w, t, h), (0, y, z + h / 2))
        m.box(coping, (w + .03, t + .03, .022), (0, y, z + h + .011))
    for x in (w / 2 - t / 2, -w / 2 + t / 2):
        m.box(wall, (t, d - 2 * t, h), (x, 0, z + h / 2))
        m.box(coping, (t + .03, d - 2 * t, .022), (x, 0, z + h + .011))


def dentils(m, z, faces=('front', 'back', 'left', 'right'), mat='stone'):
    for face in faces:
        L = FACES[face][5]
        n = int(L / .07)
        for k in range(n):
            m.fbox(mat, face, -L / 2 + (k + .5) * L / n, z, .032, .035, .03, .015)


# ── 1. Red-brick corner shop, 5 storeys, rooftop garden ─────────────────────
def brick_shop():
    m = Model('brick_shop')
    top = 2.62
    m.box('brick', (W, D, top), (0, 0, top / 2), bevel=.006)
    brick_courses(m, .72, top - .06)
    m.box('stone', (W + .03, D + .03, .075), (0, 0, .0375), bevel=.008)
    m.box('stone', (W + .04, D + .04, .05), (0, 0, .69), bevel=.008)
    # Ground-floor shopfront: three bays between stone pilasters.
    for x in (-.94, -.31, .31, .94):
        m.fbox('stone', 'front', x, .37, .1, .6, .05, .02, bevel=.006)
    for x in (-.62, .62):
        m.fbox('shopfront', 'front', x, .13, .5, .12, .02, .012)
        m.window('front', x, .38, .46, .36, frame='shopfront', sill=None, grid=(2, 1))
        m.fbox('shopfront', 'front', x, .5, .46, .012, .01, .024)
    m.fbox('shopfront', 'front', 0, .33, .36, .54, .03, .008)
    for s in (-1, 1):
        m.fbox('window_glass', 'front', s * .075, .31, .12, .42, .012, .022)
        m.fbox('brass', 'front', s * .03, .3, .01, .07, .02, .034)
    m.fbox('window_glass', 'front', 0, .57, .3, .06, .012, .022)
    m.fbox('stone', 'front', 0, .012, .44, .024, .12, .06)
    m.fbox('shopfront', 'front', 0, .66, W - .08, .085, .035, .028)
    for z in (.627, .693):
        m.fbox('brass', 'front', 0, z, W - .16, .007, .006, .047)
    m.awning('front', 0, .6, W * .86, .34, ('awning_green', 'awning_cream'), strips=12)
    for x in (-.85, .85):
        m.planter(*fpt('front', x, .1), 0, .14, .09)
    for face, xs in (('left', (-.35, .35)), ('right', (-.35, .35)), ('back', (-.6, 0, .6))):
        for x in xs:
            m.window(face, x, .38, .28, .3, frame='ivory', head='brick_light')
    # Upper floors.
    for f in range(4):
        z = .72 + f * .475 + .25
        for face, xs in (('front', (-.72, -.24, .24, .72)), ('back', (-.72, -.24, .24, .72)),
                         ('left', (-.42, 0, .42)), ('right', (-.42, 0, .42))):
            for x in xs:
                m.window(face, x, z, .22, .3, frame='ivory', head='brick_light', flowers=(f == 0 and face == 'front'))
                m.fbox('stone', face, x, z + .19, .035, .055, .036, .016)
        if f == 2:
            for x in (-.24, .24):
                m.fbox('stone', 'front', x, z - .17, .34, .025, .12, .06)
                m.railing('front', x, z - .16, .32, .115)
    # Cornice, parapet and rooftop garden.
    dentils(m, top - .03)
    m.box('stone', (W + .1, D + .1, .05), (0, 0, top + .025), bevel=.01, seg=2)
    m.box('roof_membrane', (W - .02, D - .02, .01), (0, 0, top + .055))
    parapet(m, top + .05, .11, 'brick', 'stone')
    m.box('deck', (1.1, .74, .016), (-.2, -.05, top + .068))
    for k in range(10):
        m.box('oak_dark', (.004, .74, .003), (-.74 + k * .12, -.05, top + .077))
    for x in (-.7, .3):
        for y in (-.38, .28):
            m.box('oak', (.025, .025, .24), (x, y, top + .19))
    for y in (-.38, .28):
        m.box('oak', (1.04, .03, .03), (-.2, y, top + .32))
    for k in range(9):
        m.box('oak', (.022, .74, .018), (-.68 + k * .12, -.05, top + .345))
    m.bistro(-.2, -.05, top + .076)
    for x in (.55, .78):
        m.planter(x, -.55, top + .06, .2, .12)
    m.potted_tree(.65, .2, top + .06, 1.1)
    m.string_lights((-.7, .28, top + .3), (.3, .28, top + .3), .05)
    # Downpipe.
    x, y = W / 2 - .05, D / 2 + .025
    m.cyl('iron', .016, top, (x, y, top / 2), seg=8)
    m.box('iron', (.08, .05, .04), (x, y, top - .02))
    m.export()


# ── 2. Cream gabled house-shop with teal joinery and a clay-tile roof ───────
def pitched_shop():
    m = Model('pitched_shop')
    m.box('render', (W, D, H), (0, 0, H / 2), bevel=.006)
    m.box('stone', (W + .03, D + .03, .09), (0, 0, .045), bevel=.008)
    m.box('stone', (W + .025, D + .025, .035), (0, 0, 1.0))
    # Quoins.
    for sx in (-1, 1):
        for sy in (-1, 1):
            for k in range(16):
                z, big = .14 + k * .16, k % 2 == 0
                m.box('stone', (.1 if big else .07, .1 if not big else .07, .075),
                      (sx * (W / 2 - .03 + .008), sy * (D / 2 - .03 + .008), z))
    # Shopfront.
    m.fbox('oak', 'front', 0, .5, 1.72, .78, .03, .008, bevel=.005)
    for x in (-.52, .52):
        m.window('front', x, .55, .52, .46, frame='teal', sill=None, grid=(3, 3))
        m.fbox('oak_dark', 'front', x, .19, .5, .14, .02, .03)
        m.fbox('oak', 'front', x, .19, .42, .08, .02, .036)
    m.fbox('teal', 'front', 0, .41, .36, .66, .03, .016)
    for s in (-1, 1):
        m.fbox('window_glass', 'front', s * .08, .46, .13, .38, .012, .03)
        m.fbox('oak', 'front', s * .08, .17, .13, .14, .012, .03)
        m.fbox('brass', 'front', s * .025, .38, .01, .06, .015, .04)
    m.fbox('window_glass', 'front', 0, .8, .3, .09, .012, .03)
    m.fbox('stone', 'front', 0, .012, .44, .024, .14, .07)
    m.fbox('teal', 'front', 0, .93, 1.62, .11, .03, .03)
    for z in (.885, .975):
        m.fbox('brass', 'front', 0, z, 1.56, .007, .006, .047)
    m.awning('front', 0, .86, 1.62, .3, ('teal', 'awning_cream'), strips=14, scallop=True)
    # Blade sign and street furniture.
    x, y = fpt('front', .9, .1)
    m.box('iron', (.012, .2, .012), (x, y, 1.22), (0, 0, 0))
    m.cyl('teal', .085, .02, (x, y + .06, 1.11), (0, math.pi / 2, 0), seg=20)
    m.cyl('brass', .07, .022, (x, y + .06, 1.11), (0, math.pi / 2, 0), seg=20)
    for x in (-.25, .25):
        m.potted_tree(*fpt('front', x, .11), 0, .8)
    bx, by = fpt('front', -.55, .17)
    m.box('oak', (.38, .09, .02), (bx, by, .1), bevel=.004)
    for s in (-1, 1):
        m.box('iron', (.012, .07, .09), (bx + s * .16, by, .05))
    # Upper floors with shutters and window boxes.
    for f, z in enumerate((1.45, 2.3)):
        for x in (-.6, 0, .6):
            m.window('front', x, z, .26, .42, frame='ivory', head='stone', shutters='teal', flowers=(f == 0))
            m.window('back', x, z, .26, .42, frame='ivory', head='stone')
        for face in ('left', 'right'):
            for x in (-.35, .35):
                m.window(face, x, z, .24, .4, frame='ivory', head='stone', shutters='teal')
    for face in ('left', 'right', 'back'):
        for x in ((-.35, .35) if face != 'back' else (-.6, .6)):
            m.window(face, x, .52, .28, .4, frame='teal')
    # Gable roof: ridge runs front to back so the gable faces the street.
    a, ov, ridge = math.atan2(.62, 1.0), .09, H + .62
    L = (1.0 + ov) / math.cos(a)
    m.prism_y('render', [(-1, H), (1, H), (0, ridge - .01)], -D / 2, D / 2)
    for s in (-1, 1):
        # Roof line runs from the eave (x = s*(1+ov)) up to the ridge at x=0.
        def line(t, s=s):
            return (s * (1.0 + ov) / 2 - s * math.cos(a) * t,
                    H - ov * math.tan(a) + (1.0 + ov) * math.tan(a) / 2 + math.sin(a) * t)
        nx, nz = s * math.sin(a), math.cos(a)
        cx, cz = line(0)
        m.box('roof_tile', (L + .02, D + .2, .05), (cx + nx * .025, 0, cz + nz * .025), (0, s * a, 0), bevel=.008)
        m.box('ivory', (L + .03, D + .22, .022), (cx + nx * .002, 0, cz + nz * .002), (0, s * a, 0))
        for k in range(13):
            px, pz = line(-L / 2 + .07 + k * (L - .12) / 12)
            m.box('roof_tile_dark', (.022, D + .2, .014), (px + nx * .057, 0, pz + nz * .057), (0, s * a, 0))
        m.cyl('iron', .02, D + .2, (s * (1.0 + ov + .01), 0, H - ov * math.tan(a) - .01), (math.pi / 2, 0, 0), seg=8)
    m.cyl('roof_tile_dark', .045, D + .22, (0, 0, ridge + .05), (math.pi / 2, 0, 0), seg=10)
    # Bargeboards and an oculus in the street gable.
    for y in (D / 2 + .1, -D / 2 - .1):
        for s in (-1, 1):
            cz = H - ov * math.tan(a) + (1.0 + ov) * math.tan(a) / 2
            m.box('ivory', (L + .01, .03, .075), (s * (1.0 + ov) / 2 + s * math.sin(a) * .02, y, cz + .02), (0, s * a, 0))
    for y, mat, r in ((D / 2 + .006, 'ivory', .11), (D / 2 + .016, 'window_glass', .085)):
        m.cyl(mat, r, .014, (0, y, H + .25), (math.pi / 2, 0, 0), seg=24)
    m.box('ivory', (.012, .012, .17), (0, D / 2 + .026, H + .25))
    m.box('ivory', (.17, .012, .012), (0, D / 2 + .026, H + .25))
    # Chimney.
    m.box('brick', (.17, .17, .55), (.55, -.35, H + .45), bevel=.006)
    m.box('stone', (.21, .21, .04), (.55, -.35, H + .74))
    m.cyl('pot', .035, .08, (.55, -.35, H + .79), seg=10)
    for s in (-1, 1):
        m.cyl('iron', .014, H - .05, (s * (W / 2 - .02), D / 2 + .03, H / 2), seg=8)
    m.export()


# ── 3. Glass office tower with white fins and a crown terrace ───────────────
def glass_tower():
    m = Model('glass_tower')
    lobby, fh, floors = .55, .36, 6
    top = lobby + fh * floors
    m.box('concrete', (W + .04, D + .04, .03), (0, 0, .015))
    m.box('core', (.5, .4, top), (0, -.1, top / 2))
    # Recessed lobby with columns, canopy and revolving door.
    m.box('window_glass', (W - .16, D - .16, lobby - .04), (0, 0, lobby / 2))
    for face in FACES:
        L = FACES[face][5]
        for k in range(int(L / .5) + 1):
            x, y = fpt(face, -L / 2 + .04 + k * (L - .08) / int(L / .5), -.03)
            m.cyl('fin', .028, lobby, (x, y, lobby / 2), seg=12)
    m.fbox('fin', 'front', 0, lobby + .02, 1.1, .03, .42, .16, bevel=.006)
    for s in (-1, 1):
        m.fbox('steel', 'front', s * .5, lobby / 2, .02, lobby, .02, .34)
    x, y = fpt('front', 0, -.08)
    m.cyl('window_glass', .11, .36, (x, y, .18), seg=20)
    m.cyl('steel', .115, .03, (x, y, .375), seg=20)
    for k in range(4):
        m.box('steel', (.005, .22, .34), (x, y, .18), (0, 0, k * math.pi / 4))
    for s in (-1, 1):
        m.potted_tree(*fpt('front', s * .78, .24), 0, 1.0)
        bx, by = fpt('front', s * .45, .34)
        m.box('oak', (.26, .08, .03), (bx, by, .07), bevel=.005)
        m.box('concrete', (.22, .06, .055), (bx, by, .03))
    # Typical floors: slabs, spandrels, continuous glass, interior hints.
    for f in range(floors + 1):
        z = lobby + f * fh
        m.box('slab', (W + .03, D + .03, .05), (0, 0, z), bevel=.006)
    for f in range(floors):
        z0 = lobby + f * fh
        zc = z0 + fh / 2 + .01
        for face in FACES:
            L = FACES[face][5]
            m.fbox('window_glass', face, 0, zc, L - .04, fh - .06, .012, -.005)
        for k in range(5):
            m.box('warm_light', (.36, .03, .006), (-.75 + k * .37, .35 * (1 if f % 2 else -1), z0 + fh - .03))
        for k in range(4):
            x = -.8 + k * .53 + (f % 2) * .1
            m.box('furniture', (.2, .1, .07), (x, .45, z0 + .06))
            m.box('furniture', (.2, .1, .07), (x, -.5, z0 + .06))
        if f % 2:
            for x in (-.85, .85):
                m.cyl('pot', .03, .05, (x, .58, z0 + .05), seg=8)
                m.ball('leaf', .05, (x, .58, z0 + .12), 1)
    for face in FACES:
        L = FACES[face][5]
        n = int(L / .2)
        for k in range(1, n):
            m.fbox('fin', face, -L / 2 + k * L / n, lobby + fh * floors / 2, .014, fh * floors, .045, .02)
    for sx in (-1, 1):
        for sy in (-1, 1):
            m.box('fin', (.06, .06, top + .02), (sx * (W / 2 - .01), sy * (D / 2 - .01), top / 2), bevel=.01)
    # Crown: set-back pavilion, glass balustrade, louvers and roof garden.
    m.box('deck', (W - .04, D - .04, .02), (0, 0, top + .035))
    for face in FACES:
        L = FACES[face][5]
        m.fbox('window_glass', face, 0, top + .1, L - .06, .11, .01, -.03)
        m.fbox('fin', face, 0, top + .16, L - .04, .016, .022, -.03)
    pw, pd, ph = W - .7, D - .55, .3
    m.box('window_glass', (pw, pd, ph), (-.15, -.12, top + .045 + ph / 2))
    m.box('fin', (pw + .1, pd + .1, .035), (-.15, -.12, top + .065 + ph), bevel=.006)
    n = 18
    for k in range(n):
        t = k / n
        m.box('fin', (.012, .05, .14), (-.15 - pw / 2 + pw * t + .04, -.12 + pd / 2 + .03, top + .45))
        m.box('fin', (.012, .05, .14), (-.15 - pw / 2 + pw * t + .04, -.12 - pd / 2 - .03, top + .45))
    for x in (-.15 - pw / 2 - .02, -.15 + pw / 2 + .02):
        m.box('fin', (.05, pd + .1, .14), (x, -.12, top + .45))
    m.box('warm_light', (pw - .1, pd - .1, .006), (-.15, -.12, top + .03 + ph))
    for x in (.62, .82):
        m.planter(x, .45, top + .045, .16, .1)
    m.potted_tree(.72, -.4, top + .045, 1.1)
    m.bistro(.15, .45, top + .045, top='fin', chair='oak')
    m.export()


# ── 4. Pink corner café with a mint awning and rooftop terrace ──────────────
def corner_cafe():
    m = Model('corner_cafe')
    g, top = .9, 2.62
    m.box('render_cafe', (W, D, top), (0, 0, top / 2), bevel=.006)
    m.box('paint_white', (W + .03, D + .03, .07), (0, 0, .035))
    m.box('paint_white', (W + .03, D + .03, .045), (0, 0, g + .02), bevel=.006)
    # Fully glazed ground floor on the street front and the right-hand corner.
    for face in ('front', 'right'):
        L = FACES[face][5]
        for s in (-1, 1):
            m.fbox('steel', face, 0, g / 2 + .03 + s * (g / 2 - .06), L - .06, .025, .016, .012)
        m.fbox('window_glass', face, 0, g / 2 + .03, L - .1, g - .14, .01, .012)
        n = int(L / .28)
        for k in range(n + 1):
            m.fbox('steel', face, -L / 2 + .05 + k * (L - .1) / n, g / 2 + .03, .016, g - .14, .012, .022)
        m.fbox('steel', face, 0, g * .78, L - .1, .014, .012, .022)
    m.awning('front', 0, g - .02, W - .1, .3, ('mint', 'awning_cream'), strips=14, scallop=True)
    m.awning('right', 0, g - .02, D - .1, .3, ('mint', 'awning_cream'), strips=10, scallop=True)
    for face in ('left', 'back'):
        for x in ((-.35, .35) if face == 'left' else (-.6, 0, .6)):
            m.window(face, x, .48, .3, .42, frame='paint_white')
    # Interior: counter, stools and pendant lamps seen through the glass.
    m.box('oak', (1.3, .16, .17), (-.1, -.35, .085), bevel=.006)
    m.box('marble', (1.34, .2, .02), (-.1, -.35, .18))
    for k in range(5):
        x = -.65 + k * .27
        m.cyl('iron', .004, .3, (x, .05, g - .17), seg=4)
        m.cyl('warm_light', .035, .045, (x, .05, g - .34), seg=12, r2=.012)
    for k in range(4):
        m.cyl('oak_dark', .025, .012, (-.55 + k * .3, -.2, .12), seg=10)
        m.cyl('iron', .005, .12, (-.55 + k * .3, -.2, .06), seg=4)
    m.box('leaf', (.9, .03, .25), (-.1, -.7, .5))
    # Sidewalk terrace.
    for x in (-.5, .2):
        m.bistro(*fpt('front', x, .26), 0)
    m.umbrella(*fpt('front', .75, .3), 0, .2)
    for x in (-.9, .95):
        m.potted_tree(*fpt('front', x, .1), 0, .75)
    # Upper floors: tall windows, balconies on the first floor.
    for f, z in enumerate((1.28, 2.06)):
        for face, xs in (('front', (-.66, -.22, .22, .66)), ('back', (-.66, -.22, .22, .66)),
                         ('left', (-.38, .38)), ('right', (-.38, .38))):
            for x in xs:
                m.window(face, x, z, .24, .46, frame='paint_white', sill='paint_white', head='paint_white',
                         flowers=(f == 1 and face == 'front'))
                if f == 0 and face in ('front', 'right'):
                    m.fbox('paint_white', face, x, z - .26, .4, .025, .16, .08, bevel=.004)
                    m.railing(face, x, z - .25, .38, .155)
    m.box('paint_white', (W + .08, D + .08, .05), (0, 0, top + .025), bevel=.01, seg=2)
    dentils(m, top - .03, mat='paint_white')
    m.box('deck', (W - .1, D - .1, .015), (0, 0, top + .055))
    for face in FACES:
        L = FACES[face][5]
        m.railing(face, 0, top + .06, L - .06, -.03, mat='paint_white', posts=int(L / .1))
    for x, y in ((-.5, .1), (.4, -.15)):
        m.bistro(x, y, top + .062, top='paint_white')
        m.umbrella(x + .02, y - .02, top + .062, .18, ('umbrella', 'flower_pink'))
    for x in (-.85, .85):
        m.box('oak_dark', (.025, .025, .34), (x, .62, top + .23))
        m.box('oak_dark', (.025, .025, .34), (x, -.62, top + .23))
    m.string_lights((-.85, .62, top + .39), (.85, .62, top + .39), .07, 13)
    m.string_lights((-.85, -.62, top + .39), (.85, -.62, top + .39), .07, 13)
    m.planter(.7, .55, top + .062, .25, .1)
    m.planter(-.7, -.55, top + .062, .25, .1)
    m.export()


# ── 5. White gallery loft with steel factory windows and a sawtooth roof ────
def gallery_loft():
    m = Model('gallery_loft')
    g, top = 1.35, 2.62
    m.box('paint_white', (W, D, top), (0, 0, top / 2), bevel=.006)
    m.box('concrete', (W + .03, D + .03, .1), (0, 0, .05), bevel=.008)
    m.box('concrete', (W + .02, D + .02, .04), (0, 0, g))
    # Oak-clad portal and a large steel-framed opening.
    m.fbox('oak', 'front', -.45, .6, .52, 1.1, .08, .03, bevel=.01)
    m.fbox('oak_dark', 'front', -.45, .52, .36, .9, .02, .07)
    m.fbox('window_glass', 'front', -.45, .52, .3, .84, .012, .082)
    m.fbox('steel', 'front', -.45, .52, .012, .84, .01, .09)
    m.window('front', .45, .62, .78, .9, frame='steel', sill=None, grid=(4, 4))
    for face, xs in (('left', (0,)), ('right', (0,)), ('back', (-.5, .5))):
        for x in xs:
            m.window(face, x, .62, .7 if face != 'back' else .6, .8, frame='steel', sill='concrete', grid=(4, 4))
    for face, xs in (('front', (-.5, .5)), ('back', (-.5, .5)), ('left', (0,)), ('right', (0,))):
        for x in xs:
            m.window(face, x, 1.98, .66, .8, frame='steel', sill='concrete', grid=(4, 4))
    # Banners on rods.
    for x in (-.85, .9):
        bx, by = fpt('front', x, .07)
        m.box('steel', (.012, .1, .012), (bx, by - .02, 2.36))
        m.box('steel', (.012, .1, .012), (bx, by - .02, 1.66))
        m.box('banner', (.14, .012, .68), (bx, by + .02, 2.01))
    for x in (-.85, -.05):
        m.potted_tree(*fpt('front', x, .12), 0, .85)
    bx, by = fpt('front', .45, .16)
    m.box('concrete', (.5, .1, .07), (bx, by, .035), bevel=.006)
    m.box('oak', (.5, .1, .02), (bx, by, .08))
    # Parapet and sawtooth roof with north-light glazing.
    m.box('paint_white', (W + .05, D + .05, .04), (0, 0, top + .02))
    tooth, rise = W / 3, .34
    for k in range(3):
        x0 = -W / 2 + k * tooth
        m.prism_y('roof_metal', [(x0 + .01, top + .04), (x0 + tooth - .02, top + .04), (x0 + tooth - .02, top + .04 + rise)],
                  -D / 2 + .03, D / 2 - .03)
        m.box('window_glass', (.012, D - .08, rise - .04), (x0 + tooth - .012, 0, top + .04 + rise / 2))
        m.box('steel', (.022, D - .06, .018), (x0 + tooth - .012, 0, top + .04 + rise))
        for j in range(5):
            m.box('steel', (.016, .012, rise - .04), (x0 + tooth - .006, -D / 2 + .1 + j * (D - .2) / 4, top + .04 + rise / 2))
    for s in (-1, 1):
        m.cyl('steel', .015, top, (W / 2 - .04, s * (D / 2 + .022), top / 2), seg=8)
    m.export()


for build in (glass_tower, brick_shop, pitched_shop, corner_cafe, gallery_loft):
    build()
print('LANDMARK_ASSETS_COMPLETE')
