## Builds

https://travis-ci.org/sashuk/vidi

## Running the tests

`npm test` runs three suites. The API and puppeteer suites start what they need themselves: a fake GC2 and a Vidi that uses it (see "The fake GC2" below). Vidi must be built first (`npm run build`), and no GC2 has to run.

- `test/unit` – Mocha unit tests, no server needed.
- `test/api` – HTTP tests against Vidi's API. They log in as `mydb`/`hawk2000` and use the `mydb` database. The static PNG test filters `public.planer` on `gid`.
- `test/puppeteer` – smoke tests in headless Chromium against the current UI (`smoke.test.js`). They use a layer in the `public` schema (`public.punkt` by default). The single-tile screenshot test is skipped when no base layer has `type: "wms"` and `singleTile: true` in `config/config.js`. `restoreState.test.js` tests the `restoreStateOnStartup` option with the same layer, which must have a `gid` field and be shown as raster tiles. It needs at least two base layers. `startup.test.js` tests the start up with and without an anchor, with layers in the anchor, with `activeLayers` from a run-time configuration and with a state snapshot. It holds the request for meta data back to see what is ready before it, and the layer must be available as vector too and have data around 9.9, 57.05.

`test/puppeteer/crossMultiSelect.test.js` tests the selected style of features in the pop-up of `crossMultiSelect` for the four layer types (raster tile, vector, vector tile and WebGL). It shows the layer set with `VIDI_TEST_LAYER` as each type, which must have a geometry and no more than 5000 features. How the layer is set up in GC2 doesn't matter: the meta data is changed in the browser during the test. Vidi doesn't load in the Chromium bundled with Puppeteer 2 (it's too old), so set `PUPPETEER_EXECUTABLE_PATH` to a newer Chrome. The vector tile and WebGL tests are skipped if the browser has no WebGL 2, which MapLibre GL JS needs:

```
PUPPETEER_EXECUTABLE_PATH="/path/to/chrome" VIDI_TEST_LAYER=public.my_layer npx mocha test/puppeteer/bootstrap.js -t 100000 test/puppeteer/crossMultiSelect.test.js
```

`test/puppeteer/webgl.test.js` tests layers shown as WebGL: that the filter follows when the type is changed, the tools of the layer and dynamic load. The browser is started with software rendering, so MapLibre can draw without a graphics card; the tests are skipped if the browser has no WebGL 2.

`test/puppeteer/v4.test.js` tests the parts that are moved to the v4 API of GC2 (see `MIGRATION_V4.md`): that the browser fetches options, meta data and the map view from GC2 itself and not through the proxies. `test/unit/metaAdapter.test.js` tests the translation of meta data from v4 to the shape the rest of Vidi reads. Signing in is not covered by a test: it takes the sign in page of a real GC2.

### The fake GC2

`test/setup.js` is the first file on the command line of mocha for the API and puppeteer suites. It starts the fake GC2 in `test/fake-gc2` on port 3098 and a Vidi on port 3099 that is pointed at it with `GC2_HOST_OVERRIDE`, and stops both when the tests are done. The output of that Vidi is written to `vidi-test-server.log` in the temp directory of the system.

The fake GC2 answers the calls Vidi makes to GC2 in the formats GC2 uses. Of the v4 API, which the browser calls directly: options, meta data, map views, SQL and legends without a token, and a sign in with name and password (`mydb`/`hawk2000`) that gives a token, which is renewed and accepted for meta data, SQL and the key-value store. Of the older API, which the proxies of Vidi call: meta data, settings, base layers, legend, configurations, the key-value store (also used for state snapshots), SQL for vector layers, and map images. Its data is in `test/fake-gc2/fixtures.js`: the layers `public.punkt` and `public.planer` in the group "Test" and `public.omraader` in the group "Andet", with features around 9.9, 57.05. The key-value store is kept in memory and is empty at each run.

What it does not do:

- It's no test of GC2. When GC2 changes an answer, the fake has to follow.
- Map images are a square on a transparent background and not the features, and filters are not applied.
- SQL is only answered for the plain selects Vidi sends for vector layers. `crossMultiSelect.test.js` clicks on real features and is skipped.
- Base layers come from `config/config.js` and from the internet as always, and Vidi itself uses the rest of `config/config.js` (extensions, Redis).

### A real, clean GC2

`npm run test:gc2` (`test/gc2/run.sh`) runs the API and puppeteer suites against a real GC2 instead of the fake one. It starts the throw-away test environment of geocloud2 (`docker/test` in that repo) with the web server on port 8098, creates the user `mydb` and the same layers as the fake GC2 has through GC2's API (`test/gc2/seed.js`); the layers can be edited, and their keys are generated, runs the tests with a Vidi that is pointed at it, and removes the containers. A run takes about six minutes.

```
npm run test:gc2                                        # API and puppeteer suites
test/gc2/run.sh test/puppeteer/smoke.test.js            # only the given test files
test/gc2/run.sh --keep                                  # leave the containers running afterwards
```

It needs Docker, a checkout of geocloud2 next to this repo (or `GC2_DIR`) with `app/vendor` installed, and the images its test environment uses (see `docker/test/README.md` there). The geocloud2 checkout is not changed: `test/gc2/docker-compose.yml` is laid over its compose file to publish the port. GC2 doesn't accept `hawk2000` as a new password, so the script makes one for the run and hands it to the API tests in `VIDI_TEST_PASSWORD`.

Here `crossMultiSelect.test.js` is run and not skipped, and the answers come from GC2 itself, so this run is the check that the fake GC2 still matches the real one.

### An existing Vidi and GC2

To run the tests against a Vidi that is already running with its own GC2, set `VIDI_TEST_URL`. Then nothing is started, and `VIDI_TEST_LAYER` must name a layer that exists there:

```
VIDI_TEST_URL=http://127.0.0.1:3000 VIDI_TEST_LAYER=public.my_layer npm test
```

Single files are run the same way as in `package.json`, with `test/setup.js` first:

```
npx mocha test/setup.js test/puppeteer/bootstrap.js -t 100000 test/puppeteer/startup.test.js
```

Settings (environment variables):

- `VIDI_TEST_URL` – base URL of a running Vidi to test instead of starting one on the fake GC2. Without `test/setup.js` on the command line the default is `http://127.0.0.1:3000`.
- `VIDI_TEST_PORT`, `VIDI_TEST_GC2_PORT` – ports of the Vidi and the fake GC2 that are started, default 3099 and 3098.
- `VIDI_TEST_GC2_URL` – a GC2 for the Vidi that is started to use instead of the fake one. Set by `test/gc2/run.sh`.
- `VIDI_TEST_PASSWORD` – password of the user `mydb` in the API tests, default `hawk2000`.
- `VIDI_TEST_DATABASE` – database for the puppeteer tests, default `mydb`.
- `VIDI_TEST_LAYER` – layer key for the puppeteer tests, default `public.punkt`.
- `VIDI_TEST_CHROME` – path of the browser for the puppeteer tests. The Chromium that comes with puppeteer is too old to run Vidi, so an installed Chrome or Chromium is used when one is found in a usual place.
- `PUPPETEER_EXECUTABLE_PATH` – browser to run the puppeteer tests in instead of the bundled Chromium (read by Puppeteer itself).

The old puppeteer suite is kept in `test/puppeteer-legacy` (`npm run test_legacy`). It was written for the 2019–2020 UI and the `aleksandrshumilov` database on `vidi.swarm.gc2.io`, and does not pass against the current UI.

## Testing

Right now there are no available tools for testing the offline mode with service workers (not supported by Puppeteer as well https://github.com/GoogleChrome/puppeteer/issues/2469), so some tests need to be implemented when it will become available.

Following options do not work:
- using `page.setOfflineMode(true)`
- using the DevTools protocol, the `Network.emulateNetworkConditions({ offline: true })`
- using the DevTools protocol, the `Network.requestServedFromCache()`
- intercepting responses and checking if they were served from cache

When offline application mode becomes available, following cases has to be processed:
- how layer offline mode controls react to changes in application availability
- how application loads assets in offline mode
- editor detecting the offline mode state

## Sample configurations

Some test cases require custom Vidi configuration files that are typically located in `/public/api/config`. Examples of these files can be found in `./config` folder.

## Testing environment

The regression is tested using the TravisCI (https://travis-ci.org/sashuk/vidi). Most of the tests are using a Puppeteer to request the Vidi installations and perform specific actions (testing of the entire application stack from Vidi frontend, then Vidi backend, the GC2 API / WMS / etc.). Regression tests expect following deployments (configurations for these deployments are located in the `./test/config/regression`, the list of URLs is located `./test/helpers.js`, the configuration for Nginx reverse proxy is in the `./test/config/regression/nginx_config/nginx.conf`):
- the regular Vidi installation with SSL enabled
- the regular Vidi installation with SSL disabled
- the embed module enabled Vidi installation
- the latest Vidi codebase installation

The `vidi.alexshumilov.ru` domain should be replaced with the domain of the new deployment everywhere. The Github hook for `develop` branch should be used to update and rebuild the regression deployments. The SSL for regression deployment should be enabled via Nginx (using Let's Encrypt, for example).
