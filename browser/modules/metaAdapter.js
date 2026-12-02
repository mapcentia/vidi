/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

/**
 * Translates meta data from the v4 API of GC2 to the shape the v1 API gave it in, which is the shape the
 * rest of Vidi reads (see MIGRATION_V4.md). That way the many places that read meta data stay as they are
 * while Vidi is moved to the v4 API.
 *
 * The file has no dependencies, so it can be tested without a browser (test/unit/metaAdapter.test.js).
 */

// The type of a column as the "fieldconf" of the v1 API names it
const FIELDCONF_TYPES = {
    "smallint": "int",
    "integer": "int",
    "bigint": "int",
    "numeric": "decimal",
    "decimal": "decimal",
    "real": "float",
    "double precision": "float",
    "character varying": "string",
    "character": "string",
    "text": "text",
    "boolean": "boolean",
    "date": "date",
    "bytea": "bytea",
    "json": "json",
    "jsonb": "json",
    "uuid": "string"
};

const getFieldConfType = (type) => {
    if (typeof type !== "string") {
        return "string";
    }
    if (FIELDCONF_TYPES[type]) {
        return FIELDCONF_TYPES[type];
    }
    if (type.indexOf("timestamp") === 0) {
        return "timestamp";
    }
    if (type.indexOf("time") === 0) {
        return "time";
    }
    return type;
};

// The settings of a column that are on or off
const FLAGS = ["queryable", "mouseover", "searchable", "filter", "not_exportable", "autocomplete", "conflict", "link", "ignore", "image"];
// The settings of a column that have a value
const VALUES = ["sort_id", "desc", "properties", "content", "link_prefix", "link_suffix", "template"];

/**
 * Tells if a column has any settings. In the v1 API only columns with settings are in "fieldconf", and
 * a layer without any has no "fieldconf" at all, which Vidi takes as "show all columns".
 */
const hasSettings = (field) => (typeof field.alias === "string" && field.alias !== "") ||
    FLAGS.some(name => field[name] === true) ||
    VALUES.some(name => field[name] !== null && typeof field[name] !== "undefined");

/**
 * The properties of a column are JSON in a string in the v1 API
 */
const stringifyProperties = (properties) => {
    if (properties === null || typeof properties === "undefined" || typeof properties === "string") {
        return typeof properties === "undefined" ? null : properties;
    }
    return JSON.stringify(properties);
};

/**
 * A column as "fields" of the v1 API has it: what the database tells about the column and its settings
 */
const toField = (field) => {
    const result = {
        type: field._type,
        full_type: field._full_type,
        character_maximum_length: field._character_maximum_length,
        numeric_precision: field._numeric_precision,
        numeric_scale: field._numeric_scale,
        max_bytes: field._max_bytes,
        restriction: typeof field._restriction === "undefined" ? null : field._restriction,
        is_nullable: field._is_nullable,
        is_unique: field._is_unique,
        default_value: field._default_value
    };
    Object.keys(field).forEach(key => {
        if (key.indexOf("_") !== 0) {
            result[key] = field[key];
        }
    });
    // Renamed in the v4 API
    result.linkprefix = typeof field.link_prefix === "undefined" ? null : field.link_prefix;
    result.linksuffix = typeof field.link_suffix === "undefined" ? null : field.link_suffix;
    delete result.link_prefix;
    delete result.link_suffix;
    result.properties = stringifyProperties(field.properties);
    return result;
};

/**
 * The settings of a column as "fieldconf" of the v1 API has them
 */
const toFieldConf = (name, field) => ({
    alias: field.alias,
    sort_id: field.sort_id,
    querable: field.queryable,
    id: name,
    column: name,
    type: getFieldConfType(field._type),
    is_nullable: field._is_nullable,
    mouseover: field.mouseover,
    searchable: field.searchable,
    filter: field.filter,
    not_exportable: field.not_exportable,
    autocomplete: field.autocomplete,
    conflict: field.conflict,
    link: field.link,
    ignore: field.ignore,
    image: field.image,
    content: typeof field.content === "undefined" ? null : field.content,
    linkprefix: typeof field.link_prefix === "undefined" ? null : field.link_prefix,
    linksuffix: typeof field.link_suffix === "undefined" ? null : field.link_suffix,
    template: typeof field.template === "undefined" ? null : field.template,
    properties: stringifyProperties(field.properties),
    desc: typeof field.desc === "undefined" ? null : field.desc
});

/**
 * One relation of the v4 API as a layer of the v1 API
 *
 * @param {String} key      "schema.table"
 * @param {Object} relation
 *
 * @returns {Object}
 */
const toLayer = (key, relation) => {
    const schema = relation._schema || key.split(".")[0];
    const name = relation._rel || key.split(".").slice(1).join(".");
    const fields = {};
    const fieldConf = {};
    Object.keys(relation.fields || {}).forEach(column => {
        const field = relation.fields[column] || {};
        fields[column] = toField(field);
        if (hasSettings(field)) {
            fieldConf[column] = toFieldConf(column, field);
        }
    });
    const emptyToNull = (value) => (typeof value === "undefined" || value === "" ? null : value);
    return {
        f_table_schema: schema,
        f_table_name: name,
        f_geometry_column: emptyToNull(relation._geometry_column),
        coord_dimension: emptyToNull(relation._coord_dimension),
        srid: emptyToNull(relation._srid),
        type: emptyToNull(relation._geom_type),
        _key_: `${schema}.${name}.${relation._geometry_column || ""}`,
        f_table_title: emptyToNull(relation.title),
        f_table_abstract: emptyToNull(relation.abstract),
        layergroup: emptyToNull(relation.group),
        sort_id: emptyToNull(relation.sort_id),
        authentication: emptyToNull(relation._authentication),
        fieldconf: Object.keys(fieldConf).length > 0 ? JSON.stringify(fieldConf) : null,
        // Empty properties are left out by the v4 API, which the v1 API had as empty strings and false
        meta: JSON.stringify(relation.properties && !Array.isArray(relation.properties) ? relation.properties : {}),
        tags: Array.isArray(relation.tags) ? JSON.stringify(relation.tags) : null,
        uuid: emptyToNull(relation._uuid),
        pkey: emptyToNull(relation._pkey),
        rel_type: emptyToNull(relation._rel_type),
        versioning: relation._versioning === true,
        children: Array.isArray(relation._children) && relation._children.length > 0 ? relation._children : null,
        baselayer: relation.base_layer === true ? true : null,
        not_querable: relation.not_queryable === true ? true : null,
        skipconflict: relation.skip_conflict === true ? true : null,
        meta_url: emptyToNull(relation.meta_url),
        legend_url: emptyToNull(relation.legend_url),
        // True when the layer is drawn by QGIS Server
        qgis: relation._qgis === true,
        fields
    };
};

/**
 * The answer of the meta data API of v4 as the answer of v1
 *
 * @param {Object} response {relations: {"schema.table": {...}}}
 *
 * @returns {Object} {success: true, data: [...]}
 */
const toV1 = (response) => {
    const relations = (response && response.relations) || {};
    return {
        success: true,
        data: Object.keys(relations).map(key => toLayer(key, relations[key]))
    };
};

module.exports = {toV1, toLayer, toField, toFieldConf, getFieldConfType};
