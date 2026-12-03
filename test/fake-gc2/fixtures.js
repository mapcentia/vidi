/**
 * The data of the fake GC2 (see index.js). The layers are made in the format GC2's meta API answers in, so
 * Vidi can't tell them from real ones.
 *
 * To add a layer, add it to LAYERS below. The features are in EPSG:4326 and lie around 9.9, 57.05, which
 * is the view the puppeteer tests use.
 */

const DATABASE = `mydb`;
const USER = {name: `mydb`, password: `hawk2000`, email: `mydb@example.com`};

const point = (x, y) => ({type: `Point`, coordinates: [x, y]});
const square = (x, y, size) => ({
    type: `MultiPolygon`,
    coordinates: [[[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]]]
});

const LAYERS = [
    {
        schema: `public`,
        table: `punkt`,
        title: `Punkter`,
        group: `Test`,
        type: `POINT`,
        sortId: 10,
        features: [
            {gid: 1, navn: `Et`, geometry: point(9.88, 57.04)},
            {gid: 2, navn: `To`, geometry: point(9.9, 57.05)},
            {gid: 3, navn: `Tre`, geometry: point(9.92, 57.06)}
        ]
    },
    {
        schema: `public`,
        table: `planer`,
        title: `Planer`,
        group: `Test`,
        type: `MULTIPOLYGON`,
        sortId: 20,
        features: [1, 2, 3, 4, 5, 6, 7, 8].map(gid => ({
            gid,
            navn: `Plan ${gid}`,
            geometry: square(9.84 + gid * 0.012, 57.03, 0.01)
        }))
    },
    {
        schema: `public`,
        table: `omraader`,
        title: `Områder`,
        group: `Andet`,
        type: `MULTIPOLYGON`,
        sortId: 30,
        features: [
            {gid: 1, navn: `Nord`, geometry: square(9.86, 57.06, 0.04)},
            {gid: 2, navn: `Syd`, geometry: square(9.86, 57.0, 0.04)}
        ]
    }
];

const field = (name, num, type, typname, isPrimary = false) => ({
    type,
    comment: null,
    num,
    full_type: type,
    typname,
    is_array: false,
    character_maximum_length: null,
    numeric_precision: typname === `int4` ? 32 : null,
    numeric_scale: typname === `int4` ? 0 : null,
    max_bytes: typname === `int4` ? 4 : null,
    reference: null,
    restriction: null,
    is_nullable: !isPrimary,
    is_unique: isPrimary,
    is_primary: isPrimary,
    default_value: null,
    identity_generation: null,
    index_method: isPrimary ? [`btree`] : null,
    checks: null,
    alias: ``,
    queryable: true,
    sort_id: 0,
    desc: null,
    properties: null,
    mouseover: false,
    searchable: false,
    filter: false,
    not_exportable: false,
    autocomplete: false,
    conflict: false,
    link: false,
    ignore: false,
    image: false,
    content: null,
    linkprefix: null,
    linksuffix: null,
    template: null
});

const fieldConf = (name, type) => ({
    alias: ``,
    sort_id: 0,
    querable: true,
    id: name,
    column: name,
    type,
    is_nullable: true,
    mouseover: false,
    searchable: false,
    filter: false,
    not_exportable: false,
    autocomplete: false,
    conflict: false,
    link: false,
    ignore: false,
    image: false,
    content: null,
    linkprefix: null,
    linksuffix: null,
    template: null,
    properties: null,
    desc: null
});

/**
 * A layer as the meta API of GC2 describes it
 */
const getMeta = (layer) => ({
    f_table_schema: layer.schema,
    f_table_name: layer.table,
    f_geometry_column: `the_geom`,
    coord_dimension: 2,
    srid: 25832,
    type: layer.type,
    _key_: `${layer.schema}.${layer.table}.the_geom`,
    f_table_abstract: null,
    f_table_title: layer.title,
    tweet: null,
    editable: true,
    created: `2026-01-01 00:00:00+00`,
    lastmodified: `2026-01-01 00:00:00+00`,
    authentication: `Write`,
    fieldconf: JSON.stringify({gid: fieldConf(`gid`, `int`), navn: fieldConf(`navn`, `string`)}),
    meta_url: null,
    layergroup: layer.group,
    def: JSON.stringify({theme_column: null, label_column: null, opacity: null}),
    class: JSON.stringify([{id: `c1`, name: layer.table, labels: [], sortid: 10, styles: [{id: `s1`, name: `Symbol 1`, color: `#00FFFF`, sortid: 10}], expression: ``}]),
    wmssource: null,
    baselayer: null,
    sort_id: layer.sortId,
    tilecache: null,
    data: null,
    not_querable: null,
    single_tile: null,
    cartomobile: null,
    filter: null,
    bitmapsource: null,
    privileges: `{}`,
    enablesqlfilter: null,
    triggertable: null,
    classwizard: `{}`,
    extra: null,
    skipconflict: null,
    roles: null,
    elasticsearch: null,
    uuid: `00000000-0000-4000-8000-0000000000${layer.sortId}`,
    tags: null,
    meta: JSON.stringify({
        tiled: false,
        meta_desc: ``,
        single_tile: false,
        hover_active: false,
        max_features: `500`,
        default_match: `any`,
        load_strategy: `s`,
        use_clustering: false,
        vidi_sub_group: ``,
        filter_required: false,
        vidi_layer_type: `t,v,w`,
        filter_immutable: false,
        disable_check_box: false,
        default_layer_type: `t`,
        vidi_layer_editable: false
    }),
    wmsclientepsgs: null,
    featureid: null,
    note: null,
    legend_url: null,
    enableows: true,
    class_cache: null,
    qml: null,
    sort: layer.sortId,
    pkey: `gid`,
    versioning: false,
    rel_type: `TABLE`,
    indexed_in_es: null,
    fields: {
        gid: field(`gid`, 1, `integer`, `int4`, true),
        navn: field(`navn`, 2, `character varying`, `varchar`),
        the_geom: field(`the_geom`, 3, `geometry`, `geometry`)
    },
    children: null
});

