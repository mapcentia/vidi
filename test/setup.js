/**
 * Starts what the API and puppeteer tests run against: a fake GC2 (test/fake-gc2) and a Vidi that uses it.
 * Both are stopped when the tests are done. The file must come before the test files on the command line of
 * mocha, because it tells the helpers where Vidi is.
 *
 * With VIDI_TEST_GC2_URL set the fake GC2 is not started, and the Vidi that is started uses the GC2 at that
 * URL (see test/gc2/run.sh, which starts a clean one). With VIDI_TEST_URL set nothing is started, and the
 * tests run against that Vidi and the GC2 behind it.
 *
 * Settings (environment variables):
 *   VIDI_TEST_PORT      port of the Vidi that is started, default 3099
 *   VIDI_TEST_GC2_PORT  port of the fake GC2, default 3098
 */

const fs = require(`fs`);
const os = require(`os`);
const path = require(`path`);
const http = require(`http`);
const {spawn} = require(`child_process`);

const VIDI_PORT = parseInt(process.env.VIDI_TEST_PORT) || 3099;
const GC2_PORT = parseInt(process.env.VIDI_TEST_GC2_PORT) || 3098;
const ROOT = path.join(__dirname, `..`);
const LOG_FILE = path.join(os.tmpdir(), `vidi-test-server.log`);
const START_TIMEOUT = 60000;

const startsServers = !process.env.VIDI_TEST_URL;
if (startsServers) {
    // The helpers read this when they are loaded, which is after this file
    process.env.VIDI_TEST_URL = `http://127.0.0.1:${VIDI_PORT}`;
    // Tests that need a real GC2 look at this and skip
    if (!process.env.VIDI_TEST_GC2_URL) {
        process.env.VIDI_TEST_FAKE_GC2 = `true`;
    }
}

const helpers = require(`./helpers`);
const fakeGc2 = require(`./fake-gc2`);

let gc2Server = false;
let vidiProcess = false;

const isAnswering = (url) => new Promise(resolve => {
    const request = http.get(url, response => {
        response.resume();
        resolve(response.statusCode === 200);
    });
    request.on(`error`, () => resolve(false));
    request.setTimeout(2000, () => {
        request.destroy();
        resolve(false);
    });
});

const stopServers = () => {
    if (vidiProcess) {
        vidiProcess.kill();
        vidiProcess = false;
    }
    if (gc2Server) {
        gc2Server.close();
        gc2Server = false;
    }
};

if (startsServers) {
    before(async function () {
        this.timeout(START_TIMEOUT + 10000);
        if (!fs.existsSync(path.join(ROOT, `public`, `js`, `bundle.js`))) {
            throw new Error(`Vidi is not built. Run "npm run build" before the tests.`);
        }
        let gc2Url = process.env.VIDI_TEST_GC2_URL;
        if (!gc2Url) {
            gc2Server = await fakeGc2.start(GC2_PORT);
            gc2Url = `http://127.0.0.1:${GC2_PORT}`;
        }

        const log = fs.openSync(LOG_FILE, `w`);
        const env = {...process.env, PORT: VIDI_PORT.toString(), GC2_HOST_OVERRIDE: gc2Url.replace(/\/$/, ``)};
        // Vidi takes screenshots with its own browser, which has to be a current one too
        if (!env.PUPPETEER_EXECUTABLE_PATH && helpers.getChromePath()) {
            env.PUPPETEER_EXECUTABLE_PATH = helpers.getChromePath();
        }
        vidiProcess = spawn(process.execPath, [`index.js`], {cwd: ROOT, env, stdio: [`ignore`, log, log]});
        let hasExited = false;
        vidiProcess.on(`exit`, () => hasExited = true);

        const start = Date.now();
        while (!(await isAnswering(`${process.env.VIDI_TEST_URL}/locale`))) {
            if (hasExited || Date.now() - start > START_TIMEOUT) {
                stopServers();
                throw new Error(`Vidi did not start on port ${VIDI_PORT}. Its output is in ${LOG_FILE}`);
            }
            await helpers.sleep(250);
        }
    });

    after(() => {
        stopServers();
    });

    // Don't leave the servers behind if the run is interrupted
    process.on(`exit`, stopServers);
}
