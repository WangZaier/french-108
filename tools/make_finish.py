"""Rebuild the small, non-destructive lighting and fitting corrections for v1.0.0.

Uses the published mesh and baked lighting (no Blender source required).
Run at the repo root: python tools/make_finish.py [path/to/web/house]
Requires Python 3.11+, numpy, scipy. Neither Python nor this generator runs in the browser.
"""
from collections import defaultdict
import gzip
import json
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parents[1]
VENTS = [[5.998, -6.181, 2.4], [5.998, -10.076, 2.4]]
# The porcelain cup (slot 64) has bespoke printed artwork and stays in
# place. The plinth, handles, saucer and machine are a single rigid fitting.
ESPRESSO = (3, 6, 10, 13, 14, 25, 31, 65, 82, 83, 84)


def appliance(points):
    return np.all(abs(points - [7.50, -3.12, 1.07]) < [.241, .24, .1885], axis=1)


def unpack(definition, read):
    data = gzip.decompress(read(definition["file"] + "-pack.bin"))
    n, count = definition["n"], definition["i"]
    xyzm = np.frombuffer(data, "<i2", 4*n).reshape(-1, 4)
    p = xyzm[:, :3] * definition["scale"] + definition["center"]
    xy = np.frombuffer(data, "<i2", 2*n, 8*n).reshape(-1, 2) / 32767
    z = 1 - abs(xy).sum(axis=1)
    normal = np.column_stack((xy - np.where(xy >= 0, 1, -1)*np.maximum(-z, 0)[:, None], z))
    normal /= np.linalg.norm(normal, axis=1)[:, None]
    illumination = np.frombuffer(data, "u1", 8*n, 20*n).reshape(-1, 8)
    triangles = np.frombuffer(data, "<u4", count, len(data) - count*4).reshape(-1, 3)
    return p, normal, xyzm[:, 3], illumination, triangles


def components(p, triangles, ids, material):
    tri = triangles[ids[triangles[:, 0]] == material]
    if not len(tri):
        return
    edges = csr_matrix((np.ones(tri.size, "B"), (tri.ravel(), tri[:, [1, 2, 0]].ravel())),
                       shape=(len(p), len(p)))
    _, label = connected_components(edges, directed=False)
    order = np.argsort(label)
    counts = np.bincount(label)
    starts = counts.cumsum() - counts
    for k in np.flatnonzero(counts > 1):
        indices = order[starts[k]:starts[k] + counts[k]]
        bounds = p[indices]
        lo, hi = bounds.min(axis=0), bounds.max(axis=0)
        yield indices, (lo + hi)*.5, hi-lo


def find_mounts(mesh, read):
    """Find the small turned knobs with a coaxial backplate and the 52 mm light diffusers."""
    knobs, spots = [], []
    for desc in mesh:
        if not desc["g"].startswith(("fittings_", "room-01-")) or desc["clear"]:
            continue
        p, normal, ids, light, tri = unpack(desc, read)
        if desc["g"].startswith("fittings_"):
            pieces = list(components(p, tri, ids, 14))
            for indices, c, size in pieces:
                if not np.allclose(np.sort(size), [.023, .032, .032], atol=.00035):
                    continue
                axis = int(size.argmin())
                plate = [u[axis] - c[axis] for _, u, s in pieces
                         if s[axis] < .004 and abs(s.max()-.0235) < .0015
                         and np.linalg.norm(np.delete(u - c, axis)) < .0006
                         and .018 < abs(u[axis] - c[axis]) < .030]
                if not plate:
                    continue
                sign = 1 if np.mean(plate) < 0 else -1
                c[axis] -= sign * .027
                knobs.append([axis, sign, *c.round(5).tolist()])
        else:
            for _, c, size in components(p, tri, ids, 32):
                if np.allclose(size, [.052, .052, .002], atol=.00022):
                    spots.append([*c[:2].round(4).tolist(), round(float(c[2]+.0116), 3)])
    if (len(knobs), len(spots)) != (94, 17):
        raise ValueError("Expected the 94 paired-profile knobs and 17 downlights of French108 v1")
    return sorted(knobs), sorted(spots)


def inside(points, desc, pad):
    return np.all((points >= np.array(desc["min"]) - pad) &
                  (points <= np.array(desc["max"]) + pad), axis=1)


def runs(removed):
    changes = np.flatnonzero(np.diff(np.r_[False, removed, False].astype("i1")))
    return (changes * 3).tolist()


