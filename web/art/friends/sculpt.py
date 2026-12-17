"""Curved markings and shared building blocks for the second set of toys."""
from math import cos, pi, sin, sqrt

from mathutils import Vector

from studio import (
    CREAM, INK, ROSE, TAU, ball, body, curve, glass_eye, joint, mat,
    obj, padded_foot, surface,
)

SIDES = (-1, 1)
NOSE = '492631'
PINK = 'ff9d9c'


def sweep(name, parent, knots, color, bands=(), flat=1):
    """Loft a tapered tube. Each Catmull–Rom knot is (x, y, z, radius).

    Bands start at fractional knot indices so the rings bend with the tail.
    The depth of the section can be flattened for fins and feather tips.
    """
    p = [Vector(k) for k in knots]
    p = [2*p[0]-p[1], *p, 2*p[-1]-p[-2]]
    n, steps = 32, 10
    path = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        for j in range(steps):
            t = j / steps
            path.append(b + .5*t*((c-a) + t*((2*a-5*b+4*c-d) + t*(3*(b-c)+d-a))))
    path.append(p[-2])
    verts, faces = [], []
    axis = Vector((0, 1, 0))
    for k, point in enumerate(path):
        tangent = (path[min(k+1,len(path)-1)].xyz - path[max(k-1,0)].xyz).normalized()
        across = axis.cross(tangent).normalized()
        axis = tangent.cross(across).normalized()
        r = max(.001, point.w)
        for i in range(n):
            u = TAU*i/n
            verts.append(point.xyz + r*(cos(u)*across + flat*sin(u)*axis))
            if k:
                a, b = (k-1)*n + i, (k-1)*n + (i+1) % n
                faces.append((a, b, b+n, a+n))
    faces += [tuple(reversed(range(n))), tuple(range(len(verts)-n, len(verts)))]
    tube = surface(name, parent, (0,0,0), verts, faces, color)
    for j, (start, col) in enumerate(bands, 1):
        tube.data.materials.append(mat(col))
        first = round(start*steps)*n
        for poly in list(tube.data.polygons)[first:-2]:
            poly.material_index = j
        tube.data.polygons[-1].material_index = j
    return tube


def tuft(parent, pos, angle, size, color):
    return ball('Tuft', parent, pos, size, color, (0,angle,0), taper=.49, n=40)


def toes(foot, color, width=.13, height=.03):
    for i in (-1,0,1):
        ball('Toe', foot, (i*width,-.17,height-.021*abs(i)), (.082,.093,.084), color)


def paw(arm, s, color):
    ball('Paw', arm, (s*.115,-.025,-.131), (.182,.199,.282), color, (.045,-s*.528,0))


def hoof(parent, s, color, finger=False):
    if finger:
        ball('Hoof', parent, (s*.175,-.076,-.275), (.171,.186,.129), color,
             (.045,-s*.528,0), power=.72)
    else:
        ball('Hoof', parent, (0,-.085,-.042), (.215,.209,.182), color, power=.73)
        curve('Cleft', parent, [(0,-.222,-.191),(0,-.284,-.118),(0,-.295,-.042)], .015, INK)


def hooves(toy, s, foot, arm):
    ball('Leg', foot, (0,.053,.026), (.212,.242,.254), toy.coat)
    hoof(foot, s, toy.dark)
    paw(arm, s, toy.coat)
    hoof(arm, s, toy.dark, True)


def bird_foot(foot):
    for i in (-1,0,1):
        ball('Webbed toes', foot, (i*.116,-.07,-.09), (.123,.245,.127),
             'ff9820', (.24,0,i*.24))


