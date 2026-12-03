/*
 * @author     Alexander Shumilov
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

let config = require('./../../config/config');
let express = require('express');
let router = express.Router();
const base64url = require('../../browser/modules/base64url.js');
const { v1: uuidv1 } = require('uuid');
const shared = require('./shared');

if (!config.gc2.host) throw new Error(`Unable to get the GC2 host from config`);
const V2_LOCATION = config.gc2.host + `/api/v2/keyvalue`;
const V4_LOCATION = config.gc2.host + `/api/v4/keyvalue`;
const GUEST_TOKEN_LOCATION = config.gc2.host + `/api/v4/oauth/guest`;
// The OAuth client the guest token is asked for with. It must be a public client in GC2.
const CLIENT_ID = config.gc2.clientId || `gc2-cli`;
const PREFIX = `state_snapshot_`;

/*
Where the snapshots are kept (see MIGRATION_V4.md):

This proxy is for the snapshots of browsers, where nobody is signed in. (The snapshots of signed in users
are kept by the browser itself in the key-value store of v4 with the token of the user.) A browser has no
token, so the proxy writes with a guest token, which GC2 gives for the default user of a database. All the
snapshots of browsers are then owned by that user in GC2, and it's this proxy that keeps the browsers apart,
by the "browserId" of the snapshot and the cookie of the browser.

- A database without a default user gives no guest token. The snapshots are then kept through the v2 API,
  which takes no token at all, as before.
- Snapshots from before have no owner in GC2, where only the owner of the database can change them
  through v4. They are changed through the v2 API too.
*/

// The guest tokens, by database: {token, expires} where token is false when GC2 gives none
const guestTokens = new Map();
// How long a database is taken to have no default user before GC2 is asked again, in milliseconds
const NO_TOKEN_LIFE_TIME = 60000;

/**
 * The guest token of a database, or false when the database has no default user
 *
 * @param {String} dataBase
 *
 * @returns {Promise<String|Boolean>}
 */
const getGuestToken = async (dataBase) => {
    const cached = guestTokens.get(dataBase);
    if (cached && cached.expires > Date.now()) {
        return cached.token;
    }
    let token = false, lifeTime = NO_TOKEN_LIFE_TIME;
    try {
        const r = await fetch(GUEST_TOKEN_LOCATION, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({database: dataBase, client_id: CLIENT_ID})
        });
        if (r.ok) {
            const data = await r.json();
            token = data.access_token;
            // Renewed a minute before it expires
            lifeTime = Math.max((data.expires_in - 60) * 1000, 1000);
        } else {
            console.warn(`No guest token for ${dataBase} (${r.status}), so state snapshots of browsers are kept through the v2 API`);
        }
    } catch (error) {
        console.error(`Unable to get a guest token for ${dataBase}: ${error.message}`);
    }
    guestTokens.set(dataBase, {token, expires: Date.now() + lifeTime});
    return token;
};

/**
 * The value of a key as a snapshot. The v2 API keeps it as text.
 */
const toSnapshot = (value) => {
    if (typeof value === `string`) {
        try {
            return JSON.parse(value);
        } catch (e) {
            return false;
        }
    }
    return value && typeof value === `object` ? value : false;
};

/**
 * Reads a snapshot from the key-value store of v4, which everybody can
 *
 * @returns {Promise<Object|Boolean>} {snapshot, owner} or false when there is none
 */
const read = async (dataBase, key) => {
    const r = await fetch(`${V4_LOCATION}/database/${encodeURIComponent(dataBase)}/${encodeURIComponent(key)}`);
    if (!r.ok) {
        return false;
    }
    const entry = await r.json();
    const snapshot = toSnapshot(entry.value);
    return snapshot ? {snapshot, owner: entry.owner || false} : false;
};

const v2Request = (method, dataBase, key, snapshot) => fetch(`${V2_LOCATION}/${dataBase}/${key}`, {
    method,
    body: snapshot ? base64url.encode(JSON.stringify(snapshot)) : undefined,
    headers: {'Content-Type': 'text/plain', 'Accept': 'text/plain'}
});

