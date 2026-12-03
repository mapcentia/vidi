/**
 * Tests of the start up of the application: with and without an anchor in the URL, with layers in the
 * anchor, with activeLayers from a run-time configuration and with a state snapshot.
 *
 * The request for meta data of the schema, which the browser sends to the v4 API of GC2, is held back until
 * the test lets it go. That way the tests can
 * tell what is ready before meta data is loaded (the map and the layers that are known at start up) without
 * depending on how fast the server answers.
 *
 * Runs against a local Vidi (see test/helpers.js). The database is set with VIDI_TEST_DATABASE and must
 * have a published layer in the "public" schema, set with VIDI_TEST_LAYER (default public.punkt). The layer
 * must be shown as raster tiles by default, be available as vector too and have data in the view the tests
 * use (see VIEW).
 */

const {expect} = require("chai");
const helpers = require("./../helpers");

const LAYER = process.env.VIDI_TEST_LAYER || `public.punkt`;
const SCHEMA = `public`;
const APP_URL = `${helpers.PAGE_URL_BASE}app/${helpers.DATABASE}/${SCHEMA}/`;
const CONFIG_FILE = `startup_test.json`;
const SNAPSHOT_ID = `state_snapshot_startup_test`;
const VIEW = {zoom: 11, x: 9.9, y: 57.05};
const TIMEOUT = 30000;

