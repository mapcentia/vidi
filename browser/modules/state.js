/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2018 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

const STATE_STORE_NAME = `vidi-state-store`;
const LOG = false;

const MODULE_NAME = `state`;

/**
 * @type {*|exports|module.exports}
 */
var cloud, setting, baseLayer, setBaseLayer, switchLayer, legend, print, draw, advancedInfo, meta;

/**
 * @type {*|exports|module.exports}
 */
var urlparser = require('./urlparser');
const layerTreeUtils = require("./layerTree/utils");
const gc2Client = require("./gc2Client");

/**
 * @type {string}
 */
var hash = urlparser.hash;

/**
 * @type {array}
 */
var urlVars = urlparser.urlVars;

var anchor;

var layers;

var _self;

var backboneEvents;

var layerTree;

var stateSnapshots;

let extensions;

let utils;

var listened = {};

var p, hashArr = hash.replace("#", "").split("/");

let activeLayersInSnapshot = false;

let isApplyingState = false;

// The layers and the view in the anchor of the URL the application was started with
let layersInAnchor = [];
let viewInAnchor = false;

// True when the view of the map is being stored in the state (the restoreStateOnStartup option)
let isStoringMapView = false;

// Updates of the stored state are done one at a time, so they don't overwrite each other
let stateUpdateQueue = Promise.resolve();

// The stored state as it was before the start up began to change it
let startupState = null;

/**
 * Returns internaly stored global state
 *
 * @returns {Promise}
 */
const _getInternalState = () => {
    let result = new Promise((resolve, reject) => {
        localforage.getItem(STATE_STORE_NAME, (error, value) => {
            if (LOG) console.log('State: after getting state');

            if (error) {
                resolve({});
            }

            let localState = {modules: {}};
            if (value) {
                localState = JSON.parse(value);
            }
            // The states of the modules are kept by name. A state that has been through GC2 can have an
            // empty list for them, and what is put in a list by name is lost when the state is stored.
            if (!localState.modules || Array.isArray(localState.modules) || typeof localState.modules !== `object`) {
                localState.modules = {};
            }

            if (LOG) console.log('State: ', localState);

            resolve(localState);
        });
    });

    return result;
};

/**
 * Sets internaly stored global state
 *
 * @returns {Promise}
 */
const _setInternalState = (value) => {
    let result = new Promise((resolve, reject) => {
        localforage.setItem(STATE_STORE_NAME, JSON.stringify(value), (error) => {
            if (error) {
                console.error(error);
            } else {
                if (LOG) console.log('State: saved', value);
            }
            resolve();
        });
    });

    return result;
};


/**
 * Reads the stored state, lets the callback change it and stores it again
 *
 * @param {Function} callback Gets the stored state
 *
 * @returns {Promise}
 */
const _updateInternalState = (callback) => {
    stateUpdateQueue = stateUpdateQueue.then(() => _getInternalState()).then(localState => {
        if (`modules` in localState === false || !localState.modules) {
            localState.modules = {};
        }
        callback(localState);
        return _setInternalState(localState);
    }).catch(error => {
        console.error(error);
    });
    return stateUpdateQueue;
};

/**
 *
 * @type {{set: module.exports.set, init: module.exports.init}}
 */