const v4Request = (method, token, key, body) => fetch(`${V4_LOCATION}/${encodeURIComponent(key)}`, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: {'Content-Type': 'application/json', 'Authorization': `Bearer ${token}`},
    // A change is answered with a redirect to the key
    redirect: 'manual'
});

/**
 * Makes a new snapshot: with the guest token when the browser is to own it and there is such a token, and
 * else through the v2 API
 *
 * @returns {Promise<Boolean|String>} True, or a message of what went wrong
 */
const create = async (dataBase, key, snapshot) => {
    const token = snapshot.browserId ? await getGuestToken(dataBase) : false;
    if (token) {
        const r = await v4Request('POST', token, key, {value: snapshot, public: true});
        return r.status === 201 ? true : `KEY_VALUE_STORE_ANSWERED_${r.status}`;
    }
    const r = await v2Request('POST', dataBase, key, snapshot);
    let parsedBody = false;
    try {
        parsedBody = JSON.parse(base64url.decode(await r.text()));
    } catch (e) {
    }
    if (!parsedBody) {
        return 'INVALID_OR_EMPTY_EXTERNAL_API_REPLY';
    }
    return parsedBody.success ? true : parsedBody.message;
};

/**
 * Changes a snapshot where it's kept: one with an owner in the key-value store of v4 with the guest token,
 * and one without through the v2 API
 *
 * @param {Object} entry What read() gave
 *
 * @returns {Promise<Boolean>} True when it went well
 */
const write = async (dataBase, key, entry, snapshot) => {
    if (entry.owner) {
        const token = await getGuestToken(dataBase);
        if (!token) return false;
        const r = await v4Request('PATCH', token, key, {value: snapshot});
        return r.status === 303 || r.ok;
    }
    return (await v2Request('PUT', dataBase, key, snapshot)).ok;
};

const remove = async (dataBase, key, entry) => {
    if (entry.owner) {
        const token = await getGuestToken(dataBase);
        if (!token) return false;
        return (await v4Request('DELETE', token, key)).status === 204;
    }
    return (await fetch(`${V2_LOCATION}/${dataBase}/${key}`, {method: 'DELETE'})).ok;
};

/**
 * All the snapshots of a database that can be read
 *
 * @returns {Promise<Array|Boolean>} False when the key-value store gave no answer that can be read
 */
const list = async (dataBase, browserId, userId) => {
    const token = await getGuestToken(dataBase);
    if (token) {
        const r = await fetch(`${V4_LOCATION}?prefix=${PREFIX}`, {headers: {'Authorization': `Bearer ${token}`}});
        if (!r.ok) {
            return false;
        }
        return (await r.json()).map(entry => toSnapshot(entry.value)).filter(snapshot => snapshot);
    }
    const uri = `${V2_LOCATION}/${dataBase}?like=${PREFIX}%&filter='{userId}'='${userId}' or '{browserId}'='${browserId}'`;
    const r = await fetch(uri, {method: 'GET', headers: {'Accept': 'text/plain'}});
    let parsedBody = false;
    try {
        parsedBody = JSON.parse(base64url.decode(await r.text()));
    } catch (e) {
    }
    return parsedBody && parsedBody.data ? parsedBody.data.map(item => toSnapshot(item.value)).filter(snapshot => snapshot) : false;
};

/**
 * Tells if the one who asks owns a snapshot
 */
const isOwner = (snapshot, {browserId, userId}) => !!(snapshot.browserId && snapshot.browserId === browserId ||
    snapshot.userId && snapshot.userId === userId);

/*
How state snapshot is stored in the key-value storage:

{
    // Snapshot identifier, used as a key in storage
    id: "state_snapshot_123",
    // Optional title
    title: "abc",
    // Database
    database: "test",
    // Schema
    schema: "schema",
    // Host
    host: "https://example.com/",
    // Property that specifies owner of the snapshot
    browserId: "123" || userId: "123",
    // Snapshot body
    body: {
        map: { ... }
        modules: { ... }
    }
}

*/

/**
 * Generates token for state snapshot
 *
 * @param {Object} stateSnapshot Tokenized state snapshot
 *
 * @returns {String}
 */
