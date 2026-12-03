/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

/**
 * Search for Danish addresses and cadastral parcels with the component @mapcentia/danish-search.
 *
 * Switched on in the config with:
 *
 *   searchModules: ["danishSearch"],
 *   enabledSearch: "danishSearch",
 *   searchConfig: {
 *       komkode: "*",                 // One municipality code or a list of them
 *       size: 20,                     // The most suggestions of each kind
 *       onlyAddress: false,           // True for no cadastral parcels
 *       placeholderText: "...",
 *       extraSearches: [{             // Searches in other indices of a GC2
 *           name: "stednavne",        // Unique name, which is the type of the result
 *           heading: "Stednavne",     // Heading of the group in the list
 *           index: {name: "geodanmark/stednavne", field: "navn", key: "gid"},     // What is searched
 *           relation: {name: "geodanmark.stednavne", key: "gid"},                 // Where the result is fetched
 *           zoom: 16,                 // Optional zoom level of a picked result
 *           size: 5,                  // Optional. The most suggestions; "size" when not set
 *           host: "", db: ""          // Optional. The ones of "danishSearch" when not set
 *       }],
 *       danishSearch: {
 *           host: "https://dk.gc2.io",   // The GC2 that has the search indices
 *           db: "dk",
 *           api: "v2",                   // "v4" for the search of the v4 API, which the GC2 must have
 *           tables: {                    // Where a picked result is fetched from, when it's not the
 *               adresse: "dar.adgangsadresser_m_vejnavn",   // relations of the national GC2
 *               matrikel: "matrikel.jordstykke"
 *           }
 *       }
 *   }
 *
 * The component does the searching and shows the suggestions. This module shows what was picked in the
 * map and zooms to it.
 */

import danish from '@mapcentia/danish-search';

let cloud;
let backboneEvents;

// The zoom level a picked address is shown at, and the closest a parcel is zoomed to
const MAX_ZOOM = 18;

// The inputs that have a search, so one is set up only once
const inputs = new WeakSet();

/**
 * Shows the result in the map and zooms to it, which is what happens when the caller has no handler
 * of its own. "this" is the result as a store with the layer of it.
 */
const showInMap = function () {
    const resultLayer = showInMap.resultLayer;
    resultLayer.clearLayers();
    resultLayer.addLayer(this.layer);
    cloud.get().zoomToExtentOfgeoJsonStore(this, this.zoom || MAX_ZOOM);
};

module.exports = {
    set: function (o) {
        cloud = o.cloud;
        backboneEvents = o.backboneEvents;
        return this;
    },

    /**
     * Sets a search up on an input
     *
     * @param {Function} [onLoad]      Is called when a result is picked, with "this" as the result:
     *                                 {layer, geoJSON, type, gid, value}. Without it the result is
     *                                 shown in the map.
     * @param {String}   [el]          Selector of the input
     * @param {Boolean}  [onlyAddress] True for no cadastral parcels
     */
    init: function (onLoad, el = ".custom-search", onlyAddress) {
        const config = window.vidiConfig.searchConfig || {};
        const input = document.querySelector(el || ".custom-search");
        if (!input) {
            console.warn(`Unable to find the search field ${el}`);
            return;
        }
        if (inputs.has(input)) {
            return;
        }
        inputs.add(input);

        if (config.placeholderText) {
            input.placeholder = config.placeholderText;
        } else if (!input.placeholder) {
            input.placeholder = onlyAddress || config.onlyAddress ? "Adresse" : "Adresse, matr. nr.";
        }

        // The component puts its list of suggestions right after the input. The input is wrapped, as the
        // older search did, so the list drops down over what's below, and doesn't push the clear button
        // of the input group down.
        if (!input.parentNode.classList.contains("twitter-typeahead")) {
            const wrapper = document.createElement("span");
            wrapper.className = "twitter-typeahead danish-search";
            input.parentNode.insertBefore(wrapper, input);
            wrapper.appendChild(input);
        }

        if (!showInMap.resultLayer) {
            showInMap.resultLayer = new L.FeatureGroup();
            cloud.get().map.addLayer(showInMap.resultLayer);
            backboneEvents.get().on("clear:search", function () {
                showInMap.resultLayer.clearLayers();
                document.querySelectorAll(".custom-search").forEach(e => e.value = "");
            });
        }

        const extraSearches = Array.isArray(config.extraSearches) ? config.extraSearches : [];
        const options = {
            el: input,
            onlyAddress: !!(onlyAddress || config.onlyAddress),
            komKode: typeof config.komkode !== "undefined" ? config.komkode : "*",
            size: typeof config.size !== "undefined" ? config.size : 20,
            onSelect: ({type, gid, value, feature}) => {
                if (!feature || !feature.geometry) {
                    console.warn(`The search result has no geometry`, value);
                    return;
                }
                // What a handler gets is shaped as a store of GeoJSON, which the search has always handed over
                const result = {
                    layer: L.geoJson(feature),
                    geoJSON: {type: "FeatureCollection", features: [feature]},
                    type,
                    gid,
                    value
                };
                // An extra search can have a zoom level of its own
                const extra = extraSearches.find(e => e.name === type);
                if (extra && extra.zoom) result.zoom = extra.zoom;
                (onLoad || showInMap).call(result);
            }
        };
        // Where the search indices are. Without it the component uses the national ones.
        if (config.danishSearch && config.danishSearch.host) options.host = config.danishSearch.host;
        if (config.danishSearch && config.danishSearch.db) options.db = config.danishSearch.db;
        // The API of GC2 the search goes to: "v2" or "v4". The component picks when it's not set.
        if (config.danishSearch && config.danishSearch.api) options.api = config.danishSearch.api;
        // The relations a picked address or parcel is fetched from, with its geometry
        if (config.danishSearch && config.danishSearch.tables) options.tables = config.danishSearch.tables;

        // Searches in other indices, shown as groups of their own after addresses and parcels
        if (extraSearches.length > 0) options.extraSearches = extraSearches;

        danish(options);
    }
};
