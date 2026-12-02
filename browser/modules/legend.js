/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2020 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

import {LAYER} from "./layerTree/constants";

let cloud;
let meta;
let _layers;
let urlparser = require('./urlparser');
const gc2Client = require('./gc2Client');

/**
 * Fetches the legends of layers from the v4 API of GC2, in the shape the v1 API gave them in. A layer is
 * given as "schema.table", with a prefix when it's not shown as raster tiles ("v:schema.table"), and the
 * answer has the layers under the names they were asked for by.
 *
 * In a print the legend still comes through the proxy of Vidi: the browser on the server has the session
 * of the user and not the token.
 *
 * @param {Array} ids
 *
 * @returns {Promise<Array>} [{id, classes: [{name, expression, img}]}]
 */
const fetchLegend = (ids) => {
    ids = ids.filter(id => typeof id === "string" && id !== "");
    if (typeof urlparser.urlVars.session === "string") {
        return fetch('/api/legend/' + db + '?l=' + encodeURIComponent(ids.join(";")) + '&db=' + db).then(response => {
            if (!response.ok) {
                throw new Error(response.status + " " + response.statusText);
            }
            return response.json();
        });
    }
    const stripPrefix = (id) => id.indexOf(":") !== -1 ? id.split(":").slice(1).join(":") : id;
    const keys = arrayUnique(ids.map(stripPrefix));
    if (keys.length === 0) {
        return Promise.resolve([]);
    }
    return gc2Client.getLegend(keys).then(legends => {
        let result = [];
        legends.forEach(legend => {
            const classes = (legend.classes || []).map(c => ({
                // A class without a name is the single picture of a legend from an external source
                name: c.name === null ? "_gc2_wms_legend" : c.name,
                expression: c.expression,
                img: c.img
            }));
            ids.filter(id => stripPrefix(id) === legend.id).forEach(id => result.push({id, classes}));
        });
        return result;
    });
};
let db = urlparser.db;
let hasBeenVisible = [];
let hasBeenVisibleTmp = [];

let arrayUnique = (array) => {
    let a = array.concat();
    for (let i = 0; i < a.length; ++i) {
        for (let j = i + 1; j < a.length; ++j) {
            if (a[i] === a[j])
                a.splice(j--, 1);
        }
    }
    return a;
};

/**
 *
 * @type {{set: module.exports.set, init: module.exports.init}}
 */
module.exports = module.exports = {
    set: function (o) {
        cloud = o.cloud;
        meta = o.meta;
        _layers = o.layers;
        return this;
    },
    init: function (layerArr, el) {

        return new Promise(function (resolve, reject) {
            let metaDataKeys = meta.getMetaDataKeys(), visibleLayers = _layers.getLayers(";"), checked, layerName,
                param = ``, layers;

            // No layers visible
            if (metaDataKeys.length === 0) {
                resolve();
            }

            if (window.vidiConfig.removeDisabledLayersFromLegend) {
                if (layerArr) {
                    layers = layerArr.join(";");
                } else {
                    layers = visibleLayers;
                }

                param = layers;
            } else {
                hasBeenVisible = arrayUnique([...hasBeenVisible, ...layerArr ? layerArr : visibleLayers.split(";")]);

                // No need to update the legend because no new layers added
                if (hasBeenVisible.length === hasBeenVisibleTmp.length && hasBeenVisible.every((value, index) => value === hasBeenVisibleTmp[index])) {
                    resolve();
                }

                hasBeenVisibleTmp = hasBeenVisible;
                param = hasBeenVisible.join(";");
            }

            fetchLegend((param || "").split(";")).then(function (response) {
                    var list = $('<div class="p-0"/>'), li, classUl, title, className;
                    $.each(response, function (i, v) {
                        if (typeof v.id !== "undefined") {
                            let id = v.id.replace(LAYER.VECTOR + ':', '')
                            title = metaDataKeys[id].f_table_title ? metaDataKeys[id].f_table_title : metaDataKeys[id].f_table_name;
                        }
                        var u, showLayer = false;
                        if (typeof v === "object" && v.classes !== undefined) {

                            for (u = 0; u < v.classes.length; u = u + 1) {
                                if (v.classes[u].name !== "") {
                                    showLayer = true;
                                }
                            }
                            if (showLayer) {
                                li = $("<div class='d-flex flex-column ms-2 mb-2'/>");
                                classUl = $('<div />');
                                for (u = 0; u < v.classes.length; u = u + 1) {
                                    if (v.classes[u].name !== "" || v.classes[u].name === "_gc2_wms_legend") {
                                        className = (v.classes[u].name !== "_gc2_wms_legend") ? "<span class='legend-text'>" + v.classes[u].name + "</span>" : "";
                                        if (v.classes[u].name === "_gc2_wms_legend") {
                                            title = "<img class='legend-img' src='data:image/png;base64, " + v.classes[u].img + "' />" + className + "";
                                        } else {
                                            classUl.append("<div class='d-flex align-items-center gap-1'><img class='legend-img' src='data:image/png;base64, " + v.classes[u].img + "' />" + className + "</div>");
                                        }
                                    }
                                }
                                let id = v.id.replace(LAYER.VECTOR + ':', '')
                                let type = v.id.startsWith(LAYER.VECTOR + ':') ? 'v' : 't';
                                checked = ($.inArray(v.id, visibleLayers ? visibleLayers.split(";") : "") > -1) ? "checked" : "";

                                // Get the current display of element, so it can be set again after re-render of legend
                                const display = window.moduleState?.tileContentCache?.[id] ? "inline" : type === "t" ? "none" : "inline";
                                const div = $('<div />');
                                div.css("display", display);
                                div.append($("<div class='form-check'><label class='form-check-label d-flex align-items-center gap-2'><input class='form-check-input' data-gc2-layer-type=" + type + " type='checkbox' data-gc2-id='" + id + "' " + checked + ">" + title + "</label></div>"));
                                div.append(li.append(classUl));
                                list.append(div);
                            }

                        }
                    });
                    $(el ? el : '#legend').html(list);
                    resolve();
            }).catch(function (err) {
                reject(err);
            });
        })
    }
};
