/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

const express = require('express');
const router = express.Router();

/**
 * The token of the signed in user as a cookie, for the proxy of map images (wms.js).
 *
 * The browser has the token for the v4 API of GC2 and sends it in a header when it calls GC2. It can't do
 * that for images, so the images of layers that need a login go through the proxy of Vidi. The browser
 * hands the token to Vidi here, Vidi keeps it in a cookie only the server can read, and the proxy sends it
 * on to GC2. Nothing is stored on the server.
 */
const TOKEN_COOKIE = 'gc2.token';
// The cookie is only sent with requests for the API of Vidi
const COOKIE_PATH = '/api';

/**
 * Seconds until a JWT expires, or false if that can't be told
 */
const getSecondsLeft = (token) => {
    try {
        const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
        return typeof payload.exp === 'number' ? Math.floor(payload.exp - Date.now() / 1000) : false;
    } catch (e) {
        return false;
    }
};

router.post('/api/gc2/token', function (req, response) {
    const token = req.body?.token;
    const secondsLeft = typeof token === 'string' ? getSecondsLeft(token) : false;
    if (secondsLeft === false || secondsLeft <= 0) {
        response.status(400).send({success: false, message: 'No token that can be used'});
        return;
    }
    response.cookie(TOKEN_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: req.secure,
        path: COOKIE_PATH,
        maxAge: secondsLeft * 1000
    });
    response.send({success: true});
});

router.delete('/api/gc2/token', function (req, response) {
    response.clearCookie(TOKEN_COOKIE, {path: COOKIE_PATH});
    response.send({success: true});
});

module.exports = router;
module.exports.TOKEN_COOKIE = TOKEN_COOKIE;
