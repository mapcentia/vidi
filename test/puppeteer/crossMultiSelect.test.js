/**
 * Tests of the selected style of features in the pop-up of crossMultiSelect.
 *
 * With crossMultiSelect a click in the map opens one pop-up with an accordion of the features of all
 * layers at the point. The feature opened in the accordion is dashed, and it becomes solid again when
 * it's closed or another feature is opened. This must work the same for the four layer types: raster
 * tile, vector, vector tile (MVT) and WebGL.
 *
 * Runs against a local Vidi (see test/helpers.js) with the layer set with VIDI_TEST_LAYER (default
 * public.punkt). The layer must have a geometry, and no more than MAX_FEATURES features, as all of
 * them are loaded when the layer is shown as vector and WebGL.
 *
 * The test doesn't depend on how the layer is set up in GC2: the meta data is changed in the browser
 * (and only there), so the layer can be shown as all four types.
 *
 * Vidi doesn't load in the Chromium bundled with Puppeteer 2, so a newer browser must be set with
 * PUPPETEER_EXECUTABLE_PATH. The vector tile and WebGL layers are drawn by MapLibre GL JS, and those
 * tests are skipped if the browser has no WebGL 2.
 */

const {expect} = require("chai");
const helpers = require("./../helpers");

const LAYER = process.env.VIDI_TEST_LAYER || `public.punkt`;
const APP_URL = `${helpers.PAGE_URL_BASE}app/${helpers.DATABASE}/public/`;
const MAX_FEATURES = 5000;
const ZOOM = 18;
const LOAD_TIMEOUT = 45000;

const TYPES = [
    {prefix: ``, name: `raster tile`, maplibre: false},
    {prefix: `v:`, name: `vector`, maplibre: false},
    {prefix: `mvt:`, name: `vector tile`, maplibre: true},
    {prefix: `w:`, name: `WebGL`, maplibre: true},
];

const getJson = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} (${url})`);
    return response.json();
};

const sql = async (q) => {
    const result = await getJson(`${helpers.API_URL}/sql/${helpers.DATABASE}?srs=4326&q=${encodeURIComponent(q)}`);
    if (!result.success) throw new Error(result.message || `SQL failed: ${q}`);
    return result.features.map(feature => feature.properties);
};

/**
 * Runs in the page before any of its scripts. It lets the layer be shown as all four types with all
 * of its features, and keeps a reference to the Leaflet map.
 */
const instrument = (layerKey, maxFeatures) => {
    const patch = (json) => {
        try {
            if (json && Array.isArray(json.data)) {
                json.data.forEach(layer => {
                    if (layer && layer.f_table_schema + `.` + layer.f_table_name === layerKey && `meta` in layer) {
                        const meta = JSON.parse.original(layer.meta || `{}`) || {};
                        meta.vidi_layer_type = `t,v,mvt,w`;
                        meta.max_features = maxFeatures;
                        layer.meta = JSON.stringify(meta);
                    }
                });
            }
        } catch (e) {
        }
        return json;
    };
    // The meta data is parsed with one of these, depending on how it's fetched
    const parse = JSON.parse;
    JSON.parse = function (...args) {
        return patch(parse.apply(this, args));
    };
    JSON.parse.original = parse;
    const json = Response.prototype.json;
    Response.prototype.json = function () {
        return json.call(this).then(patch);
    };

    const timer = setInterval(() => {
        if (window.L && window.L.Map) {
            clearInterval(timer);
            window.L.Map.addInitHook(function () {
                window.__testMap = this;
            });
        }
    }, 1);
};

const openApp = async (url) => {
    const page = await browser.newPage();
    await page.emulate(helpers.EMULATED_SCREEN);
    page.errors = [];
    page.on(`pageerror`, error => page.errors.push(error.message));
    page.on(`dialog`, async dialog => {
        page.errors.push(`dialog: ` + dialog.message());
        await dialog.dismiss();
    });
    await page.evaluateOnNewDocument(instrument, LAYER, MAX_FEATURES + 1);
    const loaded = helpers.waitForPageToLoad(page);
    await page.goto(url);
    // An old browser never gets Vidi loaded. Fail with a reason instead of waiting for the timeout of the test.
    let timer;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Vidi was not loaded within ${LOAD_TIMEOUT / 1000} seconds. ` +
            `The Chromium bundled with Puppeteer may be too old: set PUPPETEER_EXECUTABLE_PATH to a newer browser. Page errors: ${page.errors.join(`; `) || `none`}`)), LOAD_TIMEOUT);
    });
    try {
        await Promise.race([loaded, timeout]);
    } finally {
        clearTimeout(timer);
    }
    return page;
};

/**
 * MapLibre GL JS needs WebGL 2, which the browser may not have
 */
const canRunMaplibre = (page) => page.evaluate(() => {
    try {
        return typeof window.maplibregl === `object` && !!document.createElement(`canvas`).getContext(`webgl2`);
    } catch (e) {
        return false;
    }
});

/**
 * Number of features drawn by Leaflet with a dashed line
 */
