"""Build public/data/{world.json, terrain.bin, far.bin, trees.bin} from cached public data.

Inputs (pipeline/.cache, produced by fetch.sh / osm_extract.py):
  dem/terrain.tif   3DEP bare-earth DEM resampled by the USGS service to the 2 m world grid (public domain)
  dem/far.tif       3DEP DEM, 120 m cells, 48 km backdrop (public domain)
  osm_box.json      OSM features (ODbL)
  laz/*.laz         3DEP lidar point clouds (public domain)
Format: docs/WORLD-FORMAT.md
"""
import glob
import json
import math
import os
import sys
import time

import numpy as np
import tifffile
from pyproj import Transformer
from scipy import ndimage
from shapely.geometry import Polygon, LineString, Point
from shapely.ops import unary_union
from shapely import prepared

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import config as C  # noqa: E402
from lidar import load_points, building_stats, detect_trees, unmapped_buildings  # noqa: E402

CACHE = os.path.join(HERE, '.cache')
OUT = os.path.join(HERE, '..', 'public', 'data')
T = Transformer.from_crs(4326, C.EPSG, always_xy=True)

NX = int(round((C.MAX_X - C.MIN_X) / C.CELL)) + 1
NZ = int(round((C.MAX_Z - C.MIN_Z) / C.CELL)) + 1


def log(*a):
    print('[build %s]' % time.strftime('%H:%M:%S'), *a, flush=True)


def to_local(coords):
    lon = np.array([c[0] for c in coords])
    lat = np.array([c[1] for c in coords])
    e, n = T.transform(lon, lat)
    return np.stack([e - C.E0, -(n - C.N0)], axis=1)


def r2(v):
    return round(float(v), 2)


def ring_out(arr, ccw=True):
    """arr: Nx2 local (x, z). CCW seen from above (+y) means, in x/z-down coordinates, signed area (x,z) < 0."""
    a = np.asarray(arr)
    if len(a) > 1 and np.allclose(a[0], a[-1]):
        a = a[:-1]
    # signed area in (x, z) plane; with z pointing south, CCW from above == clockwise in (x,z) == negative area
    s = 0.5 * np.sum(a[:, 0] * np.roll(a[:, 1], -1) - np.roll(a[:, 0], -1) * a[:, 1])
    if (s > 0) == ccw:
        a = a[::-1]
    return [[r2(x), r2(z)] for x, z in a]


def simplify_ring(a, tol=0.15):
    if len(a) < 5:
        return a
    p = Polygon(a).simplify(tol, preserve_topology=True)
    if p.is_empty or p.geom_type != 'Polygon':
        return a
    return np.array(p.exterior.coords)


# ---------------------------------------------------------------- terrain
class Terrain:
    def __init__(self, grid):
        self.g = grid  # NZ x NX elevation (NAVD88 m)

    def sample(self, x, z):
        fx = (np.asarray(x) - C.MIN_X) / C.CELL
        fz = (np.asarray(z) - C.MIN_Z) / C.CELL
        fx = np.clip(fx, 0, NX - 1.001)
        fz = np.clip(fz, 0, NZ - 1.001)
        i = fx.astype(int)
        j = fz.astype(int)
        tx = fx - i
        tz = fz - j
        g = self.g
        return (g[j, i] * (1 - tx) * (1 - tz) + g[j, i + 1] * tx * (1 - tz) + g[j + 1, i] * (1 - tx) * tz +
                g[j + 1, i + 1] * tx * tz)


def write_grid(path, grid_m, base, scale):
    v = np.round((grid_m - C.ELEV0 - base) / scale)
    v = np.clip(v, 0, 65534).astype('<u2')
    v.tofile(path)
    return v


# ---------------------------------------------------------------- classification helpers
ROAD_W = {'motorway': 14, 'trunk': 12, 'primary': 12, 'secondary': 10, 'tertiary': 8, 'residential': 7, 'unclassified': 6,
          'service': 4.5, 'living_street': 5, 'track': 3, 'footway': 2.5, 'path': 1.8, 'cycleway': 2.5, 'steps': 2.5,
          'pedestrian': 5, 'bridleway': 2, 'rail': 3}
