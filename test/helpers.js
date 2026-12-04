/**
 * Helper functions
 */
const sleepFunction = (ms) => {
    return new Promise(resolve => setTimeout(resolve, ms));
};

const fs = require(`fs`);

/**
 * The Chromium that comes with puppeteer is too old to run Vidi, so an installed Chrome is used if there
 * is one. Set VIDI_TEST_CHROME to the path of the browser to use another.
 *
 * @returns {String|undefined}
 */
const getChromePath = () => [
    process.env.VIDI_TEST_CHROME,
    `/usr/bin/google-chrome`,
    `/usr/bin/chromium`,
    `/usr/bin/chromium-browser`,
    `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`
].find(path => path && fs.existsSync(path));

// The tests run against the Vidi that test/setup.js starts on a fake GC2. With VIDI_TEST_URL set they run
// against that Vidi instead, backed by a GC2 that holds the test database (VIDI_TEST_DATABASE).
const BASE_URL = (process.env.VIDI_TEST_URL || `http://127.0.0.1:3000`).replace(/\/$/, ``);
const DATABASE = process.env.VIDI_TEST_DATABASE || `mydb`;
// Password of the user the API tests log in as. A real GC2 doesn't accept the default as a new password.
const PASSWORD = process.env.VIDI_TEST_PASSWORD || `hawk2000`;
const PAGE_URL = `${BASE_URL}/app/${DATABASE}/public/#osm/13/39.2963/-6.8335/`;

// The GC2 behind the Vidi under test, where the API tests sign in: the fake one test/setup.js starts, or
// the one in VIDI_TEST_GC2_URL
const GC2_URL = (process.env.VIDI_TEST_GC2_URL || `http://127.0.0.1:${parseInt(process.env.VIDI_TEST_GC2_PORT) || 3098}`).replace(/\/$/, ``);

/**
 * Signs in at GC2 as the owner of the test database, and returns the cookie a browser would send to Vidi
 * for a signed in user: the token (see controllers/gc2/token.js). Vidi has no session to start.
 *
 * @returns {Promise<String>}
 */
const getAuthCookie = async () => `gc2.token=${(await getTokens()).accessToken}`;

/**
 * Signs in at GC2 as the owner of the test database, and returns the tokens as the application keeps
 * them in the browser (localStorage "gc2_tokens")
 *
 * @returns {Promise<Object>} {accessToken, refreshToken}
 */
const getTokens = async () => {
    const response = await fetch(`${GC2_URL}/api/v4/oauth`, {
        method: `POST`,
        headers: {'Content-Type': `application/json`},
        body: JSON.stringify({grant_type: `password`, username: DATABASE, password: PASSWORD, database: DATABASE, client_id: `gc2-cli`})
    });
    if (!response.ok) {
        throw new Error(`Could not sign in at GC2: ${response.status}`);
    }
    const data = await response.json();
    return {accessToken: data.access_token, refreshToken: data.refresh_token};
};

module.exports = {
    getAuthCookie,
    getTokens,
    API_URL: `${BASE_URL}/api`,
    // Base instance URL
    PAGE_URL_BASE: `${BASE_URL}/`,
    DATABASE,
    PASSWORD,
    // True when the tests run against the fake GC2 (test/fake-gc2), which can't run SQL or draw real maps
    USES_FAKE_GC2: process.env.VIDI_TEST_FAKE_GC2 === `true`,
    // Vidi instance with default template
    PAGE_URL_DEFAULT: PAGE_URL,
    // Vidi instance that works with newest backend
    PAGE_URL_LATEST_GC2: PAGE_URL,
    // Vidi instance with default template without SSL
    PAGE_URL_DEFAULT_NO_SSL: PAGE_URL,
    // Vidi instance with embedded template
    PAGE_URL_EMBEDDED: PAGE_URL,
    PAGE_LOAD_TIMEOUT: 1000,
    EMULATED_SCREEN: {
        viewport: {
        width: 1920,
            height: 1080
        },
        userAgent: 'Puppeteer'
    },
    sleep: sleepFunction,
    getChromePath,
    duplicate: (target) => JSON.parse(JSON.stringify(target)),
    waitForPageToLoad: async (page) => {
        let loadedPage = new Promise((resolve, reject) => {
            page.on('console', async (msg) => {
                //console.log(msg.text());
                if (msg.text().indexOf(`Vidi is now loaded`) !== -1) {
                    await sleepFunction(1000);
                    resolve(page);
                } else if (msg.text().indexOf(`Limit of connection check attempts exceeded`) !== -1) {
                    reject(new Error(`Unable to load the page`));
                }
            });
        });
    
        return await loadedPage;
    },
    img: async (page, path = `./test.png`) => {
        await page.screenshot({ path });
    }
};
