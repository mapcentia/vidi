/**
 * Fills a clean GC2 with what the tests need: the user and database "mydb" and the layers of the fake GC2
 * (test/fake-gc2/fixtures.js), so the tests see the same data on both. Everything is made through the API
 * of GC2, the way a client would.
 *
 * Usage: node test/gc2/seed.js <url of GC2> <password of the user>
 */

const {USER, LAYERS} = require(`../fake-gc2/fixtures`);

const GC2_URL = (process.argv[2] || ``).replace(/\/$/, ``);
const PASSWORD = process.argv[3];
if (!GC2_URL || !PASSWORD) {
    console.error(`Usage: node test/gc2/seed.js <url of GC2> <password of the user>`);
    process.exit(2);
}

const GEOMETRY_TYPES = {POINT: `Point`, MULTIPOLYGON: `MultiPolygon`};
// The features are in EPSG:4326 and are stored in the projection the layers of the fake GC2 say they have
const SRID = 25832;
let token = false;

const call = async (method, path, body, expectedStatus) => {
    const headers = {'Content-Type': `application/json`, Accept: `application/json`};
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(GC2_URL + path, {method, headers, body: body ? JSON.stringify(body) : undefined, redirect: `manual`});
    const text = await response.text();
    if (expectedStatus.indexOf(response.status) === -1) {
        throw new Error(`${method} ${path} answered ${response.status}: ${text.slice(0, 400)}`);
    }
    try {
        return JSON.parse(text);
    } catch (e) {
        return text;
    }
};

const quote = (string) => `'` + string.replace(/'/g, `''`) + `'`;

(async () => {
    await call(`POST`, `/api/v2/user`, {name: USER.name, email: USER.email, password: PASSWORD}, [200]);
    token = (await call(`POST`, `/api/v4/oauth`, {
        grant_type: `password`,
        username: USER.name,
        password: PASSWORD,
        database: USER.name,
        client_id: `gc2-cli`
    }, [201])).access_token;

    for (const layer of LAYERS) {
        const key = `${layer.schema}.${layer.table}`;
        await call(`POST`, `/api/v4/schemas/${layer.schema}/tables`, {
            name: layer.table,
            columns: [
                // The key is generated when a feature is added without one, as the editor does
                {name: `gid`, type: `integer`, is_nullable: false, identity_generation: `by default`},
                {name: `navn`, type: `varchar`},
                {name: `the_geom`, type: `geometry(${GEOMETRY_TYPES[layer.type]},${SRID})`}
            ],
            constraints: [{name: `${layer.table}_pkey`, constraint: `primary`, columns: [`gid`]}]
        }, [201]);

        const rows = layer.features.map(feature =>
            `(${feature.gid}, ${quote(feature.navn)}, ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(${quote(JSON.stringify(feature.geometry))}), 4326), ${SRID}))`);
        await call(`POST`, `/api/v4/sql`, {q: `INSERT INTO ${key} (gid, navn, the_geom) VALUES ${rows.join(`, `)}`}, [200]);
        // The features above have keys of their own, so the generated ones start after them
        await call(`POST`, `/api/v4/sql`, {q: `SELECT setval(pg_get_serial_sequence('${key}', 'gid'), 1000)`}, [200]);

        await call(`PATCH`, `/api/v4/meta`, {
            relations: {
                [key]: {
                    title: layer.title,
                    group: layer.group,
                    sort_id: layer.sortId,
                    properties: {vidi_layer_type: `t,v,w`, default_layer_type: `t`, vidi_layer_editable: true}
                }
            }
        }, [200, 303]);

        // A class with a style, so MapServer has something to draw the layer with
        const style = layer.type === `POINT` ? {sortid: 10, color: `#0096FF`, symbol: `circle`, size: `12`} : {sortid: 10, color: `#0096FF`};
        await call(`POST`, `/api/v4/layers`, {
            name: `${key}.the_geom`,
            classes: [{name: layer.title, sortid: 10, styles: [style]}]
        }, [201]);
        console.log(`   ${key}: ${layer.features.length} features`);
    }
})().catch(error => {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
});