ROAD_KIND = {'motorway': 'motorway', 'motorway_link': 'motorway', 'trunk': 'primary', 'trunk_link': 'primary',
             'primary': 'primary', 'primary_link': 'primary', 'secondary': 'secondary', 'secondary_link': 'secondary',
             'tertiary': 'tertiary', 'tertiary_link': 'tertiary', 'residential': 'residential',
             'unclassified': 'residential', 'living_street': 'residential', 'service': 'service', 'track': 'track',
             'footway': 'footway', 'path': 'path', 'cycleway': 'cycleway', 'steps': 'steps', 'pedestrian': 'pedestrian',
             'bridleway': 'path', 'corridor': None, 'construction': None, 'proposed': None, 'elevator': None,
             'platform': 'footway'}


def area_kind(t):
    if t.get('amenity') == 'parking' or t.get('parking') in ('surface',):
        if t.get('parking') in ('multi-storey', 'underground'):
            return None
        return 'parking'
    if t.get('natural') == 'water' or 'water' in t or t.get('landuse') in ('reservoir', 'basin'):
        return 'water'
    if t.get('leisure') == 'stadium' and 'building' not in t:
        return 'stadium'
    if t.get('leisure') == 'pitch':
        return 'pitch'
    if t.get('leisure') == 'track':
        return 'track'
    if t.get('leisure') in ('park', 'garden', 'golf_course', 'dog_park') or \
            t.get('landuse') in ('grass', 'recreation_ground', 'village_green', 'meadow', 'cemetery'):
        if t.get('landuse') == 'cemetery':
            return 'cemetery'
        if t.get('leisure') == 'garden':
            return 'garden'
        return 'lawn'
    if t.get('leisure') == 'playground':
        return 'playground'
    if t.get('natural') in ('wood',) or t.get('landuse') == 'forest':
        return 'wood'
    if t.get('natural') in ('scrub', 'heath', 'grassland', 'bare_rock') or t.get('landuse') in ('brownfield',):
        return 'scrub'
    if t.get('natural') in ('sand', 'beach'):
        return 'sand'
    if t.get('landuse') == 'construction':
        return 'construction'
    if t.get('highway') in ('pedestrian', 'footway') or t.get('area:highway') or t.get('man_made') == 'bridge' or \
            t.get('amenity') in ('marketplace',) or t.get('leisure') == 'common':
        return 'paved'
    return None


