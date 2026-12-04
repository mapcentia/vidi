/**
 * Tests of the sign in: a user is signed in when the browser has a token for the v4 API of GC2 that works
 * or can be renewed. There is no session on the Vidi server. A user whose token has expired and can't be
 * renewed is told that the sign in is over.
 *
 * Runs against a local Vidi (see test/helpers.js). The tokens are put where the sign in page
 * (public/openid.html) puts them, so the sign in page itself is not tested.
 */

const {expect} = require("chai");
const helpers = require("./../helpers");

const APP_URL = `${helpers.PAGE_URL_BASE}app/${helpers.DATABASE}/public/`;
const TOKENS_KEY = `gc2_tokens`;
// Time for the application to start and look at the tokens
const SETTLE_TIME = 5000;

const now = () => Math.floor(Date.now() / 1000);

/**
 * A token GC2 has not made, which says what is given
 */
const makeToken = (claims) => [{alg: `HS256`, typ: `JWT`}, {uid: helpers.DATABASE, database: helpers.DATABASE, ...claims}]
    .map(part => Buffer.from(JSON.stringify(part)).toString(`base64`).replace(/\+/g, `-`).replace(/\//g, `_`).replace(/=+$/, ``)).join(`.`) + `.none`;

// An access token that has expired, and a refresh token GC2 doesn't know
const getDeadTokens = () => ({
    accessToken: makeToken({exp: now() - 10}),
    refreshToken: makeToken({response_type: `refresh`, exp: now() + 3600})
});

/**
 * Opens the application with the given tokens in the storage of the browser
 */
const open = async (tokens) => {
    const page = await browser.newPage();
    await page.emulate(helpers.EMULATED_SCREEN);
    page.sessionCalls = [];
    page.on(`request`, request => {
        if (request.url().indexOf(`/api/session/`) !== -1 || request.url().indexOf(`/api/v2/session`) !== -1) {
            page.sessionCalls.push(request.url());
        }
    });
    await page.goto(APP_URL);
    await setTokens(page, tokens);
    await page.reload();
    await helpers.sleep(SETTLE_TIME);
    return page;
};

const setTokens = (page, tokens) => page.evaluate((key, tokens) => {
    if (tokens) {
        localStorage.setItem(key, JSON.stringify(tokens));
    } else {
        localStorage.removeItem(key);
    }
}, TOKENS_KEY, tokens);

/**
 * What the page shows about the sign in
 */
const getState = (page) => page.evaluate((key) => ({
    button: (document.querySelector(`.gc2-session-btn-text`)?.textContent || ``).trim(),
    told: !!document.querySelector(`#session-expired-modal.show`),
    hasTokens: !!localStorage.getItem(key),
    accessToken: JSON.parse(localStorage.getItem(key) || `{}`).accessToken
}), TOKENS_KEY);

// A tab that is shown again checks the sign in at once, and doesn't wait for the next interval
const wake = async (page) => {
    await page.evaluate(() => document.dispatchEvent(new Event(`visibilitychange`)));
    await helpers.sleep(3000);
};

describe("Sign in", () => {
    it("shows a user with a token as signed in, without a session on the server", async () => {
        const page = await open(await helpers.getTokens());
        const state = await getState(page);
        expect(state.button).to.equal(helpers.DATABASE);
        expect(state.told).to.be.false;
        expect(page.sessionCalls).to.deep.equal([]);
        await page.close();
    });

    it("renews a token that has expired, and tells nobody", async () => {
        const tokens = await helpers.getTokens();
        const expired = makeToken({exp: now() - 10});
        const page = await open({accessToken: expired, refreshToken: tokens.refreshToken});
        const state = await getState(page);
        expect(state.button).to.equal(helpers.DATABASE);
        expect(state.told).to.be.false;
        expect(state.accessToken).to.be.a(`string`).and.not.equal(expired);
        await page.close();
    });

    it("tells the user when the token expires and can't be renewed", async () => {
        const page = await open(await helpers.getTokens());
        expect((await getState(page)).button).to.equal(helpers.DATABASE);

        await setTokens(page, getDeadTokens());
        await wake(page);

        const state = await getState(page);
        expect(state.told).to.be.true;
        expect(state.button).to.not.equal(helpers.DATABASE);
        expect(state.hasTokens).to.be.false;
        await page.close();
    });

    it("tells the user when the page is opened with a token that can't be renewed", async () => {
        const page = await open(getDeadTokens());
        const state = await getState(page);
        expect(state.told).to.be.true;
        expect(state.button).to.not.equal(helpers.DATABASE);
        expect(state.hasTokens).to.be.false;
        await page.close();
    });

    it("tells the user who was signed out in another tab", async () => {
        const page = await open(await helpers.getTokens());
        expect((await getState(page)).button).to.equal(helpers.DATABASE);

        await setTokens(page, null);
        await wake(page);

        const state = await getState(page);
        expect(state.told).to.be.true;
        expect(state.button).to.not.equal(helpers.DATABASE);
        await page.close();
    });

    it("tells nobody who is not signed in", async () => {
        const page = await open(null);
        const state = await getState(page);
        expect(state.told).to.be.false;
        expect(state.hasTokens).to.be.false;
        await page.close();
    });
});
