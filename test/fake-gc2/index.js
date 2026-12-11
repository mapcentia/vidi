/**
 * A fake GC2 for the tests. It answers the calls Vidi makes to GC2 with the data in fixtures.js, in the
 * formats the real GC2 answers in, so the tests need neither a running GC2 nor a database.
 *
 * It's started by test/setup.js when the tests are run. To try it by hand:
 *
 *   node test/fake-gc2/index.js 3098
 *   GC2_HOST_OVERRIDE=http://127.0.0.1:3098 PORT=3099 node index.js
 *
 * What it covers: the options, meta data, map views, SQL, legends and map images of the v4 API, and of the older
 * API: meta data,
 * settings, base layers, legend, configurations, tokens, the key-value store
 * (also used for state snapshots), SQL, search and the map images of layers. Calls it doesn't know are
 * answered with 404 and written to the console, so a missing one is easy to spot.
 *
 * It's a stand-in and no test of GC2: when GC2 changes an answer, this file has to follow.
 */

const http = require(`http`);
const {CONFIGURATIONS, DATABASE, USER, LAYERS, SETTINGS, MAP_VIEWS, OPTIONS, getMeta, getRelation, getBaseLayerScript} = require(`./fixtures`);
const {getImage} = require(`./png`);

const base64urlEncode = (string) => Buffer.from(string).toString(`base64`)
    .replace(/\+/g, `-`).replace(/\//g, `_`).replace(/=+$/, ``);

const base64urlDecode = (string) => Buffer.from(string.replace(/-/g, `+`).replace(/_/g, `/`), `base64`).toString();

/**
 * Writes a value the way PostgreSQL writes jsonb: a space after colons and commas, and the keys of an
 * object sorted by length and then by name. Some tests compare the stored text.
 */
const toJsonbText = (value) => {
    if (Array.isArray(value)) {
        return `[` + value.map(toJsonbText).join(`, `) + `]`;
    }
    if (value !== null && typeof value === `object`) {
        const keys = Object.keys(value).filter(key => value[key] !== undefined)
            .sort((a, b) => a.length - b.length || (a < b ? -1 : (a > b ? 1 : 0)));
        return `{` + keys.map(key => JSON.stringify(key) + `: ` + toJsonbText(value[key])).join(`, `) + `}`;
    }
    return JSON.stringify(value);
};

const getLayerKey = (layer) => `${layer.schema}.${layer.table}`;

const timestamp = () => new Date().toISOString().replace(`T`, ` `).replace(/\.\d+Z$/, `+00`);

/**
 * Creates a fake GC2. Each one has its own key-value store and tokens.
 *
 * @returns {http.Server}
 */
const create = () => {
    const keyValues = new Map();
    const GUEST_TOKEN = `fake-guest-token`;
    // The one token of an external OpenID provider the fake trades for its own tokens
    const PROVIDER_TOKEN = `fake-provider-token`;
    const GUEST_USER = `guest`;
    const userTokens = new Set();
    const refreshTokens = new Set();
    let nextId = 1;

    /**
     * Meta data of the layers a comma separated list of schemata and layers asks for
     */
    const getMetaFor = (query) => {
        const asked = query.split(`,`).map(e => e.trim()).filter(e => e !== ``);
        return LAYERS.filter(layer => asked.indexOf(layer.schema) !== -1 || asked.indexOf(getLayerKey(layer)) !== -1).map(getMeta);
    };

    /**
     * The same in the shape of the v4 API: relations keyed by "schema.table"
     */
    const getRelationsFor = (query) => {
        const asked = query.split(`,`).map(e => e.trim()).filter(e => e !== ``);
        const relations = {};
        LAYERS.filter(layer => asked.indexOf(layer.schema) !== -1 || asked.indexOf(getLayerKey(layer)) !== -1).forEach(layer => {
            relations[getLayerKey(layer)] = getRelation(layer);
        });
        return {relations};
    };

    /**
     * The filter of the key-value API: one or more '{path}'='value' joined by "or"
     */
    const matchesFilter = (value, filter) => {
        if (!filter) {
            return true;
        }
        return filter.split(/\s+or\s+/i).some(part => {
            const match = part.match(/^\s*'\{([^}]*)\}'\s*=\s*'([^']*)'\s*$/);
            return match ? String(value?.[match[1]]) === match[2] : false;
        });
    };

    const matchesLike = (key, like) => {
        if (!like) {
            return true;
        }
        const pattern = like.split(`%`).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, `\\$&`)).join(`.*`);
        return new RegExp(`^${pattern}$`).test(key);
    };

    const handleKeyValue = (method, key, url, body, send) => {
        const short = (entry) => ({id: entry.id, key: entry.key, value: entry.value});
        const full = (entry) => ({...short(entry), created: entry.created, updated: entry.updated, owner: null, public: null});
        const parseBody = () => {
            try {
                return JSON.parse(body);
            } catch (e) {
                return JSON.parse(base64urlDecode(body));
            }
        };
        if (method === `GET` && !key) {
            const data = [...keyValues.values()].filter(entry =>
                matchesLike(entry.key, url.searchParams.get(`like`)) && matchesFilter(JSON.parse(entry.value), url.searchParams.get(`filter`))).map(short);
            return send(200, {data, success: true});
        }
        if (method === `GET`) {
            return send(200, keyValues.has(key) ? {data: short(keyValues.get(key)), success: true} : {data: [], success: true});
        }
        if (method === `POST`) {
            if (keyValues.has(key)) {
                return send(200, {success: false, message: `Key (key)=(${key}) already exists.`, code: 401});
            }
            const entry = {id: nextId++, key, value: toJsonbText(parseBody()), created: timestamp(), updated: timestamp()};
            keyValues.set(key, entry);
            return send(200, {data: full(entry), success: true});
        }
        if (method === `PUT`) {
            if (!keyValues.has(key)) {
                return send(200, {data: null, success: true});
            }
            const entry = keyValues.get(key);
            entry.value = toJsonbText(parseBody());
            entry.updated = timestamp();
            return send(200, {data: full(entry), success: true});
        }
        if (method === `DELETE`) {
            keyValues.delete(key);
            return send(200, {success: true, data: key});
        }
        return send(405, {success: false, message: `Method not allowed`});
    };

    const handleSql = (body, send, sendRaw, isV4 = false) => {
        let parameters;
        try {
            parameters = JSON.parse(body);
        } catch (e) {
            return send(400, {success: false, message: `Could not parse the request`, code: 400});
        }
        let q = parameters.q || ``;
        if (parameters.base64 === true || parameters.base64 === `true`) {
            q = base64urlDecode(q);
        }
        // Only what Vidi asks for a vector layer is answered: plain columns of one layer. Conditions are not
        // applied, and a statement with functions is refused instead of answered wrongly.
        const match = q.match(/^\s*select\s+([^()]+?)\s+from\s+"?([a-z0-9_]+)"?\."?([a-z0-9_]+)"?/i);
        const layer = match ? LAYERS.find(l => l.schema === match[2] && l.table === match[3]) : null;
        if (!layer) {
            return send(400, {success: false, message: `The fake GC2 can't run this statement: ${q.slice(0, 200)}`, code: 400});
        }
        const typeOf = (name) => name === `gid` ? `int4` : (name === `the_geom` ? `geometry` : `varchar`);
        const names = [`gid`, `navn`, `the_geom`];
        const features = layer.features.map(feature => ({
            type: `Feature`,
            geometry: feature.geometry,
            properties: {gid: feature.gid, navn: feature.navn}
        }));
        // The v4 API takes "output_format" where the v2 API takes "format"
        const format = parameters.output_format || parameters.format || `geojson`;
        // One feature on each line, as GC2 streams them
        if (format === `ndjson`) {
            return sendRaw(200, `text/plain; charset=utf-8`, features.map(feature => JSON.stringify(feature)).join(`\n`) + `\n`);
        }
        const collection = {
            forStore: names.map(name => ({name, type: typeOf(name)})),
            type: `FeatureCollection`,
            features
        };
        // The v2 API has more around the features than the v4 API
        return send(200, isV4 ? collection : {
            success: true,
            forGrid: names.map(name => ({header: name, dataIndex: name, type: typeOf(name), typeObj: null})),
            ...collection,
            _auth_check: {auth_level: `Write`, success: true, is_auth: false, session: null}
        });
    };

    const handle = (req, res, body) => {
        const url = new URL(req.url, `http://${req.headers.host}`);
        const path = decodeURIComponent(url.pathname).replace(/\/+$/, ``);
        const parts = path.split(`/`).filter(e => e !== ``);
        const wantsText = (req.headers.accept || ``).indexOf(`text/plain`) !== -1;
        const headers = {
            'Access-Control-Allow-Origin': `*`,
            'Access-Control-Allow-Headers': `Origin, Content-Type, Authorization, Accept`,
            'Access-Control-Allow-Methods': `GET, POST, PUT, PATCH, DELETE, OPTIONS`,
            'Cache-Control': `no-store`
        };
        const send = (status, data) => {
            res.writeHead(status, {...headers, 'Content-Type': `application/json; charset=utf-8`});
            res.end(JSON.stringify(data));
        };
        const sendRaw = (status, type, data) => {
            res.writeHead(status, {...headers, 'Content-Type': type});
            res.end(data);
        };

        if (req.method === `OPTIONS`) {
            return sendRaw(204, `text/plain`, ``);
        }

        // Map images of layers: WMS and tiles. The image has something in it, so the layer counts as visible.
        // The same routes are in the v4 API as /api/v4/ows and /api/v4/mapcache
        const isV4Image = parts[0] === `api` && parts[1] === `v4` && (parts[2] === `ows` || parts[2] === `mapcache`);
        if (parts[0] === `wms` || parts[0] === `ows` || parts[0] === `mapcache` || isV4Image) {
            const get = (name) => url.searchParams.get(name) || url.searchParams.get(name.toUpperCase());
            if ((get(`format`) || ``).indexOf(`json`) !== -1) {
                return send(200, {});
            }
            return sendRaw(200, `image/png`, getImage(get(`width`), get(`height`)));
        }

        if (parts[0] !== `api`) {
            return sendRaw(200, `text/plain`, `Fake GC2 for the tests of Vidi`);
        }
        const [, version, resource, ...rest] = parts;

        if (version === `v1` && resource === `meta`) {
            return send(200, {data: getMetaFor(rest.slice(1).join(`/`)), auth: false, success: true, message: `geometry_columns_view fetched`, cache: {hit: false}});
        }
        if (version === `v1` && resource === `setting`) {
            return send(200, {success: true, data: SETTINGS});
        }
        if (version === `v1` && resource === `baselayerjs`) {
            return sendRaw(200, `application/javascript; charset=utf-8`, getBaseLayerScript(`http://${req.headers.host}`));
        }
        if (version === `v1` && resource === `legend`) {
            const icon = getImage(17, 17).toString(`base64`);
            const asked = (url.searchParams.get(`l`) || ``).split(`;`).filter(e => e !== ``);
            return send(200, asked.filter(id => LAYERS.some(layer => getLayerKey(layer) === id.replace(/^[a-z]+:/, ``)))
                .map(id => ({id, classes: [{name: id.split(`.`)[1], expression: null, img: icon}]})));
        }
        // The v4 API, which the browser calls directly. The fake has no tokens to hand out, so the routes
        // that need one answer as GC2 does without one.
        if (version === `v4` && resource === `options`) {
            return send(200, OPTIONS);
        }
        if (version === `v4` && resource === `meta` && rest[0] === `database`) {
            return send(200, getRelationsFor(rest.slice(2).join(`/`)));
        }
        if (version === `v4` && resource === `map` && rest[0] === `database` && rest[2] === `schema`) {
            return send(200, MAP_VIEWS[rest[3]] || {center: null, zoom: null, extent: null, extent_restrict: null, zoom_restrict: null});
        }
        if (version === `v4` && resource === `sql` && rest[0] === `database` && req.method === `POST`) {
            return handleSql(body, send, sendRaw, true);
        }
        if (version === `v4` && resource === `legends` && rest[0] === `database`) {
            const icon = getImage(17, 17).toString(`base64`);
            const asked = rest.slice(2).join(`/`).split(`,`).filter(e => e !== ``);
            return send(200, LAYERS.filter(layer => asked.indexOf(getLayerKey(layer)) !== -1 || asked.indexOf(layer.schema) !== -1)
                .map(layer => ({id: getLayerKey(layer), title: layer.title, classes: [{name: layer.table, expression: null, img: icon}]})));
        }
        // With the token of a signed in user: meta data and SQL as without one, as the user of the fake may
        // see the same layers as everybody
        if (version === `v4` && resource === `meta` && rest[0] !== `database` && req.method === `GET` &&
            userTokens.has((req.headers.authorization || ``).replace(/^Bearer /, ``))) {
            return send(200, getRelationsFor(decodeURIComponent(rest.join(`/`))));
        }
        if (version === `v4` && resource === `sql` && !rest[0] && req.method === `POST` &&
            userTokens.has((req.headers.authorization || ``).replace(/^Bearer /, ``))) {
            return handleSql(body, send, sendRaw, true);
        }
        // A user signs in with name and password and gets a token, which looks like the one of GC2 but is
        // not signed
        if (version === `v4` && resource === `oauth` && !rest[0] && req.method === `POST`) {
            let credentials = {};
            try {
                credentials = JSON.parse(body);
            } catch (e) {
                credentials = Object.fromEntries(new URLSearchParams(body));
            }
            const part = (data) => base64urlEncode(JSON.stringify(data));
            const issue = (type, lifetime) => {
                const token = [part({alg: `none`, typ: `JWT`}), part({
                    uid: USER.name, database: DATABASE, superUser: true, email: USER.email, properties: null,
                    response_type: type, exp: Math.floor(Date.now() / 1000) + lifetime, jti: nextId++
                }), `fake`].join(`.`);
                (type === `refresh` ? refreshTokens : userTokens).add(token);
                return token;
            };
            // An access token is renewed with a refresh token the fake has given out
            if (credentials.grant_type === `refresh_token` && refreshTokens.has(credentials.refresh_token)) {
                return send(200, {access_token: issue(`token`, 3600), token_type: `bearer`, expires_in: 3600, scope: ``});
            }
            // A token of an external OpenID provider is traded for tokens. The fake has one provider token.
            if (credentials.grant_type === `urn:ietf:params:oauth:grant-type:token-exchange`) {
                if (credentials.subject_token !== PROVIDER_TOKEN || !credentials.client_id || !credentials.subject_token_type) {
                    return send(400, {error: `invalid_grant`, error_description: `The token could not be validated`});
                }
                return send(201, {
                    access_token: issue(`token`, 3600), refresh_token: issue(`refresh`, 86400), token_type: `bearer`, expires_in: 3600, scope: ``,
                    issued_token_type: `urn:ietf:params:oauth:token-type:access_token`
                });
            }
            if (credentials.grant_type !== `password` || credentials.username !== USER.name || credentials.password !== USER.password) {
                return send(401, {success: false, message: `Could not authenticate the user. Check username and password`, code: 401});
            }
            return send(200, {access_token: issue(`token`, 3600), refresh_token: issue(`refresh`, 86400), token_type: `bearer`, expires_in: 3600, scope: ``});
        }
        // A user can read itself, which Vidi uses to check a token
        if (version === `v4` && resource === `users` && req.method === `GET`) {
            const token = (req.headers.authorization || ``).replace(/^Bearer /, ``);
            if (!userTokens.has(token)) {
                return send(401, {success: false, message: `Invalid token`, code: 401, errorCode: `INVALID_TOKEN`});
            }
            return rest[0] === USER.name ? send(200, {name: USER.name, email: USER.email, user_group: null, properties: null, default_user: false}) :
                send(403, {success: false, message: `Forbidden`, code: 403});
        }
        // A guest token is for the default user of the database, which the fake calls "guest"
        if (version === `v4` && resource === `oauth` && rest[0] === `guest` && req.method === `POST`) {
            return send(200, {access_token: GUEST_TOKEN, refresh_token: GUEST_TOKEN, token_type: `bearer`, expires_in: 3600, scope: ``});
        }
        if (version === `v4` && resource === `keyvalue`) {
            const v4Entry = (entry) => ({id: entry.id, key: entry.key, value: JSON.parse(entry.value), owner: entry.owner || null, public: entry.owner ? entry.public === true : false});
            const notFound = () => send(404, {success: false, message: `Key not found`, code: 404, errorCode: `KEY_NOT_FOUND`});
            // A public key is read without a token. The keys made through the v2 API have no owner, which
            // GC2 takes as public.
            if (rest[0] === `database`) {
                const entry = keyValues.get(decodeURIComponent(rest[2] || ``));
                return req.method === `GET` && entry && (!entry.owner || entry.public) ? send(200, v4Entry(entry)) : notFound();
            }
            // The other routes take a token: the one of a guest, or the one of a user who has signed in
            const bearer = (req.headers.authorization || ``).replace(/^Bearer /, ``);
            const tokenUser = bearer === GUEST_TOKEN ? GUEST_USER : (userTokens.has(bearer) ? USER.name : false);
            if (!tokenUser) {
                return send(401, {success: false, message: `No token in header`, code: 401, errorCode: `MISSING_TOKEN`});
            }
            const key = decodeURIComponent(rest[0] || ``);
            const entry = keyValues.get(key);
            const isOwn = entry && entry.owner === tokenUser;
            if (req.method === `GET` && !key) {
                const prefix = url.searchParams.get(`prefix`) || ``;
                return send(200, [...keyValues.values()].filter(e => e.key.indexOf(prefix) === 0 && (!e.owner || e.public || e.owner === tokenUser)).map(v4Entry));
            }
            if (req.method === `GET`) {
                return entry && (!entry.owner || entry.public || isOwn) ? send(200, v4Entry(entry)) : notFound();
            }
            if (req.method === `POST`) {
                if (entry) {
                    return send(409, {success: false, message: `Key exists`, code: 409, errorCode: `KEY_EXISTS`});
                }
                const data = JSON.parse(body);
                keyValues.set(key, {id: nextId++, key, value: toJsonbText(data.value), created: timestamp(), updated: timestamp(), owner: tokenUser, public: data.public === true});
                return sendRaw(201, `text/plain`, ``);
            }
            if (req.method === `PATCH` || req.method === `DELETE`) {
                // The keys of others are answered as if they are not there
                if (!isOwn) {
                    return notFound();
                }
                if (req.method === `DELETE`) {
                    keyValues.delete(key);
                    return sendRaw(204, `text/plain`, ``);
                }
                const data = JSON.parse(body);
                if (`value` in data) entry.value = toJsonbText(data.value);
                if (`public` in data) entry.public = data.public === true;
                entry.updated = timestamp();
                return sendRaw(303, `text/plain`, ``);
            }
        }
        // The published configurations are read without a token
        if (version === `v4` && resource === `configurations` && rest[0] === `database` && req.method === `GET`) {
            const key = decodeURIComponent(rest[2] || ``);
            if (!key) {
                return send(200, CONFIGURATIONS.filter(c => c.published));
            }
            const configuration = CONFIGURATIONS.find(c => c.published && (c.key === key || `${c.key}.json` === key));
            if (!configuration) {
                return send(404, {success: false, message: `Configuration not found`, code: 404, errorCode: `CONFIGURATION_NOT_FOUND`});
            }
            return key.endsWith(`.json`) ? sendRaw(200, `application/json`, configuration.body) : send(200, configuration);
        }
        if (version === `v4`) {
            return send(401, {success: false, message: `No token in header`, code: 401, errorCode: `MISSING_TOKEN`});
        }
        if (version === `v2` && resource === `configuration`) {
            return send(200, {data: [], success: true});
        }
        if (version === `v2` && resource === `keyvalue`) {
            return handleKeyValue(req.method, rest[1], url, body, (status, data) => {
                // Vidi asks for the answers of state snapshots as base64url text
                return wantsText ? sendRaw(status, `text/plain`, base64urlEncode(JSON.stringify(data))) : send(status, data);
            });
        }
        if (version === `v2` && (resource === `sql` || resource === `sqlwrapper`)) {
            return handleSql(body, send, sendRaw);
        }
        if (version === `v2` && resource === `elasticsearch`) {
            return send(200, {took: 1, timed_out: false, hits: {total: {value: 0, relation: `eq`}, max_score: null, hits: []}});
        }

        console.warn(`Fake GC2: no answer for ${req.method} ${req.url}`);
        return send(404, {success: false, message: `The fake GC2 has no answer for ${req.method} ${path}`, code: 404});
    };

    return http.createServer((req, res) => {
        const chunks = [];
        req.on(`data`, chunk => chunks.push(chunk));
        req.on(`end`, () => {
            try {
                handle(req, res, Buffer.concat(chunks).toString());
            } catch (e) {
                console.error(`Fake GC2: ${req.method} ${req.url} failed`, e);
                res.writeHead(500, {'Content-Type': `application/json`});
                res.end(JSON.stringify({success: false, message: e.message, code: 500}));
            }
        });
    });
};

/**
 * Starts a fake GC2
 *
 * @param {Number} port
 *
 * @returns {Promise<http.Server>}
 */
const start = (port) => new Promise((resolve, reject) => {
    const server = create();
    server.once(`error`, reject);
    server.listen(port, `127.0.0.1`, () => resolve(server));
});

module.exports = {start, toJsonbText};

if (require.main === module) {
    const port = parseInt(process.argv[2]) || 3098;
    start(port).then(() => console.log(`Fake GC2 is listening on http://127.0.0.1:${port}`)).catch(error => {
        console.error(error.message);
        process.exit(1);
    });
}
