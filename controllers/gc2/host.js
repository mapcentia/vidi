/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

const express = require('express');
const router = express.Router();
const config = require('../../config/config.js');

// How long the address GC2 tells about itself is kept, and how long GC2 is waited for
const PUBLIC_HOST_TTL = 5 * 60 * 1000;
const PUBLIC_HOST_TIMEOUT = 5000;

let publicHost = null;
let publicHostTime = 0;
let publicHostPromise = null;

const trim = (host) => (host || "").replace(/\/+$/, "");

/**
 * The address browsers reach GC2 at, as GC2 tells in its options ("host" of /api/v4/options). The server
 * often uses an address only it can reach (gc2.host), which is no use to a browser. The answer is kept
 * for a while. Null when GC2 can't be reached or tells no address: an older GC2 doesn't.
 *
 * @returns {Promise<String|null>}
 */
const getPublicHostOfGc2 = () => {
    if (publicHost && Date.now() - publicHostTime < PUBLIC_HOST_TTL) {
        return Promise.resolve(publicHost);
    }
    if (!publicHostPromise) {
        publicHostPromise = fetch(`${trim(config.gc2.host)}/api/v4/options`, {signal: AbortSignal.timeout(PUBLIC_HOST_TIMEOUT)})
            .then(res => res.ok ? res.json() : Promise.reject(new Error(`GC2 answered ${res.status}`)))
            .then(options => {
                if (typeof options?.host === "string" && /^https?:\/\//.test(options.host)) {
                    publicHost = trim(options.host);
                    publicHostTime = Date.now();
                    return publicHost;
                }
                return null;
            })
            .catch(error => {
                console.warn(`Could not get the address of GC2 from its options: ${error.message}`);
                // The last address GC2 told is better than the one of the server
                return publicHost;
            })
            .finally(() => {
                publicHostPromise = null;
            });
    }
    return publicHostPromise;
};

/**
 * Tells the browser where GC2 is, so it can call the v4 API of GC2 directly. It's a script and not JSON,
 * because the address has to be known before the application starts.
 *
 * The address is, in this order: gc2.publicHost, if it's set; the address GC2 tells about itself; and
 * gc2.host, the address the server uses, which only works when browsers can reach it too.
 */
router.get('/api/gc2/host', async function (req, response) {
    const host = trim(config.gc2.publicHost || await getPublicHostOfGc2() || config.gc2.host);
    const addedSchemata = typeof config.addedSchemata !== "undefined" ? config.addedSchemata : "";
    response.header('content-type', 'application/javascript; charset=utf-8');
    response.header('Cache-Control', 'no-cache');
    response.send(`window.gc2host=${JSON.stringify(host)};window.gc2AddedSchemata=${JSON.stringify(addedSchemata)};`);
});
module.exports = router;
