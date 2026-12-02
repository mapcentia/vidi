/**
 * Tests of layers shown as WebGL: the filters of the layer follow when the type is changed, the tools of
 * the layer are there, and the layer can be loaded dynamically (only the features in the view).
 *
 * Runs against a local Vidi (see test/helpers.js) with the layer set with VIDI_TEST_LAYER (default
 * public.punkt), which must be available as WebGL and have a "gid" field. The tests are skipped if the
 * browser has no WebGL 2, which MapLibre GL JS needs.
 */

const {expect} = require("chai");
const helpers = require("./../helpers");

const LAYER = process.env.VIDI_TEST_LAYER || `public.punkt`;
const APP_URL = `${helpers.PAGE_URL_BASE}app/${helpers.DATABASE}/public/`;
const STATE_STORE_KEY = `vidi-state-store`;
const ROW = `[data-gc2-layer-key^="${LAYER}."]`;
const FILTER = {match: `any`, columns: [{fieldname: `gid`, expression: `>`, value: `0`, restriction: false}]};

const base64urlDecode = (string) => Buffer.from(string.replace(/-/g, `+`).replace(/_/g, `/`), `base64`).toString();

/**
 * Opens the application with restoreStateOnStartup on, so a filter put in the stored state is used at the
 * next start up. The SQL statements sent are collected on the page.
 */
const newPage = async () => {
    const page = await browser.newPage();
    await page.emulate(helpers.EMULATED_SCREEN);
    page.errors = [];
    page.statements = [];
    page.on(`pageerror`, e => page.errors.push(e.message));
    page.on(`request`, request => {
        if (/\/api\/(v4\/)?sql/.test(request.url()) && request.method() === `POST`) {
            try {
                const body = JSON.parse(request.postData());
                page.statements.push({
                    format: body.output_format || body.format,
                    sql: (body.base64 ? base64urlDecode(body.q) : body.q).replace(/\s+/g, ` `)
                });
            } catch (e) {
            }
        }
    });
    await page.evaluateOnNewDocument(() => {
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
                            return true;
                        },
                        set() {
                        }
                    });
                }
            }
        });
    });
    return page;
};

const load = async (page, url) => {
    await page.goto(`about:blank`);
    const loaded = helpers.waitForPageToLoad(page);
    await page.goto(url);
    await loaded;
    await page.waitForSelector(`.js-toggle-layer-panel`, {timeout: 30000});
    await helpers.sleep(3000);
};

const hasWebGL = (page) => page.evaluate(() => {
    try {
        return typeof window.maplibregl === `object` && !!document.createElement(`canvas`).getContext(`webgl2`);
    } catch (e) {
        return false;
    }
});

/**
 * Opens the groups of the layer tree until the row of the layer is drawn
 */
const openRow = (page) => page.evaluate(async (row) => {
    document.querySelector(`[href="#layer-content"]`).click();
    for (const toggle of document.querySelectorAll(`.js-toggle-layer-panel`)) {
        if (document.querySelector(row)) break;
        toggle.click();
        await new Promise(resolve => setTimeout(resolve, 400));
    }
    return !!document.querySelector(row);
}, ROW);

const switchToWebGL = async (page) => {
    await page.evaluate((row) => document.querySelector(`${row} .js-layer-type-selector[data-layer-type="webgl"]`).click(), ROW);
};

const getTools = (page) => page.evaluate((row) => {
    const container = document.querySelector(row);
    const isShown = (selector) => {
        const e = container.querySelector(selector);
        return !!e && getComputedStyle(e).display !== `none`;
    };
    return {
        moreToolsIsEnabled: !container.querySelector(`.js-settings-panel-btn`).disabled,
        filters: isShown(`.js-toggle-filters`),
        style: isShown(`.js-toggle-style`),
        search: isShown(`.js-toggle-search`),
        download: isShown(`.js-toggle-download`),
        loadStrategy: isShown(`.js-toggle-load-strategy`)
    };
}, ROW);

