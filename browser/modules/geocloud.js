/**
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2023 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

/*global Ext:false */
/*global $:false */
/*global jQuery:false */
/*global OpenLayers:false */
/*global ol:false */
/*global L:false */
/*global google:false */
/*global GeoExt:false */
/*global mygeocloud_ol:false */
/*global schema:false */
/*global document:false */
/*global window:false */
import ndjsonStream from 'can-ndjson-stream';
import md5 from 'md5';
import base64url from './base64url.js';

// The module for the v4 API of GC2 reads the URL with this file's own "geocloud", so it can't be loaded
// before this file is
const getGc2Client = () => require('./gc2Client');
import apiBridgeInstance from "./api-bridge/Queue";
import {MaplibreVectorTileLayer, MaplibreGeoJSONLayer, MaplibreRasterLayer, MaplibreBaseLayer} from './maplibreLayers';

var geocloud;
geocloud = (function () {
    "use strict";
    var scriptSource = (function (scripts) {
            scripts = document.getElementsByTagName('script');
            var script = scripts[scripts.length - 1];
            if (script.getAttribute.length !== undefined) {
                return script.src;
            }
            return script.getAttribute('src', -1);
        }()),
        map,
        storeClass,
        extend,
        geoJsonStore,
        webGLStore,
        cartoDbStore,
        sqlStore,
        tweetStore,
        elasticStore,
        tileLayer,
        createUTFGridLayer,
        createTileLayer,
        createTMSLayer,
        createMVTLayer,
        clickEvent,
        transformPoint,
        MAPLIB,
        host,
        OSM = "osm",
        MAPQUESTOSM = "mapQuestOSM",
        MAPBOXNATURALEARTH = "mapBoxNaturalEarth",
        STAMENTONER = "stamenToner",
        STAMENTONERLITE = "stamenTonerLite",
        GOOGLESTREETS = "googleStreets",
        GOOGLEHYBRID = "googleHybrid",
        GOOGLESATELLITE = "googleSatellite",
        GOOGLETERRAIN = "googleTerrain",
        BINGROAD = "bingRoad",
        BINGAERIAL = "bingAerial",
        BINGAERIALWITHLABELS = "bingAerialWithLabels",
        DTKSKAERMKORT_25832 = "dtkSkaermkort@25832",
        DTKSKAERMKORT = "dtkSkaermkort",
        DTKSKAERMKORTDAEMPET = "dtkSkaermkortDaempet",
        DTKSKAERMKORTGRAA = "dtkSkaermkortGraa",
        DIGITALGLOBE = "DigitalGlobe:Imagery",
        GEODKBRIGHT = "geodkBright",
        LUFTFOTOSERIER2017 = "luftfotoserier2017",
        // Here maps
        HERENORMALDAY = "hereNormalDay",
        HERENORMALDAYGREY = "hereNormalDayGrey",
        HERENORMALNIGHTGREY = "hereNormalNightGrey",
        HERESATELLITEDAY = "hereSatelliteDay",
        HEREHYBRIDDAY = "hereHybridDay",

        attribution = (window.mapAttribution === undefined) ? "Powered by <a target='_blank' rel='noopener' href='//www.mapcentia.com'>MapCentia GC2</a> " : window.mapAttribution,
        resolutions = [156543.0339280410, 78271.51696402048, 39135.75848201023, 19567.87924100512, 9783.939620502561,
            4891.969810251280, 2445.984905125640, 1222.992452562820, 611.4962262814100, 305.7481131407048,
            152.8740565703525, 76.43702828517624, 38.21851414258813, 19.10925707129406, 9.554628535647032,
            4.777314267823516, 2.388657133911758, 1.194328566955879, 0.5971642834779395, 0.298582141739,
            0.149291070869, 0.074645535435, 0.0373227677175, 0.018661384, 0.009330692, 0.004665346, 0.002332673, 0.001166337],
        googleMapAdded = {}, yandexMapAdded = {};
    // Try to set host from script if not set already
    if (typeof window.geocloud_host === "undefined") {
        window.geocloud_host = host = (scriptSource.charAt(0) === "/") ? "" : scriptSource.split("/")[0] + "//" + scriptSource.split("/")[2];
    }
    host = window.geocloud_host;
    if (typeof ol !== "object" && typeof L !== "object" && typeof OpenLayers !== "object") {
        alert("You need to load neither OpenLayers.js, ol3,js or Leaflet.js");
    }
    if (typeof OpenLayers === "object") {
        MAPLIB = "ol2";
    }
    if (typeof ol === "object") {
        MAPLIB = "ol3";
    }
    if (typeof L === "object") {
        MAPLIB = "leaflet";
    }
    var setHost = function (str) {
        host = str;
    };
    // Helper for extending classes
    extend = function (ChildClass, ParentClass) {
        ChildClass.prototype = new ParentClass();
    };
    var STOREDEFAULTS = {
        styleMap: null,
        visibility: true,
        lifetime: 0,
        host: host,
        uri: "/api/v2/sql",
        db: null,
        sql: null,
        q: null,
        name: "Vector",
        id: null,
        maxFeaturesLimit: false,
        onMaxFeaturesLimitReached: false,
        rendererOptions: {zIndexing: true},
        projection: (MAPLIB === "leaflet") ? "4326" : "3857",
        //Only leaflet
        pointToLayer: function (feature, latlng) {
            return L.circleMarker(latlng);
        },
        //Only leaflet
        onEachFeature: function (feature, layer) {
        },
        onLoad: function () {
        },
        transformResponse: function (response) {
            return response;
        },
        loading: function () {
        },
        index: "",
        type: "",
        size: 100,
        clientEncoding: "UTF8",
        async: true,
        jsonp: true,
        method: "GET",
        clickable: true,
        error: function () {
        },
        key: null,
        base64: true,
        custom_data: null,
        clustering: false,
        minZoom: null,
        maxZoom: null,
        pane: 'overlayPane',
        hl: null
    };

    // Base class for stores
    storeClass = function () {
        var parentThis = this;
        //this.defaults = STOREDEFAULTS;
        this.hide = function () {
            this.layer.setVisibility(false);
        };
        this.show = function () {
            this.layer.setVisibility(true);
        };
        this.resetStyle = function () {
            this.layer.resetStyle(this.layer);
        }
        this.map = null;

        // Initiate base class settings
        this.init = function () {
            this.geoJsonLayer = L.geoJson(null, {
                style: this.defaults.styleMap,
                pointToLayer: this.defaults.pointToLayer,
                onEachFeature: this.defaults.onEachFeature,
                interactive: this.defaults.clickable,
                bubblingMouseEvents: false,
                pane: this.defaults.pane
            });
            this.geoJsonLayerHL = L.geoJson(null, {
                style: this.defaults.hl,
                interactive: false,
                bubblingMouseEvents: false,
                pane: this.defaults.pane
            });
            // debugger
            this.onLoad = this.defaults.onLoad;
            this.loading = this.defaults.loading;
            this.layerHL = this.geoJsonLayerHL;
            if (!this.defaults.clustering) {
                this.layer = this.geoJsonLayer;
            } else {
                this.layer = L.markerClusterGroup({
                    maxClusterRadius: 100,
                    polygonOptions: {
                        weight: 0,
                        fillColor: "#333333",
                        fillOpacity: 0.5,
                    }
                });
            }

            this.layer.id = this.defaults.name;
            this.layer.minZoom = this.defaults.minZoom;
            this.layer.maxZoom = this.defaults.maxZoom;
            this.layerHL.minZoom = this.defaults.minZoom;
            this.layerHL.maxZoom = this.defaults.maxZoom;
            this.key = this.defaults.key;
            this.layerHL.id = 'HL:' + this.defaults.name;
        };
        this.geoJSON = null;
        this.featureStore = null;
        this.reset = function () {
            switch (MAPLIB) {
                case "ol2":
                    this.layer.destroyFeatures();
                    break;
                case "leaflet":
                    this.layer.clearLayers();
                    break;
            }
            parentThis.geoJSON = null;
        };
        this.isEmpty = function () {
            switch (MAPLIB) {
                case "ol2":
                    return (this.layer.features.length === 0) ? true : false;
                    break;
                case "leaflet":
                    return (Object.keys(this.layer._layers).length === 0) ? true : false;
                    break;
            }
        };
        this.getWKT = function () {
            return new OpenLayers.Format.WKT().write(this.layer.features);
        };
    };

    geoJsonStore = sqlStore = function (config) {
        var prop, me = this, map, sql, retryTimer, xhr = {
            abort: function () {/* stub */
            }
        };

        this.defaults = $.extend({}, STOREDEFAULTS);
        if (config) {
            for (prop in config) {
                this.defaults[prop] = config[prop];
            }
        }

        this.init();
        this.name = this.defaults.name;
        this.id = this.defaults.id;
        this.sql = this.defaults.sql;
        this.db = this.defaults.db;
        this.host = this.defaults.host.replace("cdn.", "");
        this.onLoad = this.defaults.onLoad;
        this.transformResponse = this.defaults.transformResponse;
        this.loading = this.defaults.loading;
        this.dataType = this.defaults.dataType;
        this.async = this.defaults.async;
        this.jsonp = this.defaults.jsonp;
        this.method = this.defaults.method;
        this.uri = this.defaults.uri;
        this.base64 = this.defaults.base64;
        this.clustering = this.defaults.clustering;
        this.custom_data = this.defaults.custom_data;
        this.maxFeaturesLimit = this.defaults.maxFeaturesLimit;
        this.onMaxFeaturesLimitReached = this.defaults.onMaxFeaturesLimitReached;

        this.hl = this.defaults.hl;
        this.featuresLimitReached = false;

        this.buffered_bbox = false;
        this.currentGeoJsonHash = null;
        this.dataHasChanged = false;


        this.load = function (doNotShowAlertOnError) {
            me.dataHasChanged = false;
            try {
                me.abort();
            } catch (e) {
                console.error(e.message);
            }

            sql = this.sql;

            var dynamicQueryIsUsed = false;
            map = me.layer._map;
            if (map) {
                if (sql.indexOf("{minX}") !== -1 && sql.indexOf("{maxX}") !== -1
                    && sql.indexOf("{minY}") !== -1 && sql.indexOf("{maxY}") !== -1) {
                    dynamicQueryIsUsed = true;
                }

                // Extending the area of the bounding box, (bbox_extended_area = (9 * bbox_initial_area))
                var extendedBounds = map.getBounds().pad(0.3);
                this.buffered_bbox = extendedBounds;

                sql = sql.replace("{centerX}", map.getCenter().lat.toString());
                sql = sql.replace("{centerY}", map.getCenter().lng.toString());
                sql = sql.replace("{maxY}", extendedBounds.getNorth());
                sql = sql.replace("{maxX}", extendedBounds.getEast());
                sql = sql.replace("{minY}", extendedBounds.getSouth());
                sql = sql.replace("{minX}", extendedBounds.getWest());

                if (sql.indexOf("{bbox}") !== -1) {
                    console.warn("The bounding box ({bbox}) was not replaced in SQL query");
                }
            } else {
                console.error("Unable to get map object");
            }

            me.loading();
            let retries = 3;
            let timeoutBase = 9000;
            // The statements of Vidi's own GC2 go to the v4 API of GC2 (see gc2Client.js). A store for another
            // GC2 (a host is set, as in the Danish search) keeps calling the API it's set up with.
            const usesGc2Client = !me.host && (me.uri === "/api/sql" || me.uri === "/api/sql/nocache");
            const params = {
                q: me.base64 ? base64url.encode(sql) : sql,
                base64: me.base64,
                srs: me.defaults.projection,
                lifetime: me.defaults.lifetime,
                client_encoding: me.defaults.clientEncoding,
                key: me.defaults.key,
                custom_data: me.custom_data
            };
            const makeRequest = function () {
                // Guard against division by zero on the last attempt: a timeout of
                // Infinity makes jQuery abort the request immediately.
                const timeout = timeoutBase / Math.max(retries, 1);
                let isRetrying = false;
                const options = {
                    dataType: 'json',
                    contentType: "application/json; charset=utf-8",
                    async: me.defaults.async,
                    data: JSON.stringify(params),
                    url: me.host + me.uri + '/' + me.db,
                    type: me.defaults.method,
                    timeout: timeout,
                    success: async function (response) {
                        response = getGc2Client().adaptSqlResponse(response);
                        if (response.success === false && doNotShowAlertOnError === undefined) {
                            alert(response.message);
                        }
                        if (response.success === true) {
                            if (response.features !== null) {
                                response = await me.transformResponse(response, me.id);

                                // Shallow clone: only top-level keys are mutated below
                                // (delete + features reassignment). Sharing nested feature
                                // references avoids duplicating bytea payloads in memory.
                                let clone = {...response};
                                delete clone.peak_memory_usage;
                                delete clone._execution_time;
                                let newHash = md5(JSON.stringify(clone));
                                if (me.currentGeoJsonHash && me.currentGeoJsonHash === newHash) {
                                    console.log("Hashes match. Not reloading");
                                    me.dataHasChanged = false;
                                    return
                                }

                                me.geoJSON = clone;
                                me.currentGeoJsonHash = newHash
                                me.dataHasChanged = true;

                                //if (dynamicQueryIsUsed) {
                                me.layer.clearLayers();
                                //}

                                if (me.maxFeaturesLimit !== false && me.onMaxFeaturesLimitReached !== false && parseInt(me.maxFeaturesLimit) > 0) {
                                    if (me.geoJSON.features.length >= parseInt(me.maxFeaturesLimit)) {
                                        console.warn('SQL store: number of received features exceeds the specified limit (' + me.maxFeaturesLimit + '). Please use filters or adjust the limit.');
                                        me.geoJSON.features = [];
                                        response.features = [];
                                        me.featuresLimitReached = true;
                                        me.onMaxFeaturesLimitReached();
                                    } else {
                                        me.featuresLimitReached = false;
                                    }
                                } else {
                                    me.featuresLimitReached = false;
                                }

                                if (!me.clustering) {
                                    // In this case me.layer is L.geoJson
                                    if (me.hl) {
                                        me.layerHL.addData(clone);
                                    }
                                    me.layer.addData(clone);
                                } else {
                                    // In this case me.layer is L.markerClusterGroup
                                    me.geoJsonLayer.addData(clone);
                                    me.layer.addLayer(me.geoJsonLayer);
                                }
                                me.layer.defaultOptions = me.layer.options; // So layer can be reset
                                response = null;
                            } else {
                                me.geoJSON = null;
                            }
                        }
                        // Trigger onLoad at the end of the async success body.
                        // Previously fired from `complete`, but `success` is now
                        // async so `complete` runs before our await chain finishes
                        // — me.dataHasChanged would be stale and prepareDataForTableView
                        // never runs, leaving _vidi_content unset on features.
                        if (!isRetrying && me.dataHasChanged) {
                            me.onLoad(me);
                        }
                    },
                    error: function (x, t, e) {
                        if (t === 'abort') {
                            return;
                        }
                        // Client errors (e.g. invalid SQL) will not succeed on retry
                        const isClientError = x && x.status >= 400 && x.status < 500;
                        if (retries > 0 && !isClientError) {
                            retries--;
                            isRetrying = true;
                            console.warn("SQL request failed, retrying... (" + retries + " retries left)");
                            // Back off before retrying, so a failing API isn't hammered
                            retryTimer = setTimeout(makeRequest, 1000 * Math.pow(2, 2 - retries));
                        } else {
                            me.defaults.error.apply(me, [me, x, t, e]);
                        }
                    }
                };
                if (usesGc2Client) {
                    // Sent through the SDK. The answer is handled the same way as the one jQuery gets.
                    const controller = new AbortController();
                    xhr = {
                        abort: function () {
                            controller.abort();
                        }
                    };
                    getGc2Client().fetchSql(params, {
                        noCache: me.uri === "/api/sql/nocache",
                        signal: controller.signal,
                        timeoutMs: timeout
                    }).then(function (response) {
                        return response.json();
                    }).then(function (response) {
                        if (!controller.signal.aborted) {
                            return options.success(response);
                        }
                    }).catch(function (error) {
                        if (controller.signal.aborted) {
                            return;
                        }
                        const message = error && error.message ? error.message : "";
                        options.error({
                            status: error ? error.status : undefined,
                            statusText: message,
                            responseJSON: {success: false, message: message}
                        }, error && error.name === "TimeoutError" ? "timeout" : "error", error);
                    });
                } else {
                    xhr = $.ajax(options);
                }
            };
            makeRequest();
            return xhr;
        };

        this.abort = function () {
            clearTimeout(retryTimer);
            xhr.abort();
        }
        this.destroy = function () {
            this.reset();
            clearTimeout(retryTimer);
            xhr = {
                abort: function () {/* stub */
                }
            };
        };
    };

    /**
     * WebGL representation for SQL stored layer. The features are streamed from the server as
     * NDJSON and handed over to MapLibre in batches, so they are drawn while they arrive.
     */
    webGLStore = function (config) {
        let prop, me = this, controller = null, loadToken = 0;
        // Milliseconds between the times the features that have arrived are handed over to MapLibre, so the
        // layer is drawn progressively whatever its size. Measured on a layer of 187.000 polygons, handing
        // over often is no slower than handing over rarely, and it blocks the page for shorter at a time.
        const FLUSH_INTERVAL = 100;

        this.init = function () {
            this.onLoad = this.defaults.onLoad;
            this.loading = this.defaults.loading;
        };

        this.defaults = $.extend({}, STOREDEFAULTS);
        if (config) {
            for (prop in config) {
                this.defaults[prop] = config[prop];
            }
        }

        this.init();
        this.name = this.defaults.name;
        this.id = this.defaults.id;
        this.sql = this.defaults.sql;
        this.db = this.defaults.db;
        this.onLoad = this.defaults.onLoad;
        this.transformResponse = this.defaults.transformResponse;
        this.loading = this.defaults.loading;
        this.dataType = this.defaults.dataType;
        this.async = this.defaults.async;
        this.jsonp = this.defaults.jsonp;
        this.method = this.defaults.method;
        this.uri = this.defaults.uri;
        this.host = this.defaults.host;
        this.base64 = this.defaults.base64;
        this.custom_data = this.defaults.custom_data;
        this.maxFeaturesLimit = this.defaults.maxFeaturesLimit;
        this.onMaxFeaturesLimitReached = this.defaults.onMaxFeaturesLimitReached;

        this.buffered_bbox = false;

        this.layer = new MaplibreGeoJSONLayer({
            pane: this.defaults.pane,
            paint: this.defaults.paint || null,
            onClick: this.defaults.clickable && typeof this.defaults.onFeatureClick === "function" ? this.defaults.onFeatureClick : null
        });
        this.layer.id = this.defaults.name;

        this.abort = function () {
            loadToken++;
            if (controller) {
                controller.abort();
                controller = null;
            }
        };

        this.reset = function () {
            me.layer.clear();
            me.geoJSON = null;
        };

        this.isEmpty = function () {
            return me.layer.getFeatures().length === 0;
        };

        this.destroy = function () {
            me.abort();
            me.reset();
        };

        this.load = function (showAlertOnError = true, onLoadCallback) {
            me.abort();
            // When the layer is loaded again (dynamic load), the features it has stay in the map until the
            // first of the new ones arrive, so the layer doesn't blink each time the map is moved
            let clearIsPending = me.layer.getFeatures().length > 0;
            me.loading();

            const token = loadToken;
            let sql = this.sql;
            // Dynamic load: only the features in the view, with a margin around it, are fetched. The
            // margin is remembered, so the layer is not loaded again before the map leaves it.
            const map = me.defaults.map || me.layer._map;
            if (map && typeof map.getBounds === "function") {
                const extendedBounds = map.getBounds().pad(0.3);
                me.buffered_bbox = extendedBounds;
                sql = sql.replace("{centerX}", map.getCenter().lat.toString())
                    .replace("{centerY}", map.getCenter().lng.toString())
                    .replace("{maxY}", extendedBounds.getNorth())
                    .replace("{maxX}", extendedBounds.getEast())
                    .replace("{minY}", extendedBounds.getSouth())
                    .replace("{minX}", extendedBounds.getWest());
            }
            // The statements of Vidi's own GC2 go to the v4 API of GC2 (see gc2Client.js). A store for another
            // GC2 keeps calling the API it's set up with.
            const usesGc2Client = !this.host && (this.uri === "/api/sql" || this.uri === "/api/sql/nocache");
            const url = this.host + this.uri + '/' + this.db + '?q=' + (this.base64 ? encodeURIComponent(base64url.encode(sql)) + "&base64=true" : encodeURIComponent(sql)) +
                '&srs=4326&client_encoding=' + this.defaults.clientEncoding +
                '&key=' + this.defaults.key + '&format=ndjson';
            const params = {
                q: this.base64 ? base64url.encode(sql) : sql,
                base64: this.base64,
                srs: 4326,
                client_encoding: this.defaults.clientEncoding,
                key: this.defaults.key,
                format: "ndjson"
            };
            let batch = [];
            let total = 0;
            let lastFlush = performance.now();
            let timer = null;
            const flush = () => {
                if (timer !== null) {
                    clearTimeout(timer);
                    timer = null;
                }
                lastFlush = performance.now();
                if (batch.length > 0 && token === loadToken) {
                    if (clearIsPending) {
                        clearIsPending = false;
                        me.layer.clear();
                    }
                    total += batch.length;
                    me.layer.addFeatures(batch);
                    batch = [];
                }
            };
            const add = (feature) => {
                // The clock starts with the first feature, so it isn't handed over alone
                if (total === 0 && batch.length === 0) {
                    lastFlush = performance.now();
                }
                batch.push(feature);
                if (performance.now() - lastFlush >= FLUSH_INTERVAL) {
                    flush();
                } else if (timer === null) {
                    // If the stream pauses, what has arrived is shown anyway
                    timer = setTimeout(flush, FLUSH_INTERVAL);
                }
            };
            const done = () => {
                if (token !== loadToken) return;
                controller = null;
                // Nothing came, so the features from the last load are still there
                if (clearIsPending) {
                    clearIsPending = false;
                    me.layer.clear();
                }
                me.featuresLimitReached = me.maxFeaturesLimit !== false && parseInt(me.maxFeaturesLimit) > 0 && total >= parseInt(me.maxFeaturesLimit);
                // Shares the list of features with the layer
                me.geoJSON = {type: "FeatureCollection", features: me.layer.getFeatures()};
                if (me.onLoad) me.onLoad(me);
                if (onLoadCallback) onLoadCallback();
            };

            controller = new AbortController();
            (usesGc2Client ? getGc2Client().fetchSql(params, {signal: controller.signal}) : fetch(url, {signal: controller.signal})).then((response) => {
                if (!response.ok) {
                    throw new Error(response.status + ' ' + response.statusText);
                }
                // ndjsonStream parses the response body one line (feature) at a time
                const reader = ndjsonStream(response.body).getReader();
                const read = (result) => {
                    if (token !== loadToken) {
                        reader.cancel();
                        return;
                    }
                    if (result.done) {
                        flush();
                        done();
                        return;
                    }
                    if (result.value && result.value.type === "Feature") {
                        add(result.value);
                    }
                    return reader.read().then(read);
                };
                return reader.read().then(read);
            }).catch((e) => {
                if (token !== loadToken) return;
                console.error("WebGL store: could not load " + me.name, e);
                if (showAlertOnError) {
                    me.defaults.error.apply(me, [me, {}, 'error', e]);
                }
                // What was received before the error stays in the map
                flush();
                done();
            });
        };
    };

    elasticStore = function (config) {
        var prop, me = this;
        this.defaults = $.extend({}, STOREDEFAULTS);
        if (config) {
            for (prop in config) {
                this.defaults[prop] = config[prop];
            }
        }
        this.init();
        this.q = this.defaults.q;
        this.db = this.defaults.db;
        this.host = this.defaults.host.replace("cdn.", "");
        this.onLoad = this.defaults.onLoad;
        this.total = 0;
        this.size = this.defaults.size;
        this.dataType = this.defaults.dataType;
        this.async = this.defaults.async;
        this.jsonp = this.defaults.jsonp;
        this.method = this.defaults.method;
        this.load = function (doNotShowAlertOnError) {
            var map = me.map, q = this.q;
            try {
                //q = q.replace("{centerX}", map.getCenter().lat.toString());
                //q = q.replace("{centerY}", map.getCenter().lon.toString());
                q = q.replace("{minX}", map.getExtent().left);
                q = q.replace("{maxX}", map.getExtent().right);
                q = q.replace("{minY}", map.getExtent().bottom);
                q = q.replace("{maxY}", map.getExtent().top);
                q = q.replace("{bbox}", map.getExtent().toString());
            } catch (e) {
            }

            $.ajax({
                method: this.method,
                dataType: (this.jsonp) ? 'jsonp' : 'json',
                async: this.async,
                jsonp: (this.jsonp) ? 'jsonp_callback' : false,
                data: 'q=' + encodeURIComponent(q) + "&size=" + this.size,
                url: this.defaults.host + '/api/v2/elasticsearch/search/' + this.defaults.db + "/" + this.defaults.index + "/" + this.defaults.type,
                success: function (response) {
                    if (typeof response.error !== "undefined") {
                        return false;
                    }
                    var features = [], geoJson = {type: "FeatureCollection"};
                    me.total = response.hits.total;
                    $.each(response.hits.hits, function (i, v) {
                        features.push(v._source);
                    });
                    geoJson.features = features;
                    if (response.features !== null) {
                        me.geoJSON = geoJson;
                        switch (MAPLIB) {
                            case "ol2":
                                me.layer.addFeatures(new OpenLayers.Format.GeoJSON({
                                        internalProjection: new OpenLayers.Projection("EPSG:3857"),
                                        externalProjection: new OpenLayers.Projection("EPSG:4326")
                                    }
                                ).read(geoJson));
                                break;
                            case "leaflet":
                                me.layer.addData(geoJson);
                                break;
                        }
                    }

                },
                complete: function (response) {
                    me.onLoad(response);
                }
            });
            return this.layer;
        };
    };
    // Extend store classes
    extend(sqlStore, storeClass);
    extend(webGLStore, storeClass);
    extend(elasticStore, storeClass);

    //ol2, ol3 and leaflet
    tileLayer = function (config) {
        var prop;
        var defaults = {
            host: host,
            layer: null,
            db: null,
            singleTile: false,
            opacity: 1,
            wrapDateLine: true,
            tileCached: true,
            name: null,
            isBaseLayer: false,
            resolutions: resolutions,
            uri: null

        };
        if (config) {
            for (prop in config) {
                defaults[prop] = config[prop];
            }
        }
        return createTileLayer(defaults.layer, defaults);
    };

    /**
     * The addresses the map images of a layer are fetched from: WMS, cached WMS and cached tiles.
     *
     * A layer that is open for reading is fetched straight from the v4 API of GC2 ("gc2Direct"). A layer
     * that needs a login goes through the proxy of Vidi when it's drawn by Leaflet, because an image can't
     * be asked for with a token in a header. MapLibre can set the header on its requests, so the layers it
     * draws are always fetched from GC2 (see MIGRATION_V4.md).
     *
     * @param {Object}  defaults        Settings of the layer
     * @param {String}  schema
     * @param {Boolean} drawnByMaplibre
     *
     * @returns {Object} {wms, mapcacheWms, gmaps}
     */
    const getMapEndpoints = function (defaults, schema, drawnByMaplibre = false) {
        if (defaults.gc2Direct === true || drawnByMaplibre) {
            const gc2 = getGc2Client().getHost();
            return {
                wms: gc2 + "/api/v4/ows/schema/" + schema + "/database/" + defaults.db,
                mapcacheWms: gc2 + "/api/v4/mapcache/database/" + defaults.db + "/wms",
                gmaps: gc2 + "/api/v4/mapcache/database/" + defaults.db + "/gmaps/"
            };
        }
        const base = ('mapRequestProxy' in defaults && defaults.mapRequestProxy !== false) ? defaults.mapRequestProxy : defaults.host;
        return {
            wms: base + "/wms/" + defaults.db + "/" + schema,
            mapcacheWms: base + "/mapcache/" + defaults.db + "/wms",
            gmaps: base + "/mapcache/" + defaults.db + "/gmaps/"
        };
    };

    //ol2, ol3 and leaflet
    createTileLayer = function (layer, defaults) {
        var parts, l, url, urlArray, uri;
        parts = layer.split(".");

        if (!defaults.uri) {
            const endpoints = getMapEndpoints(defaults, parts[0], defaults.maplibre === true);
            url = (defaults.tileCached ? endpoints.mapcacheWms : endpoints.wms) + "?" + (defaults.additionalURLParameters.length > 0 ? defaults.additionalURLParameters.join('&') : '');
        } else {
            uri = defaults.uri;
            url = defaults.host + uri;
            if ('mapRequestProxy' in defaults && defaults.mapRequestProxy !== false) {
                url = defaults.mapRequestProxy + uri;
            }
        }
        urlArray = [url];

        switch (MAPLIB) {
            case "ol2":
                l = new OpenLayers.Layer.WMS(defaults.name, urlArray, {
                    layers: layer,
                    transparent: true
                }, defaults);
                l.id = layer;
                break;
            case "ol3":
                l = new ol.layer.Tile({
                    source: new ol.source.TileWMS({
                        url: url,
                        params: {LAYERS: layer}
                    }),
                    visible: defaults.visibility
                });
                l.id = layer;
                break;
            case "leaflet":
                var options = {
                    layers: layer,
                    format: 'image/png',
                    transparent: true,
                    minZoom: defaults.minZoom,
                    maxZoom: defaults.maxZoom,
                    tileSize: defaults.tileSize,
                    pane: defaults.pane
                };

                if (defaults.maplibre) {
                    // Drawn in the MapLibre map shared by all MapLibre layers, so the layer can be
                    // stacked among them (see maplibreLayers.js)
                    l = new MaplibreRasterLayer({
                        url: defaults.singleTile ? url + '&cachebust=' + Math.random() : url,
                        wmsParams: {
                            layers: layer,
                            format: 'image/png',
                            transparent: true
                        },
                        singleTile: defaults.singleTile,
                        tileSize: defaults.tileSize,
                        checkData: defaults.checkData !== false,
                        pane: defaults.pane
                    });
                } else if (defaults.singleTile) {
                    // Insert in tile pane, so non-tiled and tiled layers can be sorted
                    // options.pane = ;
                    url = url + '&cachebust=' + Math.random();
                    // Load the image with CORS so the canvas it is drawn into is not tainted.
                    // A tainted canvas makes toDataURL() (screenshots) and getImageData()
                    // (data visibility check) throw a SecurityError. Set crossOrigin: false to disable.
                    options.crossOrigin = defaults.crossOrigin ?? 'anonymous';
                    l = new L.nonTiledLayer.wms(url, options);
                } else {
                    // Tiles from GC2 itself are from another origin, and must be loaded with CORS for the
                    // same reasons as above
                    if (defaults.gc2Direct === true) {
                        options.crossOrigin = defaults.crossOrigin ?? 'anonymous';
                    }
                    l = new L.TileLayer.WMS(url, options);
                }

                l.id = layer;

                if (defaults.loadEvent) {
                    l.on("load", defaults.loadEvent);
                }
                if (defaults.loadingEvent) {
                    l.on("loading", defaults.loadingEvent);
                }
                if (defaults.tileErrorEvent) {
                    l.on("tileerror", defaults.tileErrorEvent);
                }

                break;
        }
        return l;
    };
    /**
     *
     * @param layer
     * @param defaults
     * @returns {*}
     */
    createUTFGridLayer = function (layer, defaults) {
        let uri;
        // if (defaults.cache) {
        //     uri = "/api/mapcache/" + defaults.db + "/gmaps/" + layer + ".json@g20/{z}/{x}/{y}.json";
        // } else {
        uri = defaults.gc2Direct === true ? getMapEndpoints(defaults, layer.split(".")[0]).wms : "/api/wms/" + defaults.db + "/" + layer.split(".")[0] + "";
        // }
        const utfGrid = new L.NonTiledUTFGrid.WMS(uri, {
            layers: layer,
            format: 'json',
            transparent: true,
            resolution: 4,
            pointerCursor: true,
            mouseInterval: 66,  // Delay for mousemove events,
            maxZoom: 22,
            maxNativeZoom: 20,
            loading: defaults.loading
        });
        utfGrid.id = "__hidden.utfgrid." + layer; // Hide it
        defaults.additionalURLParameters.forEach(p => {
            const split = p.split("=");
            utfGrid.wmsParams[split[0]] = split[1];
        })
        return utfGrid;
    };

    /**
     * ol2 and leaflet
     * @param layer
     * @param defaults
     * @param subDomains
     * @returns {*}
     */
    createTMSLayer = function (layer, defaults) {
        var l, url, urlArray, url1, url2, url3, config, usingSubDomains = false;
        url = defaults.host + "/mapcache/" + defaults.db + "/tms/";
        url1 = url;
        url2 = url;
        url3 = url;
        //If host has cdn. as subdomain, when create use cdn1, cdn2, cdn3
        if (typeof defaults.subdomains === "undefined" || defaults.subdomains === null) {
            // For ol2
            urlArray = [url1.replace("cdn.", "cdn1."), url2.replace("cdn.", "cdn2."), url3.replace("cdn.", "cdn3.")];
            // For leaflet
            url = url.replace("cdn.", "{s}.");
        } else {
            usingSubDomains = true;
            // Only Leaflet
            url = url.replace("//", "//{s}.");
        }
        switch (MAPLIB) {
            case "ol2":
                l = new OpenLayers.Layer.TMS(defaults.name, urlArray, {
                    layername: layer,
                    type: 'png',
                    resolutions: defaults.resolutions,
                    isBaseLayer: defaults.isBaseLayer
                });
                l.id = layer;
                break;
            case "ol3":

                break;
            case "leaflet":
                config = {
                    tms: true,
                    attribution: defaults.attribution,
                    minZoom: defaults.minZoom,
                    maxZoom: defaults.maxZoom,
                    maxNativeZoom: defaults.maxNativeZoom,
                    tileSize: 256,
                    ran: function () {
                        return Math.random();
                    }
                };
                if (usingSubDomains) {
                    config.subdomains = defaults.subdomains;
                }
                //l = new L.TileLayer(url + "1.0.0/" + layer + "" + "/{z}/{x}/{y}.png" + (defaults.isBaseLayer ? "" : "?{ran}"), config);
                l = new L.TileLayer(url + "1.0.0/" + layer + "" + "/{z}/{x}/{y}.png", config);
                l.id = layer;
                if (defaults.loadEvent) {
                    l.on("load", defaults.loadEvent);
                }
                if (defaults.loadingEvent) {
                    l.on("loading", defaults.loadingEvent);
                }
                break;
        }
        return l;
    };

    /**
     * Creates MVT layer
     *
     * @param {String} layer    Layer identifier
     * @param {Object} defaults Default settings
     *
     * @return {Object}
     */
    createMVTLayer = function (layer, defaults) {
        var l, url, uri;

        let parts = layer.split(".");
        // Vector tiles are drawn by MapLibre
        const endpoints = getMapEndpoints(defaults, parts[0], true);
        if (defaults.tileCached) {
            url = endpoints.gmaps + layer + ".mvt/{z}/{x}/{y}.mvt";
        } else if (!defaults.uri) {
            url = endpoints.wms + "?mode=tile&tilemode=gmap&tile={x}+{y}+{z}&layers=" + layer
                + "&format=mvt&map.imagetype=mvt&" + (defaults.additionalURLParameters.length > 0 ? defaults.additionalURLParameters.join('&') : '');
        } else {
            uri = defaults.uri;
            url = defaults.host + uri;
            if ('mapRequestProxy' in defaults && defaults.mapRequestProxy !== false) {
                url = defaults.mapRequestProxy + uri;
            }
        }

        // The URL above is for tiles in the web mercator grid. When the map is in another projection
        // (see crs.js), the tiles are cut in the grid of that projection instead: cached tiles come
        // from the MapCache grid of the projection and others from WMS with the bounding box of the tile.
        const mercatorUrl = url;
        const gridUrl = function (projection) {
            if (defaults.tileCached) {
                return mercatorUrl.replace(layer + ".mvt/", layer + ".mvt@" + projection.grid.name + "/");
            }
            if (defaults.uri) {
                return mercatorUrl;
            }
            return endpoints.wms + "?service=WMS&request=GetMap&version=1.1.1&styles=&layers=" + layer
                + "&format=mvt&map.imagetype=mvt&srs=" + projection.name + "&width=256&height=256&bbox={bbox}&"
                + (defaults.additionalURLParameters.length > 0 ? defaults.additionalURLParameters.join('&') : '');
        };

        // MapServer names the layer in the tiles after the layer: schema.table
        l = new MaplibreVectorTileLayer({
            url: url,
            gridUrl: gridUrl,
            sourceLayer: layer,
            attribution: defaults.attribution,
            maxNativeZoom: defaults.maxNativeZoom,
            paint: defaults.paint || null,
            // Only used for stacking the layer among the other MapLibre layers
            pane: parts.join("-")
        });

        if (defaults.layerId) {
            l.id = defaults.layerId;
        } else {
            l.id = layer;
        }

        if (defaults.loadEvent) {
            l.on("load", defaults.loadEvent);
        }

        if (defaults.loadingEvent) {
            l.on("loading", defaults.loadingEvent);
        }

        return l;
    };


    // Set map constructor
    map = function (config) {
        var prop, lControl, queryLayers = [],
            defaults = {
                numZoomLevels: 20,
                projection: "EPSG:3857",
                fadeAnimation: true,
                zoomAnimation: true,
                showLayerSwitcher: false,
                // maxExtent: '-20037508.34, -20037508.34, 20037508.34, 20037508.34',
                resolutions: resolutions,
                editable: true
            };
        if (config) {
            for (prop in config) {
                defaults[prop] = config[prop];
            }
        }

        this.bingApiKey = null;
        this.digitalGlobeKey = null;
        //ol2, ol3
        // extent array
        this.zoomToExtent = function (extent, closest) {
            var p1, p2;
            switch (MAPLIB) {
                case "ol2":
                    if (!extent) {
                        this.map.zoomToExtent(this.map.maxExtent);
                    } else {
                        this.map.zoomToExtent(new OpenLayers.Bounds(extent), closest);
                    }
                    break;
                case "ol3":
                    if (!extent) {
                        this.map.getView().setCenter([0, 0]);
                        this.map.getView().setResolution(39136);
                    } else {
                        this.map.zoomToExtent(new OpenLayers.Bounds(extent), closest);
                    }
                    break;
                case "leaflet":
                    if (!extent) {
                        this.map.fitWorld();
                    } else {
                        p1 = transformPoint(extent[0], extent[1], "EPSG:3857", "EPSG:4326");
                        p2 = transformPoint(extent[2], extent[3], "EPSG:3857", "EPSG:4326");
                        this.map.fitBounds([
                            [p1.y, p1.x],
                            [p2.y, p2.x]
                        ]);
                    }
                    break;
            }
        };

        this.setMaxBounds = function (extent) {
            var p1, p2;
            switch (MAPLIB) {
                case "leaflet":
                    p1 = transformPoint(extent[0], extent[1], "EPSG:3857", "EPSG:4326");
                    p2 = transformPoint(extent[2], extent[3], "EPSG:3857", "EPSG:4326");
                    this.map.setMaxBounds([
                        [p1.y, p1.x],
                        [p2.y, p2.x]
                    ]);
                    break;
            }
        };

        this.zoomToExtentOfgeoJsonStore = function (store, maxZoom) {
            var parentThis = this;
            switch (MAPLIB) {
                case "ol2":
                    this.map.zoomToExtent(store.layer.getDataExtent());
                    break;
                case "leaflet":
                    this.map.fitBounds(store.layer.getBounds(), {maxZoom: maxZoom});
                    // Pan map one pixel to defeat a strange bug, which causes a freeze
                    setTimeout(function () {
                        parentThis.map.panBy([1, 0]);
                    }, 100);
                    break;
            }
        };
        this.getBaseLayers = function (removeMapReference) {
            var layerArr = [];
            switch (MAPLIB) {
                case "ol2":
                    for (var i = 0; i < this.map.layers.length; i++) {
                        if (this.map.layers[i].isBaseLayer === true) {
                            //console.log(this.map.layers[i]);
                            if (removeMapReference) {
                                this.map.layers[i].map = null;
                            }
                            layerArr.push(this.map.layers[i]);
                        }
                    }
                    break;
                case "leaflet":
                    var layers = this.map._layers;
                    for (var key in layers) {
                        if (layers.hasOwnProperty(key)) {
                            if (layers[key].baseLayer === true) {
                                layerArr.push(layers);
                            }
                        }
                    }
                    break;
            }
            return layerArr;
        };
        this.getActiveBaseLayer = function () {
            var layers = lControl._layers;
            for (var layerId in layers) {
                if (layers.hasOwnProperty(layerId)) {
                    var layer = layers[layerId];
                    if (!layer.overlay && lControl._map.hasLayer(layer.layer)) {
                        return layer
                    }
                }
            }
            throw new Error('Control doesn\'t have any active base layer!')
        };

        /**
         * Returns both tile and vector visible layers
         */
        this.getAllTypesOfVisibleLayers = function (getBaseLayers) {
            getBaseLayers = (getBaseLayers === true) ? true : false;
            var layerArr = [], i;
            switch (MAPLIB) {
                case "ol2":
                    console.error("Not implemented yet for OpenLayers 2");
                    break;
                case "ol3":
                    console.error("Not implemented yet for OpenLayers 3");

                    break;
                case "leaflet":
                    var layers = this.map._layers;
                    for (var key in layers) {
                        if (layers.hasOwnProperty(key)) {
                            if ((layers[key].baseLayer === getBaseLayers || layers[key].baseLayer === false || layers[key].baseLayer === null) && ('id' in layers[key])) {
                                layerArr.push(layers[key].id.replace('v:', ''));
                            }
                        }
                    }
                    break;
            }
            return layerArr.join(";");
        }
        this.getVisibleLayers = function (getBaseLayers) {
            getBaseLayers = (getBaseLayers === true) ? true : false;
            var layerArr = [], i;
            switch (MAPLIB) {
                case "ol2":
                    for (i = 0; i < this.map.layers.length; i++) {
                        if ((this.map.layers[i].isBaseLayer === getBaseLayers || this.map.layers[i].isBaseLayer === false || this.map.layers[i].isBaseLayer === null) && this.map.layers[i].visibility === true && this.map.layers[i].CLASS_NAME === "OpenLayers.Layer.WMS") {
                            layerArr.push(this.map.layers[i].params.LAYERS);
                        }
                    }
                    break;
                case "ol3":
                    for (i = 0; i < this.map.getLayers().getLength(); i++) {

                        if (this.map.getLayers().a[i].e.visible === true && this.map.getLayers().a[i].baseLayer !== true) {
                            layerArr.push(this.map.getLayers().a[i].id);
                        }
                    }
                    break;
                case "leaflet":
                    var layers = this.map._layers;
                    for (var key in layers) {
                        if (layers.hasOwnProperty(key)) {
                            if ((layers[key].baseLayer === getBaseLayers || layers[key].baseLayer === false || layers[key].baseLayer === null) && typeof layers[key]._tiles === "object") {
                                layerArr.push(layers[key].id);
                            }
                        }
                    }
                    break;
            }
            return layerArr.join(";");
        };
        //ol2, ol3 and leaflet
        this.getNamesOfVisibleLayers = function () {
            var layerArr = [], i;
            switch (MAPLIB) {
                case "ol2":
                    for (i = 0; i < this.map.layers.length; i++) {
                        if (this.map.layers[i].isBaseLayer === false && this.map.layers[i].visibility === true && this.map.layers[i].CLASS_NAME === "OpenLayers.Layer.WMS") {
                            layerArr.push(this.map.layers[i].name);
                        }
                    }
                    break;
                case "ol3":
                    for (i = 0; i < this.map.getLayers().getLength(); i++) {
                        if (this.map.getLayers().a[i].t.visible === true && this.map.getLayers().a[i].baseLayer !== true) {
                            layerArr.push(this.map.getLayers().a[i].id);
                        }
                    }
                    break;
                case "leaflet":
                    var layers = this.map._layers;
                    for (var key in layers) {
                        if (layers.hasOwnProperty(key)) {
                            if (layers[key].baseLayer !== true && typeof layers[key]._tiles === "object") {
                                layerArr.push(layers[key].id);
                            }
                        }
                    }
                    break;
            }
            if (layerArr.length > 0) {
                return layerArr.join(",");
            } else {
                return false;
            }
        };
        //ol2
        this.getBaseLayer = function () {
            return this.map.baseLayer;
        };
        //ol2, ol3 and leaflet
        this.getBaseLayerName = function () {
            var name, layers;
            switch (MAPLIB) {
                case "ol2":
                    name = this.map.baseLayer.name;
                    break;
                case "ol3":
                    layers = this.map.getLayers();
                    for (var i = 0; i < layers.getLength(); i++) {
                        if (layers.a[i].t.visible === true && layers.a[i].baseLayer === true) {
                            name = this.map.getLayers().a[i].id;
                        }
                    }
                    break;
                case "leaflet":
                    layers = this.map._layers;
                    for (var key in layers) {
                        if (layers.hasOwnProperty(key)) {
                            if (layers[key].baseLayer === true) {
                                name = layers[key].id;
                            }
                        }
                    }
                    break;
            }
            return name;
        };
        //ol2, ol3 leaflet
        this.getZoom = function () {
            var zoom;
            switch (MAPLIB) {
                case "ol2":
                    zoom = this.map.getZoom();
                    break;
                case "ol3":
                    var resolution = this.getResolution();
                    zoom = Math.round(Math.log(2 * Math.PI * 6378137 / (256 * resolution)) / Math.LN2);
                    break;
                case "leaflet":
                    zoom = this.map.getZoom();
                    break;
            }
            return zoom;
        };
        //ol3
        this.getResolution = function () {
            return this.map.getView().getResolution();
        };
        //ol2
        this.getPixelCoord = function (x, y) {
            var p = {};
            p.x = this.map.getPixelFromLonLat(new OpenLayers.LonLat(x, y)).x;
            p.y = this.map.getPixelFromLonLat(new OpenLayers.LonLat(x, y)).y;
            return p;
        };
        //ol2, ol3 and leaflet
        // Input map coordinates (3857)
        this.zoomToPoint = function (x, y, r) {
            switch (MAPLIB) {
                case "ol2":
                    this.map.setCenter(new OpenLayers.LonLat(x, y), r);
                    break;
                case "ol3":
                    this.map.getView().setCenter([x, y]);
                    var resolution;
                    resolution = 2 * Math.PI * 6378137 / (256 * Math.pow(2, r));
                    this.map.getView().setResolution(resolution);
                    break;
                case "leaflet":
                    var p = transformPoint(x, y, "EPSG:3857", "EPSG:4326");
                    this.map.setView([p.y, p.x], r);
                    break;
            }
        };
        // Leaflet only
        this.setView = function (xy, r) {
            this.map.setView(xy, r);
        };
        // map init
        switch (MAPLIB) {
            case "ol2":
                var olControls = [
                    new OpenLayers.Control.Zoom(),
                    new OpenLayers.Control.Attribution(),
                    new OpenLayers.Control.TouchNavigation({
                        dragPanOptions: {
                            enableKinetic: true
                        }
                    })
                ];
                if (defaults.showLayerSwitcher) {
                    olControls.push(new OpenLayers.Control.LayerSwitcher());
                }
                this.map = new OpenLayers.Map(defaults.el, {
                    //theme: null,
                    controls: olControls,
                    numZoomLevels: defaults.numZoomLevels,
                    resolutions: defaults.resolutions,
                    projection: defaults.projection,
                    maxExtent: defaults.maxExtent,
                    eventListeners: defaults.eventListeners
                });
                break;
            case "ol3":
                this.map = new ol.Map({
                    target: defaults.el,
                    view: new ol.View2D({})
                    //renderers: ol.RendererHints.createFromQueryData()
                });
                break;
            case "leaflet":
                this.map = new L.map(defaults.el, defaults);
                lControl = L.control.layers([], []);
                this.layerControl = lControl;
                this.map.addControl(lControl);
                // The attribution of GC2 is fetched after this file is loaded, so it's read here
                this.map.attributionControl.setPrefix(window.mapAttribution === undefined ? attribution : window.mapAttribution);
                break;
        }
        var _map = this.map;
        this.addLayer = function (layer, name, baseLayer) {
            if (baseLayer) {
                lControl.addBaseLayer(layer, name);
            } else {
                lControl.addOverlay(layer, name);
            }
        }
        this.removeLayer = function (layer) {
            lControl.removeLayer(layer);
        }
        //ol2, ol3 and leaflet
        // MapQuest OSM doesn't work anymore. Switching to OSM.
        this.addMapQuestOSM = function () {
            switch (MAPLIB) {
                case "ol2":
                    this.mapQuestOSM = new OpenLayers.Layer.OSM("mapQuestOSM");
                    this.mapQuestOSM.wrapDateLine = false;
                    this.map.addLayer(this.mapQuestOSM);
                    this.mapQuestOSM.setVisibility(false);
                    break;
                case "ol3":
                    this.mapQuestOSM = new ol.layer.TileLayer({
                        source: new ol.source.OSM(),
                        visible: false
                    });
                    this.map.addLayer(this.mapQuestOSM);
                    break;
                case "leaflet":
                    this.mapQuestOSM = new L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
                        attribution: "&copy; <a target='_blank' rel='noopener' href='https://www.openstreetmap.org/copyright'>OpenStreetMap</a> contributors",
                        maxZoom: 20,
                        maxNativeZoom: 18
                    });
                    lControl.addBaseLayer(this.mapQuestOSM, "MapQuest OSM");
                    break;
            }
            this.mapQuestOSM.baseLayer = true;
            this.mapQuestOSM.id = "mapQuestOSM";
            return (this.mapQuestOSM);
        };
        //ol2, ol3 and leaflet
        this.addMapQuestAerial = function () {
            switch (MAPLIB) {
                case "ol2":
                    this.mapQuestAerial = new OpenLayers.Layer.OSM("mapQuestAerial", ["https://oatile1.mqcdn.com/tiles/1.0.0/sat/${z}/${x}/${y}.jpg", "https://oatile2.mqcdn.com/tiles/1.0.0/sat/${z}/${x}/${y}.jpg", "https://oatile3.mqcdn.com/tiles/1.0.0/sat/${z}/${x}/${y}.jpg", "https://oatile4.mqcdn.com/tiles/1.0.0/sat/${z}/${x}/${y}.jpg"]);
                    this.mapQuestAerial.wrapDateLine = false;
                    this.map.addLayer(this.mapQuestAerial);
                    this.mapQuestAerial.setVisibility(false);
                    break;
                case "ol3":
                    this.mapQuestAerial = new ol.layer.TileLayer({
                        source: new ol.source.MapQuestOpenAerial(),
                        visible: false
                    });
                    this.map.addLayer(this.mapQuestAerial);
                    break;
                case "leaflet":
                    this.mapQuestAerial = new L.tileLayer("https://oatile1.mqcdn.com/tiles/1.0.0/sat/{z}/{x}/{y}.jpg", {
                        maxZoom: 20,
                        maxNativeZoom: 18
                    });
                    lControl.addBaseLayer(this.mapQuestAerial, "Map Quest Aerial");
                    break;

            }
            this.mapQuestAerial.baseLayer = true;
            this.mapQuestAerial.id = "mapQuestAerial";
            return (this.mapQuestAerial);
        };
        //ol2, ol3 and leaflet
        this.addOSM = function (config) {
            switch (MAPLIB) {
                case "ol2":
                    this.osm = new OpenLayers.Layer.OSM("osm");
                    this.osm.wrapDateLine = false;
                    this.map.addLayer(this.osm);
                    this.osm.setVisibility(false);
                    break;
                case "ol3":
                    this.osm = new ol.layer.Tile({
                        source: new ol.source.OSM(),
                        visible: false
                    });
                    this.map.addLayer(this.osm);
                    break;
                case "leaflet":
                    console.log(config);
                    this.osm = new L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
                        attribution: "&copy; <a target='_blank' rel='noopener' href='https://www.openstreetmap.org/copyright'>OpenStreetMap</a> contributors",
                        minZoom: config?.minZoom ?? 1,
                        maxZoom: config?.maxZoom ?? 21,
                        maxNativeZoom: 18
                    });
                    lControl.addBaseLayer(this.osm, "OSM");
                    break;
            }
            this.osm.baseLayer = true;
            this.osm.id = "osm";
            return (this.osm);
        };
        //ol2, ol3 and leaflet
        this.addStamen = function (type) {
            var name, prettyName;
            switch (type) {
                case "toner":
                    name = "stamenToner";
                    prettyName = "Stamen Toner";
                    break;
                case "toner-lite":
                    name = "stamenTonerLite";
                    prettyName = "Stamen Toner Lite";
                    break;
            }
            switch (MAPLIB) {
                case "ol2":
                    this.stamenToner = new OpenLayers.Layer.Stamen(type);
                    this.stamenToner.name = name;
                    this.map.addLayer(this.stamenToner);
                    this.stamenToner.setVisibility(false);
                    break;
                case "ol3":
                    this.stamenToner = new ol.layer.TileLayer({
                        source: new ol.source.Stamen({
                            layer: type
                        }),
                        visible: false
                    });
                    this.map.addLayer(this.stamenToner);
                    break;
                case "leaflet":
                    try {
                        this.stamenToner = new L.StamenTileLayer(type);
                        lControl.addBaseLayer(this.stamenToner, prettyName);
                    } catch (e) {
                    }
                    break;
            }
            this.stamenToner.baseLayer = true;
            this.stamenToner.id = name;
            return (this.stamenToner);
        };
        //ol2 and leaflet
        this.addMapBoxNaturalEarth = function () {
            switch (MAPLIB) {
                case "ol2":
                    this.mapBoxNaturalEarth = new OpenLayers.Layer.XYZ("mapBoxNaturalEarth", [
                        "//a.tiles.mapbox.com/v3/mapbox.natural-earth-hypso-bathy/${z}/${x}/${y}.png",
                        "//b.tiles.mapbox.com/v3/mapbox.natural-earth-hypso-bathy/${z}/${x}/${y}.png",
                        "//c.tiles.mapbox.com/v3/mapbox.natural-earth-hypso-bathy/${z}/${x}/${y}.png",
                        "//d.tiles.mapbox.com/v3/mapbox.natural-earth-hypso-bathy/${z}/${x}/${y}.png"
                    ]);
                    this.mapBoxNaturalEarth.wrapDateLine = false;
                    this.map.addLayer(this.mapBoxNaturalEarth);
                    this.mapBoxNaturalEarth.setVisibility(false);
                    break;
                case "ol3":
                    this.mapBoxNaturalEarth = new ol.layer.TileLayer({
                        source: new ol.source.OSM(),
                        visible: false
                    });
                    this.map.addLayer(this.mapBoxNaturalEarth);
                    break;
                case "leaflet":
                    this.mapBoxNaturalEarth = new L.tileLayer("https://a.tiles.mapbox.com/v3/mapbox.natural-earth-hypso-bathy/{z}/{x}/{y}.png");
                    lControl.addBaseLayer(this.mapBoxNaturalEarth, "Mapbox Natural Earth");
                    break;
            }
            this.mapBoxNaturalEarth.baseLayer = true;
            this.mapBoxNaturalEarth.id = "mapBoxNaturalEarth";
            return (this.mapBoxNaturalEarth);
        };
        //ol2 and leaflet
        this.addGoogle = function (type) {
            var l, name, prettyName, me = this;
            switch (type) {
                case "ROADMAP":
                    name = "googleStreets";
                    prettyName = "Google Streets";
                    break;
                case "HYBRID":
                    name = "googleHybrid";
                    prettyName = "Google Hybrid";
                    break;
                case "SATELLITE":
                    name = "googleSatellite";
                    prettyName = "Google Satellite";
                    break;
                case "TERRAIN":
                    name = "googleTerrain";
                    prettyName = "Google Terrain";
                    break;
            }
            // Load Google Maps API and make sure its not loaded more than once
            if (typeof window.GoogleMapsDirty === "undefined" && !(typeof google !== "undefined" && typeof google.maps !== "undefined")) {
                window.GoogleMapsDirty = true;
                jQuery.getScript("https://maps.googleapis.com/maps/api/js?v=3.exp&sensor=false&libraries=places&key=" + window.googleApiKey);
                // Google Maps API is loaded
            }

            (function poll() {
                if (typeof google !== "undefined" && typeof google.maps !== "undefined" && typeof google.maps.Map !== "undefined") {
                    switch (MAPLIB) {
                        case "ol2":
                            l = new OpenLayers.Layer.Google(name, {
                                type: google.maps.MapTypeId[type],
                                wrapDateLine: true,
                                numZoomLevels: 20,
                                title: prettyName
                            });
                            me.map.addLayer(l);
                            l.setVisibility(false);
                            l.baseLayer = true;
                            l.id = name;
                            break;
                        case "leaflet":
                            l = new L.gridLayer.googleMutant({type: type.toLowerCase()});
                            l.baseLayer = true;
                            lControl.addBaseLayer(l, prettyName);
                            l.id = name;
                            break;
                    }
                    googleMapAdded[name] = true;
                    return l;
                } else {
                    setTimeout(poll, 50);
                }
            }());
        };
        //ol2 and leaflet
        this.addBing = function (type) {
            var l, name, prettyName;
            switch (type) {
                case "Road":
                    name = "bingRoad";
                    prettyName = "Bing Road";
                    break;
                case "Aerial":
                    name = "bingAerial";
                    prettyName = "Bing Aerial";
                    break;
                case "AerialWithLabels":
                    name = "bingAerialWithLabels";
                    prettyName = "Bing Aerial w Labels";
                    break;
            }
            switch (MAPLIB) {
                case "ol2":
                    l = new OpenLayers.Layer.Bing({
                        name: name,
                        wrapDateLine: true,
                        key: window.bingApiKey || this.bingApiKey,
                        type: type
                    });
                    this.map.addLayer(l);
                    l.setVisibility(false);
                    l.baseLayer = true;
                    l.id = name;
                    return (l);
                case "leaflet":
                    l = new L.BingLayer(this.bingApiKey || window.bingApiKey, {
                        type: type,
                        maxZoom: 21,
                        maxNativeZoom: 18
                    });
                    l.baseLayer = true;
                    lControl.addBaseLayer(l, prettyName);
                    l.id = name;
                    return (l);
            }
        };
        //ol2 and leaflet
        this.addDigitalGlobe = function (type) {
            var l, name, prettyName, key = this.digitalGlobeKey;
            switch (type) {
                case "DigitalGlobe:Imagery":
                    name = "DigitalGlobe:ImageryTileService";
                    prettyName = "Digital Globe";
                    break;
            }
            switch (MAPLIB) {
                case "ol2":
                    l = new OpenLayers.Layer.XYZ(
                        type,
                        "https://services.digitalglobe.com/earthservice/wmtsaccess?CONNECTID=" + key + "&Service=WMTS&REQUEST=GetTile&Version=1.0.0&Format=image/png&Layer=" + name + "&TileMatrixSet=EPSG:3857&TileMatrix=EPSG:3857:${z}&TileRow=${y}&TileCol=${x}",
                        {
                            resolutions: resolutions
                        }
                    );
                    this.map.addLayer(l);
                    l.setVisibility(false);
                    break;
                case "leaflet":
                    l = new L.TileLayer("https://services.digitalglobe.com/earthservice/wmtsaccess?CONNECTID=" + key + "&Service=WMTS&REQUEST=GetTile&Version=1.0.0&Format=image/png&Layer=" + name + "&TileMatrixSet=EPSG:3857&TileMatrix=EPSG:3857:{z}&TileRow={y}&TileCol={x}", {
                        maxZoom: 21
                    });
                    lControl.addBaseLayer(l, prettyName);
                    break;
            }
            l.baseLayer = true;
            l.id = type;
            return (l);

        };
        //ol2 and leaflet
        this.addHere = function (type) {
            var l, name, prettyName, baseUrl,
                aerialTilesBaseUrl = "https://{s}.aerial.maps.api.here.com",
                baseMapTilesBaseUrl = "https://{s}.base.maps.api.here.com",
                panoTilesBaseUrl,
                trafficTiles,
                path = "/maptile/2.1/";
            switch (type) {
                case HERENORMALDAY:
                    name = "normal.day";
                    prettyName = "HERE Normal day";
                    baseUrl = baseMapTilesBaseUrl + "/" + path + "/maptile/newest/";
                    break;
                case HERENORMALDAYGREY:
                    name = "normal.day.grey";
                    prettyName = "HERE Normal day Grey";
                    baseUrl = baseMapTilesBaseUrl + "/" + path + "/maptile/newest/";
                    break;
                case HERENORMALNIGHTGREY:
                    name = "normal.night.grey";
                    prettyName = "HERE Normal Night Grey";
                    baseUrl = baseMapTilesBaseUrl + "/" + path + "/maptile/newest/";
                    break;
                case HERESATELLITEDAY:
                    name = "satellite.day";
                    prettyName = "HERE Satellite Day";
                    baseUrl = aerialTilesBaseUrl + "/" + path + "/maptile/newest/";
                    break;
                case HEREHYBRIDDAY:
                    name = "hybrid.day";
                    prettyName = "HERE Hybrid Day";
                    baseUrl = aerialTilesBaseUrl + "/" + path + "/maptile/newest/";
                    break;
            }

            l = new L.TileLayer(baseUrl + name + "/{z}/{x}/{y}/256/png8?app_id=" + window.gc2Options.hereApp.App_Id + "&app_code=" + window.gc2Options.hereApp.App_Code, {
                maxZoom: 21,
                subdomains: ["1", "2", "3", "4"],
                attribution: "&copy; Nokia</span>&nbsp;<a href='https://maps.nokia.com/services/terms' target='_blank' title='Terms of Use' style='color:#333;text-decoration: underline;'>Terms of Use</a></div> <img src='https://api.maps.nokia.com/2.2.4/assets/ovi/mapsapi/by_here.png' border='0'>"
            });

            lControl.addBaseLayer(l, prettyName);

            l.baseLayer = true;
            l.id = type;
            return (l);
        };
        //ol2 and leaflet
        this.addDtkSkaermkort = function (name, layer) {
            var l,
                url = "https://gc2.io/mapcache/baselayers/tms/";

            switch (MAPLIB) {
                case "ol2":
                    l = new OpenLayers.Layer.TMS(name, url, {
                        layername: layer,
                        type: 'png',
                        attribution: "&copy; Geodatastyrelsen",
                        resolutions: resolutions,
                        wrapDateLine: true
                    });
                    this.map.addLayer(l);
                    l.setVisibility(false);
                    break;
                case "leaflet":
                    url = url.replace("cdn.", "{s}.");
                    l = new L.TileLayer(url + "1.0.0/" + layer + "/{z}/{x}/{y}.png", {
                        tms: true,
                        subdomains: ["cdn1", "cdn2", "cdn3"],
                        attribution: "&copy; Geodatastyrelsen",
                        maxZoom: 21,
                        maxNativeZoom: 19
                    });
                    lControl.addBaseLayer(l, name);
                    break;
            }
            l.baseLayer = true;
            l.id = name;
            return (l);
        };
        //ol2 and leaflet
        this.addDtkSkaermkortUtm = function (name, layer) {
            var l,
                uriLayerName = (layer === "dtk_skaermkort") ? "topo_skaermkort" : "topo_skaermkort_daempet",
                topLeftCorner = new OpenLayers.LonLat(120000, 6500000),
                tileWidth = 256,
                tileHeight = 256;
            switch (MAPLIB) {
                case "ol2":
                    l = new OpenLayers.Layer.WMTS({
                        name: name,
                        url: ["https://a.services.kortforsyningen.dk/" + uriLayerName + "?login=mh1&password=sajas&", "https://b.services.kortforsyningen.dk/" + uriLayerName, "https://c.services.kortforsyningen.dk/" + uriLayerName],
                        style: "default",
                        layer: layer,
                        matrixSet: "View1",
                        format: "image/jpeg",
                        attribution: "&copy; Geodatastyrelsen",
                        params: {
                            login: "mh1",
                            password: "sajas"
                        },
                        matrixIds: [
                            {
                                identifier: "L00",
                                scaleDenominator: 1638.4 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth,
                                tileHeight: tileHeight,
                                matrixWidth: 3,
                                matrixHeight: 2
                            },
                            {
                                identifier: "L01",
                                scaleDenominator: 819.2 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 5,
                                matrixHeight: 3
                            },
                            {
                                identifier: "L02",
                                scaleDenominator: 409.6 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 9,
                                matrixHeight: 3
                            },
                            {
                                identifier: "L03",
                                scaleDenominator: 204.8 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 17,
                                matrixHeight: 12
                            },
                            {
                                identifier: "L04",
                                scaleDenominator: 102.4 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 34,
                                matrixHeight: 23
                            },
                            {
                                identifier: "L05",
                                scaleDenominator: 51.2 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 68,
                                matrixHeight: 46
                            },
                            {
                                identifier: "L06",
                                scaleDenominator: 25.6 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 135,
                                matrixHeight: 92
                            },
                            {
                                identifier: "L07",
                                scaleDenominator: 12.8 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 269,
                                matrixHeight: 184
                            },
                            {
                                identifier: "L08",
                                scaleDenominator: 6.4 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 538,
                                matrixHeight: 397
                            },
                            {
                                identifier: "L09",
                                scaleDenominator: 3.2 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 2149,
                                matrixHeight: 1465
                            },
                            {
                                identifier: "L10",
                                scaleDenominator: 1.6 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 4297,
                                matrixHeight: 2930
                            },
                            {
                                identifier: "L11",
                                scaleDenominator: 0.8 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 4297,
                                matrixHeight: 2930
                            },
                            {
                                identifier: "L12",
                                scaleDenominator: 0.4 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 8594,
                                matrixHeight: 5860
                            },
                            {
                                identifier: "L13",
                                scaleDenominator: 0.2 / 0.00028,
                                topLeftCorner: topLeftCorner,
                                tileWidth: tileWidth, tileHeight: tileHeight,
                                matrixWidth: 17188,
                                matrixHeight: 11719
                            }
                        ],
                        isBaseLayer: true,
                        displayInLayerSwitcher: true,
                        transitionEffect: 'resize'
                    });
                    this.map.addLayer(l);
                    l.setVisibility(false);
                    break;
                case "leaflet":
                    break;
            }
            l.baseLayer = true;
            l.id = name;
            return (l);
        };
        this.addYandex = function (type) {
            var name, prettyName;
            switch (type) {
                //map, satellite, hybrid, publicMap, publicMapHybrid
                case "map":
                    name = "yandexMap"
                    prettyName = "Yandex Map";
                    break;
                case "satellite":
                    name = "yandexSatellite"
                    prettyName = "Yandex Satellite";
                    break;
                case "hybrid":
                    name = "yandexHybrid"
                    prettyName = "Yandex Hybrid";
                    break;
                case "publicMap":
                    name = "yandexPublicMap"
                    prettyName = "Yandex Public Map";
                    break;
                case "publicMapHybrid":
                    name = "yandexPublicMapHybrid"
                    prettyName = "Yandex Public Map Hybrid";
                    break;
            }

            // Load Yandex Maps API and make sure its not loaded more than once
            if (typeof window.YandexMapsDirty === "undefined" && !(typeof ymaps !== "undefined" && typeof ymaps.Map !== "undefined")) {
                window.YandexMapsDirty = true;
                jQuery.getScript("https://api-maps.yandex.ru/2.0-stable/?load=package.standard&lang=ru-RU");
            }

            (function poll() {
                if (typeof ymaps !== "undefined" && typeof ymaps.Map !== "undefined") {
                    switch (MAPLIB) {
                        case "leaflet":
                            this.yandex = new L.Yandex(type);
                            yandexMapAdded[name] = true;
                            lControl.addBaseLayer(this.yandex, prettyName);
                            this.yandex.baseLayer = true;
                            this.yandex.id = name;
                            return (this.yandex);
                            break;
                    }
                } else {
                    setTimeout(poll, 100);
                }
            }());

        };

        //ol2 and leaflet
        this.addGeoDk = function (name, layer) {
            var l,
                url = "https://gc2.io/mapcache/baselayers/tms/";

            switch (MAPLIB) {
                case "ol2":
                    l = new OpenLayers.Layer.TMS(name, url, {
                        layername: layer,
                        type: 'png',
                        attribution: "&copy; Geodatastyrelsen",
                        resolutions: resolutions,
                        wrapDateLine: true
                    });
                    this.map.addLayer(l);
                    l.setVisibility(false);
                    break;
                case "leaflet":
                    l = new L.TileLayer(url + "1.0.0/" + layer + "/{z}/{x}/{y}.png", {
                        tms: true,
                        attribution: "",
                        maxZoom: 21,
                        maxNativeZoom: 19

                    });
                    lControl.addBaseLayer(l, name);
                    break;
            }
            l.baseLayer = true;
            l.id = name;
            return (l);
        };

        //ol2, ol3 and leaflet
        this.setBaseLayer = function (baseLayerName, loadEvent, loadingEvent, tileErrorEvent, layerNotFoundEvent) {
            var me = this;
            var layers;
            (function poll() {
                if (((baseLayerName.search("google") > -1 && googleMapAdded[baseLayerName] !== undefined)) ||
                    ((baseLayerName.search("yandex") > -1 && yandexMapAdded[baseLayerName] !== undefined)) ||
                    (baseLayerName.search("google") === -1 && baseLayerName.search("yandex") === -1)) {

                    layers = lControl._layers;

                    // Remove every base layer from the map and layer control
                    for (let key in layers) {
                        if (layers.hasOwnProperty(key)) {
                            if (layers[key].layer.baseLayer === true && me.map.hasLayer(layers[key].layer)) {
                                me.map.removeLayer(layers[key].layer);
                            }
                        }
                    }

                    // Removing duplicated layers from the layer control, so no extra events of deleted layers will be called
                    var existingLayer = [];
                    for (let key in layers) {
                        if (layers[key].layer.baseLayer === true) {
                            if (existingLayer.indexOf(layers[key].name) === -1) {
                                existingLayer.push(layers[key].name);
                            } else {
                                lControl.removeLayer(layers[key].layer);
                            }
                        }
                    }

                    var layerWasFound = false;
                    // Adding specified layer to map
                    for (let key in layers) {
                        if (layers.hasOwnProperty(key)) {
                            if (layers[key].layer.baseLayer === true) {
                                if (layers[key].layer.id === baseLayerName) {
                                    layerWasFound = true;

                                    if (!loadEvent) {
                                        loadEvent = function () {
                                        }
                                    }

                                    if (!loadingEvent) {
                                        loadingEvent = function () {
                                        }
                                    }

                                    if (!tileErrorEvent) {
                                        tileErrorEvent = function () {
                                        }
                                    }

                                    layers[key].layer.off("load");
                                    layers[key].layer.on("load", loadEvent);

                                    layers[key].layer.off("loading");
                                    layers[key].layer.on("loading", loadingEvent);

                                    layers[key].layer.off("tileerror");
                                    layers[key].layer.on("tileerror", tileErrorEvent);

                                    me.map.addLayer(layers[key].layer);
                                }
                            }
                        }
                    }
                    if (layerWasFound === false && layerNotFoundEvent) {
                        layerNotFoundEvent();
                    }
                } else {
                    setTimeout(poll, 200);
                }
            }());
        };
        this.addMVTBaselayer = function (style, conf) {
            // Drawn in the MapLibre map shared by all MapLibre layers, see maplibreLayers.js
            var l = new MaplibreBaseLayer({
                style: style,
                attribution: conf.attribution
            });
            l.id = conf.name;
            l.baseLayer = true;
            lControl.addBaseLayer(l, conf.name);
            return [l];
        };

        this.addWMTSBaselayer = function (url, conf) {
            var l = L.tileLayer.wmts(url, conf);
            l.id = conf.name;
            l.baseLayer = true;
            lControl.addBaseLayer(l, conf.name);
            return [l];
        };

        this.addXYZBaselayer = function (url, conf) {
            var l = new L.TileLayer(url, conf);
            l.id = conf.name;
            l.baseLayer = true;
            lControl.addBaseLayer(l, conf.name);
            return [l];

        };

        this.addWmsBaseLayer = function (url, conf) {
            let l;
            if (conf?.singleTile) {
                conf.pane = 'tilePane';
                // Load the image with CORS so the canvas it is drawn into is not tainted.
                // A tainted canvas makes toDataURL() in dom-to-image (screenshots) throw a
                // SecurityError. Set crossOrigin: false on the base layer in config to disable.
                conf.crossOrigin = conf.crossOrigin ?? 'anonymous';
                l = new L.nonTiledLayer.wms(url, conf);
            } else {
                l = new L.TileLayer.WMS(url, conf);
            }
            l.id = conf.name;
            l.baseLayer = true;
            lControl.addBaseLayer(l, conf.name);
            return [l];
        }

        this.addBaseLayer = function (l, db, config, h) {
            var o;
            switch (l) {
                case "osm":
                    o = this.addOSM(config);
                    break;
                case "mapQuestOSM":
                    o = this.addMapQuestOSM();
                    break;
                case "addMapQuestAerial":
                    o = this.addMapQuestAerial();
                    break;
                case "mapBoxNaturalEarth":
                    o = this.addMapBoxNaturalEarth();
                    break;
                case "stamenToner":
                    o = this.addStamen("toner");
                    break;
                case "stamenTonerLite":
                    o = this.addStamen("toner-lite");
                    break;
                case "googleStreets":
                    o = this.addGoogle("ROADMAP");
                    break;
                case "googleHybrid":
                    o = this.addGoogle("HYBRID");
                    break;
                case "googleSatellite":
                    o = this.addGoogle("SATELLITE");
                    break;
                case "googleTerrain":
                    o = this.addGoogle("TERRAIN");
                    break;
                case "bingRoad":
                    o = this.addBing("Road");
                    break;
                case "bingAerial":
                    o = this.addBing("Aerial");
                    break;
                case "bingAerialWithLabels":
                    o = this.addBing("AerialWithLabels");
                    break;
                case "yandexMap":
                    o = this.addYandex("map");
                    break;
                case "yandexSatellite":
                    o = this.addYandex("satellite");
                    break;
                case "yandexHybrid":
                    o = this.addYandex("hybrid");
                    break;
                case "yandexPublicMap":
                    o = this.addYandex("publicMap");
                    break;
                case "yandexPublicMapHybrid":
                    o = this.addYandex("publicMapHybrid");
                    break;
                case "dtkSkaermkort":
                    o = this.addDtkSkaermkort("dtkSkaermkort", "kortforsyningen.dtk_skaermkort");
                    break;
                case "dtkSkaermkortDaempet":
                    o = this.addDtkSkaermkort("dtkSkaermkortDaempet", "kortforsyningen.dtk_skaermkort_daempet");
                    break;
                case "dtkSkaermkortGraa":
                    o = this.addDtkSkaermkort("dtkSkaermkortGraa", "kortforsyningen.dtk_skaermkort_graa");
                    break;
                case "dtkSkaermkort@25832":
                    o = this.addDtkSkaermkortUtm("dtkSkaermkort@25832", "dtk_skaermkort");
                    break;
                case "dtkSkaermkortDaempet@25832":
                    o = this.addDtkSkaermkortUtm("dtkSkaermkortDaempet@25832", "dtk_skaermkort_daempet");
                    break;
                case "DigitalGlobe:Imagery":
                    o = this.addDigitalGlobe("DigitalGlobe:Imagery");
                    break;
                case HERENORMALDAY:
                    o = this.addHere(HERENORMALDAY);
                    break;
                case HERENORMALDAYGREY:
                    o = this.addHere(HERENORMALDAYGREY);
                    break;
                case HERENORMALNIGHTGREY:
                    o = this.addHere(HERENORMALNIGHTGREY);
                    break;
                case HERESATELLITEDAY:
                    o = this.addHere(HERESATELLITEDAY);
                    break;
                case HEREHYBRIDDAY:
                    o = this.addHere(HEREHYBRIDDAY);
                    break;
                case "geodkBright":
                    o = this.addGeoDk("geodkBright", "geodk.bright");
                    break;
                case "luftfotoserier2017":
                    o = this.addGeoDk("luftfotoserier2017", "luftfotoserier.geodanmark_2017_12_5cm");
                    break;
                default : // Try to add as tile layer
                    o = this.addTileLayers($.extend({
                        layers: [l],
                        db: db,
                        host: h || host,
                        isBaseLayer: true,
                        visibility: false,
                        wrapDateLine: false,
                        displayInLayerSwitcher: true,
                        name: l,
                        type: "tms"
                    }, config));
                    break;
            }
            return o;
        };

        /**
         *
         * @param config
         * @returns {Array}
         */
        this.addUTFGridLayers = function (config) {
            let layers, layersArr = [],
                defaults = {
                    host: host,
                    layerId: false,
                    layers: [],
                    db: null,
                    mapRequestProxy: false,
                    visibility: true,
                    wrapDateLine: true,
                    tileCached: true,
                    name: null,
                    names: [],
                    uri: null,
                    fieldConf: {},
                    cache: false,
                    loading: null,
                    additionalURLParameters: []
                };

            if (config) {
                for (prop in config) {
                    defaults[prop] = config[prop];
                }
            }
            layers = defaults.layers;

            for (var i = 0; i < layers.length; i++) {
                const l = createUTFGridLayer(layers[i], defaults);
                this.map.addLayer(l, defaults.name || defaults.names[i] || layers[i]);
                layersArr.push(l);
            }
            return layersArr;
        };

        this.addTileLayers = function (config) {
            var defaults = {
                host: host,
                layerId: false,
                layers: [],
                db: null,
                mapRequestProxy: false,
                singleTile: false,
                opacity: 1,
                isBaseLayer: false,
                visibility: true,
                wrapDateLine: true,
                tileCached: true,
                displayInLayerSwitcher: true,
                name: null,
                names: [],
                resolutions: this.map.resolutions,
                type: "wms",
                minZoom: 1,
                maxZoom: 28,
                maxNativeZoom: 28,
                tileSize: MAPLIB === "ol2" ? OpenLayers.Size(256, 256) : 256,
                uri: null,
                pane: "tilePane"
            };
            if (config) {
                for (prop in config) {
                    defaults[prop] = config[prop];
                }
            }
            var layers = defaults.layers;
            var layersArr = [];
            for (var i = 0; i < layers.length; i++) {
                var l;
                switch (defaults.type) {
                    case "wms":
                        l = createTileLayer(layers[i], defaults);
                        break;
                    case "tms":
                        l = createTMSLayer(layers[i], defaults);
                        break;
                    case "mvt":
                        l = createMVTLayer(layers[i], defaults);
                        break;
                    case "wmts":
                        l = createWMTSLayer(layers[i], defaults);
                        break;
                    default:
                        l = createTileLayer(layers[i], defaults);
                        break;
                }

                l.baseLayer = defaults.isBaseLayer;
                if (defaults.isBaseLayer === true) {
                    lControl.addBaseLayer(l, defaults.name || defaults.names[i]);
                } else {
                    lControl.addOverlay(l, defaults.name || defaults.names[i] || layers[i]);
                }

                if (defaults.visibility === true) {
                    this.showLayer(layers[i]);
                }

                layersArr.push(l);
            }

            return layersArr;
        };


        //ol2 and leaflet
        this.removeTileLayerByName = function (name) {
            switch (MAPLIB) {
                case "ol2":
                    var arr = this.map.getLayersByName(name);
                    this.map.removeLayer(arr[0]);
                    break;
                case "leaflet":
                    this.map.removeLayer(this.getLayersByName(name));
                    lControl.removeLayer(this.getLayersByName(name));
                    break;
            }
        };

        // Leaflet
        this.setZIndexOfLayer = function (layer, z) {
            switch (MAPLIB) {
                case "ol2":
                    break;
                case "leaflet":
                    layer.setZIndex(z);
                    break;
            }
        };

        //ol2 and leaflet
        this.addGeoJsonStore = function (store) {
            // set the parent map obj
            store.map = this;
            switch (MAPLIB) {
                case "ol2":
                    this.map.addLayers([store.layer]);
                    break;
                case "ol3":
                    this.map.addLayer(store.layer);
                    break;
                case "leaflet":
                    lControl.addOverlay(store.layer, store.name);
                    this.showLayer(store.layer.id);
                    break;
            }
        };
        this.addHeatMap = function (store, weight, factor, config) {
            var points = [], features = store.geoJSON.features;
            weight = weight || 1;
            factor = factor || 1;
            config = config || {};
            for (var key in features) {
                if (features.hasOwnProperty(key)) {
                    features[key].geometry.coordinates.reverse();
                    features[key].geometry.coordinates.push((features[key].properties[weight] * factor) + "")
                    points.push(features[key].geometry.coordinates)
                }
            }
            store.layer = L.heatLayer(points, config);
            this.addGeoJsonStore(store);
        }

        //ol2 and leaflet
        this.removeGeoJsonStore = function (store) {
            switch (MAPLIB) {
                case "ol2":
                    this.map.removeLayer(store.layer);
                    break;
                case "leaflet":
                    this.map.removeLayer(store.layer);
                    // Also remove from the layer control. addGeoJsonStore adds
                    // via lControl.addOverlay; without the matching removeLayer
                    // the control retains an entry that holds the Leaflet layer
                    // (and its onEachFeature closure → captured features incl.
                    // bytea payloads).
                    try {
                        if (typeof lControl !== 'undefined' && lControl && typeof lControl.removeLayer === 'function') {
                            lControl.removeLayer(store.layer);
                        }
                    } catch (e) {
                        console.warn('removeGeoJsonStore: failed to remove layer from lControl', e);
                    }
                    break;
            }

        };
        //ol2, ol3 and leaflet
        this.hideLayer = function (name) {
            switch (MAPLIB) {
                case "ol2":
                    this.getLayersByName(name).setVisibility(false);
                    break;
                case "ol3":
                    this.getLayersByName(name).set("visible", false);
                    break;
                case "leaflet":
                    this.map.removeLayer(this.getLayersByName(name));
                    break;
            }
        };

        this.showLayer = function (name) {
            this.getLayersByName(name).addTo(this.map);
        };

        //ol2
        this.getLayerById = function (id) {
            return this.map.getLayer(id);
        };

        //leaflet (rename to getLayerByName)
        this.getLayersByName = function (name, searchBaseLayers = true) {
            var l;
            var layers = lControl._layers;
            for (var key in layers) {
                if (layers.hasOwnProperty(key)) {
                    if (layers[key].layer.id === name || layers[key].layer.id === ('mvt:' + name)) {
                        if (searchBaseLayers) {
                            l = layers[key].layer;
                        } else if (!layers[key].layer.baseLayer) {
                            l = layers[key].layer;
                        }
                    }
                }
            }

            //if (!l) throw new Error('Unable to find layer with identifier ' + name);

            return l;
        };

        //ol2
        this.hideAllTileLayers = function () {
            for (var i = 0; i < this.map.layers.length; i++) {
                if (this.map.layers[i].isBaseLayer === false && this.map.layers[i].CLASS_NAME === "OpenLayers.Layer.WMS") {
                    this.map.layers[i].setVisibility(false);
                }
            }
        };
        //ol2, ol3 and leaflet
        // Output map coordinates (3857)
        this.getCenter = function () {
            var point;
            switch (MAPLIB) {
                case "ol2":
                    point = this.map.center;
                    return {
                        x: point.lon,
                        y: point.lat
                    };
                    break;
                case "ol3":
                    point = this.map.getView().getCenter();
                    return {
                        x: point[0],
                        y: point[1]
                    };
                    break;
                case "leaflet":
                    point = this.map.getCenter();
                    var p = transformPoint(point.lng, point.lat, "EPSG:4326", "EPSG:3857");
                    return {
                        x: p.x,
                        y: p.y,
                        lon: point.lng,
                        lat: point.lat
                    };
                    break;
            }
        };
        //ol2
        this.getExtent = function () {
            var mapBounds, bounds;
            switch (MAPLIB) {
                case "ol2":
                    mapBounds = this.map.getExtent();
                    bounds = mapBounds.toArray();
                    break;
                case "ol3":

                    break;
                case "leaflet":
                    mapBounds = this.map.getBounds().toBBoxString().split(",");

                    var lower = transformPoint(mapBounds[0], mapBounds[1], "EPSG:4326", "EPSG:3857")
                    var upper = transformPoint(mapBounds[2], mapBounds[3], "EPSG:4326", "EPSG:3857")

                    bounds = {
                        left: mapBounds[0],
                        right: mapBounds[2],
                        top: mapBounds[3],
                        bottom: mapBounds[1],
                        leftProj: lower.x,
                        bottomProj: lower.y,
                        rightProj: upper.x,
                        topProj: upper.y
                    };
                    break;
            }
            return (bounds);
        };

        //ol2
        this.getBbox = function () {
            return this.map.getExtent().toString();
        };
        // Leaflet
        this.locate = function () {
            this.map.locate({
                setView: true
            });
        };
        //ol2 and leaflet
        this.addLayerFromWkt = function (elements) { // Take 4326
            switch (MAPLIB) {
                case "ol2":
                    this.removeQueryLayers();
                    var features, geometry, transformedFeature, wkt = new OpenLayers.Format.WKT;
                    for (var i = 0; i < elements.length; i++) {
                        features = wkt.read(elements[i]);
                        queryLayers[i] = new OpenLayers.Layer.Vector(null, {
                            displayInLayerSwitcher: false,
                            styleMap: new OpenLayers.StyleMap({
                                'default': new OpenLayers.Style({
                                    strokeColor: '#000000',
                                    strokeWidth: 3,
                                    fillOpacity: 0,
                                    strokeOpacity: 0.8
                                })
                            })
                        });
                        geometry = features.geometry.transform(
                            new OpenLayers.Projection('EPSG:4326'),
                            new OpenLayers.Projection('EPSG:3857')
                        );
                        transformedFeature = new OpenLayers.Feature.Vector(geometry, {});
                        queryLayers[i].addFeatures([transformedFeature]);
                        this.map.addLayers([queryLayers[i]]);
                    }
                    break;
                case "ol3":

                    break;
                case "leaflet":
                    this.removeQueryLayers();
                    var wkt = new Wkt.Wkt();
                    for (var i = 0; i < elements.length; i++) {
                        wkt.read(elements[i]);
                        queryLayers[i] = wkt.toObject({
                            color: '#000000',
                            weight: 3,
                            opacity: 0.8,
                            fillOpacity: 0
                        }).addTo(this.map);
                    }
                    break;
            }
        };
        // ol2 and leaflet
        this.removeQueryLayers = function () {
            switch (MAPLIB) {
                case "ol2":
                    try {
                        for (var i = 0; i < queryLayers.length; i++) {
                            //queryLayers[i].destroy();
                            this.map.removeLayer(queryLayers[i])
                        }
                    } catch (e) {
                    }
                    break;
                case "ol3":
                    break;
                case "leaflet":
                    try {
                        for (var i = 0; i < queryLayers.length; i++) {
                            this.map.removeLayer(queryLayers[i]);
                        }
                    } catch (e) {
                    }
                    break;
            }

        };
        // ol2, ol3 and leaflet
        this.on = function (event, callBack) {
            switch (MAPLIB) {
                case "ol2":
                    if (event === "click") {
                        OpenLayers.Control.Click = OpenLayers.Class(OpenLayers.Control, {
                            defaultHandlerOptions: {
                                'single': true,
                                'double': false,
                                'pixelTolerance': 0,
                                'stopSingle': false,
                                'stopDouble': false
                            },
                            initialize: function (options) {
                                this.handlerOptions = OpenLayers.Util.extend({}, this.defaultHandlerOptions);
                                OpenLayers.Control.prototype.initialize.apply(this, arguments);
                                this.handler = new OpenLayers.Handler.Click(this, {
                                    'click': this.trigger
                                }, this.handlerOptions);
                            },
                            trigger: function (e) {
                                callBack(e);
                            }
                        });
                        var click = new OpenLayers.Control.Click()
                        this.map.addControl(click);
                        click.activate();
                    }
                    if (event === "moveend") {
                        this.map.events.register("moveend", null, callBack);
                    }
                    break;
                case "ol3":
                    this.map.on(event, callBack);
                    break;
                case "leaflet":
                    this.map.on(event, callBack);
                    break;
            }
        };
    };
