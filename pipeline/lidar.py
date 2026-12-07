"""Lidar processing: point loading, per-building height/roof statistics, tree detection."""
import math
import os

import laspy
import numpy as np
from pyproj import CRS, Transformer
from scipy import ndimage
import shapely
from shapely.geometry import Polygon

GROUND, LOWVEG, MEDVEG, HIGHVEG, BUILDING, NOISE, WATER, HIGHNOISE, BRIDGE = 2, 3, 4, 5, 6, 7, 9, 18, 17


def _tile_transform(hdr, C):
    """Return (fn(x, y) -> (E, N) in EPSG:26911), z_factor to metres."""
    crs = None
    try:
        crs = hdr.parse_crs()
    except Exception:
        crs = None
    zf = 1.0
    if crs is None:
        return (lambda x, y: (x, y)), zf, 'unknown (assumed EPSG:26911)'
    sub = crs.sub_crs_list if crs.is_compound else [crs]
    horiz = sub[0]
    if len(sub) > 1:
        v = sub[1]
        try:
            unit = v.axis_info[0].unit_conversion_factor
            zf = unit
        except Exception:
            pass
    else:
        try:
            zf = horiz.axis_info[0].unit_conversion_factor
        except Exception:
            pass
    tgt = CRS.from_epsg(C.EPSG)
    if horiz.equals(tgt) or horiz.to_epsg() in (26911, 6340):
        hf = 1.0
        try:
            hf = horiz.axis_info[0].unit_conversion_factor
        except Exception:
            pass
        if hf == 1.0:
            return (lambda x, y: (x, y)), zf, horiz.name
    tr = Transformer.from_crs(horiz, tgt, always_xy=True)
    return (lambda x, y: tr.transform(x, y)), zf, horiz.name


def load_points(files, bounds_local, C, log):
    """Load all points inside bounds (local x0,z0,x1,z1). Returns dict of arrays: x, z, y(elev m), cls, ret, nret."""
    xs, zs, ys, cs, rs, ns = [], [], [], [], [], []
    for fn in files:
        with laspy.open(fn) as fh:
            tf, zf, crsname = _tile_transform(fh.header, C)
            log('lidar', os.path.basename(fn), 'points', fh.header.point_count, 'crs', crsname, 'zfactor', zf)
            for chunk in fh.chunk_iterator(5_000_000):
                cls = np.asarray(chunk.classification)
                keep = (cls != NOISE) & (cls != HIGHNOISE)
                if not keep.any():
                    continue
                e, n = tf(np.asarray(chunk.x)[keep], np.asarray(chunk.y)[keep])
                x = np.asarray(e) - C.E0
                z = -(np.asarray(n) - C.N0)
                m = (x >= bounds_local[0]) & (x <= bounds_local[2]) & (z >= bounds_local[1]) & (z <= bounds_local[3])
                if not m.any():
                    continue
                xs.append(x[m].astype(np.float32))
                zs.append(z[m].astype(np.float32))
                ys.append((np.asarray(chunk.z)[keep][m] * zf).astype(np.float32))
                cs.append(cls[keep][m].astype(np.uint8))
                rs.append(np.asarray(chunk.return_number)[keep][m].astype(np.uint8))
                ns.append(np.asarray(chunk.number_of_returns)[keep][m].astype(np.uint8))
    if not xs:
        return None
    pts = {'x': np.concatenate(xs), 'z': np.concatenate(zs), 'y': np.concatenate(ys), 'cls': np.concatenate(cs),
           'ret': np.concatenate(rs), 'nret': np.concatenate(ns)}
    u, c = np.unique(pts['cls'], return_counts=True)
    log('lidar total', len(pts['x']), 'classes', dict(zip(u.tolist(), c.tolist())))
    return pts


RES = 0.5  # raster resolution for footprint id map


