/**
 * Tests of the sign in of a Vidi that is embedded in another page, where the user is signed in at the
 * external OpenID provider of GC2 already: the page hands Vidi a token of the provider with the embed API
 * (public/js/embed.js), and Vidi trades it for a token of GC2.
 *
 * Runs against a local Vidi with the fake GC2 (see test/helpers.js), which trades one token it knows.
 */

const http = require("http");
const {expect} = require("chai");
const helpers = require("./../helpers");

const APP_URL = `${helpers.PAGE_URL_BASE}app/${helpers.DATABASE}/public/?readyCallback=map1`;
// The page Vidi is embedded in is served by the test itself, on another origin than Vidi: the same host
// and another port. It must be a local address, as the browser lets no other page embed a local one, and
// the same host, as the puppeteer of the tests can't look into a frame from another site.
let portal;
let portalUrl;
const PORTAL_PAGE = `<!doctype html><html><body>
    <script src="${helpers.PAGE_URL_BASE}js/embed.js"></script>
    <script>
        window.results = [];
        window.expired = 0;
        embedApi.signedIn["map1"] = (result) => window.results.push(result);
        embedApi.signInExpired["map1"] = () => window.expired++;
    </script>
    <iframe name="map1" src="${APP_URL}" style="width: 1200px; height: 800px"></iframe>
</body></html>`;
const PROVIDER_TOKEN = `fake-provider-token`;
const SETTLE_TIME = 6000;

const open = async () => {
    const page = await browser.newPage();
    await page.emulate(helpers.EMULATED_SCREEN);
    await page.goto(portalUrl);
    await helpers.sleep(SETTLE_TIME);
    return page;
};

const getFrame = (page) => page.frames().find(frame => frame.url().indexOf(`readyCallback=map1`) !== -1);

const getState = async (page) => ({
    ...(await getFrame(page).evaluate(() => ({
        button: (document.querySelector(`.gc2-session-btn-text`)?.textContent || ``).trim(),
        hasTokens: !!localStorage.getItem(`gc2_tokens`)
    }))),
    results: await page.evaluate(() => window.results)
});

describe("Sign in of an embedded Vidi", () => {
    before((done) => {
        portal = http.createServer((req, res) => {
            res.writeHead(200, {'Content-Type': `text/html`});
            res.end(PORTAL_PAGE);
        }).listen(0, `127.0.0.1`, () => {
            portalUrl = `http://127.0.0.1:${portal.address().port}/`;
            done();
        });
    });

    after((done) => {
        portal.close(done);
    });

    it("signs the user in with a token of the provider", async () => {
        const page = await open();
        expect((await getState(page)).hasTokens).to.equal(false);
        await page.evaluate((token) => embedApi.signIn(token, `map1`), PROVIDER_TOKEN);
        await helpers.sleep(4000);
        const state = await getState(page);
        expect(state.results).to.have.lengthOf(1);
        expect(state.results[0].success).to.equal(true);
        expect(state.results[0].user.userName).to.equal(helpers.DATABASE);
        expect(JSON.stringify(state.results[0])).to.not.contain(`eyJ`);
        expect(state.hasTokens).to.equal(true);
        expect(state.button).to.equal(helpers.DATABASE);

        await page.evaluate(() => embedApi.signOut(`map1`));
        await helpers.sleep(3000);
        const after = await getState(page);
        expect(after.hasTokens).to.equal(false);
        expect(after.button).to.not.equal(helpers.DATABASE);
        await page.close();
    });

    it("tells the page when GC2 doesn't take the token, and leaves the user as nobody", async () => {
        const page = await open();
        await page.evaluate(() => embedApi.signIn(`not-a-token-gc2-knows`, `map1`));
        await helpers.sleep(4000);
        const state = await getState(page);
        expect(state.results).to.have.lengthOf(1);
        expect(state.results[0].success).to.equal(false);
        expect(state.results[0].status).to.equal(400);
        expect(state.results[0].error).to.equal(`invalid_grant`);
        expect(state.hasTokens).to.equal(false);
        await page.close();
    });

    it("takes a token from nobody else than the page it's embedded in", async () => {
        const page = await open();
        await getFrame(page).evaluate((token) => window.postMessage({method: `signIn`, token}, `*`), PROVIDER_TOKEN);
        await helpers.sleep(4000);
        const state = await getState(page);
        expect(state.results).to.have.lengthOf(0);
        expect(state.hasTokens).to.equal(false);
        await page.close();
    });
});
