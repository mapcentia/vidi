const puppeteer = require("puppeteer");
const localforage = require("localforage");
const { expect } = require("chai");
const _ = require("lodash");
const globalVariables = _.pick(global, ["browser", "expect", "localforage"]);
const helpers = require('../helpers');

const executablePath = helpers.getChromePath();

// puppeteer options
const opts = {
    headless: true,
    timeout: 10000,
    // The last three let MapLibre draw without a graphics card (WebGL layers and vector tiles)
    args: ["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist"]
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
