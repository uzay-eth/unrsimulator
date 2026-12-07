"""Pipeline constants. The frame is documented in docs/WORLD-FORMAT.md."""

# Origin of the local frame (near the Knowledge Center), UTM 11N / NAD83 (EPSG:26911), rounded to whole metres.
ORIGIN_LAT = 39.543
ORIGIN_LON = -119.816
E0 = 258014.0
N0 = 4380824.0
ELEV0 = 1370.0          # y = elevation - ELEV0
EPSG = 26911

# World box in local metres (terrain.bin extent). x east, z south.
MIN_X, MAX_X = -1150.0, 1150.0
MIN_Z, MAX_Z = -1600.0, 1600.0
CELL = 2.0

# Far backdrop grid (far.bin), centred on the origin.
FAR_HALF = 24000.0
FAR_N = 401

# lon/lat boxes for OSM extraction (slightly larger than the world box) and the tall-building ring.
BOX_LL = (-119.8300, 39.5280, -119.8020, 39.5590)
RING_LL = (-119.8500, 39.5100, -119.7800, 39.5750)

# Lidar project (2025, newer than the 2017 urban survey; see RESULT.md for the choice)
LIDAR_PROJECT = 'NV_USFSR4_D23'
LIDAR_BASE = 'https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/NV_USFSR4_D23/NV_USFSR4_3_D23/LAZ/'
LIDAR_TILES = ['2008_2088', '2007_2088', '2008_2089', '2007_2089', '2008_2087', '2007_2087',
               '2009_2088', '2006_2088', '2008_2090', '2007_2090', '2009_2089', '2009_2087', '2008_2086', '2007_2086', '2006_2089']

DEM_SERVICE = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage'
OPEN_DATA_UA = 'unr-simulator-pipeline/0.1 (offline build script)'
