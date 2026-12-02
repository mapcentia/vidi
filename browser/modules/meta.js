/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2022 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

/**
 *
 * @type {*|exports|module.exports}
 */
const urlparser = require('./urlparser');
const gc2Client = require('./gc2Client');
const metaAdapter = require('./metaAdapter');
const urlVars = urlparser.urlVars;

/**
 * @type {string}
 */
const db = urlparser.db;

/**
 * The full meta data object
 * @type {{data: Array}}
 */
let metaData = {data: []};

/**
 * Fetches meta data of schemata, layers and tags from the v4 API of GC2, in the shape the v1 API gave it
 * in (see metaAdapter.js). Rejects with a text when GC2 doesn't answer with meta data.
 *
 * A print is made by a browser on the server, which has the session of the user (the "session" parameter)
 * but not the token. There the meta data still comes through the proxy of Vidi, so layers that need a
 * login can be printed.
 *
 * @param {String} schemata Comma separated schemata, layers and tags
 *
 * @returns {Promise<Object>} {data: [...]}
 */
const fetchMeta = (schemata) => {
    if (typeof urlVars.session === "string") {
        return fetch('/api/meta/' + db + '/' + schemata).then(response => response.json().then(data => {
            if (!response.ok) {
                throw data.message;
            }
            return data;
        }));
    }
    // The schemata the server adds to every request for meta data (addedSchemata in config)
    const added = window.gc2AddedSchemata ? "," + window.gc2AddedSchemata : "";
    return gc2Client.getMeta(schemata + added).then(metaAdapter.toV1).catch(error => {
        throw (error && error.message) ? error.message : "Could not get the meta data.";
    });
};

let metaDataClone;

let metaDataCloneTimer;

/**
 * Object that holds the latest loaded meta data
 * @type {{data: Array}}
 */
let metaDataLatestLoaded;

let metaDataKeys = [];

/**
 *
 * @type {Array}
 */
let metaDataKeysTitle = [];

/**
 *
 * @type {boolean}
 */
let ready = false;

/**
 * @type {string}
 */
let host;

/**
 *
 */
let backboneEvents, stateSnapshots, utils;

let _self = false;

try {
    host = window.gc2host;
} catch (e) {
    console.info(e.message);
}

/**
 *
 * @type {{set: module.exports.set, init: module.exports.init, getMetaDataKeys: module.exports.getMetaDataKeys, ready: module.exports.ready}}
 */