const base64urlString = (string) => Buffer.from(string).toString(`base64`)
    .replace(/\+/g, `-`).replace(/\//g, `_`).replace(/=+$/, ``);

const base64url = (object) => base64urlString(JSON.stringify(object));

const waitFor = async (condition, message) => {
    const start = Date.now();
    while (!(await condition())) {
        if (Date.now() - start > TIMEOUT) {
            throw new Error(`Timed out waiting for ${message}`);
        }
        await helpers.sleep(50);
    }
};

/**
 * Opens the application and holds the request for meta data of the schema back until page.releaseMeta()
 * is called. Requests the tests look at are collected on the page.
 *
 * @param {String} url
 * @param {Object} options config: content of a run-time configuration, snapshot: a state snapshot
 */
const openApp = async (url, options = {}) => {
    const page = await browser.newPage();
    await page.emulate(helpers.EMULATED_SCREEN);
    page.errors = [];
    page.logs = [];
    page.layerRequests = [];
    page.vectorRequests = [];
    page.metaIsRequested = false;
    page.metaIsReleased = false;
    let releaseMeta;
    const metaHold = new Promise(resolve => releaseMeta = resolve);
    page.releaseMeta = async () => {
        page.metaIsReleased = true;
        releaseMeta();
        // The layer tree is rebuilt when meta data arrives
        await waitFor(() => page.metaIsLoaded, `meta data of the schema`);
        await helpers.sleep(2000);
    };
    page.on(`pageerror`, e => page.errors.push(e.message));
    page.on(`console`, message => page.logs.push(message.text()));

    // The service worker would answer the requests, so it is taken out
    const client = await page.target().createCDPSession();
    await client.send(`Network.enable`);
    await client.send(`Network.setBypassServiceWorker`, {bypass: true});
    await page.setRequestInterception(true);
    page.on(`request`, request => {
        const requestUrl = new URL(request.url());
        const path = decodeURIComponent(requestUrl.pathname);
        const layers = requestUrl.searchParams.get(`layers`) || requestUrl.searchParams.get(`LAYERS`) || ``;
        // Map images come straight from the v4 API of GC2, or through the proxy of Vidi for layers that need a login
        if (/\/api\/(wms|v4\/ows)\//.test(path) && layers.split(`,`).indexOf(LAYER) !== -1) {
            page.layerRequests.push({metaIsReleased: page.metaIsReleased});
        }
        // SQL goes to the v4 API of GC2, and for virtual layers through the proxy of Vidi
        if (/\/api\/(v4\/)?sql/.test(path) && request.method() === `POST`) {
            page.vectorRequests.push({metaIsReleased: page.metaIsReleased});
        }
        // Meta data of the whole schema, and not of single layers
        const metaPath = `/api/v4/meta/database/${helpers.DATABASE}/`;
        if (path.indexOf(metaPath) !== -1 && path.split(metaPath)[1].split(`,`).indexOf(SCHEMA) !== -1) {
            page.metaIsRequested = true;
            metaHold.then(() => request.continue());
        } else if (options.config && path.endsWith(`/api/config/${helpers.DATABASE}/${CONFIG_FILE}`)) {
            request.respond({status: 200, contentType: `application/json`, body: JSON.stringify(options.config)});
        } else if (options.snapshot && path.endsWith(`/api/v4/keyvalue/database/${helpers.DATABASE}/${SNAPSHOT_ID}`)) {
            // A snapshot is read from the key-value store of GC2, which is another origin than Vidi
            request.respond({
                status: 200,
                contentType: `application/json`,
                // Also the answer to the preflight request of the browser
                headers: {'Access-Control-Allow-Origin': `*`, 'Access-Control-Allow-Headers': `*`, 'Access-Control-Allow-Methods': `GET, OPTIONS`},
                body: JSON.stringify({id: 1, key: SNAPSHOT_ID, value: options.snapshot, owner: null, public: true})
            });
        } else {
            request.continue();
        }
    });
    page.on(`requestfinished`, request => {
        const path = decodeURIComponent(new URL(request.url()).pathname);
        const metaPath = `/api/v4/meta/database/${helpers.DATABASE}/`;
        if (path.indexOf(metaPath) !== -1 && path.split(metaPath)[1].split(`,`).indexOf(SCHEMA) !== -1) {
            page.metaIsLoaded = true;
        }
    });
    await page.goto(url);
    return page;
};

// The anchor is read in the page, because the URL puppeteer knows of can be behind
const getHashParts = async (page) => decodeURIComponent(await page.evaluate(() => window.location.hash)).replace(`#`, ``).split(`/`);

const getLayersInHash = async (page) => ((await getHashParts(page))[4] || ``).split(`,`).filter(l => l !== ``);

const getView = async (page) => {
    const [baseLayer, zoom, x, y] = await getHashParts(page);
    return {baseLayer, zoom: parseInt(zoom), x: parseFloat(x), y: parseFloat(y)};
};

const expectView = async (page, expected) => {
    const view = await getView(page);
    expect(view.zoom).to.equal(expected.zoom);
    expect(view.x).to.be.closeTo(expected.x, 0.001);
    expect(view.y).to.be.closeTo(expected.y, 0.001);
};

/**
 * Waits until the load screen is gone and the base layer is set, which is when the anchor is written
 */
const waitForMap = (page) => waitFor(() => page.evaluate(() => {
    const loadScreen = document.querySelector(`#loadscreen`);
    const loadScreenIsGone = !loadScreen || getComputedStyle(loadScreen).display === `none`;
    // Where the base layer is drawn depends on its type, so the map isn't looked at
    return loadScreenIsGone && window.location.hash.split(`/`).length > 3;
}), `the map`);

const getNumberOfGroups = (page) => page.evaluate(() => document.querySelectorAll(`.js-toggle-layer-panel`).length);

/**
 * Opens the groups of the layer tree until the check box of the layer shows up, and tells if it's checked
 */
const isCheckedInLayerTree = async (page) => {
    const selector = `input.js-show-layer-control[data-gc2-id="${LAYER}"]`;
    await page.click(`[href="#layer-content"]`);
    for (const toggle of await page.$$(`.js-toggle-layer-panel`)) {
        if (await page.$(selector)) break;
        await toggle.click();
        await helpers.sleep(500);
    }
    const checkbox = await page.$(selector);
    expect(checkbox, `layer ${LAYER} was not found in the layer tree`).to.not.be.null;
    return page.evaluate(e => e.checked, checkbox);
};

/**
 * Tells if the layer is marked as having data in the view in the layer tree (the eye icon), and if it's
 * shown in the legend. Both are set by the check of the layer that is done when it's loaded. The row of
 * the layer must be drawn, which isCheckedInLayerTree() takes care of.
 */
const getDataVisibility = (page) => page.evaluate((layer) => {
    const eye = document.querySelector(`[data-gc2-layer-key^="${layer}."] .js-tiles-contain-data`);
    const legend = document.querySelector(`#legend [data-gc2-id^="${layer}"]`);
    const legendRow = legend ? legend.parentElement.parentElement.parentElement : null;
    return {
        eye: !!eye && getComputedStyle(eye).display !== `none`,
        legend: !!legendRow && getComputedStyle(legendRow).display !== `none`
    };
}, LAYER);

/**
 * The base layers of the application, which are needed to make an anchor
 */
const getAvailableBaseLayers = async () => {
    const page = await browser.newPage();
    const loaded = helpers.waitForPageToLoad(page);
    await page.goto(APP_URL);
    await loaded;
    const baseLayers = await page.evaluate(() =>
        [...document.querySelectorAll(`.base-layer-item[data-gc2-base-id]`)].map(e => e.getAttribute(`data-gc2-base-id`)));
    await page.close();
    expect(baseLayers.length).to.be.at.least(2);
    return baseLayers;
};

const getAnchor = (baseLayer, layers = ``) => `#${baseLayer}/${VIEW.zoom}/${VIEW.x}/${VIEW.y}/${layers}`;

describe(`Start up`, () => {
    it(`shows the map before meta data is loaded when the URL has no anchor`, async () => {
        const page = await openApp(APP_URL);
        await waitForMap(page);
        await waitFor(() => page.metaIsRequested, `the request for meta data`);
        expect(await getNumberOfGroups(page)).to.equal(0);

        await page.releaseMeta();
        expect(await getNumberOfGroups(page)).to.be.above(0);
        expect(await getLayersInHash(page)).to.deep.equal([]);
        expect(page.layerRequests).to.deep.equal([]);
        expect(page.errors).to.deep.equal([]);
    });

    it(`shows the map before meta data is loaded when the URL has an anchor`, async () => {
        const baseLayer = (await getAvailableBaseLayers())[1];
        const page = await openApp(APP_URL + getAnchor(baseLayer));
        await waitForMap(page);
        await waitFor(() => page.metaIsRequested, `the request for meta data`);
        expect((await getView(page)).baseLayer).to.equal(baseLayer);
        await expectView(page, VIEW);
        expect(await getNumberOfGroups(page)).to.equal(0);

        // The view from the anchor must not be replaced by the extent of the schema when settings are loaded
        await page.releaseMeta();
        expect(await getNumberOfGroups(page)).to.be.above(0);
        expect((await getView(page)).baseLayer).to.equal(baseLayer);
        await expectView(page, VIEW);
        expect(await getLayersInHash(page)).to.deep.equal([]);
        expect(page.errors).to.deep.equal([]);
    });

    it(`switches on a layer from the anchor before meta data of the schema is loaded`, async () => {
        const baseLayer = (await getAvailableBaseLayers())[0];
        const page = await openApp(APP_URL + getAnchor(baseLayer, LAYER));
        await waitForMap(page);
        await waitFor(() => page.layerRequests.length > 0, `the layer to be requested`);
        expect(page.metaIsReleased).to.be.false;
        // The layer tree is built once, when all meta data is there
        expect(await getNumberOfGroups(page)).to.equal(0);

        await page.releaseMeta();
        expect(await isCheckedInLayerTree(page)).to.be.true;
        // The layer was loaded before the tree was built. Its data must be marked as visible anyway
        expect(await getDataVisibility(page)).to.deep.equal({eye: true, legend: true});
        expect(await getLayersInHash(page)).to.deep.equal([LAYER]);
        await expectView(page, VIEW);
        // The layer must not be requested again when the layer tree is rebuilt with all meta data
        expect(page.layerRequests.length).to.equal(1);
        expect(page.errors).to.deep.equal([]);
    });

    it(`switches on a vector layer from the anchor before meta data of the schema is loaded`, async () => {
        const baseLayer = (await getAvailableBaseLayers())[0];
        const page = await openApp(APP_URL + getAnchor(baseLayer, `v:${LAYER}`));
        await waitForMap(page);
        await waitFor(() => page.vectorRequests.length > 0, `the vector layer to be requested`);
        expect(page.metaIsReleased).to.be.false;
        // The layer tree is built once, when all meta data is there
        expect(await getNumberOfGroups(page)).to.equal(0);

        await page.releaseMeta();
        expect(await isCheckedInLayerTree(page)).to.be.true;
        expect(await getLayersInHash(page)).to.deep.equal([`v:${LAYER}`]);
        expect(page.vectorRequests.length).to.equal(1);
        expect(page.layerRequests).to.deep.equal([]);
        expect(page.errors).to.deep.equal([]);
    });

    it(`starts up when a layer in the anchor does not exist`, async () => {
        const baseLayer = (await getAvailableBaseLayers())[0];
        const page = await openApp(APP_URL + getAnchor(baseLayer, `${SCHEMA}.this_layer_does_not_exist,${LAYER}`));
        await waitForMap(page);
        await waitFor(() => page.layerRequests.length > 0, `the layer to be requested`);

        await page.releaseMeta();
        expect(await getNumberOfGroups(page)).to.be.above(0);
        expect(await isCheckedInLayerTree(page)).to.be.true;
        expect(await getLayersInHash(page)).to.include(LAYER);
        await expectView(page, VIEW);
        expect(page.errors).to.deep.equal([]);
    });

    it(`switches on activeLayers from a run-time configuration when the URL has no anchor`, async () => {
        const page = await openApp(`${APP_URL}?config=${CONFIG_FILE}`, {config: {activeLayers: [LAYER]}});
        await waitForMap(page);
        await waitFor(() => page.layerRequests.length > 0, `the layer to be requested`);
        expect(page.metaIsReleased).to.be.false;
        // The layer tree is built once, when all meta data is there
        expect(await getNumberOfGroups(page)).to.equal(0);

        await page.releaseMeta();
        expect(await isCheckedInLayerTree(page)).to.be.true;
        // The layer was loaded before the tree was built. Its data must be marked as visible anyway
        expect(await getDataVisibility(page)).to.deep.equal({eye: true, legend: true});
        expect(await getLayersInHash(page)).to.deep.equal([LAYER]);
        expect(page.layerRequests.length).to.equal(1);
        expect(page.errors).to.deep.equal([]);
    });

    it(`switches on activeLayers from a run-time configuration when the URL has an anchor`, async () => {
        const baseLayer = (await getAvailableBaseLayers())[1];
        const page = await openApp(`${APP_URL}?config=${CONFIG_FILE}${getAnchor(baseLayer)}`, {config: {activeLayers: [LAYER]}});
        await waitForMap(page);
        await waitFor(() => page.layerRequests.length > 0, `the layer to be requested`);
        expect(page.metaIsReleased).to.be.false;
        // The layer tree is built once, when all meta data is there
        expect(await getNumberOfGroups(page)).to.equal(0);

        await page.releaseMeta();
        expect(await isCheckedInLayerTree(page)).to.be.true;
        // The layer was loaded before the tree was built. Its data must be marked as visible anyway
        expect(await getDataVisibility(page)).to.deep.equal({eye: true, legend: true});
        expect(await getLayersInHash(page)).to.deep.equal([LAYER]);
        expect((await getView(page)).baseLayer).to.equal(baseLayer);
        await expectView(page, VIEW);
        expect(page.layerRequests.length).to.equal(1);
        expect(page.errors).to.deep.equal([]);
    });

    it(`applies a state snapshot from the URL`, async () => {
        const baseLayers = await getAvailableBaseLayers();
        const snapshot = {
            id: SNAPSHOT_ID,
            title: `Start up test`,
            anonymous: true,
            snapshot: {
                map: {baseLayer: baseLayers[1], layers: [LAYER], zoom: VIEW.zoom.toString(), x: VIEW.x.toString(), y: VIEW.y.toString()},
                modules: {layerTree: {activeLayers: [LAYER]}}
            }
        };
        // The snapshot has priority over the anchor
        const page = await openApp(`${APP_URL}?state=${SNAPSHOT_ID}#${baseLayers[0]}/5/10/56/`, {snapshot});
        await waitForMap(page);
        await waitFor(() => page.layerRequests.length > 0, `the layer to be requested`);
        expect(page.metaIsReleased).to.be.false;
        // The layer tree is built once, when all meta data is there
        expect(await getNumberOfGroups(page)).to.equal(0);

        await page.releaseMeta();
        expect(await isCheckedInLayerTree(page)).to.be.true;
        // The layer was loaded before the tree was built. Its data must be marked as visible anyway
        expect(await getDataVisibility(page)).to.deep.equal({eye: true, legend: true});
        expect(await getLayersInHash(page)).to.deep.equal([LAYER]);
        expect((await getView(page)).baseLayer).to.equal(baseLayers[1]);
        await expectView(page, VIEW);
        expect(page.layerRequests.length).to.equal(1);
        expect(page.errors).to.deep.equal([]);
    });

    it(`keeps the order of the layers in a state snapshot`, async function () {
        // The layers of the group the test layer is in, in the order the tree has without a snapshot
        const getLayersInGroupOfLayer = async (page) => {
            expect(await isCheckedInLayerTree(page)).to.be.a(`boolean`);
            return page.evaluate((layer) => {
                const group = document.querySelector(`input.js-show-layer-control[data-gc2-id="${layer}"]`).closest(`[data-gc2-group-id]`);
                return {
                    id: group.getAttribute(`data-gc2-group-id`),
                    layers: [...group.querySelectorAll(`input.js-show-layer-control`)].map(e => e.getAttribute(`data-gc2-id`))
                };
            }, LAYER);
        };
        let page = await openApp(APP_URL);
        await waitFor(() => page.metaIsRequested, `the request for meta data`);
        await page.releaseMeta();
        const group = await getLayersInGroupOfLayer(page);
        await page.close();
        // The order can only be turned around if the layer has others next to it
        if (group.layers.length < 2) this.skip();

        const reversed = [...group.layers].reverse();
        const baseLayers = await getAvailableBaseLayers();
        const snapshot = {
            id: SNAPSHOT_ID,
            title: `Start up test`,
            anonymous: true,
            snapshot: {
                map: {baseLayer: baseLayers[0], layers: [LAYER], zoom: VIEW.zoom.toString(), x: VIEW.x.toString(), y: VIEW.y.toString()},
                modules: {
                    layerTree: {
                        activeLayers: [LAYER],
                        order: [{id: group.id, children: reversed.map(id => ({id, type: `layer`}))}]
                    }
                }
            }
        };
        page = await openApp(`${APP_URL}?state=${SNAPSHOT_ID}`, {snapshot});
        await waitFor(() => page.layerRequests.length > 0, `the layer to be requested`);
        await page.releaseMeta();
        expect((await getLayersInGroupOfLayer(page)).layers).to.deep.equal(reversed);
        expect(page.errors).to.deep.equal([]);
    });

    it(`switches on a virtual layer in a state snapshot`, async () => {
        const baseLayers = await getAvailableBaseLayers();
        const [schema, table] = LAYER.split(`.`);
        const key = `virtual_layer.query${Date.now()}`;
        const sql = `SELECT * FROM "${schema}"."${table}" WHERE 1=1`;
        const snapshot = {
            id: SNAPSHOT_ID,
            title: `Start up test`,
            anonymous: true,
            snapshot: {
                map: {baseLayer: baseLayers[0], layers: [`v:${key}`], zoom: VIEW.zoom.toString(), x: VIEW.x.toString(), y: VIEW.y.toString()},
                modules: {
                    layerTree: {
                        activeLayers: [`v:${key}`],
                        virtualLayers: [{key, store: {db: helpers.DATABASE, sql, sqlEncoded: base64urlString(sql)}}]
                    }
                }
            }
        };
        const page = await openApp(`${APP_URL}?state=${SNAPSHOT_ID}`, {snapshot});
        await waitForMap(page);
        await waitFor(() => page.metaIsRequested, `the request for meta data`);
        // A virtual layer is made of the meta data of the layer it queries, so it waits for the tree
        await page.releaseMeta();
        await waitFor(() => page.vectorRequests.length > 0, `the virtual layer to be requested`);
        await helpers.sleep(1000);

        const checked = await page.evaluate(async (key) => {
            const selector = `input.js-show-layer-control[data-gc2-id="${key}"]`;
            for (const toggle of document.querySelectorAll(`.js-toggle-layer-panel`)) {
                if (document.querySelector(selector)) break;
                toggle.click();
                await new Promise(resolve => setTimeout(resolve, 500));
            }
            const checkbox = document.querySelector(selector);
            return checkbox ? checkbox.checked : `not in the layer tree`;
        }, key);
        expect(checked).to.be.true;
        expect(await getLayersInHash(page)).to.deep.equal([`v:${key}`]);
        expect(page.vectorRequests.length).to.equal(1);
        expect(page.errors).to.deep.equal([]);
    });

    it(`uses the fast start up with an anchor, but not for prints`, async () => {
        const baseLayer = (await getAvailableBaseLayers())[0];
        let page = await openApp(APP_URL + getAnchor(baseLayer));
        await waitFor(() => page.logs.some(l => l.indexOf(`fast init`) !== -1), `the start up to begin`);
        expect(page.logs).to.include(`Enable fast init`);
        await page.close();

        // A print is identified by the "k" parameter and needs the layer tree before the state is applied
        page = await openApp(`${APP_URL}?k=startup_test${getAnchor(baseLayer)}`);
        await waitFor(() => page.logs.some(l => l.indexOf(`fast init`) !== -1), `the start up to begin`);
        expect(page.logs).to.include(`Disable fast init`);
    });
});