def rasterize_ids(polys, C, shrink=0.0):
    nx = int((C.MAX_X - C.MIN_X + 40) / RES) + 1
    nz = int((C.MAX_Z - C.MIN_Z + 40) / RES) + 1
    x0, z0 = C.MIN_X - 20, C.MIN_Z - 20
    idmap = np.full((nz, nx), -1, dtype=np.int32)
    for k, p in enumerate(polys):
        q = p.buffer(-shrink) if shrink else p
        if q.is_empty:
            q = p
        minx, minz, maxx, maxz = q.bounds
        i0, i1 = max(0, int((minx - x0) / RES)), min(nx - 1, int((maxx - x0) / RES) + 1)
        j0, j1 = max(0, int((minz - z0) / RES)), min(nz - 1, int((maxz - z0) / RES) + 1)
        if i1 < i0 or j1 < j0:
            continue
        ii, jj = np.meshgrid(np.arange(i0, i1 + 1), np.arange(j0, j1 + 1))
        cx = x0 + (ii + 0.5) * RES
        cz = z0 + (jj + 0.5) * RES
        inside = shapely.contains_xy(q, cx, cz)
        idmap[jj[inside], ii[inside]] = k
    return idmap, x0, z0


def trimmed_rms(r, clip=2.0):
    r = np.clip(np.abs(r), 0, clip)
    return float(np.sqrt(np.mean(r * r)))


def fit_roof(px, pz, py, poly):
    """Classify roof form from roof points. Returns dict roof, eave, top, ridge (frame radians or None)."""
    rect = poly.minimum_rotated_rectangle
    rc = np.array(rect.exterior.coords)[:4]
    e1 = rc[1] - rc[0]
    e2 = rc[2] - rc[1]
    if np.linalg.norm(e1) >= np.linalg.norm(e2):
        uax, l2, w2 = e1 / np.linalg.norm(e1), np.linalg.norm(e1), np.linalg.norm(e2)
    else:
        uax, l2, w2 = e2 / np.linalg.norm(e2), np.linalg.norm(e2), np.linalg.norm(e1)
    vax = np.array([-uax[1], uax[0]])
    ctr = rc.mean(axis=0)
    L, W = l2 / 2, w2 / 2
    du = (px - ctr[0]) * uax[0] + (pz - ctr[1]) * uax[1]
    dv = (px - ctr[0]) * vax[0] + (pz - ctr[1]) * vax[1]
    med = float(np.median(py))
    p85, p99 = np.percentile(py, [85, 99])
    res = {}
    res['flat'] = (trimmed_rms(py - med), None)

    p3, p98 = np.percentile(py, [3, 98])
    keep = (py >= p3) & (py <= p98)  # drop chimneys, rooftop units and low edge returns before fitting

    def lin(feat):
        A = np.stack([np.ones_like(feat), feat], axis=1)
        sol, *_ = np.linalg.lstsq(A[keep], py[keep], rcond=None)
        return sol, trimmed_rms(py - A @ sol)
    fg_u = W - np.abs(dv)          # ridge along u
    fg_v = L - np.abs(du)          # ridge along v
    fh = np.minimum(W - np.abs(dv), L - np.abs(du))
    for name, feat, span in (('gabled_u', fg_u, W), ('gabled_v', fg_v, L), ('hipped', fh, min(L, W))):
        sol, rms = lin(feat)
        res[name] = (rms, sol, span)
    best = min(('gabled_u', 'gabled_v', 'hipped'), key=lambda k: res[k][0])
    rms, sol, span = res[best]
    flat_rms = res['flat'][0]
    pitch = math.degrees(math.atan(max(sol[1], 0)))
    ang_u = math.atan2(-uax[1], uax[0])
    ang_v = math.atan2(-vax[1], vax[0])
    if sol[1] > 0 and 8 <= pitch <= 60 and rms < 0.65 * flat_rms and rms < 0.9 and span > 2.5:
        eave = float(sol[0])
        top = float(sol[0] + sol[1] * span)
        if best == 'hipped':
            roof = 'pyramid' if L / max(W, 0.1) < 1.15 else 'hipped'
            ridge = ang_u
        else:
            roof = 'gabled'
            ridge = ang_u if best == 'gabled_u' else ang_v
        return {'roof': roof, 'eave': eave, 'top': max(top, eave + 0.5), 'ridge': ridge, 'pitch': pitch, 'rms': rms}
    if flat_rms < 1.3:
        return {'roof': 'flat', 'eave': float(p85), 'top': float(max(p99, p85)), 'ridge': None, 'rms': flat_rms}
    return {'roof': 'complex', 'eave': float(np.percentile(py, 70)), 'top': float(p99), 'ridge': None, 'rms': flat_rms}