def smooth_plane(xy, values, source, radius, step=.04):
    """Integrate independent sky, lamp and solar channels on a metric grid.

    A cell is averaged before convolution so vertices at a dense bevel cannot
    outweigh a sparser panel. Interpolate the field back at the actual vertex
    positions, including vertices duplicated on a mesh partition.
    """
    from scipy.ndimage import gaussian_filter, map_coordinates

    st = (xy - xy.min(axis=0)) / step + 1
    ij = np.rint(st).astype(int)
    grid = np.zeros((*tuple(ij.max(axis=0)+2), 21), "f4")
    # Reconstruct in linear light. The last twelve channels are square-
    # encoded sun terms. The two RGB illumination triples use gamma 1/.45.
    gamma = np.array([1/.45]*3 + [1] + [1/.45]*3 + [1] + [2]*12, "f4")
    linear = (values[source]/255.) ** gamma
    np.add.at(grid, tuple(ij[source].T), np.column_stack((linear, np.ones(source.sum()))))
    grid /= np.maximum(1, grid[..., -1:])
    field = gaussian_filter(grid, (radius/step, radius/step, 0), mode="constant")
    channels = np.column_stack([map_coordinates(layer, st.T, order=1)
                                for layer in field.transpose(2, 0, 1)])
    fit = channels[:, :-1]/np.maximum(channels[:, -1:], 1.e-8)
    return 255.*np.clip(fit, 0., 1.) ** (1/gamma), channels[:, -1]


def ceiling_zones(xy):
    """Keep illumination separated by the real room partitions, never by mesh id."""
    x, y = xy[:, 0], -xy[:, 1]
    zone = np.zeros(len(x), "i1")
    zone[(x < 3.7) & (y >= 5.7)] = 1
    zone[(x > 7.9) & (y > 5.7)] = 2
    zone[(x < 1.8) & (y < 5.7)] = 3
    zone[(x >= 1.8) & (x < 5.2) & (y < 3.11)] = 4
    zone[(x >= 5.2) & (y < 2.52)] = 5
    zone[y > 10.5] = 6 + (x[y > 10.5] > 3.69)
    return zone