const countDashed = (page) => page.evaluate(() =>
    document.querySelectorAll(`.leaflet-container svg path[stroke-dasharray]`).length);

const getAccordionTitles = (page) => page.evaluate(() =>
    [...document.querySelectorAll(`.vector-feature-info-panel .accordion-button`)].map(e => e.innerText.trim()));

const toggleAccordionItem = async (page, index) => {
    await page.evaluate((index) => document.querySelectorAll(`.vector-feature-info-panel .accordion-button`)[index].click(), index);
    // The style is set when the animation of the accordion is done
    await helpers.sleep(1200);
};

/**
 * Skips the running test. The browser is closed first: the hook which closes it (see bootstrap.js)
 * is not run for a skipped test by all versions of Mocha, and an open browser keeps the test run alive.
 */
const skip = async (test, reason) => {
    console.log(`      Skipped: ${reason}`);
    try {
        await browser.close();
    } catch (e) {
    }
    test.skip();
};

describe(`crossMultiSelect`, () => {
    let target = false, skipReason = false;

    before(async () => {
        // The test clicks on real features and needs the SQL and the tiles of a real GC2
        if (helpers.USES_FAKE_GC2) {
            skipReason = `needs a real GC2 (set VIDI_TEST_URL to a Vidi that has one)`;
            return;
        }
        const [schema, table] = LAYER.split(`.`);
        const meta = await getJson(`${helpers.API_URL}/meta/${helpers.DATABASE}/${schema}`);
        const layer = (meta.data || []).find(l => l.f_table_schema === schema && l.f_table_name === table);
        if (!layer || !layer.f_geometry_column) {
            skipReason = `layer ${LAYER} was not found in ${helpers.DATABASE} or has no geometry (set VIDI_TEST_LAYER)`;
            return;
        }
        const geom = `"${layer.f_geometry_column}"`;
        const count = parseInt((await sql(`SELECT count(*) AS n FROM ${LAYER}`))[0].n);
        if (count === 0 || count > MAX_FEATURES) {
            skipReason = `layer ${LAYER} has ${count} features, it must have between 1 and ${MAX_FEATURES}`;
            return;
        }
        // A point which is on the feature for all geometry types
        target = (await sql(`SELECT ST_X(p) AS x, ST_Y(p) AS y FROM (SELECT ST_PointOnSurface(ST_Transform(${geom}, 4326)) AS p FROM ${LAYER} WHERE ${geom} IS NOT NULL LIMIT 1) AS q`))[0];
        if (!target || target.x === null) skipReason = `layer ${LAYER} has no features with a geometry`;
    });

    TYPES.forEach(type => {
        it(`dashes only the feature opened in the pop-up of a ${type.name} layer`, async function () {
            if (skipReason) await skip(this, skipReason);
            const page = await openApp(`${APP_URL}#osm/${ZOOM}/${target.x}/${target.y}/${type.prefix}${LAYER}`);
            if (type.maplibre && !(await canRunMaplibre(page))) {
                await skip(this, `the browser can't run MapLibre GL JS (no WebGL 2)`);
            }
            // The layer is shown as the type asked for
            expect(decodeURIComponent(new URL(page.url()).hash).split(`/`)[4].split(`,`)).to.include(type.prefix + LAYER);

            await page.evaluate(() => {
                window.vidiConfig.crossMultiSelect = true;
                // Feature info on click, which the tile layers are queried through
                const info = document.querySelector(`[data-module-id="infoClick"]`);
                if (info) info.click();
            });
            // Lets the layer load and draw
            await helpers.sleep(5000);

            const dashedBefore = await countDashed(page);
            const point = await page.evaluate((lng, lat) => {
                const map = window.__testMap;
                const rect = map.getContainer().getBoundingClientRect();
                const p = map.latLngToContainerPoint([lat, lng]);
                return {x: rect.left + p.x, y: rect.top + p.y};
            }, target.x, target.y);
            await page.mouse.click(point.x, point.y);
            await page.waitForFunction(() => document.querySelectorAll(`.vector-feature-info-panel .accordion-button`).length > 0, {timeout: 20000});
            // Tile layers are queried on the server, so more features may be on their way
            await helpers.sleep(2000);

            const titles = await getAccordionTitles(page);
            expect(titles.length, `no features in the pop-up`).to.be.at.least(1);
            expect(await countDashed(page), `a feature is dashed before any is opened`).to.equal(dashedBefore);

            await toggleAccordionItem(page, 0);
            expect(await countDashed(page), `the opened feature is not dashed`).to.equal(dashedBefore + 1);

            let opened = 0;
            if (titles.length > 1) {
                // Opening another feature closes the first one
                opened = 1;
                await toggleAccordionItem(page, opened);
                expect(await countDashed(page), `the feature closed by opening another is still dashed`).to.equal(dashedBefore + 1);
            }

            await toggleAccordionItem(page, opened);
            expect(await countDashed(page), `the closed feature is still dashed`).to.equal(dashedBefore);

            expect(page.errors).to.deep.equal([]);
        });
    });
});
