/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

/**
 * The connection from the browser to the v4 API of GC2, through @mapcentia/gc2-sdk.
 *
 * Vidi is being moved from the v1/v2 API of GC2, which it reaches through proxies on the Vidi server, to
 * the token based v4 API, which the browser calls directly (see MIGRATION_V4.md). What is moved so far goes
 * through this module: the options of GC2, meta data, the map view of a schema and the token of the user.
 *
 * The token is the one the sign in page (public/openid.html) gets with the code flow of the SDK. The SDK
 * keeps it in localStorage, which the sign in page shares with the application. Without a token the public
 * routes of the API are used, so anonymous use needs no token at all.
 */

const {createCentiaClient, createCentiaAdminClient, ServerOptions, Legends, Features, Keyvalue, Sql, SqlNoToken, CodeFlow} = require('@mapcentia/gc2-sdk');
const urlparser = require('./urlparser');

// Where the SDK keeps the tokens and the options of the sign in
const TOKENS_KEY = `gc2_tokens`;
const OPTIONS_KEY = `gc2_options`;
// Seconds before a token expires that it's treated as expired. It's renewed by the check of the sign in
// (extensions/session), which runs at intervals, so the time must be longer than the interval: the proxy of
// map images has the token in a cookie and can't renew it.
const EXPIRY_SKEW = 120;
// The client of GC2 that Vidi signs in as, here and on the sign in page (public/openid.html)
const CLIENT_ID = `gc2-cli`;
const TOKEN_EXCHANGE_GRANT = `urn:ietf:params:oauth:grant-type:token-exchange`;
const TOKEN_TYPES = {
    id_token: `urn:ietf:params:oauth:token-type:id_token`,
    access_token: `urn:ietf:params:oauth:token-type:access_token`
};

let anonymousClient = null;
let authenticatedClient = null;
let optionsPromise = null;
let refreshPromise = null;
let expiredListeners = [];
let expired = false;

const getHost = () => (window.gc2host || ``).replace(/\/+$/, ``);

const readJson = (key) => {
    try {
        return JSON.parse(localStorage.getItem(key) || `{}`) || {};
    } catch (e) {
        return {};
    }
};

const getTokens = () => readJson(TOKENS_KEY);

/**
 * Tells if a JWT is expired. A token that can't be read counts as expired.
 */
const isExpired = (token, skew = EXPIRY_SKEW) => {
    try {
        const payload = JSON.parse(atob(token.split(`.`)[1].replace(/-/g, `+`).replace(/_/g, `/`)));
        return typeof payload.exp !== `number` || payload.exp - skew < Date.now() / 1000;
    } catch (e) {
        return true;
    }
};

/**
 * Hands the access token to the Vidi server, which keeps it in a cookie for its proxy of map images (see
 * controllers/gc2/token.js), or removes the cookie when there is no token
 *
 * @returns {Promise}
 */
const syncTokenCookie = (token) => {
    return fetch(`/api/gc2/token`, token ? {
        method: `POST`,
        headers: {'Content-Type': `application/json; charset=utf-8`},
        body: JSON.stringify({token})
    } : {method: `DELETE`}).catch(error => {
        console.warn(`Could not hand the token to Vidi`, error);
    });
};

const clearTokens = () => {
    const hadTokens = !!localStorage.getItem(TOKENS_KEY);
    try {
        localStorage.removeItem(TOKENS_KEY);
    } catch (e) {
    }
    if (hadTokens) {
        syncTokenCookie(null);
    }
};

/**
 * Tells the listeners that the token can't be renewed, so the user is no longer signed in at GC2
 */
const signalExpired = () => {
    expired = true;
    clearTokens();
    expiredListeners.forEach(listener => {
        try {
            listener();
        } catch (e) {
            console.error(e);
        }
    });
};

/**
 * Gets a new access token with the refresh token. Requests made at the same time share one renewal.
 */
const refresh = (refreshToken) => {
    if (!refreshPromise) {
        const options = readJson(OPTIONS_KEY);
        const flow = new CodeFlow({
            host: options.host || getHost(),
            clientId: options.clientId,
            redirectUri: options.redirectUri || (window.location.origin + `/openid.html`)
        });
        refreshPromise = flow.service.getRefreshToken(refreshToken).then(data => {
            const tokens = {...getTokens(), accessToken: data.access_token, refreshToken};
            if (data.id_token) {
                tokens.idToken = data.id_token;
            }
            localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
            // The proxy of map images must have the new token before it's used
            return syncTokenCookie(data.access_token).then(() => data.access_token);
        }).finally(() => {
            refreshPromise = null;
        });
    }
    return refreshPromise;
};

