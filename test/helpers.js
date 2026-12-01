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

module.exports = {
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
