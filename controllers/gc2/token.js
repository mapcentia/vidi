/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

const express = require('express');
const router = express.Router();
const config = require('../../config/config.js');

/**
 * The token of the signed in user as a cookie, for the proxy of map images (wms.js).
 *
 * The browser has the token for the v4 API of GC2 and sends it in a header when it calls GC2. It can't do
 * that for images, so the images of layers that need a login go through the proxy of Vidi. The browser
 * hands the token to Vidi here, Vidi keeps it in a cookie only the server can read, and the proxy sends it
 * on to GC2. Nothing is stored on the server.
 *
 * The cookie is also how the server knows who the user is (getUser below), where it needs to: Vidi has no
 * session of its own for a signed in user.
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

/**
 * What a JWT says, or false if it can't be read. It's not checked that the token is real.
 */
const getClaims = (token) => {
    try {
        const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
        return payload && typeof payload === 'object' ? payload : false;
    } catch (e) {
        return false;
    }
};

// The tokens GC2 has accepted, and the user of each. Tokens are checked with GC2 once.
const accepted = new Map();
const MAX_ACCEPTED = 5000;

/**
 * The signed in user of a request, by the token the browser has handed to Vidi: {userName, email,
 * database, superUser, properties}, or false when nobody is signed in. The token is checked with GC2,
 * as anybody can write a token that says anything. Use it where the answer depends on who the user is.
 *
 * @returns {Promise<Object|Boolean>}
 */
const getUser = async (req) => {
    const token = req.cookies?.[TOKEN_COOKIE];
    const claims = typeof token === 'string' ? getClaims(token) : false;
    if (!claims || typeof claims.uid !== 'string' || claims.uid === '' || !(claims.exp > Date.now() / 1000)) {
        return false;
    }
    if (accepted.get(token) !== claims.uid) {
        let ok = false;
        try {
            // Every user can read itself, and nothing else is asked of GC2
            const r = await fetch(`${config.gc2.host}/api/v4/users/${encodeURIComponent(claims.uid)}`, {
                headers: {Authorization: `Bearer ${token}`, Accept: 'application/json'}
            });
            ok = r.ok;
        } catch (e) {
            console.error(`Could not check a token with GC2:`, e.message);
        }
        if (!ok) {
            return false;
        }
        if (accepted.size >= MAX_ACCEPTED) {
            accepted.clear();
        }
        accepted.set(token, claims.uid);
    }
    return {
        userName: claims.uid,
        email: claims.email || null,
        database: claims.database || null,
        superUser: claims.superUser === true,
        properties: claims.properties || null
    };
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
module.exports.getUser = getUser;
