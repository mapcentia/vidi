/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

const express = require('express');
const router = express.Router();
const config = require('../../config/config.js').gc2;
const {Readable} = require('stream');

const {TOKEN_COOKIE} = require('./token');

/**
 * The address in the v4 API of GC2 that answers a request to this proxy
 */
const getV4Url = (req) => {
    const [path, query] = req.url.split(/\?(.*)/s);
    const parts = path.split('/').filter(part => part !== '');
    // /api/wms/:db/:schema
    let v4Path;
    if (parts[1] === 'wms') {
        v4Path = `/api/v4/ows/schema/${parts[3]}/database/${parts[2]}`;
    } else {
        // /api/mapcache/:db/wms and /api/mapcache/:db/gmaps/*
        v4Path = `/api/v4/mapcache/database/${parts[2]}/${parts.slice(3).join('/')}`;
    }
    return config.host + encodeURI(decodeURIComponent(v4Path)) + (query ? '?' + encodeURI(decodeURIComponent(query)) : '');
};

/**
 * Fetches map images from GC2 for the browser. It's used for layers that need a login: an image can't be
 * asked for with a token in a header, so the browser asks Vidi, which knows who the user is.
 *
 * The image comes from the v4 API of GC2: with the token of the user, which the browser has handed to Vidi
 * in a cookie (see token.js), or without a token when there is none.
 */
const proxifyRequest = async (req, response) => {
    const token = req.cookies?.[TOKEN_COOKIE];
    const headers = {};
    const requestURL = getV4Url(req);
    if (token) {
        headers.Authorization = "Bearer " + token;
    }

    let upstream;
    try {
        upstream = await fetch(requestURL, {method: 'GET', headers});
    } catch (e) {
        console.error(e);
        if (!response.headersSent) response.status(502).end();
        return;
    }

    response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') || 'application/octet-stream'
    });

    if (!upstream.body) {
        response.end();
        return;
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', (e) => {
        console.error(e);
        response.end();
    });
    nodeStream.pipe(response);
};

router.all('/api/wms/:db/:schema', proxifyRequest);
router.all('/api/mapcache/:db/wms', proxifyRequest);
router.all('/api/mapcache/:db/gmaps/*', proxifyRequest);

module.exports = router;