def main():
    os.makedirs(OUT, exist_ok=True)
    t0 = time.time()
    # ---------------- terrain
    dem = tifffile.imread(os.path.join(CACHE, 'dem', 'terrain.tif')).astype(np.float64)
    assert dem.shape == (NZ, NX), (dem.shape, NZ, NX)
    bad = dem < -1000
    if bad.any():
        idx = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
        dem = dem[tuple(idx)]
    terr = Terrain(dem)
    tbase = math.floor(dem.min() - C.ELEV0 - 5)
    write_grid(os.path.join(OUT, 'terrain.bin'), dem, tbase, 0.02)
    log('terrain', dem.shape, 'elev', dem.min(), dem.max())

    far = tifffile.imread(os.path.join(CACHE, 'dem', 'far.tif')).astype(np.float64)
    farbad = far < -1000
    if farbad.any():
        idx = ndimage.distance_transform_edt(farbad, return_distances=False, return_indices=True)
        far = far[tuple(idx)]
    fcell = 2 * C.FAR_HALF / (C.FAR_N - 1)
    fbase = math.floor(far.min() - C.ELEV0 - 5)
    write_grid(os.path.join(OUT, 'far.bin'), far, fbase, 0.25)

    # ---------------- OSM
    osm = json.load(open(os.path.join(CACHE, 'osm_box.json')))
    feats = osm['features']
    log('osm features', len(feats))

    campus_ring = None
    campus_poly = None
    cands = []
    for f in feats:
        if f['geom'] == 'area' and f['tags'].get('amenity') == 'university':
            nm = (f['tags'].get('name') or '').lower()
            for r in f['rings']:
                loc = to_local(r['outer'])
                p = Polygon(loc)
                cands.append((('nevada' in nm and 'reno' in nm), p.area, loc, p, f['tags'].get('name')))
    cands.sort(key=lambda c: (not c[0], -c[1]))
    if cands:
        campus_ring, campus_poly = cands[0][2], cands[0][3]
        log('campus outline', cands[0][4], 'area m2', int(cands[0][1]))
    campus_prep = prepared.prep(campus_poly.buffer(5)) if campus_poly is not None else None

    box = Polygon([(C.MIN_X, C.MIN_Z), (C.MAX_X, C.MIN_Z), (C.MAX_X, C.MAX_Z), (C.MIN_X, C.MAX_Z)])
    box_prep = prepared.prep(box)

    # buildings
    braw = []
    far_buildings = []
    for f in feats:
        t = f['tags']
        if f['geom'] != 'area' or 'building' not in t or t.get('building') in ('no', 'roof', 'construction') and False:
            continue
        if t.get('building') == 'no':
            continue
        for k, r in enumerate(f['rings']):
            loc = to_local(r['outer'])
            if len(loc) < 4:
                continue
            loc = simplify_ring(loc)
            holes = [simplify_ring(to_local(h)) for h in r['inner'] if len(h) >= 4]
            try:
                poly = Polygon(loc, holes)
                if not poly.is_valid:
                    poly = poly.buffer(0)
                    if poly.geom_type != 'Polygon':
                        continue
                    loc = np.array(poly.exterior.coords)
                    holes = [np.array(i.coords) for i in poly.interiors]
            except Exception:
                continue
            if poly.area < 6:
                continue
            bid = f['id'] if k == 0 else '%s_%d' % (f['id'], k)
            rec = {'id': bid, 'tags': t, 'poly': poly, 'loc': loc, 'holes': holes}
            if box_prep.contains(poly.centroid):
                braw.append(rec)
            else:
                far_buildings.append(rec)
    log('buildings in box', len(braw), 'outside', len(far_buildings))

    # lidar
    laz_files = sorted(glob.glob(os.path.join(CACHE, 'laz', '*.laz')))
    log('lidar tiles', len(laz_files))
    pts = load_points(laz_files, (C.MIN_X - 20, C.MIN_Z - 20, C.MAX_X + 20, C.MAX_Z + 20), C, log)
    stats = building_stats(braw, pts, terr, C, log)

    buildings = []
    unmeasured = []
    for b, s in zip(braw, stats):
        t = b['tags']
        base_m = s['base']
        lv = None
        try:
            lv = float(t.get('building:levels')) if t.get('building:levels') else None
        except ValueError:
            lv = None
        th = None
        try:
            th = float(str(t.get('height', '')).replace('m', '').strip()) if t.get('height') else None
        except ValueError:
            th = None
        rec = {'id': b['id'], 'name': t.get('name'), 'kind': t.get('building')}
        alts = [t[k] for k in ('alt_name', 'short_name', 'official_name') if t.get(k)]
        if alts:
            rec['alt'] = alts
        rec['fp'] = ring_out(b['loc'], ccw=True)
        if b['holes']:
            rec['holes'] = [ring_out(h, ccw=False) for h in b['holes']]
        rec['base'] = r2(base_m - C.ELEV0)
        if s['h'] == 'lidar':
            rec.update(eave=r2(s['eave'] - C.ELEV0), top=r2(s['top'] - C.ELEV0), roof=s['roof'], h='lidar', pts=s['n'])
            if s.get('ridge') is not None:
                rec['ridge'] = round(s['ridge'], 3)
        else:
            hh = th if th else (lv * 3.4 + 1 if lv else None)
            if hh:
                rec.update(eave=r2(base_m - C.ELEV0 + hh), top=r2(base_m - C.ELEV0 + hh), roof='flat', h='osm', pts=0)
            else:
                rec.update(eave=r2(base_m - C.ELEV0 + 7), top=r2(base_m - C.ELEV0 + 7), roof='flat', h='none', pts=0)
            unmeasured.append({'id': b['id'], 'name': t.get('name'), 'h': rec['h'], 'reason': s.get('reason', '')})
        rec['campus'] = bool(campus_prep.contains(b['poly'].representative_point())) if campus_prep else False
        if lv:
            rec['levels'] = lv
        buildings.append(rec)

    # tall buildings outside the box (downtown skyline backdrop): OSM height only
    skyline = []
    for b in far_buildings:
        t = b['tags']
        try:
            hh = float(str(t.get('height', '')).replace('m', '').strip()) if t.get('height') else \
                float(t['building:levels']) * 3.3
        except (ValueError, KeyError):
            continue
        if hh < 18:
            continue
        c = b['poly'].centroid
        skyline.append({'id': b['id'], 'name': t.get('name'), 'fp': ring_out(b['loc']),
                        'base': r2(float(terr.sample(c.x, c.y)) - C.ELEV0) if box.contains(c) else None, 'height': r2(hh)})

    # buildings missing from OSM: building-class lidar clusters near campus with no OSM footprint (hand-added flag)
    added = []
    if campus_poly is not None:
        excl = []
        for f in feats:
            if f['geom'] == 'area' and (f['tags'].get('leisure') in ('stadium', 'pitch', 'track') or f['tags'].get('man_made') == 'bridge'):
                for r in f['rings']:
                    try:
                        q = Polygon(to_local(r['outer']))
                        q = q if q.is_valid else q.buffer(0)
                        # stadium stands and press boxes are modelled by the Mackay Stadium landmark: keep clear around them
                        excl.append(q.buffer(40) if f['tags'].get('leisure') == 'stadium' else q)
                    except Exception:
                        pass
        region = campus_poly.buffer(250).intersection(box)
        found = unmapped_buildings(pts, terr, [b['poly'] for b in braw], region, excl, C, log)
        if found:
            fake = [{'id': 'lidar%d' % i, 'tags': {'building': 'yes'}, 'poly': f['poly'],
                     'loc': np.array(f['poly'].exterior.coords), 'holes': []} for i, f in enumerate(found)]
            fstats = building_stats(fake, pts, terr, C, log)
            for fb, s in zip(fake, fstats):
                if s['h'] != 'lidar':
                    continue
                c = fb['poly'].representative_point()
                rec = {'id': fb['id'], 'name': None, 'kind': 'yes', 'fp': ring_out(fb['loc'], ccw=True),
                       'base': r2(s['base'] - C.ELEV0), 'eave': r2(s['eave'] - C.ELEV0), 'top': r2(s['top'] - C.ELEV0),
                       'roof': s['roof'], 'h': 'lidar', 'pts': s['n'], 'added': 'lidar',
                       'campus': bool(campus_prep.contains(c)) if campus_prep else False}
                if s.get('ridge') is not None:
                    rec['ridge'] = round(s['ridge'], 3)
                buildings.append(rec)
                added.append({'id': rec['id'], 'x': r2(c.x), 'z': r2(c.y), 'area': round(fb['poly'].area), 'height': r2(s['eave'] - s['base'])})
        log('added from lidar (not in OSM):', len(added))

    # roads
    roads = []
    for f in feats:
        t = f['tags']
        if f['geom'] != 'line':
            continue
        kind = None
        if 'highway' in t:
            kind = ROAD_KIND.get(t['highway'])
        elif t.get('railway') in ('rail', 'light_rail'):
            kind = 'rail'
        if not kind:
            continue
        loc = to_local(f['coords'])
        ls = LineString(loc)
        if not box_prep.intersects(ls):
            continue
        ls = ls.simplify(0.2)
        w = ROAD_W.get(t.get('highway', 'rail'), ROAD_W.get(kind, 4))
        if t.get('lanes') and kind in ('primary', 'secondary', 'tertiary', 'residential'):
            try:
                w = max(w, float(t['lanes']) * 3.4)
            except ValueError:
                pass
        if t.get('width'):
            try:
                w = float(str(t['width']).replace('m', ''))
            except ValueError:
                pass
        rec = {'id': f['id'], 'kind': kind, 'name': t.get('name'), 'w': round(w, 1),
               'pts': [[r2(x), r2(z)] for x, z in ls.coords]}
        if t.get('bridge') and t.get('bridge') != 'no':
            rec['bridge'] = True
        if t.get('tunnel') and t.get('tunnel') != 'no':
            rec['tunnel'] = True
        if t.get('layer'):
            try:
                rec['layer'] = int(t['layer'])
            except ValueError:
                pass
        roads.append(rec)

    # areas
    areas = []
    for f in feats:
        t = f['tags']
        if f['geom'] != 'area' or 'building' in t:
            continue
        kind = area_kind(t)
        if not kind:
            continue
        for k, r in enumerate(f['rings']):
            loc = to_local(r['outer'])
            if len(loc) < 4:
                continue
            p = Polygon(loc)
            if not p.is_valid:
                p = p.buffer(0)
            if p.is_empty or not box_prep.intersects(p):
                continue
            if p.geom_type == 'MultiPolygon':
                p = max(p.geoms, key=lambda g: g.area)
            if p.geom_type == 'Polygon':
                loc = np.array(p.exterior.coords)
            rec = {'id': f['id'] if k == 0 else '%s_%d' % (f['id'], k), 'kind': kind, 'name': t.get('name'),
                   'ring': ring_out(simplify_ring(loc, 0.2))}
            if r['inner']:
                rec['holes'] = [ring_out(to_local(h), ccw=False) for h in r['inner'] if len(h) >= 4]
            if t.get('sport'):
                rec['sport'] = t['sport']
            areas.append(rec)

    # trees
    bmask_polys = [b['poly'] for b in braw]
    water_polys = []
    for a in areas:
        if a['kind'] == 'water':
            wp = Polygon(a['ring'], a.get('holes', []))  # keep islands
            water_polys.append(wp if wp.is_valid else wp.buffer(0))
    trees = detect_trees(pts, terr, bmask_polys, C, log, water_polys)
    tarr = np.zeros(len(trees), dtype=[('x', '<i2'), ('z', '<i2'), ('h', 'u1'), ('r', 'u1'), ('t', 'u1'), ('p', 'u1')])
    if len(trees):
        tarr['x'] = np.clip(np.round(trees[:, 0] * 10), -32767, 32767)
        tarr['z'] = np.clip(np.round(trees[:, 1] * 10), -32767, 32767)
        tarr['h'] = np.clip(np.round(trees[:, 2] / 0.25), 1, 255)
        tarr['r'] = np.clip(np.round(trees[:, 3] / 0.1), 5, 255)
        tarr['t'] = trees[:, 4].astype(np.uint8)
    tarr.tofile(os.path.join(OUT, 'trees.bin'))

    # places
    places = []
    seen = set()
    for b in buildings:
        if b['name']:
            p = Polygon(b['fp']).representative_point()
            places.append({'name': b['name'], 'kind': 'building', 'x': r2(p.x), 'z': r2(p.y), 'ref': b['id']})
            seen.add(b['name'].lower())
    for a in areas:
        if a['name'] and a['name'].lower() not in seen:
            p = Polygon(a['ring']).representative_point()
            places.append({'name': a['name'], 'kind': a['kind'], 'x': r2(p.x), 'z': r2(p.y), 'ref': a['id']})
            seen.add(a['name'].lower())
    for f in feats:  # named non-building areas not in areas (stadium, university parts)
        t = f['tags']
        if f['geom'] == 'area' and t.get('name') and t['name'].lower() not in seen and 'building' not in t and \
                (t.get('leisure') in ('stadium', 'sports_centre') or t.get('amenity') in ('university',)):
            loc = to_local(f['rings'][0]['outer'])
            p = Polygon(loc)
            if not p.is_valid:
                p = p.buffer(0)
            c = p.representative_point()
            if box.contains(c):
                places.append({'name': t['name'], 'kind': t.get('leisure') or 'area', 'x': r2(c.x), 'z': r2(c.y), 'ref': f['id']})
                seen.add(t['name'].lower())
    backdrop = []
    for pnode in osm.get('points', []):
        if pnode.get('ring'):
            xy = to_local([pnode['lonlat']])[0]
            backdrop.append({'name': pnode['tags']['name'], 'kind': 'hillside-letter' if pnode['tags']['name'] == 'The N' else 'monument',
                             'x': r2(xy[0]), 'z': r2(xy[1]), 'ref': pnode['id']})
    for pnode in osm.get('points', []):
        if pnode.get('ring'):
            continue
        t = pnode['tags']
        if not t.get('name') or t['name'].lower() in seen:
            continue
        if not (t.get('historic') or t.get('tourism') in ('artwork', 'attraction', 'museum', 'viewpoint') or
                t.get('amenity') in ('fountain', 'library', 'theatre', 'arts_centre', 'cafe', 'restaurant', 'fast_food')):
            continue
        xy = to_local([pnode['lonlat']])[0]
        if C.MIN_X < xy[0] < C.MAX_X and C.MIN_Z < xy[1] < C.MAX_Z:
            places.append({'name': t['name'], 'kind': 'poi', 'x': r2(xy[0]), 'z': r2(xy[1])})
            seen.add(t['name'].lower())
    places.sort(key=lambda p: p['name'].lower())

    nmeas = sum(1 for b in buildings if b['h'] == 'lidar')
    meta = {
        'title': 'UNR Simulator',
        'origin': {'lat': C.ORIGIN_LAT, 'lon': C.ORIGIN_LON, 'e0': C.E0, 'n0': C.N0, 'elev0': C.ELEV0, 'utmZone': 11, 'epsg': C.EPSG},
        'bounds': {'minX': C.MIN_X, 'maxX': C.MAX_X, 'minZ': C.MIN_Z, 'maxZ': C.MAX_Z},
        'campus': ring_out(campus_ring) if campus_ring is not None else None,
        'terrain': {'file': 'terrain.bin', 'nx': NX, 'nz': NZ, 'x0': C.MIN_X, 'z0': C.MIN_Z, 'cell': C.CELL, 'scale': 0.02, 'base': tbase},
        'far': {'file': 'far.bin', 'nx': C.FAR_N, 'nz': C.FAR_N, 'x0': -C.FAR_HALF, 'z0': -C.FAR_HALF, 'cell': fcell, 'scale': 0.25, 'base': fbase},
        'trees': {'file': 'trees.bin', 'count': int(len(trees)), 'stride': 8},
        'skyline': skyline,
        'backdrop': backdrop,
        'sources': [
            {'name': 'OpenStreetMap', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors',
             'via': osm.get('source'), 'date': time.strftime('%Y-%m-%d', time.gmtime(osm.get('fileTime', time.time())))},
            {'name': 'USGS 3DEP lidar ' + C.LIDAR_PROJECT, 'licence': 'Public domain', 'tiles': [os.path.basename(f) for f in laz_files]},
            {'name': 'USGS 3DEP bare-earth DEM (3DEPElevation ImageServer)', 'licence': 'Public domain'},
        ],
        'stats': {'buildings': len(buildings), 'named': sum(1 for b in buildings if b['name']), 'lidarMeasured': nmeas,
                  'unmeasured': len(buildings) - nmeas, 'addedFromLidar': len(added), 'trees': int(len(trees)), 'roads': len(roads), 'areas': len(areas),
                  'places': len(places), 'campusBuildings': sum(1 for b in buildings if b['campus'])},
    }
    world = {'version': 1, 'generated': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'meta': meta,
             'buildings': buildings, 'roads': roads, 'areas': areas, 'places': places}
    with open(os.path.join(OUT, 'world.json'), 'w') as f:
        json.dump(world, f, separators=(',', ':'))
    with open(os.path.join(HERE, 'report.json'), 'w') as f:
        json.dump({'stats': meta['stats'], 'unmeasured': unmeasured, 'addedFromLidar': added,
                   'roofs': {k: sum(1 for b in buildings if b['roof'] == k) for k in set(b['roof'] for b in buildings)}},
                  f, indent=1)
    log('done', meta['stats'], 'in %.0fs' % (time.time() - t0))


if __name__ == '__main__':
    main()
