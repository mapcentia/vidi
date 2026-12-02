/**
 * Tests of the translation of meta data from the v4 API of GC2 to the shape of the v1 API
 * (browser/modules/metaAdapter.js)
 */

const {expect} = require("chai");
const {toV1, getFieldConfType} = require("../../browser/modules/metaAdapter");

const field = (overrides = {}) => ({
    _type: "character varying",
    _full_type: "character varying(255)",
    _character_maximum_length: 255,
    _numeric_precision: null,
    _numeric_scale: null,
    _max_bytes: null,
    _restriction: null,
    _is_nullable: true,
    _is_unique: false,
    _default_value: null,
    alias: null,
    queryable: false,
    sort_id: null,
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
    template: null,
    ...overrides
});

const relation = (overrides = {}) => ({
    title: "Roads",
    abstract: "All roads",
    group: "Traffic",
    sort_id: 20,
    tags: ["a", "b"],
    properties: {vidi_layer_type: "t,v", max_features: "500"},
    desc: null,
    _uuid: "3860a70e-9da2-4d9e-a9fa-a183d01751c3",
    _schema: "public",
    _rel: "roads",
    _geometry_column: "the_geom",
    _pkey: "gid",
    _rel_type: "TABLE",
    _coord_dimension: 2,
    _geom_type: "MULTILINESTRING",
    _srid: 25832,
    _authentication: "Write",
    _children: null,
    _versioning: false,
    _qgis: false,
    base_layer: false,
    not_queryable: false,
    skip_conflict: false,
    meta_url: null,
    legend_url: null,
    fields: {
        gid: field({_type: "integer", _full_type: "integer", _is_nullable: false, _is_unique: true}),
        name: field(),
        the_geom: field({_type: "geometry", _full_type: "geometry(MultiLineString,25832)"})
    },
    ...overrides
});

const translate = (overrides) => toV1({relations: {"public.roads": relation(overrides)}}).data[0];

describe("Meta data from the v4 API as the v1 API gave it", () => {
    it("translates the description of a layer", () => {
        const layer = translate();
        expect(layer.f_table_schema).to.equal("public");
        expect(layer.f_table_name).to.equal("roads");
        expect(layer.f_table_title).to.equal("Roads");
        expect(layer.f_table_abstract).to.equal("All roads");
        expect(layer.layergroup).to.equal("Traffic");
        expect(layer.sort_id).to.equal(20);
        expect(layer.f_geometry_column).to.equal("the_geom");
        expect(layer.type).to.equal("MULTILINESTRING");
        expect(layer.srid).to.equal(25832);
        expect(layer.pkey).to.equal("gid");
        expect(layer.authentication).to.equal("Write");
        expect(layer._key_).to.equal("public.roads.the_geom");
        expect(layer.uuid).to.equal("3860a70e-9da2-4d9e-a9fa-a183d01751c3");
    });

    it("gives the properties and the tags as JSON in strings", () => {
        const layer = translate();
        expect(JSON.parse(layer.meta)).to.deep.equal({vidi_layer_type: "t,v", max_features: "500"});
        expect(layer.tags).to.equal('["a","b"]');
        expect(translate({tags: null}).tags).to.be.null;
        expect(translate({properties: null}).meta).to.equal("{}");
    });

    it("gives the settings that are off as null, as the v1 API did", () => {
        const layer = translate();
        expect(layer.baselayer).to.be.null;
        expect(layer.not_querable).to.be.null;
        expect(layer.skipconflict).to.be.null;
        expect(layer.children).to.be.null;
        expect(layer.versioning).to.be.false;
        expect(layer.qgis).to.be.false;

        const other = translate({base_layer: true, not_queryable: true, skip_conflict: true, _versioning: true, _qgis: true, _children: [{rel: "public.signs"}]});
        expect(other.baselayer).to.be.true;
        expect(other.not_querable).to.be.true;
        expect(other.skipconflict).to.be.true;
        expect(other.versioning).to.be.true;
        expect(other.qgis).to.be.true;
        expect(other.children).to.deep.equal([{rel: "public.signs"}]);
    });

    it("has no fieldconf for a layer without settings on its columns", () => {
        // Vidi shows all columns of such a layer
        expect(translate().fieldconf).to.be.null;
    });

    it("only puts the columns with settings in fieldconf", () => {
        const layer = translate({
            fields: {
                gid: field({_type: "integer", sort_id: 10}),
                name: field({alias: "Name", queryable: true, sort_id: 20, link: true, link_prefix: "https://example.com/", properties: ["a", "b"]}),
                note: field(),
                the_geom: field({_type: "geometry"})
            }
        });
        const fieldConf = JSON.parse(layer.fieldconf);
        expect(Object.keys(fieldConf)).to.deep.equal(["gid", "name"]);
        expect(fieldConf.name.alias).to.equal("Name");
        expect(fieldConf.name.querable).to.be.true;
        expect(fieldConf.name.sort_id).to.equal(20);
        expect(fieldConf.name.link).to.be.true;
        expect(fieldConf.name.linkprefix).to.equal("https://example.com/");
        expect(fieldConf.name.column).to.equal("name");
        expect(fieldConf.name.type).to.equal("string");
        // The properties of a column are JSON in a string
        expect(fieldConf.name.properties).to.equal('["a","b"]');
        expect(fieldConf.gid.type).to.equal("int");
    });

    it("translates what the database tells about the columns", () => {
        const layer = translate({
            fields: {
                gid: field({_type: "integer", _is_nullable: false}),
                kind: field({_restriction: [{value: "a", alias: "A"}], _character_maximum_length: 10}),
                the_geom: field({_type: "geometry"})
            }
        });
        expect(Object.keys(layer.fields)).to.deep.equal(["gid", "kind", "the_geom"]);
        expect(layer.fields.gid.type).to.equal("integer");
        expect(layer.fields.gid.is_nullable).to.be.false;
        expect(layer.fields.kind.restriction).to.deep.equal([{value: "a", alias: "A"}]);
        expect(layer.fields.kind.character_maximum_length).to.equal(10);
        expect(layer.fields.the_geom.type).to.equal("geometry");
        expect(layer.fields.kind).to.not.have.property("_type");
    });

    it("names the types of columns as fieldconf does", () => {
        expect(getFieldConfType("bigint")).to.equal("int");
        expect(getFieldConfType("numeric")).to.equal("decimal");
        expect(getFieldConfType("double precision")).to.equal("float");
        expect(getFieldConfType("timestamp with time zone")).to.equal("timestamp");
        expect(getFieldConfType("geometry")).to.equal("geometry");
    });

    it("gives an empty list when there are no relations", () => {
        expect(toV1({relations: {}}).data).to.deep.equal([]);
        expect(toV1({}).data).to.deep.equal([]);
    });
});
