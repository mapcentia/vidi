/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

const express = require('express');
const router = express.Router();
const config = require('../../config/config.js');

/**
 * Tells the browser where GC2 is, so it can call the v4 API of GC2 directly. It's a script and not JSON,
 * because the address has to be known before the application starts.
 *
 * gc2.publicHost is the address browsers reach GC2 at. It's only needed when that's another address than
 * the one the server uses (gc2.host), like a host name inside a Docker network.
 */
router.get('/api/gc2/host', function (req, response) {
    const host = (config.gc2.publicHost || config.gc2.host || "").replace(/\/+$/, "");
    const addedSchemata = typeof config.addedSchemata !== "undefined" ? config.addedSchemata : "";
    response.header('content-type', 'application/javascript; charset=utf-8');
    response.header('Cache-Control', 'no-cache');
    response.send(`window.gc2host=${JSON.stringify(host)};window.gc2AddedSchemata=${JSON.stringify(addedSchemata)};`);
});
module.exports = router;
