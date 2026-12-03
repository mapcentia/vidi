/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

/**
 * Where state snapshots are kept (see MIGRATION_V4.md).
 *
 * - A snapshot is read by its id from the key-value store of v4 of GC2 without a token. That's what a
 *   shared link (?state=) does, so it works for everybody.
 * - The snapshots of a signed in user are kept in the key-value store of v4 with the token of the user,
 *   who owns the key in GC2.
 * - The snapshots of a browser (nobody is signed in) are owned by a cookie, which GC2 knows nothing
 *   about. They go through the proxy of Vidi (/api/state-snapshots), which checks the owner.
 * - Snapshots of users that were made before this have no owner in GC2, where only the owner of the
 *   database can change them. They are changed through the proxy too, which knows them by the user
 *   they name themselves.
 */

import base64url from '../base64url.js';

const {v1: uuidv1} = require('uuid');
const gc2Client = require('../gc2Client');

const PROXY_URL = `/api/state-snapshots`;
const PREFIX = `state_snapshot_`;

const getProxyUrl = (id) => `${PROXY_URL}/${vidiConfig.appDatabase}` + (id ? `/${id}` : ``);

/**
 * The name of the signed in user. It's read from the token, as the session extension tells that somebody
 * signed in before it knows who.
 */
const getUserName = () => gc2Client.getUserName();

/**
 * The value of a key as a snapshot. Older snapshots can be kept as text.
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
 * The token of a snapshot: what it is, without the state itself, as base64
 *
 * @param {Object} stateSnapshot
 *
 * @returns {String}
 */
const generateToken = (stateSnapshot) => {
    const copy = Object.assign({}, stateSnapshot);
    delete copy.token;
    copy.snapshot = false;
    if (stateSnapshot.snapshot && stateSnapshot.snapshot.meta) {
        if (stateSnapshot.snapshot.meta.config) copy.config = stateSnapshot.snapshot.meta.config;
        if (stateSnapshot.snapshot.meta.tmpl) copy.tmpl = stateSnapshot.snapshot.meta.tmpl;
    }
    // btoa takes one byte for each character, so the text is made UTF-8 first
    return btoa(unescape(encodeURIComponent(JSON.stringify(copy))));
};

// The ids of the snapshots of the user that have no owner in GC2, as the last list told
const withoutOwner = new Set();

/**
 * Tells if a snapshot is owned by a browser
 */
const isOwnedByBrowser = (item) => !!item.browserId;

/**
 * Tells if a snapshot is changed through the proxy, and not in the key-value store of v4
 */
const goesThroughProxy = (item) => isOwnedByBrowser(item) || withoutOwner.has(item.id);

const proxy = (settings) => new Promise((resolve, reject) => {
    $.ajax(settings).then(resolve, reject);
});

/**
 * The snapshots of the signed in user in the key-value store of v4: the keys the user owns. Snapshots that
 * were made before GC2 knew of owners have none, and are the user's when they say so themselves.
 */
const listOfUser = () => {
    const userName = getUserName();
    return gc2Client.keyvalue.list(PREFIX).then(entries => {
        const result = [];
        withoutOwner.clear();
        (Array.isArray(entries) ? entries : []).forEach(entry => {
            const snapshot = toSnapshot(entry.value);
            if (!snapshot || !snapshot.id || snapshot.browserId || !userName) {
                return;
            }
            if (entry.owner === userName) {
                result.push(snapshot);
            } else if (!entry.owner && snapshot.userId === userName) {
                withoutOwner.add(snapshot.id);
                result.push(snapshot);
            }
        });
        return result;
    });
};

module.exports = {
    generateToken,

    /**
     * Fetches a snapshot by its id. Everybody can, when they know the id.
     *
     * @param {String} id
     *
     * @returns {Promise<Object>} Rejected when there is no such snapshot
     */
    get: (id) => gc2Client.keyvalue.getPublic(id).then(entry => {
        const snapshot = toSnapshot(entry && entry.value);
        if (!snapshot) {
            throw new Error(`No state snapshot with the id ${id}`);
        }
        return snapshot;
    }),

    /**
     * The snapshots of this browser and of the signed in user
     *
     * @returns {Promise<Object>} {browserOwnerSnapshots, userOwnerSnapshots}
     */
    list: () => Promise.all([
        proxy({url: getProxyUrl() + `?ownerOnly=true`, method: `GET`, dataType: `text`})
            .then(data => JSON.parse(base64url.decode(data)).filter(isOwnedByBrowser)),
        listOfUser()
    ]).then(([browserOwnerSnapshots, userOwnerSnapshots]) => ({browserOwnerSnapshots, userOwnerSnapshots})),

    /**
     * Makes a snapshot
     *
     * @param {Object}  data      {title, snapshot, database, schema, host, tags}
     * @param {Boolean} anonymous True when the browser is to own it, and not the signed in user
     *
     * @returns {Promise<Object>} {id}
     */
    create: (data, anonymous) => {
        if (anonymous) {
            return proxy({
                url: getProxyUrl(),
                method: `POST`,
                contentType: `text/plain; charset=utf-8`,
                dataType: `text`,
                data: base64url.encode(JSON.stringify({...data, anonymous: true}))
            }).then(response => (typeof response === `string` ? JSON.parse(response) : response));
        }
        const now = new Date().toISOString();
        const item = {...data, anonymous: false, userId: getUserName(), id: PREFIX + uuidv1(), created_at: now, updated_at: now};
        item.token = generateToken(item);
        return gc2Client.keyvalue.create(item.id, item).then(() => ({id: item.id, token: item.token, status: `success`}));
    },

    /**
     * Changes the state, title and tags of a snapshot
     *
     * @param {Object} item The snapshot with the changes made to it
     *
     * @returns {Promise}
     */
    update: (item) => {
        if (goesThroughProxy(item)) {
            return proxy({
                url: getProxyUrl(item.id),
                method: `PUT`,
                contentType: `text/plain; charset=utf-8`,
                dataType: `text`,
                data: base64url.encode(JSON.stringify(item))
            });
        }
        const changed = {...item, updated_at: new Date().toISOString()};
        changed.token = generateToken(changed);
        return gc2Client.keyvalue.update(item.id, changed);
    },

    /**
     * Changes the tags of a snapshot only
     *
     * @param {Object} item The snapshot with the new tags
     *
     * @returns {Promise}
     */
    updateTags: (item) => {
        if (goesThroughProxy(item)) {
            return proxy({
                url: getProxyUrl(item.id),
                method: `PATCH`,
                contentType: `text/plain; charset=utf-8`,
                dataType: `text`,
                data: base64url.encode(JSON.stringify({tags: item.tags}))
            });
        }
        return gc2Client.keyvalue.update(item.id, item);
    },

    /**
     * @param {Object} item
     *
     * @returns {Promise}
     */
    remove: (item) => goesThroughProxy(item) ?
        proxy({url: getProxyUrl(item.id), method: `DELETE`, dataType: `json`}) :
        gc2Client.keyvalue.remove(item.id),

    /**
     * Makes a snapshot of the browser the signed in user's. GC2 doesn't move a key to another owner, so
     * the snapshot is deleted and made again with the same id, and links to it keep working.
     *
     * @param {Object} item
     *
     * @returns {Promise}
     */
    seize: (item) => {
        const seized = {...item, anonymous: false, userId: getUserName(), updated_at: new Date().toISOString()};
        delete seized.browserId;
        seized.token = generateToken(seized);
        return proxy({url: getProxyUrl(item.id), method: `DELETE`, dataType: `json`})
            .then(() => gc2Client.keyvalue.create(seized.id, seized));
    }
};