module.exports = {

    /**
     *
     * @param o
     * @returns {exports}
     */
    set: function (o) {
        backboneEvents = o.backboneEvents;
        stateSnapshots = o.stateSnapshots;
        utils = o.utils;

        _self = this;
        return this;
    },

    /**
     *
     * @param str
     * @param doNotLoadExisting
     * @param doNotReset
     * @returns {Promise<any>}
     */
    init: function (str, doNotLoadExisting, doNotReset) {
        let me = this;
        let schemataStr = urlparser.schema;
        let schemataArr = []; // Temp ver
        if (str) {
            schemataArr = str.split(",");
        }
        if (schemataStr !== "") {
            schemataArr = schemataStr.split(",").concat(schemataArr);
        }
        if (urlVars.sch) {
            schemataArr = urlVars.sch.split(",").concat(schemataArr);
        }
        // Meta from the url and dynamic added meta will be added to config.schemata array so it will get refreshed
        window.vidiConfig.schemata = utils.removeDuplicates(window.vidiConfig.schemata.concat(schemataArr));
        schemataStr = window.vidiConfig.schemata.join(",");
        // Reset
        ready = false;
        // Reset, otherwise it gets duplicated via addMetaData() -
        // adding same meta to the array which already contains this meta
        if (!doNotReset) {
            metaData = {data: []};
        }

        return new Promise(function (resolve, reject) {

            // Set load indicator
            $('#layer-filter-container').css('pointer-events', 'none').css('opacity', 0.2);
            $('.layer-loading-indicator').show();

            try {

                /**
                 * Loads meta objects from the backend Meta API
                 *
                 * @param {String} schemata Schemata string
                 *
                 * @returns {void}
                 */
                const loadMeta = (schemata) => {
                    fetchMeta(schemata).then(data => {
                        $('#layer-filter-container').css('pointer-events', 'auto').css('opacity', 1.0);
                        $('.layer-loading-indicator').hide();
                        if (data.data && data.data.length > 0) {
                            me.addMetaData(data);
                            ready = true;
                            resolve(schemata);
                        } else {
                            reject("Couldn't load any meta data.");
                        }
                    }).catch((error) => {
                        reject(error)
                    });
                };

                if (!doNotLoadExisting) {
                    if (!schemataStr) {
                        reject('No schemata');
                        return;
                    }
                    loadMeta(schemataStr);
                } else {
                    loadMeta(str);
                }
            } catch (e) {
                console.error(e);
            }
        });
    },

    /**
     * Shortcut for parsing layer meta
     */
    parseLayerMeta: (layerKey) => {
        let data = _self.getMetaByKey(layerKey);
        let parsedMeta = false;
        if (`meta` in data && data.meta) {
            try {
                parsedMeta = JSON.parse(data.meta);
            } catch (e) {
            }
        }

        return parsedMeta;
    },

    /**
     * Add a meta data objects layers
     * @param data {object}
     */
    addMetaData: function (data) {
        metaDataLatestLoaded = data;

        // Layers that exist already are replaced by the new ones, and the new ones keep the order they come
        // in. Otherwise layers that were loaded one by one before their schema (the active layers at start up)
        // would stay in front of the rest of the schema.
        const getKey = (layerMeta) => layerMeta.f_table_schema + "." + layerMeta.f_table_name;
        const newKeys = new Set(data.data.map(getKey));
        const numberOfLayersBefore = metaData.data.length;
        const addedKeys = new Set();
        metaData.data = metaData.data.filter(existingMetaLayer => !newKeys.has(getKey(existingMetaLayer)));
        const numberOfLayersReplaced = numberOfLayersBefore - metaData.data.length;
        data.data.map(layerMeta => {
            // The same layer can come more than once when both the layer and its schema are requested
            if (!addedKeys.has(getKey(layerMeta))) {
                addedKeys.add(getKey(layerMeta));
                metaData.data.push(layerMeta);
            }
        });
        let numberOfLayersAdded = addedKeys.size - numberOfLayersReplaced;

        for (let i = 0; i < data.data.length; i++) {
            metaDataKeys[data.data[i].f_table_schema + "." + data.data[i].f_table_name] = data.data[i];
            metaDataKeysTitle[data.data[i].f_table_title] = data.data[i].f_table_title ? data.data[i] : null;
        }

        if (numberOfLayersAdded.length > 0) {
            backboneEvents.get().trigger("ready:meta");
        }
    },

    /**
     * Deletes the meta data object
     * @param {String} layerKey Layer key
     */
    deleteMetaData: function (layerKey) {
        if (layerKey in metaDataKeys) {
            delete metaDataKeys[layerKey];
        }

        let deletedIndex = false;
        metaData.data.map((existingMetaLayer, index) => {
            if ((existingMetaLayer.f_table_schema + '.' + existingMetaLayer.f_table_name) === layerKey) {
                deletedIndex = index;
                return false;
            }
        });

        if (deletedIndex === false) {
            console.warn(`Meta data for ${layerKey} was not deleted`);
        } else {
            metaData.data.splice(deletedIndex, 1);
        }
    },

    /**
     * Returns meta object for the specified layer idenfitier
     *
     * @param {String} layerKey Layer identifier
     *
     * @param throwException
     * @throws {Exception} If layer with provided key does not exist
     */
    getMetaByKey: (layerKey, throwException = true) => {
        let existingMeta = _self.getMetaData();

        let correspondingLayer = false;
        existingMeta.data.map(layer => {
            if (layer.f_table_schema + `.` + layer.f_table_name === layerKey) {
                correspondingLayer = layer;
                return false;
            }
        });

        if (correspondingLayer) {
            return correspondingLayer;
        } else if (throwException) {
            throw new Error(`Unable to find meta with identifier ${layerKey}`);
        } else {
            return false;
        }
    },

    /**
     * Get the meta data in an array with schema.relation as index keys.
     * @returns {Array}
     */
    getMetaDataKeys: function () {
        return metaDataKeys;
    },

    /**
     * Get the meta data in an array with titles as index keys.
     * @returns {Array}
     */
    getMetaDataKeysTitle: function () {
        return metaDataKeysTitle;
    },

    /**
     * Get a clone of the full metadata object
     * @returns {Object}
     */
    getMetaData: function (filter = null) {
        if (!metaDataCloneTimer) {
            metaDataClone = $.extend(true, {}, metaData);
            metaDataCloneTimer = setTimeout(function () {
                metaDataCloneTimer = undefined;
            }, 0);
        }
        let tmp = {};
        if (filter) {
            tmp.data = metaDataClone.data.filter((e) => {
                if (e.f_table_title && e.f_table_title !== "") {
                    if (e.f_table_title.toLowerCase().includes(filter.toLowerCase())) return true;
                } else {
                    if (e.f_table_name.toLowerCase().includes(filter.toLowerCase())) return true;
                }
            })
        }
        return tmp?.data ? tmp : metaDataClone;
    },

    /**
     * Get a clone of metadata from latest loaded
     * @returns {Object}
     */
    getMetaDataLatestLoaded: function () {
        return $.extend(true, {}, metaDataLatestLoaded);
    },

    getLayerNamesFromSchemata: function (schemata) {
        return new Promise(function (resolve, reject) {
            fetchMeta(schemata).then(data => {
                if (data.data && data.data.length > 0) {
                    const layerNames = data.data.map((l) => l.f_table_schema + '.' + l.f_table_name);
                    resolve(layerNames);
                } else {
                    reject();
                }
            }).catch((error) => {
                reject(error)
                console.error(error);
            })
        })
    },
    resetMetaDataCloneTimer: function () {
        metaDataCloneTimer = undefined;
    }
};


