/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2025 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';


const resolutions = {
    "EPSG:3857": [156543.033928, 78271.516964, 39135.758482, 19567.879241, 9783.9396205,
        4891.96981025, 2445.98490513, 1222.99245256, 611.496226281, 305.748113141, 152.87405657,
        76.4370282852, 38.2185141426, 19.1092570713, 9.55462853565, 4.77731426782, 2.38865713391,
        1.19432856696, 0.597164283478, 0.298582141739, 0.149291, 0.074645535, 0.037322767, 0.018661384,
        0.009330692, 0.004665346, 0.002332673],
    "EPSG:25832": [1638.4, 819.2, 409.6, 204.8, 102.4, 51.2, 25.6, 12.8, 6.4, 3.2, 1.6, 0.8,
        0.4, 0.2, 0.1, 0.05, 0.025, 0.0125, 0.00625, 0.002125]
}

const projections = {
    "EPSG:3857": L.CRS.EPSG3857,
    "EPSG:25832": new L.Proj.CRS('EPSG:25832',
        '+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs', {
            resolutions: resolutions["EPSG:25832"],
            origin: [120000, 6500000],
            bounds: L.bounds([120000, 5661139.2], [1378291.2, 6500000])
        }),
}

/**
 * Projections other than web mercator, which the layers drawn by MapLibre GL JS can be shown in.
 *
 * MapLibre takes all tiles to be cut in one quad tile grid: a square tile at zoom 0, which is split
 * in four for each zoom level. The grid must be the one the tiles of GC2 are cut in, so cached tiles
 * can be used. For EPSG:25832 that is the MapCache grid "25832" of GC2:
 *
 *   extent 120000 5900000 1000000 6500000, origin bottom-left, 256 px tiles, resolutions 1638.4, 819.2, ...
 *
 * A tile at zoom 0 of that grid is 256 * 1638.4 = 419430.4 m wide, which doesn't cover the extent, so
 * the tile at zoom 0 of MapLibre is four times wider. That makes the zoom of a MapLibre tile two
 * higher than the zoom of the same tile in MapCache. The tiles are anchored at the bottom left
 * corner of the extent, so the top of the tile at zoom 0 is 5900000 + 1677721.6.
 */
const maplibreProjections = {
    "EPSG:25832": {
        name: "EPSG:25832",
        definition: '+proj=utm +zone=32 +ellps=GRS80 +units=m +no_defs',
        tileMatrixSet: {
            origin: [120000, 7577721.6],
            extentAtZoom0: 1677721.6
        },
        // The MapCache grid
        grid: {
            name: "25832",
            extent: [120000, 5900000, 1000000, 6500000],
            tileSize: 256,
            resolutions: [1638.4, 819.2, 409.6, 204.8, 102.4, 51.2, 25.6, 12.8, 6.4, 3.2, 1.6, 0.8, 0.4, 0.2, 0.1, 0.05],
            // MapLibre zoom minus MapCache zoom of the same tile
            zoomOffset: 2
        }
    }
};

/**
 * Returns the setup of a projection for MapLibre, or undefined if it's web mercator or not supported
 */
const getMaplibreProjection = (epsg) => {
    return maplibreProjections[epsg];
}

const getProjection = (epsg = 'EPSG:3857') => {
    return projections[epsg];
}

const getResolutions = (epsg = 'EPSG:3857') => {
    return resolutions[epsg];
}

export {getProjection, getResolutions, getMaplibreProjection};
