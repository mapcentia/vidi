/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

/**
 * Loaded in the web workers of MapLibre GL JS, when the map is in another projection than web
 * mercator (see maplibreLayers.js). GeoJSON is cut in tiles in the workers, so they must be able to
 * project its coordinates (lng/lat) to the projection of the map. MapLibre has no projection math
 * of its own, so it's done with proj4.
 *
 * Bundled by build.mjs to public/js/build/maplibre-projection-worker.mjs.
 */

import proj4 from 'proj4';

self.setProjectionHandler((definition) => proj4('EPSG:4326', definition));