/**
 * A column as the meta API of v4 describes it
 */
const getV4Field = (name, type, fullType, isPrimary = false) => ({
    _type: type,
    _full_type: fullType,
    _character_maximum_length: null,
    _numeric_precision: type === `integer` ? 32 : null,
    _numeric_scale: type === `integer` ? 0 : null,
    _max_bytes: type === `integer` ? 4 : null,
    _restriction: null,
    _is_nullable: !isPrimary,
    _is_unique: isPrimary,
    _default_value: null,
    alias: null,
    queryable: name !== `the_geom`,
    sort_id: name === `the_geom` ? null : (name === `gid` ? 10 : 20),
    desc: null,
    properties: null,
    mouseover: false,
    searchable: false,
    filter: false,
    not_exportable: false,
    autocomplete: false,
    conflict: false,
    link: false,
    ignore: false,
    image: false,
    content: null,
    link_prefix: null,
    link_suffix: null,
    template: null
});

/**
 * A layer as the meta API of v4 describes it (a relation). Empty properties are left out, as GC2 does.
 */
const getRelation = (layer) => ({
    title: layer.title,
    abstract: null,
    group: layer.group,
    sort_id: layer.sortId,
    tags: null,
    properties: {max_features: `500`, default_match: `any`, load_strategy: `s`, vidi_layer_type: `t,v,w`, default_layer_type: `t`},
    desc: null,
    _uuid: `00000000-0000-4000-8000-0000000000${layer.sortId}`,
    _schema: layer.schema,
    _rel: layer.table,
    _geometry_column: `the_geom`,
    _pkey: `gid`,
    _rel_type: `TABLE`,
    _coord_dimension: 2,
    _geom_type: layer.type,
    _srid: 25832,
    _authentication: `Write`,
    _children: null,
    _versioning: false,
    _qgis: false,
    base_layer: false,
    not_queryable: false,
    skip_conflict: false,
    meta_url: null,
    legend_url: null,
    fields: {
        gid: getV4Field(`gid`, `integer`, `integer`, true),
        navn: getV4Field(`navn`, `character varying`, `character varying`),
        the_geom: getV4Field(`the_geom`, `geometry`, `geometry(${layer.type === `POINT` ? `Point` : `MultiPolygon`},25832)`)
    }
});

/**
 * The map view of the schemata as the v4 API gives it: center and extent in EPSG:4326
 */
const MAP_VIEWS = {
    public: {center: [9.9, 57.05], zoom: 11, extent: [9.75, 56.95, 10.05, 57.15], extent_restrict: null, zoom_restrict: null}
};

/**
 * The options a client needs, as /api/v4/options gives them
 */
const OPTIONS = {
    base_layers: [{id: `osm`, name: `OSM`}, {id: `stamenTonerLite`, name: `Stamen Toner Lite`}],
    map_attribution: `Powered by <a href="http://geocloud.mapcentia.com">MapCentia</a> `,
    sub_domains_for_tiles: null,
    open_id: null,
    client_keys: {bing: null, google: null, digital_globe: null, here: null}
};

/**
 * Answer of the settings API: extent, center and zoom for each schema, in EPSG:3857
 */
const SETTINGS = {
    extents: {public: [1052537.05, 7737911.49, 1133330.99, 7823444.53]},
    center: {public: [1092934.02, 7780678.01]},
    zoom: {public: 11},
    extentrestricts: {},
    zoomrestricts: {}
};

/**
 * The script GC2 serves with its options and base layers
 */
const getBaseLayerScript = (host) => [
    `window.gc2Options = ${JSON.stringify({epsg: `25832`, host, encoding: `UTF8`, mergeSchemata: null})}`,
    `window.bingApiKey = ''`,
    `window.googleApiKey = ''`,
    `window.digitalGlobeKey = ''`,
    `window.setBaseLayers = ${JSON.stringify([{id: `osm`, name: `OSM`}, {id: `stamenTonerLite`, name: `Stamen Toner Lite`}])}`,
    `window.setBaseLayersCollector = ${JSON.stringify([{id: `osm`, name: `OSM`}])}`,
    `window.mapAttribution = 'Powered by <a href="http://geocloud.mapcentia.com">MapCentia</a> '`,
    `window.gc2Al='en_US'`
].join(`;\n`) + `;\n`;

/**
 * The configurations that are kept in GC2. The body is JSON as text, and only the published ones can be
 * read without a token.
 */
const CONFIGURATIONS = [
    {key: `configuration_test_1`, name: `Test`, description: `A published configuration`, published: true, body: JSON.stringify({brandName: `From GC2`, enabledExtensions: []})},
    {key: `configuration_hidden_2`, name: `Hidden`, description: `Not published`, published: false, body: JSON.stringify({brandName: `Hidden`})}
];

module.exports = {CONFIGURATIONS, DATABASE, USER, LAYERS, SETTINGS, MAP_VIEWS, OPTIONS, getMeta, getRelation, getBaseLayerScript};
