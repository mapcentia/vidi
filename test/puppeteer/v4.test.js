/**
 * Tests of the parts of Vidi that are moved to the v4 API of GC2 (see MIGRATION_V4.md): the options of
 * GC2, meta data, the map view of a schema, SQL, legends, map images and the reading of state snapshots. The browser must fetch them from GC2 itself, and no longer
 * through the proxies of Vidi.
 *
 * Runs against a local Vidi (see test/helpers.js). Signing in is not covered here: it takes the sign in
 * page of a real GC2.
 */

const {expect} = require("chai");
const helpers = require("./../helpers");

const LAYER = process.env.VIDI_TEST_LAYER || `public.punkt`;
const SCHEMA = `public`;
const APP_URL = `${helpers.PAGE_URL_BASE}app/${helpers.DATABASE}/${SCHEMA}/`;

const openApp = async (url = APP_URL) => {
    const page = await browser.newPage();
    await page.emulate(helpers.EMULATED_SCREEN);
    page.errors = [];
    page.requests = [];
    page.on(`pageerror`, e => page.errors.push(e.message));
    page.on(`requestfinished`, request => {
        const url = new URL(request.url());
        page.requests.push({
            // True for requests to Vidi itself, false for requests to GC2 and others
            toVidi: url.origin === new URL(helpers.PAGE_URL_BASE).origin,
            path: decodeURIComponent(url.pathname),
            method: request.method(),
            status: request.response().status()
        });
    });
    const loaded = helpers.waitForPageToLoad(page);
    await page.goto(url);
    await loaded;
    // The layer tree is built when meta data has arrived
    await page.waitForSelector(`.js-toggle-layer-panel`, {timeout: 30000});
    await helpers.sleep(1000);
    return page;
};

const getGc2Host = (page) => page.evaluate(() => window.gc2host);