// ol2, ol3 and leaflet
// Input map coordinates (3857)
    clickEvent = function (e, map) {
        this.getCoordinate = function () {
            var point;
            switch (MAPLIB) {
                case "ol2":
                    point = map.map.getLonLatFromPixel(e.xy);
                    return {
                        x: point.lon,
                        y: point.lat
                    };
                    break;
                case "ol3":
                    point = e.coordinate;
                    return {
                        x: point[0],
                        y: point[1]
                    };
                    break;
                case "leaflet":
                    point = e.latlng;
                    var p = transformPoint(point.lng, point.lat, "EPSG:4326", "EPSG:3857");
                    return {
                        x: p.x,
                        y: p.y,
                        lat: point.lat,
                        lng: point.lng
                    };
                    break;
            }
        };
    };
    transformPoint = function (lat, lon, s, d) {
        proj4.defs("EPSG:32632", "+proj=utm +zone=32 +ellps=WGS84 +datum=WGS84 +units=m +no_defs");
        let p = proj4(s, d, [parseFloat(lat), parseFloat(lon)]);
        return {x: p[0], y: p[1]}
    };

    return {
        geoJsonStore: geoJsonStore,
        sqlStore: sqlStore,
        webGLStore: webGLStore,
        tileLayer: tileLayer,
        elasticStore: elasticStore,
        tweetStore: tweetStore,
        cartoDbStore: cartoDbStore,
        map: map,
        MAPLIB: MAPLIB,
        clickEvent: clickEvent,
        transformPoint: transformPoint,
        urlVars: (function getUrlVars() {
            var mapvars = {};
            var parts = window.location.href.replace(/[?&]+([^=&]+)=([^&]*)/gi, function (m, key, value) {
                mapvars[key] = value;
            });
            return mapvars;
        })(),
        pathName: window.location.pathname.split("/"),
        urlHash: window.location.hash,
        OSM: OSM,
        MAPQUESTOSM: MAPQUESTOSM,
        MAPBOXNATURALEARTH: MAPBOXNATURALEARTH,
        STAMENTONER: STAMENTONER,
        STAMENTONERLITE: STAMENTONERLITE,
        GOOGLESTREETS: GOOGLESTREETS,
        GOOGLEHYBRID: GOOGLEHYBRID,
        GOOGLESATELLITE: GOOGLESATELLITE,
        GOOGLETERRAIN: GOOGLETERRAIN,
        BINGROAD: BINGROAD,
        BINGAERIAL: BINGAERIAL,
        BINGAERIALWITHLABELS: BINGAERIALWITHLABELS,
        DTKSKAERMKORT: DTKSKAERMKORT,
        DTKSKAERMKORT_25832: DTKSKAERMKORT_25832,
        DTKSKAERMKORTDAEMPET: DTKSKAERMKORTDAEMPET,
        DTKSKAERMKORTGRAA: DTKSKAERMKORTGRAA,
        DIGITALGLOBE: DIGITALGLOBE,
        HERENORMALDAYGREY: HERENORMALDAYGREY,
        HERENORMALNIGHTGREY: HERENORMALNIGHTGREY,
        HERESATELLITEDAY: HERESATELLITEDAY,
        HEREHYBRIDDAY: HEREHYBRIDDAY,
        GEODKBRIGHT: GEODKBRIGHT,
        LUFTFOTOSERIER2017: LUFTFOTOSERIER2017,
        setHost: setHost
    };
}());

