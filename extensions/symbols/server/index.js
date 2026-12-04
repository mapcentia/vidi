/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

const express = require('express');
const router = express.Router();
const config = require('../../../config/config.js');
const configUrl = config.configUrl;
const host = config.gc2.host;
const shared = require('../../../controllers/gc2/shared');
const request = require('request');
const {createCentiaClient, Features, PasswordFlow} = require('@mapcentia/gc2-sdk');
const TOKEN_COOKIE = require('../../../controllers/gc2/token').TOKEN_COOKIE;

/*
 * Where symbols are stored (see MIGRATION_V4.md):
 *
 * Symbols are often stored by people who are not signed in (a public survey), but not everybody is to read
 * them or to write to the table through the API of GC2. So this route is the only way in: Vidi writes with
 * the token of a service user, which only the server knows, through the Feature API of v4. The table is
 * given the privileges that fit: write for the service user and read for the ones who use the answers.
 *
 * It's set up in config/config.js:
 *
 *   extensionConfig: {
 *       symbols: {
 *           store: {
 *               table: "settings.symbols",     // Where the symbols are stored, when a database has no table of its own
 *               clientId: "gc2-cli",           // OAuth client of GC2. gc2.clientId when not set
 *               clientSecret: "...",           // Only for a client that is not public
 *               databases: {
 *                   mydb: {user: "symbols", password: "...", table: "survey.symbols"}
 *               }
 *           }
 *       }
 *   }
 *
 * The table must be a layer in GC2 with the columns of settings.symbols and "id" as primary key.
 */
const STORE = config?.extensionConfig?.symbols?.store || {};
const DEFAULT_TABLE = 'settings.symbols';
const CLIENT_ID = STORE.clientId || config?.gc2?.clientId || 'gc2-cli';
// The most symbols that are stored or deleted in one request
const MAX_SYMBOLS = 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const TABLE_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_.]*$/;

// The tokens of the service users, by database: {token, expires}
const serviceTokens = new Map();

/**
 * The service user and the table of a database, or null when none is set up
 */
const getStore = (db) => {
    const settings = STORE.databases?.[db];
    if (!settings || !settings.user || !settings.password) {
        return null;
    }
    const table = settings.table || STORE.table || DEFAULT_TABLE;
    if (!TABLE_PATTERN.test(table)) {
        return null;
    }
    return {user: settings.user, password: settings.password, schema: table.split('.')[0], table: table.split('.').slice(1).join('.')};
};

/**
 * The token of the service user of a database. It's kept until a minute before it expires.
 */
const getServiceToken = async (db, store) => {
    const cached = serviceTokens.get(db);
    if (cached && cached.expires > Date.now()) {
        return cached.token;
    }
    const options = {host, clientId: CLIENT_ID, database: db, username: store.user, password: store.password};
    if (STORE.clientSecret) {
        options.clientSecret = STORE.clientSecret;
    }
    const data = await new PasswordFlow(options).service.getPasswordToken();
    serviceTokens.set(db, {token: data.access_token, expires: Date.now() + Math.max((data.expires_in - 60) * 1000, 1000)});
    return data.access_token;
};

/**
 * The name of the signed in user, from the token the browser has handed to Vidi, or false
 */
const getUserName = (req) => {
    try {
        const payload = JSON.parse(Buffer.from(req.cookies[TOKEN_COOKIE].split('.')[1], 'base64').toString());
        return typeof payload.uid === 'string' && payload.uid !== '' && payload.exp > Date.now() / 1000 ? payload.uid : false;
    } catch (e) {
        return false;
    }
};

const toNumber = (value) => {
    const number = typeof value === 'number' ? value : parseFloat(value);
    return isFinite(number) ? number : null;
};

/**
 * The ids of the given ones that are in the table
 */
const getExisting = async (features, store, ids) => {
    if (ids.length === 0) {
        return [];
    }
    try {
        const found = await features.getFeature(store.schema, store.table, ids);
        const list = found.type === 'FeatureCollection' ? found.features : [found];
        return list.map(feature => String(feature.properties.id));
    } catch (e) {
        // None of them are there
        if (e?.status === 404) {
            return [];
        }
        throw e;
    }
};

const toCollection = (list) => ({type: 'FeatureCollection', features: list});


router.get('/api/symbols/:file', function (req, response) {
    let file = req.params.file, url, json;
    request.get(configUrl + "/" + file, function (err, res, body) {

        if (err || res.statusCode !== 200) {
            response.header('content-type', 'application/json');
            response.status(400).send({
                success: false,
                message: "Could not get the requested config JSON file."
            });
            return;
        }
        try {
            json = JSON.parse(body);
        } catch (e) {
            response.status(400).send({
                success: false,
                message: e.message
            });
            return;
        }
        response.send(JSON.parse(body));
    })
});

