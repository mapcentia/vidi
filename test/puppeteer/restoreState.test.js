/**
 * Tests of the restoreStateOnStartup option: layers, view, base layer and layer filters from the
 * last visit are restored when the application starts without an anchor in the URL.
 *
 * Runs against a local Vidi (see test/helpers.js). The option is forced on or off in the browser, so
 * the tests don't depend on how it is set in config/config.js. The database is set with VIDI_TEST_DATABASE
 * and must have a published layer in the "public" schema, set with VIDI_TEST_LAYER (default public.punkt).
 */

const {expect} = require("chai");
const helpers = require("./../helpers");

const LAYER = process.env.VIDI_TEST_LAYER || `public.punkt`;
const APP_URL = `${helpers.PAGE_URL_BASE}app/${helpers.DATABASE}/public/`;
const STATE_STORE_KEY = `vidi-state-store`;
// Time for the layers to be switched on and for the state to be stored after the page is loaded
const SETTLE_TIME = 4000;

/**
 * Forces the restoreStateOnStartup option to a value, no matter what the configuration says
 */
const forceOption = (page, value) => page.evaluateOnNewDocument((value) => {
    let vidiConfig;
    Object.defineProperty(window, `vidiConfig`, {
        configurable: true,
        get() {
            return vidiConfig;
        },
        set(v) {
            vidiConfig = v;
            if (v && typeof v === `object`) {
                Object.defineProperty(v, `restoreStateOnStartup`, {
                    configurable: true,
                    get() {
                        return value;
                    },
                    set() {
                    }
                });
            }
        }
    });
}, value);

const newPage = async (restoreStateOnStartup) => {
    const page = await browser.newPage();
    await page.emulate(helpers.EMULATED_SCREEN);
    page.errors = [];
    page.on(`pageerror`, e => page.errors.push(e.message));
    if (typeof restoreStateOnStartup === `boolean`) {
        await forceOption(page, restoreStateOnStartup);
    }
    return page;
};

/**
 * Makes the page get a run-time configuration with the given content when it asks for the file
 */
const serveRunTimeConfig = async (page, fileName, content) => {
    // The service worker would answer the request, so it is taken out
    const client = await page.target().createCDPSession();
    await client.send(`Network.enable`);
    await client.send(`Network.setBypassServiceWorker`, {bypass: true});
    await page.setRequestInterception(true);
    page.on(`request`, request => {
        if (new URL(request.url()).pathname.endsWith(`/api/config/${helpers.DATABASE}/${fileName}`)) {
            request.respond({status: 200, contentType: `application/json`, body: JSON.stringify(content)});
        } else {
            request.continue();
        }
    });
};

/**
 * Loads the application in the page and waits until Vidi reports that it is loaded. The page is
 * emptied first, so going from one anchor to another is a real start up too.
 */
const load = async (page, url = APP_URL) => {
    await page.goto(`about:blank`);
    const loaded = helpers.waitForPageToLoad(page);
    await page.goto(url);
    await loaded;
    await helpers.sleep(SETTLE_TIME);
};

const getHashParts = (page) => decodeURIComponent(new URL(page.url()).hash).replace(`#`, ``).split(`/`);

const getLayersInHash = (page) => (getHashParts(page)[4] || ``).split(`,`).filter(l => l !== ``);

const getView = (page) => {
    const [baseLayer, zoom, x, y] = getHashParts(page);
    return {baseLayer, zoom: parseInt(zoom), x: parseFloat(x), y: parseFloat(y)};
};

const getStoredState = (page) => page.evaluate(async (key) => {
    const state = await localforage.getItem(key);
    return state ? JSON.parse(state) : {};
}, STATE_STORE_KEY);

const getAvailableBaseLayers = (page) => page.evaluate(() =>
    [...document.querySelectorAll(`.base-layer-item[data-gc2-base-id]`)].map(e => e.getAttribute(`data-gc2-base-id`)));

