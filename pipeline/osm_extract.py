"""Extract the OSM features of the world box (plus tall buildings of a wider ring) to a compact JSON cache.

Input : pipeline/.cache/nevada-latest.osm.pbf (Geofabrik extract, ODbL) - or osm_overpass.json if present.
Output: pipeline/.cache/osm_box.json  {timestamp, features:[{id, geom: 'line'|'area', tags, coords|rings}]}
Coordinates are lon/lat (EPSG:4326).
"""
import json
import sys
import os
import osmium

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, '.cache')
sys.path.insert(0, HERE)
from config import BOX_LL, RING_LL  # noqa: E402

KEEP_LINE = ('highway', 'railway', 'waterway', 'barrier')
KEEP_AREA = ('building', 'landuse', 'leisure', 'natural', 'amenity', 'water', 'parking', 'surface', 'man_made',
             'place', 'area:highway', 'highway', 'building:part', 'tourism', 'historic')
KEEP_TAGS = ('name', 'alt_name', 'short_name', 'official_name', 'building', 'building:levels', 'height', 'min_height',
             'roof:shape', 'roof:height', 'roof:levels', 'highway', 'railway', 'landuse', 'leisure', 'natural',
             'amenity', 'water', 'sport', 'surface', 'width', 'lanes', 'bridge', 'tunnel', 'layer', 'service',
             'footway', 'area', 'waterway', 'parking', 'man_made', 'building:part', 'operator', 'university',
             'tourism', 'historic', 'memorial', 'artwork_type', 'access', 'construction', 'area:highway', 'barrier',
             'start_date', 'ref', 'level', 'location')


def in_box(lon, lat, b):
    return b[0] <= lon <= b[2] and b[1] <= lat <= b[3]


def tags_of(o):
    return {k: v for k, v in o.tags if k in KEEP_TAGS}


class H(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.features = []
        self.points = []

    def node(self, n):
        if not n.tags or not n.location.valid():
            return
        lon, lat = n.location.lon, n.location.lat
        if not in_box(lon, lat, BOX_LL):
            # backdrop features of the wider ring (e.g. the hillside "N" on Peavine)
            if in_box(lon, lat, RING_LL) and n.tags.get('historic') == 'monument' and n.tags.get('name'):
                self.points.append({'id': 'n%d' % n.id, 'tags': tags_of(n), 'lonlat': [round(lon, 7), round(lat, 7)], 'ring': True})
            return
        t = tags_of(n)
        if 'name' in t or 'historic' in t or 'tourism' in t or t.get('natural') == 'tree':
            self.points.append({'id': 'n%d' % n.id, 'tags': t, 'lonlat': [round(lon, 7), round(lat, 7)]})

    def way(self, w):
        if not any(k in w.tags for k in KEEP_LINE):
            return
        try:
            coords = [(nd.lon, nd.lat) for nd in w.nodes]
        except osmium.InvalidLocationError:
            return
        if not coords or not any(in_box(lo, la, BOX_LL) for lo, la in coords):
            return
        t = tags_of(w)
        if w.is_closed() and t.get('area') == 'yes':
            return  # handled as area
        self.features.append({'id': 'w%d' % w.id, 'geom': 'line', 'tags': t,
                              'coords': [[round(lo, 7), round(la, 7)] for lo, la in coords]})

    def area(self, a):
        if not any(k in a.tags for k in KEEP_AREA):
            return
        t = tags_of(a)
        rings = []
        try:
            for outer in a.outer_rings():
                o = [[round(n.lon, 7), round(n.lat, 7)] for n in outer]
                inners = [[[round(n.lon, 7), round(n.lat, 7)] for n in inner] for inner in a.inner_rings(outer)]
                rings.append({'outer': o, 'inner': inners})
        except osmium.InvalidLocationError:
            return
        if not rings:
            return
        allpts = [p for r in rings for p in r['outer']]
        inside = any(in_box(p[0], p[1], BOX_LL) for p in allpts)
        tall = ('building' in t) and ('height' in t or 'building:levels' in t) and \
            any(in_box(p[0], p[1], RING_LL) for p in allpts)
        campus = t.get('amenity') == 'university'
        if not (inside or tall or (campus and any(in_box(p[0], p[1], RING_LL) for p in allpts))):
            return
        oid = ('w%d' if a.from_way() else 'r%d') % a.orig_id()
        self.features.append({'id': oid, 'geom': 'area', 'tags': t, 'rings': rings, 'inBox': inside})


def main():
    src = os.path.join(CACHE, 'nevada-latest.osm.pbf')
    h = H()
    h.apply_file(src, locations=True, idx='flex_mem')
    stamp = os.path.getmtime(src)
    out = {'source': 'Geofabrik nevada-latest.osm.pbf', 'fileTime': stamp, 'features': h.features, 'points': h.points}
    with open(os.path.join(CACHE, 'osm_box.json'), 'w') as f:
        json.dump(out, f)
    nb = sum(1 for x in h.features if x['geom'] == 'area' and 'building' in x['tags'])
    print('features', len(h.features), 'buildings', nb, 'points', len(h.points))


if __name__ == '__main__':
    main()