// Adding extensions for several map providers

// Stamen (Leaflet and OpenLayers)
(function (exports) {
    /*
     * tile.stamen.js v1.2.4
     */
    "use strict";
    var SUBDOMAINS = " a. b. c. d.".split(" "),
        MAKE_PROVIDER = function (layer, type, minZoom, maxZoom) {
            return {
                "url": ["https://stamen-tiles.a.ssl.fastly.net/", layer, "/{Z}/{X}/{Y}.", type].join(""),
                "type": type,
                "subdomains": SUBDOMAINS.slice(),
                "minZoom": minZoom,
                "maxZoom": maxZoom,
                "attribution": [
                    'Map tiles by <a href="http://stamen.com">Stamen Design</a>, ',
                    'under <a rel="noopener" href="http://creativecommons.org/licenses/by/3.0">CC BY 3.0</a>. ',
                    'Data by <a rel="noopener" href="http://openstreetmap.org">OpenStreetMap</a>, ',
                    'under <a rel="noopener" href="http://creativecommons.org/licenses/by-sa/3.0">CC BY SA</a>.'
                ].join("")
            };
        },
        PROVIDERS = {
            "toner": MAKE_PROVIDER("toner", "png", 0, 21),
            "terrain": MAKE_PROVIDER("terrain", "jpg", 4, 18),
            "watercolor": MAKE_PROVIDER("watercolor", "jpg", 1, 18)
        };
    /*
     * Get the named provider, or throw an exception if it doesn't exist.
     */
    var getProvider = function (name) {
        if (name in PROVIDERS) {
            return PROVIDERS[name];
        } else {
            throw 'No such provider (' + name + ')';
        }
    };

    /*
     * A shortcut for specifying "flavors" of a style, which are assumed to have the
     * same type and zoom range.
     */
    var setupFlavors = function (base, flavors, type) {
        var provider = getProvider(base);
        for (var i = 0; i < flavors.length; i++) {
            var flavor = [base, flavors[i]].join("-");
            PROVIDERS[flavor] = MAKE_PROVIDER(flavor, type || provider.type, provider.minZoom, provider.maxZoom);
        }
    };
// set up toner and terrain flavors
    setupFlavors("toner", ["hybrid", "labels", "lines", "background", "lite"]);
// toner 2010
    setupFlavors("toner", ["2010"]);
// toner 2011 flavors
    setupFlavors("toner", ["2011", "2011-lines", "2011-labels", "2011-lite"]);
    setupFlavors("terrain", ["background"]);
    setupFlavors("terrain", ["labels", "lines"], "png");

    /*
     * Export stamen.tile to the provided namespace.
     */
    exports.stamen = exports.stamen || {};
    exports.stamen.tile = exports.stamen.tile || {};
    exports.stamen.tile.providers = PROVIDERS;
    exports.stamen.tile.getProvider = getProvider;


    /*
     * StamenTileLayer for Leaflet
     * <http://leaflet.cloudmade.com/>
     *
     * Tested with version 0.3 and 0.4, but should work on all 0.x releases.
     */
    if (typeof L === "object") {
        L.StamenTileLayer = L.TileLayer.extend({
            initialize: function (name) {
                var provider = getProvider(name),
                    url = provider.url.replace(/({[A-Z]})/g, function (s) {
                        return s.toLowerCase();
                    });
                L.TileLayer.prototype.initialize.call(this, url, {
                    "minZoom": provider.minZoom,
                    "maxZoom": provider.maxZoom,
                    "maxNativeZoom": 18,
                    "subdomains": provider.subdomains,
                    "scheme": "xyz",
                    "attribution": provider.attribution
                });
            }
        });
    }

})(typeof exports === "undefined" ? this : exports);

// Expose geocloud on window (replaces windowify)
if (typeof window !== "undefined") window.geocloud = geocloud;