def plane_fields(mesh, read, sun, start, spots):
    """One light field per physical plane, even when the exporter split the
    very same face into alternating triangles in different render sections.
    No image-space changes. Materials and non-planar details stay independent.
    """
    groups = defaultdict(list)
    for i, desc in enumerate(mesh):
        if desc['clear'] or desc['dynamic'] or not desc['g'].startswith(('room-', 'shell-', 'Slide')):
            continue
        p, n, ids, lights, _ = unpack(desc, read)
        values = np.column_stack((lights, sun[start[i]:start[i]+len(p)]))
        # The 1–4 mm applied apron is part of the painted soffit. Its bottom
        # and its bevel must use the field of the abutting board. Exclude
        # the upper mouldings and every emissive strip.
        apron = (ids == 29) & (p[:, 2] >= 2.3951) & (p[:, 2] <= 2.405)
        flat = (ids == 28) & (n[:, 2] < -.999) & (p[:, 2] > 2.397)
        sel = np.flatnonzero(flat | apron)
        if len(sel):
            height = np.rint(p[sel, 2]*1000).astype(int)
            height[np.abs(height-2400) <= 5] = 2400
            codes = height*10 + ceiling_zones(p[sel, :2])
            for k in np.unique(codes):
                take = sel[codes == k]
                groups[('ceiling', k)].append((i, take, p[take, :2], values[take], ids[take]))
        # Vertical fascias, rails and window pockets often have only one
        # row of wide triangles along the edge. Include them independently
        # from the soffit, even if their depth is only a few millimetres.
        rails = np.isin(ids, (28, 29)) & (p[:, 2] >= 2.3) & ~(flat | apron)
        smooth = np.isin(ids, (0, 2, 5, 9, 10, 11, 25, 27, 41, 52, 124, 134, 148)) | rails
        for axis in (0, 1, 2):
            sel = np.flatnonzero(smooth & (abs(n[:, axis]) > .99994))
            if len(sel) < 16:
                continue
            # Plane offsets in this export use whole and half millimetres.
            # Quantize at quarter mm, much wider than the compression error.
            height = np.rint(p[sel, axis]*4000).astype('i8')
            keys = height + (ids[sel].astype("i8")*2 + (n[sel, axis]>0))*110000
            order = np.argsort(keys)
            cuts = np.r_[0, np.flatnonzero(np.diff(keys[order]))+1, len(sel)]
            for a, b in zip(cuts[:-1], cuts[1:]):
                if b-a < 16:
                    continue
                take = sel[order[a:b]]
                xy = np.delete(p[take], axis, axis=1)
                groups[('panel', axis, keys[order[a]])].append((i, take, xy, values[take], ids[take]))

    result = defaultdict(list)
    for code, parts in groups.items():
        ceiling = code[0] == 'ceiling'
        trim = not ceiling and parts[0][4][0] in (28, 29)
        if not ceiling and sum(len(a[1]) for a in parts) < (64 if trim else 160):
            continue
        xy = np.vstack([c[2] for c in parts])
        if not ceiling and not trim and np.ptp(xy, axis=0).min() < .135:
            continue
        values = np.vstack([c[3] for c in parts]).astype('f4')
        mats = np.hstack([c[4] for c in parts])
        ao = values[:, 7]
        if ceiling:
            level = code[1]//10
            radius = .194 if level >= 2600 else .167
            source = (mats == 28) & (ao > (63 if level == 2450 else 112))
            holes = np.zeros(len(xy), bool)
            if level == 2400:
                for c in VENTS:
                    holes |= (abs(xy[:, 0]-c[0]) < .986) & (abs(xy[:, 1]-c[1]) < .109)
            for c in spots:
                if abs(c[2]-level*.001) < .003:
                    holes |= np.linalg.norm(xy-c[:2], axis=1) < .086
            source &= ~holes
            if source.sum() < 12:
                continue
            fit, density = smooth_plane(xy, values, source, radius)
            hard = (mats == 29) | holes
            confidence = np.clip((density-.0001)/.004, 0., 1.)
            weight = confidence*np.where(hard, 1., .98*np.clip((ao-14)/45, 0., 1.))
            # Preserve contact under the ceiling roses and along real walls.
            # The narrow trim has the same finish as the soffit, not a dark
            # strip cast by the hidden back face of the old moulding.
            if level == 2400:
                weight = np.where(hard | (ao > 85), confidence, weight)
        elif trim:
            if np.ptp(xy, axis=0).max() < .26:
                continue
            # Fit the low frequency along the rail. Constrain the transverse
            # coordinate so that distinct profile faces keep their relief.
            long = int(np.ptp(xy, axis=0).argmax())
            if np.ptp(xy, axis=0).min() < .10:
                u = xy[:, long]
                groups1d = np.rint(xy[:, 1-long]*500).astype('i4')
                fit = values.copy()
                weight = np.zeros(len(ao))
                for g in np.unique(groups1d):
                    row = np.flatnonzero(groups1d == g)
                    if len(row) < 7 or np.ptp(u[row]) < .19:
                        continue
                    order = row[np.argsort(u[row])]
                    distance = abs(u[order][:, None] - u[order])
                    w = np.exp(-.5*(distance/.103)**2)
                    w /= w.sum(axis=1, keepdims=True)
                    fit[order] = np.sqrt(w @ (values[order]**2))
                    weight[order] = .94
            else:
                source = ao >= max(12., np.percentile(ao, 39)*.78)
                if source.sum() < 23:
                    continue
                fit, density = smooth_plane(xy, values, source, .106)
                weight = np.clip(density/.031, 0., 1.)*.975
        else:
            wall = mats[0] in (0, 2, 27, 52)
            satin = mats[0] in (5, 25, 124, 134, 148)
            radius = .114 if wall else .157 if satin else .093
            source = ao > (107 if wall else 159)
            if source.sum() < 32:
                continue
            fit, density = smooth_plane(xy, values, source, radius)
            confidence = np.clip((density-.001)/.042, 0., 1.)
            weight = confidence * np.clip((ao-38)/92, 0., 1.) * (.94 if satin else .86)
            # Keep the direct geometric shadow within the moulding.
            fit[:, 7] = ao
        balanced = values + weight[:, None]*(fit-values)
        # A single result for coincident vertices, independent of the
        # original alternating winding or the order a chunk was received.
        if len(parts) > 1:
            uv = np.rint(xy*2000).astype('i4')
            _, inv, copies = np.unique(uv[:, 0]*60000 + uv[:, 1], return_inverse=True, return_counts=True)
            repeated = copies[inv] > 1
            if repeated.any():
                ids, back = np.unique(inv[repeated], return_inverse=True)
                total = np.zeros((len(ids), 20), 'f4')
                np.add.at(total, back, balanced[repeated])
                balanced[repeated] = total[back]/copies[inv[repeated], None]
        k = 0
        for i, indices, *_ in parts:
            end = k+len(indices)
            result[i].append((indices, balanced[k:end].astype('f4')))
            k = end
    return result