/**
 * The clients of the SDK for the API of GC2: one that sends the token of the user, and one that sends none
 */
const getClient = (authenticated) => {
    if (authenticated) {
        if (!authenticatedClient) {
            authenticatedClient = createCentiaAdminClient({baseUrl: getHost(), auth: {getAccessToken: () => _self.getAccessToken()}});
        }
        return authenticatedClient;
    }
    if (!anonymousClient) {
        anonymousClient = createCentiaAdminClient({baseUrl: getHost()});
    }
    return anonymousClient;
};

/**
 * "schema.table" as [schema, table]. The name of a table can have dots in it, the name of a schema can't.
 */
const splitLayerKey = (layerKey) => [layerKey.split(`.`)[0], layerKey.split(`.`).slice(1).join(`.`)];

/**
 * A comma separated list of schemata, layers and tags as a list
 */
const splitQuery = (query) => query.split(`,`).map(part => part.trim()).filter(part => part !== ``);

const _self = {
    getHost,

    /**
     * Tells if there is a token of a signed in user. It may be expired; getAccessToken() renews it.
     *
     * @returns {Boolean}
     */
    hasTokens: () => {
        const tokens = getTokens();
        return !!(tokens.accessToken || tokens.refreshToken);
    },

    /**
     * Tells if the user can still be signed in at GC2 with the tokens there are: the access token is valid
     * or it can be renewed.
     *
     * @returns {Boolean}
     */
    hasUsableTokens: () => {
        const tokens = getTokens();
        return !!(tokens.accessToken && !isExpired(tokens.accessToken)) || !!(tokens.refreshToken && !isExpired(tokens.refreshToken));
    },

    /**
     * The name of the signed in user, as the token has it and GC2 knows the user by, or false when
     * nobody is signed in. It's known as soon as there is a token, before the session is checked.
     *
     * @returns {String|Boolean}
     */
    getUserName: () => {
        const tokens = getTokens();
        try {
            const token = tokens.accessToken || tokens.refreshToken;
            const payload = JSON.parse(atob(token.split(`.`)[1].replace(/-/g, `+`).replace(/_/g, `/`)));
            return typeof payload.uid === `string` && payload.uid !== `` ? payload.uid : false;
        } catch (e) {
            return false;
        }
    },

    /**
     * The signed in user as the token tells: {userName, email, database, superUser, properties}, or false
     * when nobody is signed in. Vidi has no other knowledge of the user than the token.
     *
     * @returns {Object|Boolean}
     */
    getUser: () => {
        const tokens = getTokens();
        try {
            const token = tokens.accessToken || tokens.refreshToken;
            const payload = JSON.parse(atob(token.split(`.`)[1].replace(/-/g, `+`).replace(/_/g, `/`)));
            if (typeof payload.uid !== `string` || payload.uid === ``) {
                return false;
            }
            // The refresh token has no e-mail in it, so the access token is asked first, also when expired
            return {
                userName: payload.uid,
                email: payload.email || null,
                database: payload.database || null,
                superUser: payload.superUser === true,
                properties: payload.properties || null
            };
        } catch (e) {
            return false;
        }
    },

    /**
     * Returns a valid access token of the signed in user, renewed if needed, or undefined when there is no
     * user or the token can't be renewed any more.
     *
     * @returns {Promise<String|undefined>}
     */
    getAccessToken: () => {
        const tokens = getTokens();
        if (!tokens.accessToken && !tokens.refreshToken) {
            return Promise.resolve(undefined);
        }
        if (tokens.accessToken && !isExpired(tokens.accessToken)) {
            return Promise.resolve(tokens.accessToken);
        }
        if (!tokens.refreshToken || isExpired(tokens.refreshToken)) {
            signalExpired();
            return Promise.resolve(undefined);
        }
        return refresh(tokens.refreshToken).catch(error => {
            console.warn(`The token could not be renewed`, error);
            signalExpired();
            return undefined;
        });
    },

    /**
     * The headers for a request to the v4 API of GC2 that is made by something else than this module, like
     * the tiles MapLibre fetches: the token of the signed in user, if there is one that has not expired.
     * It can't wait for a token to be renewed, which the check of the session does in good time. Requests
     * for anything else than the v4 API of GC2 get no headers, so the token is not sent to other services.
     *
     * @param {String} url
     *
     * @returns {Object}
     */
    getHeadersFor: (url) => {
        const host = getHost();
        if (!host || typeof url !== `string` || url.indexOf(`${host}/api/v4/`) !== 0) {
            return {};
        }
        const token = getTokens().accessToken;
        return token && !isExpired(token, 0) ? {Authorization: `Bearer ${token}`} : {};
    },

    clearTokens,

    /**
     * Trades a token of the external OpenID provider GC2 has set up (like Keycloak) for tokens of GC2, and
     * keeps them as the sign in page does. It's for a Vidi that is opened by a page where the user is
     * signed in at the provider already. The v4 API takes no tokens of a provider, so the token is only
     * used here. GC2 only takes a token that is issued to a client it trusts.
     *
     * The promise is rejected with an error that has "status" and "code" when GC2 refuses: a GC2 without
     * the grant or without a provider answers 400 or 401.
     *
     * @param {String}  subjectToken        The ID token or access token (JWT) of the provider
     * @param {Object}  [options]
     * @param {String}  [options.tokenType] "id_token" (default) or "access_token"
     * @param {String}  [options.database]  The database to sign in to. Default is the one Vidi shows
     * @param {Boolean} [options.superuser] Sign in as the owner of the database, if the claims allow it
     *
     * @returns {Promise<Object>} The user, as getUser() gives it
     */
    exchangeToken: (subjectToken, options = {}) => {
        const fail = (message, status, code) => Object.assign(new Error(message), {status, code});
        if (typeof subjectToken !== `string` || subjectToken === ``) {
            return Promise.reject(fail(`No token to trade`, 400, `invalid_request`));
        }
        const body = {
            grant_type: TOKEN_EXCHANGE_GRANT,
            subject_token: subjectToken,
            subject_token_type: TOKEN_TYPES[options.tokenType] || TOKEN_TYPES.id_token,
            client_id: CLIENT_ID,
            superuser: options.superuser === true
        };
        const database = options.database || urlparser.db;
        if (database) {
            body.database = database;
        }
        return fetch(`${getHost()}/api/v4/oauth`, {
            method: `POST`,
            headers: {'Content-Type': `application/json`},
            body: JSON.stringify(body)
        }).then(response => response.json().catch(() => ({})).then(data => {
            if (!response.ok || typeof data.access_token !== `string`) {
                throw fail(data.error_description || data.message || `GC2 did not take the token`, response.status, data.error || data.errorCode || null);
            }
            const tokens = {accessToken: data.access_token, refreshToken: data.refresh_token};
            localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
            // What a renewal of the token needs to know, which the sign in page otherwise leaves
            localStorage.setItem(OPTIONS_KEY, JSON.stringify({
                ...readJson(OPTIONS_KEY),
                host: getHost(),
                clientId: CLIENT_ID,
                redirectUri: window.location.origin + `/openid.html`
            }));
            expired = false;
            return syncTokenCookie(data.access_token).then(() => _self.getUser());
        }));
    },

    /**
     * Tells if the token has turned out to be expired since the page was opened. It can happen before
     * anybody listens with onExpired(): meta data is fetched first.
     *
     * @returns {Boolean}
     */
    hasExpired: () => expired,

    /**
     * Registers a function that is called when the user turns out to be signed out at GC2, because the
     * token has expired and can't be renewed
     */
    onExpired: (listener) => {
        expiredListeners.push(listener);
    },

    /**
     * Fetches the options of GC2 a client needs (base layers, attribution, keys for map services) and puts
     * them where the application reads them: the global variables the script of the v1 API set. It's done
     * once, and before the map is set up. Vidi starts without them if GC2 can't be reached.
     *
     * @returns {Promise<Object|null>}
     */
    loadOptions: () => {
        if (!optionsPromise) {
            optionsPromise = new ServerOptions(createCentiaClient({baseUrl: getHost()})).getOptions().then(options => {
                const here = options.client_keys?.here;
                window.gc2Options = {
                    host: getHost(),
                    subDomainsForTiles: options.sub_domains_for_tiles,
                    hereApp: here ? {App_Id: here.app_id, App_Code: here.app_code} : undefined
                };
                if (Array.isArray(options.base_layers) && options.base_layers.length > 0) {
                    window.setBaseLayers = options.base_layers;
                }
                if (typeof options.map_attribution === `string`) {
                    window.mapAttribution = options.map_attribution;
                }
                window.bingApiKey = options.client_keys?.bing || undefined;
                window.googleApiKey = options.client_keys?.google || undefined;
                window.digitalGlobeKey = options.client_keys?.digital_globe || undefined;
                return options;
            }).catch(error => {
                console.warn(`Could not get the options of GC2`, error);
                if (typeof window.gc2Options !== `object`) {
                    window.gc2Options = {host: getHost()};
                }
                return null;
            });
        }
        return optionsPromise;
    },

    /**
     * Fetches meta data of schemata, layers and tags. A signed in user gets the layers the user may see,
     * everybody else the public ones.
     *
     * @param {String} query Comma separated schemata, layers (schema.table) and tags (tag:name)
     *
     * @returns {Promise<Object>} The answer of the v4 API: {relations: {"schema.table": {...}}}
     */
    getMeta: (query) => {
        const publicMeta = () => getClient(false).provisioning.metadata.getMetaDataPublic(urlparser.db, splitQuery(query));
        return _self.getAccessToken().then(token => {
            if (!token) {
                return publicMeta();
            }
            return getClient(true).provisioning.metadata.getMetaData(splitQuery(query)).catch(error => {
                // The token was valid a moment ago, so GC2 doesn't accept it. The user gets the public layers.
                if (error && (error.status === 401 || error.status === 403)) {
                    console.warn(`GC2 doesn't accept the token`, error);
                    signalExpired();
                    return publicMeta();
                }
                throw error;
            });
        });
    },

    /**
     * Sends a SQL statement and returns the answer as fetch gives it, so the caller can read it as JSON, as
     * a file or as a stream. Normally the statement goes to the v4 API of GC2 through the SDK: with the token
     * of the signed in user, or else to the public route, where it's anonymous and can read the layers that are open for reading.
     *
     * Statements with "custom_data" (feature info on raster values) and "store" (results kept on the
     * server) still go through the proxy of Vidi, as the v4 API has no counterpart to them.
     *
     * @param {Object} params  As the proxy takes them: q, base64, srs, format, geoformat, lifetime,
     *                         client_encoding, key, custom_data, store
     * @param {Object} options noCache: true if the service worker must not keep the answer for offline
     *                         use, signal: to abort the request, timeoutMs: time to wait for the answer
     *
     * @returns {Promise<Response>} Rejects with an error that has the message of GC2 and the HTTP status
     */
    fetchSql: (params, options = {}) => {
        const hasValue = (value) => value !== null && typeof value !== `undefined` && value !== `` && value !== `null`;
        const noCache = options.noCache === true;
        if (hasValue(params.custom_data) || hasValue(params.store)) {
            return fetch(`/api/sql/${noCache ? `nocache/` : ``}${urlparser.db}`, {
                method: `POST`,
                headers: {'Content-Type': `application/json; charset=utf-8`},
                body: JSON.stringify(params),
                signal: options.signal
            }).then(response => {
                if (response.ok) {
                    return response;
                }
                return response.text().then(text => {
                    let message;
                    try {
                        message = JSON.parse(text).message;
                    } catch (e) {
                    }
                    const error = new Error(message || `${response.status} ${response.statusText}`);
                    error.status = response.status;
                    throw error;
                });
            });
        }
        const body = {q: params.q, base64: params.base64 === true || params.base64 === `true`, output_format: params.format || `geojson`};
        const srs = parseInt(params.srs);
        if (!isNaN(srs)) {
            body.srs = srs;
        }
        // How the geometry is written in files like CSV: "wkt" or "geojson". Without it the geometry is left out.
        if (hasValue(params.geoformat)) {
            body.geo_format = params.geoformat;
        }
        return _self.getAccessToken().then(token => {
const abort = {signal: options.signal, timeoutMs: options.timeoutMs};
            // The service worker tells by the URL that the answer is not for offline use. The SDK has no
            // way to put that in the URL, so this one request is made without its methods.
            if (noCache) {
                return getClient(!!token).http.requestRaw({
                    path: token ? `api/v4/sql` : `api/v4/sql/database/${encodeURIComponent(urlparser.db)}`,
                    method: `POST`,
                    body,
                    anonymous: !token,
                    query: {nocache: `1`},
                    ...abort
                });
            }
            return token ? new Sql(getClient(true).http).execRaw(body, abort) :
                new SqlNoToken(getClient(false).http).postSqlNoTokenRaw(urlparser.db, body, abort);
        });
    },

    /**
     * The answer of a SQL statement as the v2 API gave it: the v4 API has no "success" on a good answer
     */
    adaptSqlResponse: (response) => {
        if (response && typeof response === `object` && typeof response.success === `undefined` &&
            (response.type === `FeatureCollection` || Array.isArray(response.data))) {
            response.success = true;
        }
        return response;
    },

    /**
     * Fetches the legends of layers. Layers the user may not read are left out.
     *
     * @param {Array} layers Layers as "schema.table"
     *
     * @returns {Promise<Array>} [{id, title, classes: [{name, expression, img}]}]
     */
    getLegend: (layers) => {
        return _self.getAccessToken().then(token => {
            const client = token ? createCentiaClient({baseUrl: getHost(), auth: {getAccessToken: () => _self.getAccessToken()}}) : createCentiaClient({baseUrl: getHost()});
            return new Legends(client).getLegend(urlparser.db, layers);
        });
    },

    /**
     * Adds, changes and deletes features of a layer through the Feature API of v4, which the editor uses.
     *
     * A signed in user is sent to the route that takes the token, through the SDK. Without a user the
     * public route is called, where GC2 lets everybody write to layers with the authentication "None"
     * and answers 403 for the others. The public route doesn't look at a token, so the two can't be mixed.
     *
     * The geometries are in EPSG:4326. A rejected promise has the HTTP status and the message of GC2.
     */
    features: {
        /**
         * @param {String} layerKey "schema.table"
         * @param {Object} body     GeoJSON Feature or FeatureCollection without the primary key
         *
         * @returns {Promise}
         */
        add: (layerKey, body) => {
            const [schema, table] = splitLayerKey(layerKey);
            return _self.getAccessToken().then(token => token ?
                new Features(getClient(true).http).postFeature(schema, table, body) :
                new Features(getClient(false).http).postFeaturePublic(urlparser.db, schema, table, body));
        },

        /**
         * @param {String} layerKey "schema.table"
         * @param {Object} body     GeoJSON Feature or FeatureCollection, with the primary key in the properties
         *
         * @returns {Promise}
         */
        update: (layerKey, body) => {
            const [schema, table] = splitLayerKey(layerKey);
            // GC2 answers with a redirect to the feature, which the browser follows
            return _self.getAccessToken().then(token => token ?
                new Features(getClient(true).http).patchFeature(schema, table, body) :
                new Features(getClient(false).http).patchFeaturePublic(urlparser.db, schema, table, body));
        },

        /**
         * @param {String}        layerKey "schema.table"
         * @param {String|Number} key      Value of the primary key
         *
         * @returns {Promise}
         */
        remove: (layerKey, key) => {
            const [schema, table] = splitLayerKey(layerKey);
            return _self.getAccessToken().then(token => token ?
                new Features(getClient(true).http).deleteFeature(schema, table, key) :
                new Features(getClient(false).http).deleteFeaturePublic(urlparser.db, schema, table, key));
        }
    },

    /**
     * The key-value store of v4, where the state snapshots of signed in users are kept. A key is owned by
     * the user who made it, and only that user can change it. Keys that are public can be read by
     * everybody, also without a token, when the key is known.
     */
    keyvalue: {
        /**
         * Reads a public key without a token
         *
         * @param {String} key
         *
         * @returns {Promise<Object>} {key, value, owner, public}
         */
        getPublic: (key) => new Keyvalue(getClient(false).http).getKeyvaluePublic(urlparser.db, key),

        /**
         * The keys with a prefix that the signed in user can read: the user's own and the public ones
         *
         * @param {String} prefix
         *
         * @returns {Promise<Array>}
         */
        list: (prefix) => _self.getAccessToken().then(token => token ?
            new Keyvalue(getClient(true).http).getKeyvalue({prefix}) : []),

        /**
         * @param {String} key
         * @param {*}      value
         *
         * @returns {Promise}
         */
        create: (key, value) => new Keyvalue(getClient(true).http).postKeyvalue(key, {value, public: true}),

        /**
         * @param {String} key
         * @param {*}      value
         *
         * @returns {Promise}
         */
        update: (key, value) => new Keyvalue(getClient(true).http).patchKeyvalue(key, {value}),

        /**
         * @param {String} key
         *
         * @returns {Promise}
         */
        remove: (key) => new Keyvalue(getClient(true).http).deleteKeyvalue(key)
    },

    /**
     * Fetches the map view of a schema: center, zoom and extent in EPSG:4326
     *
     * @param {String} schema
     *
     * @returns {Promise<Object>} {center: [x, y], zoom, extent: [minx, miny, maxx, maxy]}, values can be null
     */
    getMap: (schema) => {
        return getClient(false).provisioning.maps.getMapPublic(urlparser.db, schema);
    }
};

module.exports = _self;