/**
 * Starts with the layer on as raster tiles and a filter on it, and switches it to WebGL
 */
const openAsWebGLWithFilter = async (page, test) => {
    await load(page, `${APP_URL}#osm/11/9.9/57.05/${LAYER}`);
    if (!(await hasWebGL(page))) {
        console.log(`      Skipped: the browser has no WebGL 2`);
        await browser.close();
        test.skip();
    }
    // A filter on the layer the way the filter dialog stores it
    await page.evaluate(async (key, layer, filter) => {
        const state = JSON.parse(await localforage.getItem(key));
        state.modules.layerTree.arbitraryFilters = {[layer]: filter};
        state.modules.layerTree.activeLayers = [layer];
        await localforage.setItem(key, JSON.stringify(state));
    }, STATE_STORE_KEY, LAYER, FILTER);
    await load(page, APP_URL);
    expect(await openRow(page), `layer ${LAYER} was not found in the layer tree`).to.be.true;
    page.statements = [];
    await switchToWebGL(page);
};

describe(`WebGL layers`, () => {
    it(`keeps the filter of the layer when it's switched from raster tiles to WebGL`, async function () {
        const page = await newPage();
        await openAsWebGLWithFilter(page, this);
        await helpers.sleep(3000);

        const streamed = page.statements.filter(s => s.format === `ndjson`);
        expect(streamed.length, `the features were not asked for`).to.equal(1);
        expect(streamed[0].sql).to.contain(`"gid" > 0`);
        expect(decodeURIComponent(await page.evaluate(() => window.location.hash))).to.contain(`w:${LAYER}`);
        expect(page.errors).to.deep.equal([]);
    });

    it(`has the tools of the layer ready while the features are loaded`, async function () {
        const page = await newPage();
        await openAsWebGLWithFilter(page, this);
        // Before, the tools were set up when all features were loaded
        await helpers.sleep(200);

        expect(await getTools(page)).to.deep.equal({
            moreToolsIsEnabled: true,
            filters: true,
            style: true,
            search: true,
            download: true,
            loadStrategy: true
        });
        expect(page.errors).to.deep.equal([]);
    });

    it(`loads the features in the view when dynamic load is on, and again when the map is moved`, async function () {
        const page = await newPage();
        await openAsWebGLWithFilter(page, this);
        await helpers.sleep(3000);

        page.statements = [];
        await page.evaluate((row) => document.querySelector(`${row} .js-layer-settings-load-strategy input[type="checkbox"]`).click(), ROW);
        await helpers.sleep(3000);
        let streamed = page.statements.filter(s => s.format === `ndjson`);
        expect(streamed.length, `the features were not asked for again`).to.equal(1);
        // The view is in the statement, and the filter is still there
        expect(streamed[0].sql).to.match(/ST_MakeEnvelope \(-?[\d.]+, -?[\d.]+, -?[\d.]+, -?[\d.]+, 4326\)/);
        expect(streamed[0].sql).to.not.contain(`{minX}`);
        expect(streamed[0].sql).to.contain(`"gid" > 0`);
        const firstEnvelope = streamed[0].sql.match(/ST_MakeEnvelope \(([^)]*)\)/)[1];

        // Out of the area that was loaded, which is the view and a margin around it
        page.statements = [];
        for (let i = 0; i < 3; i++) {
            await page.mouse.move(1400, 600);
            await page.mouse.down();
            await page.mouse.move(500, 300, {steps: 10});
            await page.mouse.up();
            await helpers.sleep(1000);
        }
        await helpers.sleep(2000);
        streamed = page.statements.filter(s => s.format === `ndjson`);
        expect(streamed.length, `the features were not asked for after the map was moved`).to.be.above(0);
        expect(streamed[streamed.length - 1].sql.match(/ST_MakeEnvelope \(([^)]*)\)/)[1]).to.not.equal(firstEnvelope);
        expect(page.errors).to.deep.equal([]);
    });
});
