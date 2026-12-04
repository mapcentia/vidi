const TRACKER_COOKIE_NAME = `vidi-state-tracker`;

const throwError = (response, error, data) => {
    console.error(`Error occured: ${error}`);
    if (data) console.error(`Error details: ${JSON.stringify(data)}`);

    response.status(400);
    response.json({error});
};

/**
 * The identifier of the browser, from the cookie that tracks it, or false
 *
 * @returns {String|Boolean}
 */
const getBrowserId = (request) => {
    return request.cookies && TRACKER_COOKIE_NAME in request.cookies ? request.cookies[TRACKER_COOKIE_NAME] : false;
};

/**
 * Return identifiers of the currently authenticated user: the browser by its cookie, and the signed in
 * user by the token the browser has handed to Vidi, which is checked with GC2 (see token.js)
 *
 * @returns {Promise<Object>}
 */
const getCurrentUserIdentifiers = async (request) => {
    const user = await require('./token').getUser(request);
    return {browserId: getBrowserId(request), userId: user ? user.userName : false};
};

module.exports = {
    throwError,
    getBrowserId,
    getCurrentUserIdentifiers
}