module.exports = {

    /**
     *
     * @param o
     * @returns {exports}
     */
    set: function (o) {
        anchor = o.anchor;
        cloud = o.cloud;
        setting = o.setting;
        stateSnapshots = o.stateSnapshots;
        setBaseLayer = o.setBaseLayer;
        baseLayer = o.baseLayer;
        switchLayer = o.switchLayer;
        legend = o.legend;
        print = o.print;
        draw = o.draw;
        layers = o.layers;
        advancedInfo = o.advancedInfo;
        meta = o.meta;
        layerTree = o.layerTree;
        utils = o.utils;
        backboneEvents = o.backboneEvents;
        extensions = o.extensions;
        _self = this;
        return this;
    },

    /**
     * @todo Most of the functionality from this method should be moved to the
     * corresponding modules and extensions
     */
    /**
     * @param {Boolean} fastInit True when the layer tree is built after the state is initiated. Then the base
     *                           layer is set right away, and the layers in the anchor are left for the caller
     *                           to switch on when the tree is ready (see getLayersInAnchor()).
     */
    init: function (fastInit = false) {
        _self = this;
        _self.getStartupState();
        /**
         * Creates promise
         *
         * @param {String} data Input data for underlying function
         *
         * @return {Function}
         */
        const createPromise = (data) => {
            return new Promise(resolve => {
                switchLayer.init(data, true, true).then(() => {
                    backboneEvents.get().trigger(`layerTree:activeLayersChange`);
                    resolve()
                });
            })
        };

        /**
         * Executes promises one after another
         *
         * @param {Array} data Set of input values
         */
        const executeSequentially = (data) => {
            return createPromise(data.pop()).then(x => data.length === 0 ? x : executeSequentially(data));
        };
        return new Promise((initResolve, initReject) => {
            try {

                if (!('localforage' in window)) {
                    console.error('localforage is not defined');
                }

                var arr, i, maxBounds = setting.getMaxBounds();

                if (maxBounds) {
                    cloud.get().setMaxBounds(maxBounds);
                }

                // When all layers are loaded, when load legend and when set "all_loaded" for print
                backboneEvents.get().once("allDoneLoading:layers", function (e) {
                    legend.init().then(function () {
                        console.log("Vidi is now loaded");// Vidi is now fully loaded
                        // clearTimeout(window.loadingTimeout)
                        window.status = "all_loaded";
                        if (window.vidiConfig?.initFunction) {
                            let func = Function('"use strict";return (' + window.vidiConfig.initFunction + ')')();
                            try {
                                if (func && typeof func === "function") {
                                    func();
                                }
                            } catch (e) {
                                console.error("Error in initFunction:", e.message)
                            }
                        }
                        if (urlVars?.readyCallback) {
                            try {
                                window.parent.postMessage({
                                    type: "vidiCallback",
                                    method: urlVars.readyCallback
                                }, "*");
                            } catch (e) {
                            }
                        }
                    });
                });

                // Reset hash. Needed if state is invoked after start up
                hash = decodeURIComponent(window.location.hash);
                hashArr = hash.replace("#", "").split("/");
                viewInAnchor = !!(hashArr[1] && hashArr[2] && hashArr[3]);
                layersInAnchor = (viewInAnchor && hashArr[4]) ? utils.removeDuplicates(hashArr[4].split(",")) : [];

                const setLayers = (hash = true) => {
                    _self.storeMapView();
                    let layersToActivate = [];
                    let baseLayerId = false;
                    if (hash) {
                        $(".base-map-button").removeClass("active");
                        if (hashArr[0]) $("#" + hashArr[0]).addClass("active");

                        if (viewInAnchor) {
                            baseLayerId = hashArr[0];
                            layersToActivate = [...layersInAnchor];
                        }
                    }
                    // With fast init the map is shown before the layer tree is built
                    if (fastInit) {
                        setBaseLayer.init(baseLayerId);
                        initResolve();
                        return;
                    }
                    // This is used if fastInit is not used
                    layersToActivate = utils.removeDuplicates(layersToActivate.concat(window.vidiConfig.activeLayers));

                    const initializeLayersFromURL = () => {
                        if (layersToActivate.length === 0) {
                            initResolve();
                        } else {
                            executeSequentially(layersToActivate).then(() => {
                                initResolve();
                            });
                        }
                    };

                    if (layerTree.isReady()) {
                        setBaseLayer.init(baseLayerId);
                        initializeLayersFromURL();
                    } else {
                        backboneEvents.get().once(`layerTree:ready`, () => {
                            setBaseLayer.init(baseLayerId);
                            initializeLayersFromURL();
                        });
                    }
                };

                /**
                 * Applies settings provided in the URL hash part
                 */
                const initializeFromHashPart = () => {
                    if (urlVars.k === undefined) {
                        if (hashArr[0]) {
                            setLayers();
                        } else {
                            let layersToActivate = [];
                            // Set base layer to the stored one (restoreStateOnStartup), or to the first added one
                            _self.getStoredBaseLayer().then(storedBaseLayerId => {
                                setBaseLayer.init(storedBaseLayerId ? storedBaseLayerId : baseLayer.getAvailableBaseLayers()[0].id);
                            });

                            if (!utils.parseZoomCenter(window.vidiConfig?.initZoomCenter)) {
                                _self.applyStoredMapView().then(applied => {
                                    if (!applied) {
                                        const extent = setting.getExtent();
                                        if (extent !== null) {
                                            cloud.get().zoomToExtent(extent);
                                        } else {
                                            cloud.get().zoomToExtent();
                                        }
                                    }
                                });
                            } else {
                                _self.storeMapView();
                            }
                            // If initialFilter is set, when Fast Init is disabled. We need to activate layers from config.activeLayers
                            if (!urlVars.state && urlVars.initialFilter) {
                                layersToActivate = utils.removeDuplicates(window.vidiConfig.activeLayers);
                                if (layersToActivate.length === 0) {
                                    initResolve();
                                } else {
                                    executeSequentially(layersToActivate).then(() => {
                                        initResolve();
                                    });
                                }
                            } else {
                                initResolve();
                            }
                        }
                    } else {
                        var parr, v, l, t, GeoJsonAdded = false;
                        parr = urlVars.k.split("#");
                        if (parr.length > 1) {
                            parr.pop();
                        }

                        $.ajax({
                            dataType: "json", method: "get", url: '/api/postdata/', data: {
                                k: parr.join()
                            }, scriptCharset: "utf-8", success: function (response) {
                                // Set base layer opacity
                                backboneEvents.get().once(`layerTree:ready`, () => {
                                    for (const [layerKey, value] of Object.entries(response.data?.state?.modules?.baseLayer?.baseOpacity || {})) {
                                        layerTreeUtils.applyOpacityToLayer((parseFloat(value) / 100), layerKey, cloud, backboneEvents);
                                    }
                                });
                                // Server replies have different structure
                                if (!(`anchor` in response.data) && !(`bounds` in response.data) && `data` in response.data && response.data.data) {
                                    if (`anchor` in response.data.data && `bounds` in response.data.data) {
                                        response.data = response.data.data;
                                    }
                                }
                                if (response.data.bounds !== null) {
                                    var frame = urlVars.frame || 0;
                                    var bounds = response.data.bounds[frame];
                                    cloud.get().map.fitBounds([bounds._northEast, bounds._southWest], {animate: false})
                                }

                                if (typeof response.data.customData !== "undefined" && response.data.customData !== null) {
                                    backboneEvents.get().trigger("on:customData", response.data.customData);
                                }

                                // Recreate print
                                // ==============
                                if (response.data.print !== null) {
                                    GeoJsonAdded = false;
                                    parr = response.data.print;
                                    v = parr;
                                    let m = v[0].geojson.features[frame];
                                    if (m.type === "Feature") {
                                        const flippedCoordinates = m.geometry.coordinates[0].map(coord => [coord[1], coord[0]]);
                                        const g = L.polygon([flippedCoordinates], {
                                            fillOpacity: 0,
                                            opacity: 1,
                                            color: 'red',
                                            fillColor: 'red',
                                            weight: 10,
                                            className: 'print-rect-poly',
                                        });
                                        cloud.get().map.addLayer(g);
                                        const width = document.getElementById('pane1').offsetWidth;
                                        const rectWidth = document.querySelector('.print-rect-poly').getBoundingClientRect().width;
                                        const scaleFactor = width / rectWidth;
                                        const getCurrenTransform = (el) => {
                                            const st = window.getComputedStyle(el, null);
                                            const tr = st.getPropertyValue("transform");
                                            let scale, angle;
                                            let values = tr.split('(')[1];
                                            values = values.split(')')[0];
                                            values = values.split(',');
                                            const a = values[0];
                                            const b = values[1];
                                            scale = Math.sqrt(a * a + b * b);
                                            const radians = Math.atan2(b, a);
                                            angle = Math.round(radians * (180 / Math.PI));
                                            return [angle, scale];
                                        }
                                        const zoom = cloud.get().map.getZoom();
                                        const orgZoom = parseInt(response.data.anchor.split('/')[1]);
                                        setTimeout(() => {
                                            document.querySelectorAll('.drag-marker').forEach(marker => {
                                                const tr = getCurrenTransform(marker);
                                                const rotate = tr[0];
                                                const scale = tr[1] * Math.pow(2, (zoom - orgZoom));
                                                marker.style.transform = `rotate(${rotate}deg) scale(${scale})`;
                                            })
                                        }, 0)
                                        $("#container1").css("transform", "scale(" + scaleFactor + ")");
                                        $(".leaflet-control-scale-line").prependTo("#scalebar").css("transform", "scale(" + scaleFactor + ")");
                                        $(".leaflet-control-scale-line").prependTo("#scalebar").css("transform-origin", "left bottom 0px");
                                        $("#scale").html("1 : " + response.data.scale);
                                        $("#title").html(decodeURIComponent(urlVars.t));
                                        parr = urlVars.c.split("#");
                                        if (parr.length > 1) {
                                            parr.pop();
                                        }
                                        $("#comment").html(decodeURIComponent(parr.join()));

                                        if (hashArr[0]) {
                                            setLayers()
                                        }
                                        if (urlVars.html !== 'true') {
                                            cloud.get().map.removeLayer(g);
                                        }
                                    }
                                }

                                // Recreate Drawings
                                // =================

                                if (response.data.state.modules?.draw?.drawnItems) {
                                    draw.recreateDrawnings(response.data.state.modules.draw.drawnItems);
                                }

                                // Recreate Measurements
                                // =====================

                                if (response.data.state.modules?.measurements?.measurements) {
                                    draw.recreateDrawnings(response.data.state.modules.measurements.measurements);
                                }

                                // Recreate query draw
                                // ===================

                                if (response.data.queryDraw !== null) {
                                    GeoJsonAdded = false;
                                    parr = response.data.queryDraw;
                                    v = parr;
                                    l = advancedInfo.getDrawLayer();
                                    $.each(v[0].geojson.features, function (n, m) {
                                        if (m.type === "Feature" && GeoJsonAdded === false) {
                                            var g = L.geoJson(v[0].geojson, {
                                                style: function (f) {
                                                    return f.style;
                                                }
                                            });
                                            $.each(g._layers, function (i, v) {
                                                l.addLayer(v);
                                            });
                                            GeoJsonAdded = true;
                                        }
                                        if (m.type === "Circle") {
                                            g = L.circle(m._latlng, m._mRadius, m.style);
                                            g.feature = m.feature;
                                            l.addLayer(g);
                                        }
                                        if (m.type === "Rectangle") {
                                            g = L.rectangle([m._latlngs[0], m._latlngs[2]], m.style);
                                            g.feature = m.feature;
                                            l.addLayer(g);
                                        }
                                        if (m.type === "Marker") {
                                            if (m?._vidi_awesomemarkers) {
                                                g = L.marker(m._latlng, {
                                                    icon: L.AwesomeMarkers.icon(m._vidi_awesomemarkers)
                                                })
                                            } else {
                                                g = L.marker(m._latlng, m.style);
                                            }
                                            g.feature = m.feature;
                                            l.addLayer(g);
                                        }
                                    });
                                }

                                // Recreate query buffer
                                // =====================

                                if (response.data.queryBuffer !== null) {
                                    GeoJsonAdded = false;
                                    parr = response.data.queryBuffer;
                                    v = parr;
                                    l = advancedInfo.getDrawLayer();
                                    $.each(v[0].geojson.features, function (n, m) {
                                        if (m.type === "Feature" && GeoJsonAdded === false) {
                                            var g = L.geoJson(v[0].geojson, {
                                                style: function (f) {
                                                    return f.style;
                                                }
                                            });
                                            $.each(g._layers, function (i, v) {
                                                l.addLayer(v);
                                            });
                                            GeoJsonAdded = true;
                                        }
                                    });
                                }


                                // Recreate result
                                // ===============

                                if (response.data.queryResult !== null) {
                                    GeoJsonAdded = false;
                                    parr = response.data.queryResult;
                                    v = parr;
                                    $.each(v[0].geojson.features, function (n, m) {
                                        if (m.type === "Feature" && GeoJsonAdded === false) {
                                            var g = L.geoJson(v[0].geojson, {
                                                style: function (f) {
                                                    return f.style;
                                                }
                                            });
                                            $.each(g._layers, function (i, v) {
                                                cloud.get().map.addLayer(v);
                                            });
                                            GeoJsonAdded = true;
                                        }
                                        if (m.type === "Circle") {
                                            g = L.circleMarker(m._latlng, m.style);
                                            g.setRadius(m._radius);
                                            g.feature = m.feature;
                                            cloud.get().map.addLayer(g);
                                        }
                                    });
                                }

                                // Recreate symbols
                                // ================
                                if ('symbols' in extensions && response?.data?.state?.modules?.symbols?.symbolState) {
                                    extensions.symbols.index.recreateSymbolsFromState(response.data.state.modules.symbols.symbolState);
                                    extensions.symbols.index.lock();
                                }

                                // Recreate added layers
                                // from layerSearch
                                // =====================

                                var currentLayers = meta.getMetaData();
                                var flag;
                                var addedLayers = [];

                                // Get array with the added layers
                                $.each(response.data.metaData.data, function (i, v) {
                                    flag = false;
                                    $.each(currentLayers.data, function (u, m) {
                                        if (m.f_table_name === v.f_table_name && m.f_table_schema === v.f_table_schema) {
                                            flag = true; // Flag layers from loaded schemata
                                        }
                                    });
                                    if (!flag) {
                                        addedLayers.push(v);
                                    }
                                });

                                // Apply leyertree state
                                if (`state` in response.data && response.data.state) {
                                    // The order of the layers is not in the state of a browser where it was never changed
                                    if (`modules` in response.data.state && `layerTree` in response.data.state.modules && response.data.state.modules.layerTree) {
                                        if (response.data.state.modules.layerTree.activeLayers.length === 0) {
                                            console.log("No active layers in print");
                                        } else {
                                            console.log("Active layers in print");
                                            activeLayersInSnapshot = true;
                                        }
                                        backboneEvents.get().once("allDoneLoading:layers", (e) => {
                                            setTimeout(() => {
                                                layerTree.applyState(response.data.state.modules.layerTree);
                                                backboneEvents.get().once("allDoneLoading:layers", (e) => {
                                                    legend.init().then(function () {
                                                        console.log("Legend loaded");
                                                    })
                                                });
                                            }, 0);
                                        });
                                    } else {
                                        // The print is made at once when there is no state of the layer tree
                                        console.log("No active layers in print");
                                    }
                                } else {
                                    console.log("No active layers in print");
                                }

                                // If any added layers, then add them
                                if (addedLayers.length > 0) {
                                    if (arr) {
                                        for (i = 0; i < arr.length; i++) {
                                            switchLayer.init(arr[i], true, true);
                                        }
                                    }
                                }
                            }
                        });
                    }
                };

                // The configuration "snapshot" property has lesser priority than the URL one
                let snapshotFromURL = (urlVars.state ? urlVars.state : false);
                let snapshotFromConfiguration = (`snapshot` in window.vidiConfig && window.vidiConfig.snapshot && window.vidiConfig.snapshot.indexOf(`state_snapshot_`) === 0 ? window.vidiConfig.snapshot : false);
                let selectedStateSnapshot = (snapshotFromURL ? snapshotFromURL : (snapshotFromConfiguration ? snapshotFromConfiguration : false));
                if (selectedStateSnapshot) {
                    stateSnapshots.getSnapshotByID(selectedStateSnapshot).then((state) => {
                        if (state) {
                            if (state.snapshot.map.layers.length === 0) {
                                console.log("No active layers in snapshot");
                                $('.layer-loading-indicator').hide();
                            } else {
                                console.log("Active layers in snapshot");
                                activeLayersInSnapshot = true;
                            }
                            this.applyState(state.snapshot).then(() => {
                                _self.storeMapView();
                                initResolve();
                            }).catch((error) => {
                                console.error(error)
                            });
                        } else {
                            initializeFromHashPart();
                        }
                    }).catch(error => {
                        console.warn(`Unable to find valid state snapshot with id ${selectedStateSnapshot}`);
                        initializeFromHashPart();
                    });
                } else {
                    initializeFromHashPart();
                }

                backboneEvents.get().trigger("end:state");

                // At this point we believe that Vidi is started successfully
                console.log('Clear load checking interval');
                clearTimeout(window.loadCheckingInterval)
                try {
                    new bootstrap.Toast(document.getElementById('load-checking-toast')).hide();
                } catch (e) {}

            } catch (e) {
                console.error(e);
                initReject();
            }

        });
    },

    listenTo: (moduleName, module) => {
        if ('getState' in module === false || 'applyState' in module === false) {
            throw new Error(`Module or extension has to implement getState() and applyState() methods in order to support state`);
        }

        listened[moduleName] = module;
    },

    /**
     * Returns current state
     *
     * @param {Boolean} complete True to get the state of the modules that have not stored theirs yet too
     *
     * @returns {Promise}
     */
    getState: (complete = false) => {
        return _getInternalState().then(localState => {
            if (!complete) {
                return localState;
            }
            // A module that has not stored its state yet is asked for it, so a print always has the state
            // of the layer tree
            for (let name in listened) {
                if (name in localState.modules === false || !localState.modules[name]) {
                    try {
                        localState.modules[name] = listened[name].getState();
                    } catch (e) {
                        console.warn(`Could not get the state of ${name}`, e);
                    }
                }
            }
            return localState;
        });
    },

    /**
     * Resets current state
     *
     * @return {Promise}
     */
    resetState: (customModulesToReset = []) => {
        let appliedStatePromises = [];
        let localState = {};
        localState.modules = {};
        if (customModulesToReset.length > 0) {
            for (let key in listened) {
                if (customModulesToReset.indexOf(key) !== -1) {
                    appliedStatePromises.push(listened[key].applyState(false));
                } else {
                    localState.modules[key] = listened[key].getState();
                }
            }
        } else {
            for (let key in listened) {
                appliedStatePromises.push(listened[key].applyState(false));
            }
        }
        return Promise.all(appliedStatePromises).then(() => {
            return _setInternalState(localState);
        });
    },

    /**
     * Shortcut for getting specific module or extension state
     *
     * @param {String} name Name of the module or extension
     *
     * @returns {Promise}
     */
    getModuleState: (name) => {
        if (!name) {
            throw new Error(`No module name was specified`);
        }

        let result = new Promise((resolve, reject) => {
            // If the state parameter is provided, then locally stored state for module is ignored
            if (urlVars.state) {
                resolve(false);
            } else {
                _getInternalState().then(state => {
                    if ('modules' in state && name in state.modules) {
                        resolve(state.modules[name]);
                    } else {
                        resolve(false);
                    }
                }).catch(error => {
                    console.error(error);
                });
            }
        });

        return result;
    },


    /**
     * Applies state
     *
     * @param {Object} state Applied state
     * @param ignoreInitZoomCenter
     * @returns {Promise}
     */
    applyState: (state, ignoreInitZoomCenter = false) => {
        isApplyingState = true;
        if (LOG) console.log(`${MODULE_NAME}: applying state`, state);
        if (!urlVars.dps) {
            history.pushState(``, document.title, window.location.pathname + window.location.search);
        }
        let result = new Promise((resolve, reject) => {
            if (!state) {
                console.error(`Provided state is empty`);
                reject(`Provided state is empty`);
                return;
            }
            _setInternalState(state);
            const applyStateToModules = () => {
                let promises = [];
                let modulesWithAppliedState = [];
                if ('modules' in state) {
                    for (let name in state.modules) {
                        if (name in listened) {
                            promises.push(listened[name].applyState(state.modules[name]));
                            modulesWithAppliedState.push(name);
                        } else {
                            console.warn(`Module or extension ${name} is not registered in state module, so its state will be applied when the "${name}:initialized" event will be fired`);
                            backboneEvents.get().once(`${name}:initialized`, () => {
                                if (name in listened) {
                                    listened[name].applyState(state.modules[name]).catch(error => {
                                        console.error(`Unable to apply state to ${name}, though the event was fired`, error);
                                    });
                                }
                            });
                        }
                    }
                }

                for (let key in listened) {
                    if (modulesWithAppliedState.indexOf(key) === -1) {
                        if (`resetState` in listened[key]) {
                            promises.push(listened[key].resetState());
                        }
                    }
                }

                Promise.all(promises).then(() => {
                    isApplyingState = false
                    resolve();
                }).catch(errors => {
                    console.error(errors);
                    isApplyingState = false
                    reject(errors);
                });
            };

            if ('map' in state) {
                anchor.applyMapParameters(state.map, ignoreInitZoomCenter).then(() => {
                    applyStateToModules();
                }).catch(error => {
                    console.error(error);
                    reject(error);
                });
            } else {
                applyStateToModules();
            }
        });
        return result;
    },

    /**
     * Pushes the current saved state to the server (GC2), then displays the link with saved state identifier (bookmark)
     *
     * @returns {Promise}
     */

    bookmarkState: (customData, png = false) => {
        return new Promise((resolve, reject) => {
            // Getting the print data
            print.getPrintData(customData).then(printData => {
                // Getting modules and extensions state
                let modulesData = {};

                let overallData = Object.assign({}, printData, modulesData);
                if (png) {
                    overallData.png = true;
                    overallData.image = false;
                }
                // The print is made with the token of the user, which the server has in a cookie. It's
                // renewed first if it's about to expire, so it lasts the print.
                gc2Client.getAccessToken().catch(() => {
                }).then(() => {
                    $.ajax({
                        dataType: `json`,
                        method: `POST`,
                        url: `/api/print/`,
                        contentType: `application/json`,
                        data: JSON.stringify(overallData),
                        scriptCharset: `utf-8`,
                        success: resolve,
                        error: reject
                    });
                });
            }).catch(error => {
                console.error(error);
            });
        });
    },

    setExtent: function () {
        const arr = window.vidiConfig?.initZoomCenter ? utils.parseZoomCenter(window.vidiConfig.initZoomCenter) : null;
        if (arr) {
            hashArr[1] = arr.z;
            hashArr[2] = arr.x;
            hashArr[3] = arr.y;
        }
        if (hashArr[1] && hashArr[2] && hashArr[3]) {
            p = geocloud.transformPoint(hashArr[2], hashArr[3], "EPSG:4326", "EPSG:3857");
            cloud.get().zoomToPoint(p.x, p.y, hashArr[1]);
        } else {
            cloud.get().zoomToExtent();
        }
    },

    setBaseLayer: function (b) {
        setBaseLayer = b;
    },

    /**
     * Updates overall state of the application on provided event (less optimized than listen())
     */
    listenAny: (eventName, updatedModules = []) => {
        backboneEvents.get().on(eventName, () => {
            _updateInternalState(localState => {
                if (updatedModules.length === 0) {
                    for (let name in listened) {
                        localState.modules[name] = listened[name].getState();
                    }
                } else {
                    for (let name in listened) {
                        if (updatedModules.indexOf(name) > -1) {
                            localState.modules[name] = listened[name].getState();
                        }
                    }
                }
            });
        });
    },

    /**
     * Listens to specific events of modules and extensions, then gets their state and updates
     * and saves the overall state locally, so next reload will keep all changes
     */
    listen: (name, eventId) => {
        backboneEvents.get().on(name + ':' + eventId, () => {
            _self._updateStateForModule(name);
        });
    },

    /**
     * Retrieves state for specific module or extension
     *
     * @param {String} name Module or extension name
     */
    _updateStateForModule: (name) => {
        if (name in listened === false) {
            throw new Error(`Module or extension ${name} does not exist`);
        }

        if ('getState' in listened[name] === false || 'applyState' in listened[name] === false) {
            throw new Error(`Module or extension has to implement getState() and applyState() methods in order to support state`);
        }

        _updateInternalState(localState => {
            localState.modules[name] = listened[name].getState();
        });
    },

    /**
     * Returns the stored state as it was when Vidi started. The modules store their state
     * during start up, so the stored state no longer tells what was left by the last visit.
     *
     * @returns {Promise}
     */
    getStartupState: () => {
        if (startupState === null) {
            startupState = _getInternalState();
        }
        return startupState;
    },

    /**
     * Tells if active layers and the view of the map are restored from the stored state at start up
     *
     * @returns {Boolean}
     */
    restoresOnStartup: () => {
        // An anchor in the URL always has priority
        return window.vidiConfig?.restoreStateOnStartup === true && !urlVars.state && urlparser.hash.length === 0;
    },

    /**
     * Returns the layers in the anchor of the URL the application was started with
     *
     * @returns {Array}
     */
    getLayersInAnchor: () => {
        return [...layersInAnchor];
    },

    /**
     * Tells if the anchor of the URL the application was started with has a view of the map
     *
     * @returns {Boolean}
     */
    hasViewInAnchor: () => {
        return viewInAnchor;
    },

    /**
     * Sets the view of the map to the one in the stored state, if the restoreStateOnStartup
     * option is set and a view is stored. Afterwards the view is stored each time it changes.
     *
     * @returns {Promise<Boolean>} True if a stored view was applied
     */
    applyStoredMapView: () => {
        if (!_self.restoresOnStartup()) {
            return Promise.resolve(false);
        }
        return _self.getStartupState().then(localState => {
            const view = localState?.mapView;
            const applied = !!(view && view.x && view.y && view.zoom);
            if (applied) {
                cloud.get().map.setView(new L.LatLng(parseFloat(view.y), parseFloat(view.x)), parseInt(view.zoom), {animate: false});
            }
            _self.storeMapView();
            return applied;
        }).catch(error => {
            console.error(error);
            _self.storeMapView();
            return false;
        });
    },

    /**
     * Returns the id of the base layer in the stored state, if the restoreStateOnStartup
     * option is set and the base layer is still available
     *
     * @returns {Promise<String|Boolean>}
     */
    getStoredBaseLayer: () => {
        if (!_self.restoresOnStartup()) {
            return Promise.resolve(false);
        }
        return _self.getStartupState().then(localState => {
            const id = localState?.mapView?.baseLayer;
            return (id && baseLayer.getAvailableBaseLayers().some(e => e.id === id)) ? id : false;
        }).catch(error => {
            console.error(error);
            return false;
        });
    },

    /**
     * Starts storing the view of the map in the state each time it changes.
     * Must not be called before a stored view is applied, because the map moves during start up.
     */
    storeMapView: () => {
        if (isStoringMapView || window.vidiConfig?.restoreStateOnStartup !== true) {
            return;
        }
        isStoringMapView = true;
        let timer;
        const store = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                const center = cloud.get().map.getCenter();
                _updateInternalState(localState => {
                    localState.mapView = {
                        baseLayer: cloud.get().getBaseLayerName(),
                        zoom: cloud.get().map.getZoom().toString(),
                        x: (Math.round(center.lng * 10000) / 10000).toString(),
                        y: (Math.round(center.lat * 10000) / 10000).toString()
                    };
                });
            }, 300);
        };
        cloud.get().map.on(`moveend`, store);
        // The base layer is stored when it is switched and not when it is done loading, so a switch right
        // before the page is closed isn't lost
        backboneEvents.get().on(`changed:setBaselayer doneLoading:setBaselayer`, store);
        store();
    },

    resetStore: () => {
        _setInternalState({});
    },

    activeLayersInSnapshot: () => {
        return activeLayersInSnapshot;
    },

    layersInUrl: () => {
        let l = [];
        if (hashArr[4]) {
            l = hashArr[4].split(",");
        }
        return l;
    },

    isApplyingState: () => isApplyingState
};
