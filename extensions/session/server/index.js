/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

let express = require('express');
let router = express.Router();

/**
 * The session extension has nothing on the server any more.
 *
 * A user is signed in with a token for the v4 API of GC2, which the browser keeps and renews (see
 * browser/modules/gc2Client.js and MIGRATION_V4.md). Vidi starts no session at GC2, and has none of its own
 * for a signed in user: where the server needs to know the user, it reads the token the browser has handed
 * to it (controllers/gc2/token.js). The routes /api/session/start, stop, status and check are gone.
 *
 * The module is kept, as it's listed under "extensions.server" in configurations.
 */
module.exports = router;