const generateToken = (stateSnapshot) => {
    let stateSnapshotCleanedUpCopy = Object.assign({}, stateSnapshot);

    // Delete the token property, so the token itself is not encoded
    if (stateSnapshotCleanedUpCopy.token !== undefined) {
        delete stateSnapshotCleanedUpCopy.token;
    }

    // No need to carry the "snapshot" property
    stateSnapshotCleanedUpCopy.snapshot = false;

    // Specifying "config" and "tmpl" options at higher level
    if (stateSnapshot.snapshot.meta && stateSnapshot.snapshot.meta.config) stateSnapshotCleanedUpCopy.config = stateSnapshot.snapshot.meta.config;
    if (stateSnapshot.snapshot.meta && stateSnapshot.snapshot.meta.tmpl) stateSnapshotCleanedUpCopy.tmpl = stateSnapshot.snapshot.meta.tmpl;

    let token = Buffer.from(JSON.stringify(stateSnapshotCleanedUpCopy)).toString('base64');
    return token;
};

/**
 * List available state snapshots
 */
router.get('/api/state-snapshots/:dataBase', async (req, res) => {
    let {browserId, userId} = shared.getCurrentUserIdentifiers(req);

    let snapshots;
    try {
        snapshots = await list(req.params.dataBase, browserId, userId);
    } catch (error) {
        shared.throwError(res, 'INVALID_OR_EMPTY_EXTERNAL_API_REPLY', {error: error.message});
        return;
    }
    if (snapshots === false) {
        shared.throwError(res, 'INVALID_OR_EMPTY_EXTERNAL_API_REPLY', {database: req.params.dataBase});
        return;
    }

    let selectOnlyForOwner = false;
    if (req.query && req.query.ownerOnly && (req.query.ownerOnly === 'true' || req.query.ownerOnly === true)) {
        selectOnlyForOwner = true;
    }

    // Filter by browser and user ownership
    let results = [];
    snapshots.map(parsedSnapshot => {
        if (selectOnlyForOwner) {
            if (browserId && parsedSnapshot.anonymous && parsedSnapshot.browserId === browserId) {
                results.push(parsedSnapshot);
            } else if (userId && parsedSnapshot.userId === userId) {
                results.push(parsedSnapshot);
            }
        } else {
            if (parsedSnapshot.anonymous || parsedSnapshot.browserId && parsedSnapshot.browserId === browserId ||
                parsedSnapshot.userId && parsedSnapshot.userId === userId) {
                results.push(parsedSnapshot);
            }
        }
    });

    res.send(base64url.encode(JSON.stringify(results)));
});

/**
 * Get specific state snapshots
 */
router.get('/api/state-snapshots/:dataBase/:id', async (req, res) => {
    let entry;
    try {
        entry = await read(req.params.dataBase, req.params.id);
    } catch (error) {
        shared.throwError(res, 'INVALID_OR_EMPTY_EXTERNAL_API_REPLY', {error: error.message});
        return;
    }
    if (entry === false) {
        res.status(404);
        res.json({error: `NOT_FOUND`});
    } else {
        res.send(base64url.encode(JSON.stringify(entry.snapshot)));
    }
});

/**
 * Create state snapshot
 */
router.post('/api/state-snapshots/:dataBase', async (req, res) => {
    req.body = JSON.parse(base64url.decode(req.body));
    if (`snapshot` in req.body) {
        let {browserId, userId} = shared.getCurrentUserIdentifiers(req);
        let save = false;
        let stateSnapshotCopy = JSON.parse(JSON.stringify(req.body));
        if ((req.body.anonymous === 'true' || req.body.anonymous === true) && browserId) {
            stateSnapshotCopy.browserId = browserId;
            save = true;
        } else if ((req.body.anonymous === 'false' || req.body.anonymous === false) && userId) {
            stateSnapshotCopy.userId = userId;
            save = true;
        } else {
            shared.throwError(res, 'INVALID_SNAPSHOT_OWNERSHIP');
        }
        if (save) {
            let generatedKey = PREFIX + uuidv1();
            let currentDate = new Date();
            stateSnapshotCopy.id = generatedKey;
            stateSnapshotCopy.created_at = currentDate.toISOString();
            stateSnapshotCopy.updated_at = currentDate.toISOString();
            if (!stateSnapshotCopy.host || !stateSnapshotCopy.database) {
                shared.throwError(res, 'MISSING_DATA');
            } else {
                let token = generateToken(stateSnapshotCopy);
                stateSnapshotCopy.token = token;
                let result;
                try {
                    result = await create(req.params.dataBase, generatedKey, stateSnapshotCopy);
                } catch (error) {
                    result = 'INVALID_OR_EMPTY_EXTERNAL_API_REPLY';
                }
                if (result === true) {
                    res.json({
                        id: generatedKey,
                        token: token,
                        status: 'success'
                    });
                } else {
                    shared.throwError(res, result);
                }
            }
        }
    } else {
        shared.throwError(res, 'MISSING_DATA');
    }
});