const switchLayerOn = async (page) => {
    const selector = `input.js-show-layer-control[data-gc2-id="${LAYER}"]`;
    await page.click(`[href="#layer-content"]`);
    // Groups are rendered lazily, so open them until the layer shows up
    for (const toggle of await page.$$(`.js-toggle-layer-panel`)) {
        if (await page.$(selector)) break;
        await toggle.click();
        await helpers.sleep(500);
    }
    const checkbox = await page.$(selector);
    expect(checkbox, `layer ${LAYER} was not found in the layer tree`).to.not.be.null;
    await checkbox.click();
    await helpers.sleep(2000);
    expect(getLayersInHash(page)).to.include(LAYER);
};

/**
 * Zooms in twice, so the view differs from the one the application starts with
 */
const changeView = async (page) => {
    for (let i = 0; i < 2; i++) {
        await page.evaluate(() => document.querySelector(`.leaflet-control-zoom-in`).click());
        await helpers.sleep(1000);
    }
    // The view is stored with a delay
    await helpers.sleep(1000);
};

const expectSameView = (actual, expected) => {
    expect(actual.zoom).to.equal(expected.zoom);
    expect(actual.x).to.be.closeTo(expected.x, 0.001);
    expect(actual.y).to.be.closeTo(expected.y, 0.001);
};

