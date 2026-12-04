/*
 * @author     Alexander Shumilov
 * @copyright  2013-2019 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

/**
 * Returning PNG image with a Vidi state snapshot screenshot
 *
 * The image is made by a browser on the server that opens Vidi with nobody signed in, so it shows what
 * everybody may see. The page reads the snapshot and everything else from the v4 API of GC2 itself (see
 * MIGRATION_V4.md), so the server must be able to reach GC2 at the address browsers use.
 */

require('dotenv').config();

const express = require('express');
const router = express.Router();
const headless = require('./headlessBrowserPool').pool;
const readSnapshot = require('./gc2/stateSnapshots').read;
const {createCentiaAdminClient} = require('@mapcentia/gc2-sdk');
const gc2Host = require('../config/config.js').gc2.host;

/**
 * The layers of a snapshot that are switched on, as "schema.table"
 */
const getLayersOfSnapshot = (snapshot) => {
    const layers = [].concat(snapshot?.map?.layers || [], snapshot?.modules?.layerTree?.activeLayers || []);
    return [...new Set(layers.filter(layer => typeof layer === `string` && layer !== ``)
        // A layer that is not shown as raster tiles has a prefix: "v:schema.table"
        .map(layer => layer.indexOf(`:`) !== -1 ? layer.split(`:`).slice(1).join(`:`) : layer))];
};

/**
 * The layers of the given ones that nobody can see without being signed in. GC2 doesn't tell about a layer
 * that needs a login without a token, so it can't be told from a layer that is not there.
 */
const getProtectedLayers = async (db, layers) => {
    if (layers.length === 0) {
        return [];
    }
    const meta = await createCentiaAdminClient({baseUrl: gc2Host}).provisioning.metadata.getMetaDataPublic(db, layers);
    const relations = meta?.relations || {};
    return layers.filter(layer => !relations[layer] || relations[layer]._authentication === `Read/write`);
};


const returnPNGForStateSnapshot = async (localRequest, localResponse) => {
    let go = false;
    let errorMessages = [];
    if (!localRequest.params.db) errorMessages.push(`database is not defined`);
    if (!localRequest.query.state && !localRequest.query.filter) errorMessages.push(`state or filter paramter is not defined`);
    if (!localRequest.headers.host) errorMessages.push(`"Host" header has to be correctly passed to the app`);

    let width = (localRequest.query.width && parseInt(localRequest.query.width) > 0 ? parseInt(localRequest.query.width) : 800);
    let height = (localRequest.query.height && parseInt(localRequest.query.height) > 0 ? parseInt(localRequest.query.height) : 600);
    let config = (localRequest.query.config ? `&config=${localRequest.query.config}` : ``);

    let state = (localRequest.query.state ? `&state=${localRequest.query.state}` : ``);
    let filter = (localRequest.query.filter ? `&initialFilter=${localRequest.query.filter}` : ``);
    let delay = 200;

    // A snapshot that is not there is told at once, and so is one with a layer that needs a login: the
    // image is made with nobody signed in, so the page would wait for a layer that never comes.
    if (errorMessages.length === 0 && localRequest.query.state) {
        let found = true, protectedLayers = [];
        try {
            found = await readSnapshot(localRequest.params.db, localRequest.query.state);
            if (found) {
                protectedLayers = await getProtectedLayers(localRequest.params.db, getLayersOfSnapshot(found.snapshot.snapshot));
            }
        } catch (e) {
            // GC2 can't be asked right now. The page is left to try.
            console.log(`Could not check the state snapshot for a static image:`, e?.message || e);
        }
        if (!found) {
            localResponse.status(404);
            localResponse.send(`The state snapshot was not found`);
            return;
        }
        if (protectedLayers.length > 0) {
            localResponse.status(403);
            localResponse.send(`An image can't be made of the state snapshot, as it has layers that need a login or are not there: ${protectedLayers.join(`, `)}`);
            return;
        }
    }

    if (errorMessages.length === 0) {
        const port = process.env.PORT ? process.env.PORT : 3000;
        let url = `http://127.0.0.1:${port}/app/${localRequest.params.db}/${localRequest.params.scheme}/?tmpl=blank.tmpl${state}${filter}${config}`;
        const func = () => {
            headless.acquire().then(browser => {
                setTimeout(() => {
                    if (headless.isBorrowedResource(browser)) {
                        headless.destroy(browser);
                        console.log("Destroying browser after 60 secs");
                        // The one who asked is told, instead of being left waiting
                        if (!localResponse.headersSent) {
                            localResponse.status(504).send(`The image was not made in time`);
                        }
                    }
                }, 60000);
                browser.newPage().then(page => {
                    page.emulate({
                        viewport: {width, height},
                        userAgent: 'Puppeteer'
                    }).then(() => {
                        page.on('console', msg => {
                            console.log(msg.text());

                            if (msg.text().indexOf(`No active layers in snapshot`) !== -1) { // Print as soon Vidi is loaded
                                go = true;
                            }
                            if (msg.text().indexOf(`Active layers in snapshot`) !== -1) { // Wait until layers from snapshot is loaded
                                go = false; // Wait for overlays to load
                            }

                            if (localRequest.query.filter) { // Print as soon Vidi is loaded
                                go = true;
                                delay = 3000; // wait a bit longer because zooming has to finish
                            }

                            if (
                                // Print as soon Vidi is done loading
                                (msg.text().indexOf(`Vidi is now loaded`) !== -1 && go) ||
                                // Wait until all overlays from snapshot is loaded
                                (msg.text().indexOf(`Layers all loaded L`) !== -1 && !go)
                            ) {
                                console.log('App was loaded, generating PNG');
                                setTimeout(() => {
                                    page.evaluate(`$('.leaflet-top').remove();$('#loadscreen').remove();`).then(() => {
                                        page.screenshot({
                                            encoding: `base64`
                                        }).then(data => {
                                            let img = new Buffer.from(data, 'base64');
                                            localResponse.writeHead(200, {
                                                'Content-Type': 'image/png',
                                                'Content-Length': img.length
                                            });
                                            headless.destroy(browser);
                                            localResponse.end(img);
                                        }).catch(error => {
                                            headless.destroy(browser);
                                            localResponse.status(500);
                                            localResponse.send(error);
                                        });
                                    }).catch(error => {
                                        headless.destroy(browser);
                                        localResponse.status(500);
                                        localResponse.send(error);
                                    });
                                }, delay);
                            }
                        });

                        page.goto(url);
                    }).catch(error => {
                        headless.destroy(browser);
                        localResponse.status(500);
                        localResponse.send(error);
                    });
                }).catch(error => {
                    headless.destroy(browser);
                    localResponse.status(500);
                    localResponse.send(error);
                });
            }).catch(error => {
                console.log("Can't get a browser right now: ", error.message);
                setTimeout(() => func(), 500)
            });
        }
        func();
    } else {
        localResponse.status(400);
        localResponse.send(`Errors occured: ${errorMessages.join(`,`)}`);
    }
};

router.get('/api/static/:db/:scheme?', returnPNGForStateSnapshot);
router.get('/api/static/:db/:scheme?/', returnPNGForStateSnapshot);

module.exports = router;
