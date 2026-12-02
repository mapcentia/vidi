/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2018 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

/**
 *
 * @type {*|exports|module.exports}
 */
var urlparser = require('./urlparser');
var gc2Client = require('./gc2Client');

/**
 * Longitude and latitude to web mercator (EPSG:3857)
 */
var toWebMercator = function (lng, lat) {
    var R = 6378137;
    var clampedLat = Math.max(-85.06, Math.min(85.06, lat));
    return [R * lng * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + clampedLat * Math.PI / 360))];
};

/**
 * @type {string}
 */
var db = urlparser.db;

/**
 * @type {string}
 */
var schemataStr = urlparser.schema;

/**
 *
 * @type {boolean}
 */
var ready = false;

/**
 * @type {array}
 */
var extent;

var maxBounds;

/**
 *
 * @type {*|exports|module.exports}
 */
var backboneEvents;

/**
 *
 * @type {{set: module.exports.set, init: module.exports.init, ready: module.exports.ready}}
 */
module.exports = {
    set: function (o) {
        backboneEvents = o.backboneEvents;
    },
    init: function (externalSchemataStr = false) {
        return new Promise(function(resolve, reject) {
            var schemata;
            if (typeof window.vidiConfig.schemata === "object" && window.vidiConfig.schemata.length > 0) {
                if (schemataStr !== "") {
                    schemata = schemataStr.split(",").concat(window.vidiConfig.schemata);
                } else {
                    schemata = window.vidiConfig.schemata;
                }

                schemataStr = schemata.join(",");
            } else if (externalSchemataStr) {
                schemataStr = externalSchemataStr;
            }

            if (!schemataStr) {
                reject(new Error('No schemata'));
                return;
            }

            // The map view of the first schema, from the v4 API of GC2. It has the extent in EPSG:4326, and
            // the rest of Vidi wants it in web mercator, as the v1 API gave it.
            var firstSchema = schemataStr.split(",")[0];
            gc2Client.getMap(firstSchema).then(function (map) {
                if (Array.isArray(map.extent) && map.extent.length === 4 && map.extent.every(function (n) {
                    return typeof n === "number";
                })) {
                    extent = toWebMercator(map.extent[0], map.extent[1]).concat(toWebMercator(map.extent[2], map.extent[3]));
                }
                // The extent the map is locked to
                var restrict = map.extent_restrict;
                if (Array.isArray(restrict) && restrict.length === 4 && restrict.every(function (n) {
                    return typeof n === "number";
                })) {
                    maxBounds = toWebMercator(restrict[0], restrict[1]).concat(toWebMercator(restrict[2], restrict[3]));
                }
            }).catch(function (error) {
                // Without a map view the default extent is used
                console.warn("Could not get the map view of " + firstSchema, error);
            }).then(function () {
                ready = true;
                backboneEvents.get().trigger("ready:settings");
                resolve();
            });
        })
    },

    /**
     * Checks is settings are loaded and ready
     * @returns {boolean}
     */
    ready: function () {
        return ready;
    },

    /**
     * Get the saved extent from the first schema
     * @returns {array}
     */
    getExtent: function () {
        return extent;
    },

    /**
     * Get the saved maxBounds from the first schema
     * @returns {array}
     */
    getMaxBounds: function () {
        return maxBounds;
    }
};
