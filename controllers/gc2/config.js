/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

const express = require('express');
const router = express.Router();
const config = require('../../config/config.js').gc2;
const JsonRefs = require('json-refs');

const {TOKEN_COOKIE} = require('./token');
const {createCentiaClient, Configurations} = require('@mapcentia/gc2-sdk');

/*
 * The configurations that are kept in GC2, from the v4 API (see MIGRATION_V4.md).
 *
 * Everybody can read the published ones. The owner of the database can read the others too, which takes
 * the token of the signed in user (the cookie of controllers/gc2/token.js). The token of a sub-user is
 * refused by GC2, so a sub-user gets the published ones.
 *
 * The browser could ask GC2 itself, but a configuration can point to other files with "$ref", which are
 * fetched and put in here on the server.
 */

/**
 * The configurations of GC2 through the SDK: with a token, or without for the published ones
 */
const getConfigurations = (token) => new Configurations(createCentiaClient({
    baseUrl: config.host,
    auth: token ? {getAccessToken: async () => token} : undefined
}));

const fail = (response, status) => {
    response.header('content-type', 'application/json');
    response.status(status).send({
        success: false,
        message: "Could not get the requested config JSON file."
    });
};

router.get('/api/gc2/config/:db/:id?', async function (req, response) {
    const db = req.params.db;
    const id = req.params.id?.replace(/\.json$/, '');
    const token = req.cookies?.[TOKEN_COOKIE];

    try {
        // The list of the configurations: all of them for the owner of the database, and else the published ones
        if (!id) {
            let list;
            try {
                list = token ? await getConfigurations(token).getConfiguration() : false;
            } catch (e) {
                // The token of a sub-user, or one that has expired
                list = false;
            }
            response.send(list || await getConfigurations().getPublicConfiguration(db));
            return;
        }

        // One configuration: its body
        let configuration;
        try {
            configuration = await getConfigurations().getPublicConfiguration(db, id);
        } catch (e) {
            // Not published, which the owner of the database can read all the same
            if (!token) throw e;
            configuration = await getConfigurations(token).getConfiguration(id);
        }

        JsonRefs.clearCache();
        const r = await JsonRefs.resolveRefs(JSON.parse(configuration.body));
        response.send(r.resolved);
    } catch (e) {
        // GC2 answers that a configuration is not there when it's not published, which is told as before
        fail(response, typeof e.status === 'number' && e.status < 500 ? 403 : 502);
    }
});
module.exports = router;