describe(`Restore state on start up`, () => {
    it(`restores active layers and the view when the URL has no anchor`, async () => {
        const page = await newPage(true);
        await load(page);
        const initialView = getView(page);

        await switchLayerOn(page);
        await changeView(page);
        const view = getView(page);
        expect(view.zoom).to.equal(initialView.zoom + 2);

        await load(page);
        expect(getLayersInHash(page)).to.include(LAYER);
        expectSameView(getView(page), view);
        expect((await getStoredState(page)).modules.layerTree.activeLayers).to.include(LAYER);
        expect(page.errors).to.deep.equal([]);
    });

    it(`restores active layers when the stored state has a list of modules`, async () => {
        // A state that has been through GC2 (a snapshot that was applied) can have an empty list where
        // the states of the modules are kept by name. What the modules store must not be lost then.
        const page = await newPage(true);
        await load(page);
        await page.evaluate(async (key) => {
            await localforage.setItem(key, JSON.stringify({map: {}, modules: [], mapView: {}}));
        }, STATE_STORE_KEY);

        await load(page);
        await switchLayerOn(page);
        expect((await getStoredState(page)).modules.layerTree.activeLayers).to.include(LAYER);

        await load(page);
        expect(getLayersInHash(page)).to.include(LAYER);
        expect(page.errors).to.deep.equal([]);
    });

    it(`restores the base layer when the URL has no anchor`, async () => {
        const page = await newPage(true);
        await load(page);
        const baseLayers = await getAvailableBaseLayers(page);
        expect(baseLayers.length).to.be.at.least(2);
        const target = baseLayers.find(id => id !== getView(page).baseLayer);

        await page.click(`[href="#baselayer-content"]`);
        await helpers.sleep(500);
        await page.click(`.base-layer-item[data-gc2-base-id="${target}"] input`);
        // The base layer may not be done loading here. It must be restored anyway
        await helpers.sleep(1000);
        expect(getView(page).baseLayer).to.equal(target);

        await load(page);
        expect(getView(page).baseLayer).to.equal(target);
        expect((await getStoredState(page)).mapView.baseLayer).to.equal(target);
        expect(page.errors).to.deep.equal([]);
    });

    it(`lets the anchor in the URL win over the stored state`, async () => {
        const page = await newPage(true);
        await load(page);
        const baseLayers = await getAvailableBaseLayers(page);
        const anchorBaseLayer = baseLayers[0];
        const otherBaseLayer = baseLayers.find(id => id !== anchorBaseLayer);

        // Leave a state behind that differs from the anchor in all parts
        await switchLayerOn(page);
        await changeView(page);
        if (otherBaseLayer) {
            await page.click(`[href="#baselayer-content"]`);
            await helpers.sleep(500);
            await page.click(`.base-layer-item[data-gc2-base-id="${otherBaseLayer}"] input`);
            await helpers.sleep(2000);
        }

        await load(page, `${APP_URL}#${anchorBaseLayer}/6/11.5/55.5/`);
        const view = getView(page);
        expect(view.baseLayer).to.equal(anchorBaseLayer);
        expectSameView(view, {zoom: 6, x: 11.5, y: 55.5});
        expect(getLayersInHash(page)).to.deep.equal([]);
        expect(page.errors).to.deep.equal([]);
    });

    it(`keeps the filters of the restored layers`, async () => {
        const page = await newPage(true);
        let filtersInRequests = [];
        page.on(`request`, request => {
            const url = new URL(request.url());
            const layers = url.searchParams.get(`layers`) || url.searchParams.get(`LAYERS`) || ``;
            const filters = url.searchParams.get(`filters`);
            if (/\/api\/(wms|v4\/ows)\//.test(url.pathname) && layers.indexOf(LAYER) !== -1 && filters) {
                filtersInRequests.push(Buffer.from(filters, `base64`).toString());
            }
        });
        await load(page);
        await switchLayerOn(page);

        // Put a filter on the layer the way the filter dialog stores it
        const filter = {match: `any`, columns: [{fieldname: `gid`, expression: `=`, value: `1`, restriction: false}]};
        await page.evaluate(async (key, layer, filter) => {
            const state = JSON.parse(await localforage.getItem(key));
            state.modules.layerTree.arbitraryFilters = {[layer]: filter};
            await localforage.setItem(key, JSON.stringify(state));
        }, STATE_STORE_KEY, LAYER, filter);

        // The filter must survive more than one start up
        for (let i = 0; i < 2; i++) {
            filtersInRequests = [];
            await load(page);
            const stored = (await getStoredState(page)).modules.layerTree;
            expect(stored.activeLayers).to.include(LAYER);
            expect(stored.arbitraryFilters[LAYER]).to.deep.equal(filter);
            expect(filtersInRequests.length, `no WMS request with a filter was made for ${LAYER}`).to.be.above(0);
            expect(JSON.parse(filtersInRequests[0])[LAYER]).to.deep.equal([`"gid" = 1`]);
        }
        expect(page.errors).to.deep.equal([]);
    });

    [true, false].forEach(value => {
        it(`can be turned ${value ? `on` : `off`} in a run-time configuration`, async () => {
            // The option is not forced here, so the value comes from the configuration
            const page = await newPage();
            const fileName = `restore_state_test.json`;
            const url = `${APP_URL}?config=${fileName}`;
            await serveRunTimeConfig(page, fileName, {restoreStateOnStartup: value});
            await load(page, url);
            expect(await page.evaluate(() => window.vidiConfig.restoreStateOnStartup)).to.equal(value);
            const initialView = getView(page);

            await switchLayerOn(page);
            await changeView(page);
            const view = getView(page);

            await load(page, url);
            expect(await page.evaluate(() => window.vidiConfig.restoreStateOnStartup)).to.equal(value);
            if (value) {
                expect(getLayersInHash(page)).to.include(LAYER);
                expectSameView(getView(page), view);
            } else {
                expect(getLayersInHash(page)).to.deep.equal([]);
                expectSameView(getView(page), initialView);
            }
            expect(page.errors).to.deep.equal([]);
        });
    });

    it(`restores nothing when the option is off`, async () => {
        const page = await newPage(false);
        await load(page);
        const initialView = getView(page);

        await switchLayerOn(page);
        await changeView(page);

        await load(page);
        expect(getLayersInHash(page)).to.deep.equal([]);
        expectSameView(getView(page), initialView);
        expect(page.errors).to.deep.equal([]);
    });
});