def building_stats(braw, pts, terr, C, log):
    polys = [b['poly'] for b in braw]
    out = []
    # base: lowest DEM point under the footprint (vertices + interior samples)
    bases = []
    for p in polys:
        xy = np.array(p.exterior.coords)
        rp = p.representative_point()
        xs = np.concatenate([xy[:, 0], [rp.x]])
        zs = np.concatenate([xy[:, 1], [rp.y]])
        bases.append(float(np.min(terr.sample(xs, zs))))
    if pts is None:
        return [{'h': 'none', 'base': b, 'reason': 'no lidar'} for b in bases]
    idmap, x0, z0 = rasterize_ids(polys, C, shrink=0.6)
    ii = ((pts['x'] - x0) / RES).astype(np.int64)
    jj = ((pts['z'] - z0) / RES).astype(np.int64)
    ok = (ii >= 0) & (ii < idmap.shape[1]) & (jj >= 0) & (jj < idmap.shape[0])
    ids = np.full(len(ii), -1, dtype=np.int32)
    ids[ok] = idmap[jj[ok], ii[ok]]
    sel = ids >= 0
    pid = ids[sel]
    order = np.argsort(pid, kind='stable')
    pid = pid[order]
    px, pz, py, pc = pts['x'][sel][order], pts['z'][sel][order], pts['y'][sel][order], pts['cls'][sel][order]
    bounds = np.searchsorted(pid, np.arange(len(polys) + 1))
    has_bldg_class = (pts['cls'] == BUILDING).any()
    # lidar coverage (cells with any return, lightly dilated): a footprint must be >= 85 % covered to be measured
    cov = np.zeros(idmap.shape, dtype=bool)
    cov[jj[ok], ii[ok]] = True
    cov = ndimage.binary_dilation(cov, iterations=2)
    nid = len(polys)
    flat_ids = idmap.ravel()
    inb = flat_ids >= 0
    cells_total = np.bincount(flat_ids[inb], minlength=nid)
    cells_cov = np.bincount(flat_ids[inb & cov.ravel()], minlength=nid)
    pcell = (jj[sel][order] * idmap.shape[1] + ii[sel][order])
    log('building stats: %d footprints, building class present: %s' % (len(polys), has_bldg_class))
    for k, p in enumerate(polys):
        a, b = bounds[k], bounds[k + 1]
        base = bases[k]
        tot = max(int(cells_total[k]), 1)
        cfrac = cells_cov[k] / tot
        if b - a == 0 or cfrac < 0.85:
            why = 'outside lidar coverage' if cfrac < 0.05 else ('partial lidar coverage (%d%%)' % round(cfrac * 100)) if cfrac < 0.85 else 'inside survey, no returns'
            out.append({'h': 'none', 'base': base, 'reason': why})
            continue
        x, z, y, c, cell = px[a:b], pz[a:b], py[a:b], pc[a:b], pcell[a:b]
        hag = y - terr.sample(x, z)  # height above the local ground, not above the lowest corner
        nonveg = (c != GROUND) & (c != LOWVEG) & (c != MEDVEG) & (c != HIGHVEG) & (c != WATER)
        m = (c == BUILDING) & (hag > 2.0) if has_bldg_class else nonveg & (hag > 2.0)
        tot_cells = max(int(cells_total[k]), 1)
        if has_bldg_class and (m.sum() < max(15, 0.15 * p.area) or len(np.unique(cell[m])) / tot_cells < 0.45):
            m = nonveg & (hag > 2.0)  # roofs partly classified as unclassified (class 1)
        n = int(m.sum())
        area = max(p.area, 1)
        roof_cells = len(np.unique(cell[m])) if n else 0
        rfrac = roof_cells / tot
        if n < max(12, 0.4 * area) or rfrac < 0.45:
            ground_frac = float(np.mean(c == GROUND))
            why = 'roof returns cover %d%% of the footprint' % round(rfrac * 100)
            if ground_frac > 0.6:
                why += ', mostly ground: likely built after the survey or not a building'
            out.append({'h': 'none', 'base': base, 'reason': why})
            continue
        f = fit_roof(x[m], z[m], y[m], p)
        if f['eave'] - base < 2.0 or float(np.median(hag[m])) < 2.0:  # hillside buildings: judge against local ground
            out.append({'h': 'none', 'base': base, 'reason': 'roof not above the surrounding ground'})
            continue
        f.update({'h': 'lidar', 'base': base, 'n': n})
        out.append(f)
    return out