class Toy:
    """The shared seated pose. Facial landmarks are local to the tilted head."""

    def __init__(self, royal, palette, *, radii=(.966,.804,.802), height=1.485,
                 power=.865, taper=.085, tilt=-.07, bib=CREAM, suit=None):
        self.royal = royal
        self.coat, self.dark = palette[royal]
        self.root = body(suit or self.coat, bib)
        self.head = joint('Head', self.root, (0,-.05,height), (.07,tilt,.046))
        self.rx, self.ry, self.rz = radii
        self.power, self.taper = power, taper
        ball('Cheeks', self.head, (0,0,0), radii, self.coat, power=power, taper=taper, n=96)
        self.crown = (.019,-.37,self.rz-.098)

    def front(self, x, z):
        # Same superellipse and taper as the head mesh (studio.ball).
        r = (1-min(1,abs(z/self.rz))**(2/self.power))**(self.power/2)
        r *= 1-z/self.rz*self.taper
        return -self.ry*sqrt(max(0,r*r-(x/self.rx)**2))

    def patch(self, name, x, z, w, h, color, turn=0, lift=0, depth=.024, taper=0):
        """A gently domed inlay following the curvature of the cheeks."""
        n, m = 48, 12
        verts = [(x, self.front(x,z)-lift-depth, z)]
        faces = []
        for j in range(1,m+1):
            a = pi*.5*j/m
            r = sin(a)
            for i in range(n):
                t = TAU*i/n
                u, v = w*r*cos(t)*(1-taper*r*sin(t)), h*r*sin(t)
                xx = x + u*cos(turn) + v*sin(turn)
                zz = z + v*cos(turn) - u*sin(turn)
                yy = self.front(xx,zz) - lift - depth*cos(a)
                verts.append((xx,yy,zz))
                k, l = 1+(j-1)*n+i, 1+(j-1)*n+(i+1)%n
                faces.append((0,k,l) if j == 1 else (k-n,k,l,l-n))
        # Bury the rim in the head so accent layers also meet at grazing angles.
        for i in range(n):
            k, l = 1+(m-1)*n+i, 1+(m-1)*n+(i+1)%n
            xx,yy,zz = verts[k]
            verts.append((xx,yy+lift+.018,zz))
            faces.append((k,k+n,l+n,l))
        patch = surface(name, self.head, (0,0,0), verts, faces, color)
        patch['inlay'] = [float(v) for v in (x,z,w,h,turn,lift,depth,taper)]
        return patch

    def limbs(self, hand=None, foot=None, *, build=None, stance=.464, shoulder=.536):
        for s in SIDES:
            arm = joint(f'Paw{s}', self.root, (s*shoulder,-.296,.71))
            if build:
                leg = joint(f'Foot{s}', self.root, (s*stance,-.402,.207), (-.318,s*.34,s*.14))
                build(self, s, leg, arm)
            else:
                padded_foot(self.root, s, foot or self.coat)
                paw(arm, s, hand or self.coat)

    def ear(self, s, x, z, pitch=0, *, y=.01, slope=0):
        return joint(f'Ear{s}', self.head, (s*x,y,z), (slope,s*pitch,s*.05))

    def round_ears(self, x, z, w, h, color=None, inner=PINK, *, turn=0, y=.01, depth=.18):
        for s in SIDES:
            ear = self.ear(s,x,z,turn,y=y)
            ball('Ear', ear, (0,0,0), (w,depth,h), color or self.coat, n=48)
            if inner:
                ball('Inner ear', ear, (0,-depth*.56,.01), (w*.70,depth*.56,h*.70), inner, n=40)

    def eyes(self, x=.372, z=-.04, lift=.01, *, rim=None, scale=1):
        for s in SIDES:
            eye = joint(f'Eye{s}', self.head, (s*x,self.front(x,z)-lift,z), (.03,0,s*.345))
            if rim:
                ball('Eye rim', eye, (0,.011,0), (.126,.056,.153), rim, n=48)
            eyeball = eye
            if scale != 1:
                eyeball = obj('Iris', None, eye, (0,0,0))
                eyeball.scale = (scale,)*3
            glass_eye(eyeball)

    def blush(self, x=.579, z=-.20, lift=0, color=ROSE, width=.123):
        for s in SIDES:
            self.patch('Rosy cheeks', s*x,z,width,width*.56,color,lift=lift,depth=.038)

    def muzzle(self, w=.28, h=.205, z=-.207, color=CREAM, depth=.148, power=1):
        y = -self.ry+.026
        ball('Muzzle', self.head, (0,y,z), (w,depth,h), color, power=power, n=64)
        return y-depth

    def nose(self, y, z=-.15, width=.099, color=NOSE, height=None):
        ball('Nose', self.head, (0,y,z), (width,.054,height or width*.63),
             mat(color,'satin'), taper=-.26, n=40)

    def grin(self, y, z=-.15, w=.132, color=INK):
        curve('Mouth', self.head, [(0,y,z-.016),(0,y-.009,z-.082)], .015,color)
        for s in SIDES:
            curve('Mouth', self.head,
                  [(0,y-.009,z-.078),(s*w*.52,y-.003,z-.116),(s*w,y+.012,z-.082)], .016,color)

    def smile(self, y, z=-.204, w=.145):
        curve('Smile', self.head, [(-w,y+.018,z),(0,y-.004,z-.062),(w,y+.018,z)], .019, INK)

    def tail(self, x=.46, y=.26, z=.20):
        return joint('Tail', self.root, (x,y,z))
