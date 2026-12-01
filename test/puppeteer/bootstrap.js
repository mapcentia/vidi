const puppeteer = require("puppeteer");
const localforage = require("localforage");
const { expect } = require("chai");
const _ = require("lodash");
const globalVariables = _.pick(global, ["browser", "expect", "localforage"]);
const helpers = require('../helpers');

const fs = require("fs");

// The Chromium that comes with puppeteer is too old to run Vidi, so an installed Chrome is used if there is
// one. Set VIDI_TEST_CHROME to the path of the browser to use another.
const executablePath = [
    process.env.VIDI_TEST_CHROME,
    `/usr/bin/google-chrome`,
    `/usr/bin/chromium`,
    `/usr/bin/chromium-browser`,
    `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`
].find(path => path && fs.existsSync(path));

// puppeteer options
const opts = {
    headless: true,
    timeout: 10000,
    args: ["--no-sandbox"]
};
if (executablePath) {
    opts.executablePath = executablePath;
}

// expose variables
beforeEach(async () => {
    global.expect = expect;
    global.localforage = localforage;
    global.browser = await puppeteer.launch(opts);
});

// close browser and reset global variables
afterEach(async () => {
    await browser.close();

    global.browser = globalVariables.browser;
    global.localforage = globalVariables.localforage;
    global.expect = globalVariables.expect;
});