def detect_trees(pts, terr, bpolys, C, log, water_polys=()):
    """Individual trees from a 1 m canopy height model. Returns Nx5 array (x, z, height, crown radius, type)."""
    if pts is None:
        return np.zeros((0, 5))
    cls = pts['cls']
    veg = (cls == MEDVEG) | (cls == HIGHVEG) | (cls == LOWVEG)
    if veg.sum() < 1000:  # no vegetation classes: use unclassified non-ground
        veg = (cls == 1)
    x, z, y = pts['x'][veg], pts['z'][veg], pts['y'][veg]
    hag = y - terr.sample(x, z)
    m = (hag > 0.5) & (hag < 45)
    x, z, hag = x[m], z[m], hag[m]
    R = 1.0
    x0, z0 = C.MIN_X, C.MIN_Z
    nx = int((C.MAX_X - C.MIN_X) / R) + 1
    nz = int((C.MAX_Z - C.MIN_Z) / R) + 1
    i = np.clip(((x - x0) / R).astype(int), 0, nx - 1)
    j = np.clip(((z - z0) / R).astype(int), 0, nz - 1)
    chm = np.zeros((nz, nx), dtype=np.float32)
    np.maximum.at(chm, (j, i), hag.astype(np.float32))
    # remove canopy over buildings
    masks = list(bpolys) + list(water_polys)
    if masks:
        idmap, bx0, bz0 = rasterize_ids(masks, C, shrink=0.0)
        # downsample the 0.5 m id map to 1 m: a cell is masked if any of its four sub-cells is
        hit = idmap >= 0
        hh, ww = hit.shape[0] // 2 * 2, hit.shape[1] // 2 * 2
        hit = hit[:hh, :ww]
        sub = hit[0::2, 0::2] | hit[0::2, 1::2] | hit[1::2, 0::2] | hit[1::2, 1::2]
        sub = ndimage.binary_dilation(sub, iterations=1)
        oi = int(round((x0 - bx0) / 1.0))
        oj = int(round((z0 - bz0) / 1.0))
        bm = sub[oj:oj + nz, oi:oi + nx]
        bm = np.pad(bm, ((0, max(0, nz - bm.shape[0])), (0, max(0, nx - bm.shape[1]))))[:nz, :nx]
        chm[bm] = 0
    sm = ndimage.gaussian_filter(chm, 0.8)
    # variable-window local maxima
    peaks = np.zeros_like(sm, dtype=bool)
    for lo, hi, size in ((1.5, 6, 3), (6, 12, 5), (12, 20, 7), (20, 60, 9)):
        mf = ndimage.maximum_filter(sm, size=size)
        peaks |= (sm == mf) & (sm >= lo) & (sm < hi)
    peaks &= chm >= 1.5
    lab, n = ndimage.label(peaks)
    if n == 0:
        return np.zeros((0, 5))
    cent = ndimage.center_of_mass(peaks, lab, range(1, n + 1))
    cent = np.array(cent)
    pj, pi = cent[:, 0].round().astype(int), cent[:, 1].round().astype(int)
    hts = chm[pj, pi]
    # crowns via watershed on inverted CHM
    markers = np.zeros(chm.shape, dtype=np.int32)
    markers[pj, pi] = np.arange(1, n + 1)
    inv = (np.clip(60 - sm, 0, 60) * 1000).astype(np.uint16)
    mask = sm > 1.0
    markers[~mask & (markers == 0)] = -1 if False else 0
    ws = ndimage.watershed_ift(inv, np.where(mask, markers, -1).astype(np.int32))
    ws[~mask] = 0
    # crown area: cells in the basin with height above 45 % of the peak
    hpk = np.zeros(n + 1, dtype=np.float32)
    hpk[1:] = hts
    lbl = ws.ravel()
    ok = (lbl > 0) & (sm.ravel() > 0.45 * hpk[np.clip(lbl, 0, n)])
    area = np.bincount(lbl[ok], minlength=n + 1)[1:]
    rad = np.sqrt(np.maximum(area, 1) / math.pi)
    rad = np.clip(rad, 0.8, 0.45 * hts + 1.5)
    tx = x0 + (cent[:, 1] + 0.5) * R
    tz = z0 + (cent[:, 0] + 0.5) * R
    typ = np.where(hts < 3.0, 2, np.where((rad / np.maximum(hts, 0.1) < 0.24) & (hts > 6), 1, 0))
    keep = (hts >= 1.8) & (rad >= 0.8)
    trees = np.stack([tx, tz, hts, rad, typ], axis=1)[keep]
    log('trees', len(trees), 'types', np.bincount(trees[:, 4].astype(int), minlength=3).tolist(),
        'median h %.1f r %.1f' % (np.median(trees[:, 2]), np.median(trees[:, 3])))
    return trees


