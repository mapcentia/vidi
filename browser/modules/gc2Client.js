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

const {createCentiaClient, createCentiaAdminClient, ServerOptions, CodeFlow} = require('@mapcentia/gc2-sdk');
const urlparser = require('./urlparser');

// Where the SDK keeps the tokens and the options of the sign in
const TOKENS_KEY = `gc2_tokens`;
const OPTIONS_KEY = `gc2_options`;
// Seconds before a token expires that it's treated as expired, so it doesn't run out on its way to GC2
const EXPIRY_SKEW = 30;

let anonymousClient = null;
let authenticatedClient = null;
let optionsPromise = null;
let refreshPromise = null;
let expiredListeners = [];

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
const isExpired = (token) => {
    try {
        const payload = JSON.parse(atob(token.split(`.`)[1].replace(/-/g, `+`).replace(/_/g, `/`)));
        return typeof payload.exp !== `number` || payload.exp - EXPIRY_SKEW < Date.now() / 1000;
    } catch (e) {
        return true;
    }
};

const clearTokens = () => {
    try {
        localStorage.removeItem(TOKENS_KEY);
    } catch (e) {
    }
};

/**
 * Tells the listeners that the token can't be renewed, so the user is no longer signed in at GC2
 */
const signalExpired = () => {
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
            return data.access_token;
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

    clearTokens,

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
                const openId = options.open_id;
                const here = options.client_keys?.here;
                window.gc2Options = {
                    host: getHost(),
                    subDomainsForTiles: options.sub_domains_for_tiles,
                    hereApp: here ? {App_Id: here.app_id, App_Code: here.app_code} : undefined,
                    openIdConfig: openId ? {
                        clientId: openId.client_id,
                        host: openId.host,
                        authUri: openId.auth_uri,
                        tokenUri: openId.token_uri,
                        logoutUri: openId.logout_uri,
                        metadataUri: openId.metadata_uri,
                        scope: openId.scope,
                        redirectUris: openId.redirect_uris
                    } : undefined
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