describe(`The v4 API of GC2`, () => {
    it(`is told where GC2 is by Vidi`, async () => {
        const page = await openApp();
        const host = await getGc2Host(page);
        expect(host).to.match(/^https?:\/\/[^/]+$/);
        expect(page.requests.some(r => r.toVidi && r.path === `/api/gc2/host` && r.status === 200)).to.be.true;
    });

    it(`fetches options, meta data and the map view from GC2 and not through the proxies`, async () => {
        const page = await openApp();
        const toGc2 = page.requests.filter(r => !r.toVidi && r.method === `GET`).map(r => r.path);
        expect(toGc2).to.include(`/api/v4/options`);
        expect(toGc2).to.include(`/api/v4/map/database/${helpers.DATABASE}/schema/${SCHEMA}`);
        expect(toGc2.some(path => path.indexOf(`/api/v4/meta/database/${helpers.DATABASE}/`) === 0), `no request for meta data`).to.be.true;

        const toProxies = page.requests.filter(r => r.toVidi && /^\/api\/(meta|setting|baselayer)(\/|$)/.test(r.path)).map(r => r.path);
        expect(toProxies).to.deep.equal([]);
        // Without a token the requests are simple ones, which need no preflight
        expect(page.requests.filter(r => !r.toVidi && r.method === `OPTIONS` && r.path.indexOf(`/api/v4/`) === 0)).to.deep.equal([]);
        expect(page.errors).to.deep.equal([]);
    });

    it(`sets up the base layers and the options from GC2`, async () => {
        const page = await openApp();
        const result = await page.evaluate(() => ({
            baseLayers: (window.setBaseLayers || []).map(layer => layer.id),
            inSwitcher: [...document.querySelectorAll(`.base-layer-item[data-gc2-base-id]`)].length,
            options: typeof window.gc2Options
        }));
        expect(result.baseLayers.length).to.be.above(0);
        expect(result.inSwitcher).to.be.above(0);
        expect(result.options).to.equal(`object`);
    });

    it(`builds the layer tree of the meta data from GC2`, async () => {
        const page = await openApp();
        const host = await getGc2Host(page);
        // The layers GC2 has, asked the way the browser does
        const relations = await page.evaluate(async (url) => Object.keys((await (await fetch(url)).json()).relations),
            `${host}/api/v4/meta/database/${helpers.DATABASE}/${SCHEMA}`);
        expect(relations.length).to.be.above(0);

        const inTree = await page.evaluate(async () => {
            await document.querySelector(`[href="#layer-content"]`).click();
            for (const toggle of document.querySelectorAll(`.js-toggle-layer-panel`)) {
                toggle.click();
                await new Promise(resolve => setTimeout(resolve, 300));
            }
            return [...document.querySelectorAll(`#layers input.js-show-layer-control`)].map(e => e.getAttribute(`data-gc2-id`));
        });
        expect(inTree.length).to.be.above(0);
        // Layers without a group are not shown, so the tree can have fewer than GC2
        inTree.forEach(key => expect(relations).to.include(key));
        expect(page.errors).to.deep.equal([]);
    });

    it(`sends the SQL of a vector layer and its legend to GC2 and not through the proxies`, async () => {
        const page = await openApp(`${APP_URL}#osm/11/9.9/57.05/v:${LAYER}`);
        await helpers.sleep(3000);
        const toGc2 = page.requests.filter(r => !r.toVidi);
        const sql = toGc2.filter(r => r.method === `POST` && r.path.indexOf(`/api/v4/sql`) === 0);
        expect(sql.length, `no SQL request to GC2`).to.equal(1);
        expect(sql[0].status).to.equal(200);
        expect(toGc2.some(r => r.method === `GET` && r.path.indexOf(`/api/v4/legends/database/${helpers.DATABASE}/`) === 0), `no legend request to GC2`).to.be.true;

        const toProxies = page.requests.filter(r => r.toVidi && /^\/api\/(sql|legend)(\/|$)/.test(r.path)).map(r => r.path);
        expect(toProxies).to.deep.equal([]);
        // The features are drawn, and the layer is in the legend
        const drawn = await page.evaluate(() => document.querySelectorAll(`.leaflet-pane path.leaflet-interactive, .leaflet-marker-pane > *`).length);
        expect(drawn).to.be.above(0);
        expect(await page.evaluate(() => document.querySelectorAll(`#legend .legend-img`).length)).to.be.above(0);
        expect(page.errors).to.deep.equal([]);
    });

    it(`fetches the map images of an open layer from GC2 and not through the proxy`, async () => {
        const page = await openApp(`${APP_URL}#osm/11/9.9/57.05/${LAYER}`);
        await helpers.sleep(3000);
        const images = page.requests.filter(r => r.method === `GET` && /\/(api\/v4\/ows|api\/v4\/mapcache|api\/wms|api\/mapcache)\//.test(r.path));
        expect(images.length, `no request for a map image`).to.be.above(0);
        images.forEach(image => {
            expect(image.toVidi, `${image.path} went through the proxy`).to.be.false;
            expect(image.status).to.equal(200);
        });
        // The image is read to tell if the layer has data in the view, which takes an image loaded with CORS
        const hasData = await page.evaluate(async (layer) => {
            await document.querySelector(`[href="#layer-content"]`).click();
            for (const toggle of document.querySelectorAll(`.js-toggle-layer-panel`)) {
                if (document.querySelector(`[data-gc2-layer-key^="${layer}."]`)) break;
                toggle.click();
                await new Promise(resolve => setTimeout(resolve, 400));
            }
            const eye = document.querySelector(`[data-gc2-layer-key^="${layer}."] .js-tiles-contain-data`);
            return !!eye && getComputedStyle(eye).display !== `none`;
        }, LAYER);
        expect(hasData, `the layer is not marked as having data in the view`).to.be.true;
        expect(page.errors).to.deep.equal([]);
    });

    it(`starts at the map view of the schema`, async function () {
        const page = await openApp();
        const host = await getGc2Host(page);
        const view = await page.evaluate(async (url) => (await fetch(url)).json(),
            `${host}/api/v4/map/database/${helpers.DATABASE}/schema/${SCHEMA}`);
        // The schema has no map view set
        if (!Array.isArray(view.extent)) this.skip();

        const [, , x, y] = decodeURIComponent(await page.evaluate(() => window.location.hash)).replace(`#`, ``).split(`/`);
        // The map is zoomed to the extent, so its center is the middle of it
        expect(parseFloat(x)).to.be.closeTo((view.extent[0] + view.extent[2]) / 2, 0.05);
        expect(parseFloat(y)).to.be.closeTo((view.extent[1] + view.extent[3]) / 2, 0.05);
    });

    it(`reads a state snapshot of a shared link from GC2 and not through the proxy`, async () => {
        // A snapshot of the browser is made through the proxy of Vidi, as nobody is signed in
        const page = await openApp(`${APP_URL}#osm/13/9.9/57.05/`);
        await page.waitForSelector(`.js-browser-owned input.form-control`, {timeout: 10000});
        await page.evaluate(() => {
            const input = document.querySelector(`.js-browser-owned input.form-control`);
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, `value`).set.call(input, `Shared`);
            input.dispatchEvent(new Event(`input`, {bubbles: true}));
        });
        const created = page.waitForResponse(response => response.request().method() === `POST` &&
            response.url().indexOf(`/api/state-snapshots/`) !== -1);
        await page.evaluate(() => document.querySelector(`.js-browser-owned button.btn-primary`).click());
        const {id} = await (await created).json();
        expect(id).to.match(/^state_snapshot_/);

        // Everybody can open the link
        const context = await browser.createIncognitoBrowserContext();
        const visitor = await context.newPage();
        await visitor.emulate(helpers.EMULATED_SCREEN);
        const requests = [];
        visitor.on(`requestfinished`, request => {
            if (request.url().indexOf(id) !== -1 && request.method() === `GET` && request.resourceType() !== `document`) {
                requests.push({toVidi: new URL(request.url()).origin === new URL(helpers.PAGE_URL_BASE).origin,
                    path: new URL(request.url()).pathname, status: request.response().status()});
            }
        });
        await visitor.goto(`${APP_URL}?state=${id}`);
        await visitor.waitForFunction(() => decodeURIComponent(window.location.hash).indexOf(`/13/9.9/57.05`) !== -1, {timeout: 30000});
        expect(requests).to.deep.equal([{toVidi: false, path: `/api/v4/keyvalue/database/${helpers.DATABASE}/${id}`, status: 200}]);
        await context.close();
    });
});