def reflected_planes(ids, points, sources, removed, payload):
    """Transfer finished surfaces to the independently tessellated optical scene.
    Constrain matches by material, facing and position. Keep an original
    triangle if any corner falls outside the quantization tolerance.
    """
    indices, records = [], []
    for material, chunks in sorted(sources.items()):
        source = np.vstack([pair[0] for pair in chunks])
        light = np.vstack([pair[1] for pair in chunks])
        ix = np.flatnonzero((ids == material) & ~removed)
        tri = points(ix)
        n = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
        length = np.linalg.norm(n, axis=1)
        axis = abs(n).argmax(axis=1)
        dominant = n[np.arange(len(n)), axis]
        valid = (abs(dominant) > .999*length) & (length > 1.e-10)
        ix = ix[valid]
        if not len(ix):
            continue
        q = tri[valid]
        q[np.arange(len(q)), :, axis[valid]] += np.sign(dominant[valid, None])*32.
        distance, near = cKDTree(source).query(q.reshape(-1, 3), distance_upper_bound=.00036)
        full = (distance.reshape(-1, 3) < .00036).all(axis=1)
        if full.any():
            indices.append(ix[full])
            records.append(light[near.reshape(-1, 3)[full]])

    faces = np.concatenate(indices)
    order = np.argsort(faces)
    faces = faces[order].astype('<u4')
    # Each sample contains sky RGB, lamp RGBA and four solar triples.
    # Deduplicate in byte space before storing per-corner references.
    values = np.ascontiguousarray(np.vstack(records)[order])
    table, address = np.unique(values.reshape(-1, 20).view('V20').ravel(), return_inverse=True)
    links = address.reshape(-1, 3).astype('<u4')
    info = [len(payload)//4, len(faces), len(table)]
    payload += np.diff(faces, prepend=np.uint32(0)).astype('<u4').tobytes()
    payload += links.T.tobytes()
    rows = table.view('u1').reshape(-1, 20)
    payload += rows[:, :4].tobytes()
    payload += rows[:, 4:].tobytes()
    print('Reflected surfaces:', len(faces), 'triangles,', len(table), 'light samples')
    return info


def ray_overlay(read, header, sources, payload):
    """Locate old optical copies and the ceiling facets crossed by each aperture."""
    meta = json.loads(read('tree.json'))
    pieces = json.loads(read('parts-v4.json'))['precise-rays.z']['pieces']
    raw = b''.join(gzip.decompress(read(k)) for k in pieces)
    a = np.frombuffer(raw, '<u4', count=meta['triangles']*12).reshape(-1, 12)
    ids = (a[:, 4] >> 16) & 1023
    if ids.max() >= 192:
        raise ValueError("Unexpected optical material palette")
    def points(index):
        b = a[index]
        z = np.stack((b[:, 3] & 65535, b[:, 3] >> 16, b[:, 4] & 65535), axis=1)
        xyz = np.stack((b[:, :3] & 65535, b[:, :3] >> 16, z), axis=2)
        return xyz * (np.array([12.25, 13.5, 3.25])/65535) + [-.5, -12.5, -.25]
    removed = np.zeros(len(a), bool)
    for key, styles, size, expected in [
        ('knobs', [14], [.05, .05, .05], 77456),
        ('spots', [6, 31, 32], [.0435, .0435, .014], 11220),
        ('vents', [5, 6], [.95, .075, .014], 7784),
        ('globes', [32], [.075, .075, .075], 5132),
        ('shade', [32], [.175, .175, .1035], 906)]:
        index = np.flatnonzero(np.isin(ids, styles))
        centres = np.array(header[key])[:, -3:]
        centroid = points(index).mean(axis=1)
        d, j = cKDTree(centres/size).query(centroid/size, p=np.inf)
        match = d <= 1.
        if match.sum() != expected or len(np.unique(j[match])) != len(centres):
            raise ValueError("Unexpected ray geometry for " + key)
        removed[index[match]] = True
    index = np.flatnonzero(np.isin(ids, ESPRESSO))
    group = index[appliance(points(index).mean(axis=1))]
    if len(group) != 14004 or not appliance(points(group).reshape(-1, 3)).all():
        raise ValueError("Unexpected espresso machine in optical mesh")
    removed[group] = True
    index = np.flatnonzero(ids == 28)
    p = points(index)
    lo, hi = p.min(axis=1), p.max(axis=1)
    apertures = []
    for j, c in enumerate(header['spots']+VENTS):
        bounds = np.array([.039, .039, .002] if j < len(header['spots']) else [.950, .071, .002])
        hit = np.all((lo < c+bounds) & (hi > c-bounds), axis=1) & (np.ptp(p[:, :, 2], axis=1) < .0003)
        if not hit.any():
            raise ValueError(f"No aperture for {c}")
        apertures.append(index[hit].tolist())
    field = reflected_planes(ids, points, sources, removed, payload)
    return dict(source=meta, remove=(np.asarray(runs(removed))//3).tolist(), openings=apertures,
                field=field)


def rewrite(mesh, read, knobs, spots):
    # Each record replaces the two 8-bit RGB(A) irradiances, four separate
    # RGB sun terms and an optional fitting index on one original vertex.
    sun = np.frombuffer(gzip.decompress(read("sun-surfaces-pack.bin")), "u1").reshape(-1, 12)
    start = json.loads(read("sun-offsets.json"))
    continuous = plane_fields(mesh, read, sun, start, spots)
    bases = np.array([k[2:] for k in knobs])
    centers = np.array(spots + VENTS)
    mounts = np.vstack((bases, centers))
    indirect = [None for _ in mounts]
    globes = []
    shade = []
    arch_light = None
    panel_light = None
    header, payload = {}, bytearray()
    sources = defaultdict(list)

    for i, d in enumerate(mesh):
        if d["dynamic"] or d["clear"] or d["g"].startswith(("floor", "utility-")):
            continue
        nearby = np.flatnonzero(inside(bases, d, [.1, .1, .18]))
        ds = np.flatnonzero(inside(centers, d, [1.06, .24, .09]))
        shell = d["g"].startswith(("shell-", "room-01-"))
        pendant = d["g"].startswith("room-02-")
        interiors = d["g"].startswith(("room-", "Slide"))
        counter = inside(np.array([[7.5, -3.12, 1.07]]), d, [.241, .24, .1885])[0]
        if not (len(nearby) or len(ds) or shell or interiors or counter):
            continue
        p, normal, ids, light, tri = unpack(d, read)
        ind = np.column_stack((light, sun[start[i]:start[i] + len(p)])).astype('f4')
        original = ind.copy()
        for sel, gradient in continuous.get(i, []):
            ind[sel] = gradient
        patch = np.zeros(len(p), "u1")
        replace = np.zeros(len(p), bool)
        if counter:
            old = appliance(p) & np.isin(ids, ESPRESSO)
            expected = {'precise070': 7696, 'precise074': 12464,
                        'precise148': 9637, 'precise149': 7019}.get(d['file'], 0)
            if np.all(old[tri], axis=1).sum() != expected:
                raise ValueError("Unexpected counter object in " + d['file'])
            replace[old] = True
            if d['file'] == 'precise074':
                front = old & (ids == 31) & (normal[:, 0] < -.95)
                panel_light = np.median(ind[front], axis=0)

        if pendant:
            # Keep the actual two tiers of the lounge pendant. The floor
            # lamp and ceiling diffusers share this material but not its size.
            for indices, c, size in components(p, tri, ids, 32):
                if not np.allclose(size, [.148, .148, .148], atol=.002):
                    continue
                replace[indices] = True
                globes.append(c.round(5).tolist())
                indirect.append(np.median(ind[indices], axis=0))

        if d['g'].startswith('room-03-'):
            dome = (ids == 32) & np.all(abs(p-[5.795, -3.473, 1.8145]) < [.175, .175, .1035], axis=1)
            if dome.any():
                replace[dome] = True
                shade.append(((p[dome].min(axis=0) + p[dome].max(axis=0))*.5).round(4).tolist())
                indirect.append(np.median(ind[dome], axis=0))

        if d['g'].startswith('room-04-'):
            # The two rectangular outer stiles continue behind the curved
            # opening. Measure the existing inner glazing bead at its face,
            # so the rebated head joining the stiles follows the same light.
            metal = (ids == 3) & (abs(p[:, 1]+5.825) < .0012) & (p[:, 2] > 1.936)
            metal &= abs(np.linalg.norm(p[:, [0, 2]]-[7.382, 1.921], axis=1)-.322) < .014
            if metal.sum() > 80:
                arch_light = np.median(ind[metal], axis=0)
            # Unwrap the entry reveal by arc length. Its normals rotate,
            # so a planar gather cannot separate the glass from the paint.
            arc = p[:, [0, 2]] - [7.381, 1.8925]
            radius = np.linalg.norm(arc, axis=1)
            inward = np.sum(arc*normal[:, [0, 2]], axis=1)
            for r in (.3565, .389):
                active = (ids == 5) & (inward < -.84*r) & (arc[:, 1] > -.004)
                active &= (abs(radius-r) < .009) & (abs(p[:, 1]+5.75) < .184)
                take = np.flatnonzero(active)
                if len(take) < 60:
                    continue
                xy = np.column_stack((np.arctan2(arc[take, 0],arc[take, 1])*r, p[take, 1]))
                mask = ind[take, 7] > np.percentile(ind[take, 7], 12)
                if mask.sum() > 36:
                    fit, confidence = smooth_plane(xy, ind[take], mask, .049, .014)
                    ind[take] += (fit-ind[take])*np.clip(confidence[:, None]/.017, 0, 1)

        # Hardware is split across several chunks in the original export.
        # Remove only the brass pieces inside each measured mounting cylinder.
        if len(nearby) and np.any(ids == 14):
            brass = np.flatnonzero(ids == 14)
            for j in nearby:
                axis, sign = knobs[j][:2]
                q = p[brass] - bases[j]
                axial = q[:, axis] * sign
                radial = np.linalg.norm(q[:, [1-axis, 2]], axis=1)
                hit = brass[(axial > -.00035) & (axial < .039) & (radial < .0163)]
                if len(hit):
                    replace[hit] = True
                    if len(hit) >= 370:
                        # Use the measured illumination of the original metal
                        # head, not the buried washers or the inside of the stem.
                        pick = hit[(p[hit, axis] - bases[j, axis])*sign > .015]
                        indirect[j] = np.percentile(ind[pick], 64, axis=0)

        # Restore a continuous lacquer field across the centred knob shadow.
        # The original stiles have ~3 mm horizontal but ~72 mm vertical spacing.
        # Interpolating an occluded centre sample makes a long black triangle.
        for j in nearby:
            axis, sign = knobs[j][:2]
            candidate = np.flatnonzero((normal[:, axis]*sign > .997) &
                                       (np.abs(p[:, axis]-bases[j, axis]) < .007) & (ids != 14))
            if not len(candidate):
                continue
            pos = p[candidate][:, [1-axis, 2]] - bases[j, [1-axis, 2]]
            near = (np.abs(pos[:, 0]) < .082) & (np.abs(pos[:, 1]) < .23)
            candidate, pos = candidate[near], pos[near]
            if not len(candidate):
                continue
            distance = np.linalg.norm(pos, axis=1)
            idx = candidate[distance < .044]
            if not len(idx):
                continue
            # Treat each rail and each leaf separately. Samples above and below
            # the inset share a horizontal coordinate, even on a very thin stile.
            for material in np.unique(ids[idx]):
                same = ids[candidate] == material
                dest = same & (distance < .046)
                source = same & (distance > .047)
                if not dest.any() or not source.any():
                    continue
                q = pos[source]
                delta = pos[dest, None] - q
                dz = np.abs(delta[:, :, 1])
                weights = np.exp(-.5*((delta[:, :, 0]/.012)**2 + (dz/.085)**2))
                weights *= np.exp(-.5*((p[candidate[dest], None, axis]-p[candidate[source], axis])/.00055)**2)
                rows = weights.sum(axis=1)
                accept = rows > .001
                if accept.any():
                    vals = ind[candidate[source]]
                    res = (weights[accept] @ vals) / rows[accept, None]
                    ind[candidate[dest][accept]] = res
            # Cover the whole primitive on either side of the mounting point;
            # the shader computes the occlusion radius in real units.
            zone = candidate[distance < .146]
            closer = np.linalg.norm(p[zone] - bases[j], axis=1) < np.linalg.norm(
                p[zone] - mounts[patch[zone].astype('i4') - 1], axis=1)
            patch[zone[closer | (patch[zone] == 0)]] = j + 1

        if shell:
            # Group horizontal ceiling fields by actual height. Do not bridge
            # the drop between the cove and the main plasterboard.
            flat = (ids == 28) & (normal[:, 2] < -.9999) & (p[:, 2] > 2.385)
            for j in ds:
                c = centers[j]
                q = p - c
                is_vent = j >= len(spots)
                if is_vent:
                    bound = np.maximum(abs(q[:, 0]) - .948, abs(q[:, 1]) - .071)
                    hardware = (ids == 5) | (ids == 6)
                else:
                    bound = np.linalg.norm(q[:, :2], axis=1) - .043
                    hardware = (ids == 31) | (ids == 6) | (ids == 32)
                old = hardware & (bound < (.003 if is_vent else .00055)) & (abs(q[:, 2]) < .014)
                replace[old] = True
                tag = flat & (abs(q[:, 2]) < .003) & (bound < .21)
                patch[tag] = j + len(knobs) + 1
                if old.any() and (indirect[j+len(knobs)] is None or old.sum() > 500):
                    use = old & (normal[:, 2] < -.70) & (ids == (5 if is_vent else 31))
                    if use.any():
                        indirect[j+len(knobs)] = np.percentile(ind[use], 70, axis=0)

        drop = np.all(replace[tri], axis=1)
        if np.any(replace[tri]) and np.any(replace[tri] != drop[:, None]):
            raise ValueError(f"Incomplete connected fitting in {d['file']}")
        edited = np.clip(np.rint(ind), 0, 255).astype('u1')
        # Include unchanged corners bordering the corrected ones. Encode
        # facing by offsetting along the normal axis beyond the house bounds.
        if i in continuous:
            scope = patch > 0
            for indices, _ in continuous[i]:
                scope[indices] = True
            index = np.flatnonzero(scope & ~replace & (abs(normal).max(axis=1) > .999))
            for material in np.unique(ids[index]):
                take = index[ids[index] == material]
                axis = abs(normal[take]).argmax(axis=1)
                coords = p[take].copy()
                coords[np.arange(len(take)), axis] += np.sign(normal[take, axis])*32.
                sources[material].append((coords, edited[take]))
        sel = np.flatnonzero(np.any(edited != original, axis=1) | (patch > 0))
        if not (drop.any() or len(sel)):
            continue
        header[d["file"]] = [len(payload)//4, len(sel), runs(drop), d["n"], d["i"]]
        # The scene header fixes the vertex order. Write per-channel differences
        # against the original bytes so small changes stay cheap to deliver.
        payload += (sel.astype("<u4") | (patch[sel].astype("<u4") << 24)).tobytes()
        payload += (edited[sel] - original[sel].astype("u1")).T.tobytes()

    if len(globes) != 10:
        raise ValueError("Expected ten 148 mm opal shades on the central pendant")
    if len(shade) != 1:
        raise ValueError("Expected one dining pendant")
    indirect.extend([arch_light, panel_light])
    if any(v is None for v in indirect):
        raise ValueError("Incomplete lighting samples: " + str([k for k, v in enumerate(indirect) if v is None]))
    light_table = np.rint(np.array(indirect)).astype('i4').tolist()
    return dict(meshCount=len(mesh), knobs=knobs, spots=spots, vents=VENTS,
                globes=globes, shade=shade, arch=[[7.382, -5.825, 1.921]],
                coffee=[[7.547, -3.17, 1.073]], lighting=light_table, chunks=header), payload, sources


def generate(read):
    mesh = json.loads(read("interior.json"))["mesh"]
    knobs, spots = find_mounts(mesh, read)
    header, payload, sources = rewrite(mesh, read, knobs, spots)
    count = len(payload)//24
    header["rays"] = ray_overlay(read, header, sources, payload)
    j = json.dumps(header, separators=(",", ":")).encode("utf8")
    j += b" " * (-len(j) % 4)
    blob = gzip.compress(struct.pack('<I', len(j)) + j + payload, compresslevel=9, mtime=0)
    print(len(header["chunks"]), "sections,", count, "updated vertices,", len(blob), "bytes")
    return header, blob


if __name__ == "__main__":
    base = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "web" / "house"
    _, blob = generate(lambda name: (base/name).read_bytes())
    (ROOT / "web" / "joinery-v1.bin").write_bytes(blob)