def unmapped_buildings(pts, terr, footprints, region, exclude, C, log, min_area=250.0):
    """Building-class lidar clusters with no OSM footprint (buildings missing from OSM).

    footprints: shapely polygons of OSM buildings; region: polygon to search (campus + ring);
    exclude: polygons where unmapped returns are expected (stadium stands, landmark structures).
    Returns a list of {poly, n} with the cluster outline (1 m cells, simplified)."""
    if pts is None:
        return []
    m = pts['cls'] == BUILDING
    x, z, y = pts['x'][m], pts['z'][m], pts['y'][m]
    hag = y - terr.sample(x, z)
    k = hag > 2.5
    x, z = x[k], z[k]
    x0, z0, x1, z1 = region.bounds
    inb = (x >= x0) & (x < x1) & (z >= z0) & (z < z1)
    x, z = x[inb], z[inb]
    R = 1.0
    nx, nz = int((x1 - x0) / R) + 1, int((z1 - z0) / R) + 1
    cnt = np.zeros((nz, nx), np.int32)
    np.add.at(cnt, (((z - z0) / R).astype(int), ((x - x0) / R).astype(int)), 1)
    occ = cnt >= 3
    ii, jj = np.meshgrid(np.arange(nx), np.arange(nz))
    cx, cz = x0 + (ii + 0.5) * R, z0 + (jj + 0.5) * R
    from shapely.ops import unary_union
    from shapely.geometry import box
    mapped = unary_union([p.buffer(1.0) for p in footprints] + [p.buffer(2.0) for p in exclude])
    occ &= ~shapely.contains_xy(mapped, cx, cz)
    occ &= shapely.contains_xy(region, cx, cz)
    occ = ndimage.binary_opening(occ, iterations=1)
    occ = ndimage.binary_closing(occ, iterations=1)
    lab, n = ndimage.label(occ)
    out = []
    if n == 0:
        return out
    sizes = ndimage.sum(occ, lab, range(1, n + 1))
    for k in np.nonzero(sizes >= min_area)[0]:
        js, is_ = np.nonzero(lab == k + 1)
        cells = [box(x0 + i * R, z0 + j * R, x0 + (i + 1) * R, z0 + (j + 1) * R) for i, j in zip(is_, js)]
        poly = unary_union(cells).simplify(1.0)
        if poly.geom_type == 'MultiPolygon':
            poly = max(poly.geoms, key=lambda g: g.area)
        poly = Polygon(poly.exterior)  # drop tiny holes
        if poly.area < min_area * 0.8:
            continue
        out.append({'poly': poly, 'n': int(sizes[k])})
    log('unmapped lidar buildings: %d clusters >= %.0f m2' % (len(out), min_area))
    return out