/**
 * Reads the snapshot of a request and hands it to a function that changes it, when the one who asks owns
 * it. The function returns true when the change went well.
 */
const changeOwned = async (req, res, change) => {
    try {
        const entry = await read(req.params.dataBase, req.params.stateSnapshotKey);
        if (entry === false) {
            shared.throwError(res, 'INVALID_SNAPSHOT_ID');
        } else if (!isOwner(entry.snapshot, shared.getCurrentUserIdentifiers(req))) {
            shared.throwError(res, 'ACCESS_DENIED');
        } else {
            res.send({status: await change(entry) ? 'success' : 'error'});
        }
    } catch (error) {
        shared.throwError(res, 'INVALID_OR_EMPTY_EXTERNAL_API_REPLY', {error: error.message});
    }
};

/**
 * Seize state snapshot
 */
router.put('/api/state-snapshots/:dataBase/:stateSnapshotKey/seize', async (req, res) => {
    let {browserId, userId} = shared.getCurrentUserIdentifiers(req);
    if (userId && browserId) {
        try {
            const entry = await read(req.params.dataBase, req.params.stateSnapshotKey);
            if (entry === false) {
                shared.throwError(res, 'INVALID_SNAPSHOT_ID');
            } else {
                entry.snapshot.browserId = false;
                entry.snapshot.anonymous = false;
                entry.snapshot.userId = userId;
                res.send({status: await write(req.params.dataBase, req.params.stateSnapshotKey, entry, entry.snapshot) ? 'success' : 'error'});
            }
        } catch (error) {
            shared.throwError(res, 'INVALID_OR_EMPTY_EXTERNAL_API_REPLY', {error: error.message});
        }
    } else {
        shared.throwError(res, 'UNABLE_TO_GET_USER_IDENTIFIERS');
    }
});

/**
 * Update state snapshot
 */
router.put('/api/state-snapshots/:dataBase/:stateSnapshotKey', async (req, res) => {
    req.body = JSON.parse(base64url.decode(req.body));
    if (`snapshot` in req.body) {
        await changeOwned(req, res, (entry) => {
            const snapshot = entry.snapshot;
            snapshot.snapshot = req.body.snapshot;
            snapshot.tags = req.body.tags;
            if (req.body.title) snapshot.title = req.body.title;
            snapshot.token = generateToken(snapshot);
            snapshot.updated_at = new Date().toISOString();
            return write(req.params.dataBase, req.params.stateSnapshotKey, entry, snapshot);
        });
    } else {
        shared.throwError(res, 'MISSING_DATA');
    }
});

/**
 * Update state snapshot tags
 */
router.patch('/api/state-snapshots/:dataBase/:stateSnapshotKey', async (req, res) => {
    req.body = JSON.parse(base64url.decode(req.body));
    await changeOwned(req, res, (entry) => {
        entry.snapshot.tags = req.body.tags;
        return write(req.params.dataBase, req.params.stateSnapshotKey, entry, entry.snapshot);
    });
});

/**
 * Delete state snapshot
 */
router.delete('/api/state-snapshots/:dataBase/:stateSnapshotKey', async (req, res) => {
    await changeOwned(req, res, (entry) => remove(req.params.dataBase, req.params.stateSnapshotKey, entry));
});

module.exports = router;