router.post('/api/symbols/:db', async function (req, response) {
    const db = req.params.db;
    const symbolState = req.body?.symbolState && typeof req.body.symbolState === 'object' ? req.body.symbolState : {};
    const deleted = Array.isArray(req.body?.deleted) ? req.body.deleted.map(String) : [];
    const tag = typeof req.body?.tag === 'string' ? req.body.tag : null;
    const props = req.body?.props && typeof req.body.props === 'object' ? req.body.props : null;
    const fail = (status, message) => {
        response.header('content-type', 'application/json');
        response.status(status).send({success: false, message});
    };

    const store = getStore(db);
    if (!store) {
        console.warn(`Symbols can't be stored for ${db}: no service user is set up in extensionConfig.symbols.store.databases`);
        fail(501, "Symbols can't be stored, as no service user is set up for the database.");
        return;
    }

    let browserId = shared.getCurrentUserIdentifiers(req).browserId;
    let userId = getUserName(req) || shared.getCurrentUserIdentifiers(req).userId;
    // Check for overrides of browser and user ids
    if (req.body.browserId) {
        browserId = req.body.browserId;
    }
    if (req.body.userId) {
        userId = req.body.userId;
    }
    const anonymous = !userId;

    const ids = Object.keys(symbolState);
    if (ids.concat(deleted).some(id => !ID_PATTERN.test(id)) || ids.length + deleted.length > MAX_SYMBOLS) {
        fail(400, "The symbols can't be stored: an id is not valid, or there are too many.");
        return;
    }
    let symbols;
    try {
        symbols = ids.map(id => {
            const p = symbolState[id];
            const lng = toNumber(p?.coord?.lng), lat = toNumber(p?.coord?.lat);
            if (lng === null || lat === null || Math.abs(lng) > 180 || Math.abs(lat) > 90) {
                throw new Error(`Symbol ${id} has no valid position`);
            }
            return {
                type: 'Feature',
                geometry: {type: 'Point', coordinates: [lng, lat]},
                properties: {
                    id,
                    rotation: toNumber(p.rotation),
                    scale: toNumber(p.scale),
                    zoom: toNumber(p.zoomLevel),
                    svg: typeof p.svg === 'string' ? p.svg : null,
                    browserid: browserId ? String(browserId) : null,
                    userid: userId ? String(userId) : null,
                    anonymous,
                    file: typeof p.file === 'string' ? p.file : null,
                    tag,
                    properties: props ? JSON.stringify(props) : null
                }
            };
        });
    } catch (e) {
        fail(400, e.message);
        return;
    }

    try {
        const token = await getServiceToken(db, store);
        const features = new Features(createCentiaClient({baseUrl: host, auth: {getAccessToken: async () => token}}));
        // The Feature API has no "insert or update", so the symbols that are in the table already are
        // updated and the others are inserted
        const write = async (retry) => {
            const existing = await getExisting(features, store, ids.concat(deleted));
            const toUpdate = symbols.filter(symbol => existing.indexOf(symbol.properties.id) !== -1)
                // A symbol is deleted by a mark, and it's the mark that is removed if it's stored again
                .map(symbol => ({...symbol, properties: {...symbol.properties, deleted: false}}))
                .concat(deleted.filter(id => existing.indexOf(id) !== -1 && ids.indexOf(id) === -1)
                    .map(id => ({type: 'Feature', geometry: null, properties: {id, deleted: true}})));
            const toInsert = symbols.filter(symbol => existing.indexOf(symbol.properties.id) === -1);
            if (toUpdate.length > 0) {
                await features.patchFeature(store.schema, store.table, toCollection(toUpdate));
            }
            if (toInsert.length > 0) {
                try {
                    await features.postFeature(store.schema, store.table, toCollection(toInsert));
                } catch (e) {
                    // One of them was inserted by another request in the meantime. It's sorted out once more.
                    if (retry) {
                        await write(false);
                        return;
                    }
                    throw e;
                }
            }
        };
        await write(true);
    } catch (e) {
        // A token that GC2 no longer takes is not kept
        if (e?.status === 401) {
            serviceTokens.delete(db);
        }
        console.error(`Could not store symbols for ${db}:`, e?.message || e);
        fail(500, "The symbols could not be stored.");
        return;
    }
    response.header('content-type', 'application/json');
    response.header('Cache-Control', 'no-cache, no-store, must-revalidate');
    response.header('Expires', '0');
    response.header('X-Powered-By', 'MapCentia Vidi');
    response.send({success: true, stored: ids.length, deleted: deleted.length});
});
module.exports = router;
