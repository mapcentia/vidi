# Migration plan: from GC2's v1/v2 API to v4 and @mapcentia/gc2-sdk

Status: plan, written 2026-12-02. Nothing in it is implemented.

The goal is to let the browser talk to GC2's token based v4 API through `@mapcentia/gc2-sdk`, so the Node
proxies under `/api/*` are no longer needed, except the one for the images of protected Leaflet layers. Anonymous use of Vidi must keep working.

The plan is based on a read-through of Vidi's calls to GC2, the v4 code in geocloud2 and version 0.3.13 of
the SDK. Most of it has not been tried out, so the findings about v4 should be confirmed before work starts
on the part they concern.

The list of gaps was gone through again on 2026-12-02 against the local build of the SDK
(`gc2-js-sdk/dist`) and the GC2 on `localhost:8080`. What was checked against the running GC2 is marked
"verified" below.

## Status

Done on the branch `feature/v4-migration` (2026-12-10):

The SDK is the released version (`"@mapcentia/gc2-sdk": "^0.3.16"` in `package.json`, since 2026-12-04;
before that a local checkout).

| Part | Now | Still on the proxies |
|---|---|---|
| Options of GC2 | `GET /api/v4/options` from the browser (`browser/modules/gc2Client.js`), put in the global variables the v1 script set | |
| Map view of a schema | `GET /api/v4/map/database/{db}/schema/{schema}` (`browser/modules/setting.js`), with `extent_restrict` to lock the map | |
| Meta data | `GET /api/v4/meta/database/{db}/{query}` without a token and `GET /api/v4/meta/{query}` with one, translated to the shape of v1 by `browser/modules/metaAdapter.js` | |
| Sign in | The token of the code flow is kept (`public/openid.html`) and renewed (`gc2Client.js`). A user is signed in when there is a token that works; the session extension tells the user when it can't be renewed. No session is started on the server (see "Sign in without a session"). With an external OpenID provider the sign in still goes through GC2, which issues the token (see "Sign in with an external OpenID provider") | |
| Where GC2 is | `/api/gc2/host` on the Vidi server. The address is `gc2.publicHost` when it's set, else the one GC2 tells about itself (`host` of `/api/v4/options`, asked for by the server and kept for five minutes), else `gc2.host`. In production `gc2.host` is often an address only the server can reach. `host` is in the options of GC2 from 2026-12-11 (geocloud2 commit `9c1cbbf3` on the branch `feat/openid-login-v4`, not merged): `host` of its `App.php`, or null. An older GC2 has no such field, and the answer is `gc2.host` | |
| SQL | `POST /api/v4/sql` with a token and `POST /api/v4/sql/database/{db}` without one, through `Sql.execRaw()` and `SqlNoToken.postSqlNoTokenRaw()` of the SDK (`gc2Client.fetchSql()`; a statement that must not be cached goes through `requestRaw()`, as the SDK can't put `nocache` in the URL), for vector layers, WebGL layers (NDJSON), feature info, downloads, the autocomplete of filters and "fit bounds to filter" | Statements with `custom_data` (feature info on raster values) or `store`, and the Danish search, which calls another GC2 |
| Legends | `GET /api/v4/legends/database/{db}/{layers}` with the SDK (`gc2Client.getLegend()`) | |
| Map images | `/api/v4/ows/schema/{schema}/database/{db}` and `/api/v4/mapcache/database/{db}/...` straight from the browser for layers that are open for reading, and for all layers drawn by MapLibre (vector tiles, and raster layers with `rasterLayersInMaplibre`), which get the token in a header (`gc2Client.getHeadersFor()`, `transformRequest` in `maplibreLayers.js`) | Layers that need a login and are drawn by Leaflet go through `/api/wms` and `/api/mapcache`. The proxy calls the v4 API with the token from a cookie (`controllers/gc2/token.js`). Base layers from another GC2 (TMS) are unchanged |
| Editor | `POST`, `PATCH` and `DELETE` on `/api/v4/schemas/{schema}/tables/{table}/features` with the token of a signed in user, through the SDK, and without one on the public route `/api/v4/features/database/{db}/schemas/{schema}/tables/{table}` (`gc2Client.features`, used by `browser/modules/api-bridge/index.js`) | Nothing. The proxy `/api/feature` is no longer used by Vidi |
| State snapshots | Read by id on `/api/v4/keyvalue/database/{db}/{key}` without a token; the snapshots of a signed in user on `/api/v4/keyvalue` with the SDK (`gc2Client.keyvalue`, `browser/modules/stateSnapshots/store.js`) | Snapshots of browsers go through `/api/state-snapshots`, which uses v4 with a guest token. The v2 key-value store is used for databases without a default user and for old snapshots without an owner |
| Configurations | `/api/v4/configurations/database/{db}[/{key}]` for the published ones and `/api/v4/configurations[/{key}]` with the token of the owner of the database, read by the proxy `/api/gc2/config` (`controllers/gc2/config.js`) | The proxy is kept on purpose: a configuration can point to other files with `$ref`, which are fetched and put in on the server |
| Search | The new module `danishSearch` (`browser/modules/search/danishSearch.js`) with the component `@mapcentia/danish-search`, which can search on `POST /api/v4/search/database/{db}/schemas/{schema}/tables/{table}` without a token (`api: "v4"`) | The component searches through v2 unless told otherwise. The older module `danish` and its extra searches (`/api/elasticsearch`) are on v2 |

What is not moved yet is listed in "What is left" below.

## What is left

As of 2026-12-10. Vidi is not ready for production before the first group is done or decided, and the
changes in GC2 it depends on are deployed.

### In Vidi, still on the v1/v2 API

| What | Where | Calls | What it takes |
|---|---|---|---|
| Feature info on raster values | `browser/modules/sqlQuery.js` (`custom_data`), proxy `/api/sql` | v2 `sqlwrapper`, always as nobody | A counterpart in v4. Until then it only works for layers that are open, not for a signed in user on layers that need a login |
| Results kept on the server (`store`) | `gc2Client.fetchSql()`, proxy `/api/sql` | v2 `sql`, as nobody | Run the statement with the SDK on the server, with the token of the user |
| The older search module `danish` | `browser/modules/search/danish.js`, proxies `/api/elasticsearch` and `/api/sql` | v2 `elasticsearch` | The new module `danishSearch` lacks ESR/SFE and the "advanced" results in the draw module. Then `danish` and the proxy can go |
| Older state snapshots without an owner, and snapshots of browsers in a database without a default user | `controllers/gc2/stateSnapshots.js` | v2 `keyvalue` | Decided to wait: move the owner of the old ones into v4, and decide if a missing default user is an error |
| Leftovers of v2 addresses | `browser/modules/geocloud.js`, `browser/modules/configSwitcher/components/ConfigSwitcher.js`, rules for `/api/feature` in the service worker | - | Clean-up |

### Extensions outside the core

They are not tracked in this repo, and nothing is changed in them. What breaks or stays on the older API:

| Extension | What it does | State |
|---|---|---|
| `fkg_foto` | Its server (`/api/extension/fkgupload`, `/api/extensions/fkgupload/api/process/...`) passes uploads and edits on to `/controllers/upload/vector` and `/extensions/fkgupload/api/process` of GC2 with the PHP session of the user (`PHPSESSID` from `req.session.gc2SessionId`) | **Broken for signed in users:** there is no session, so the calls reach GC2 as nobody. It takes that the GC2 extension `fkgupload` and the upload take a token (or get v4 routes), and that the Vidi server sends the token of the user from the cookie (`TOKEN_COOKIE` of `controllers/gc2/token.js`), as the conflict search does |
| `cowiplan_filter` | Its server calls `/api/v2/preparedstatement` and `/api/static` on port 3000 | On v2, works as before. Prepared statements are JSON-RPC methods in v4 |
| `aau` | Its browser reads the table `survey` through the proxy `/api/sql/nocache` | On v2 as nobody, works as before. Can use `gc2Client.fetchSql()` |
| `vidi-brevflet` | Its browser calls `https://dk.gc2.io/api/v2/sql/dk` directly | Not through Vidi. Depends on that GC2 keeping v2 |
| `ckff`, `ejendom`, `otp` | No calls to the API of GC2 found | Nothing to do |

An extension that reads `req.session` gets nothing from it, and `extensions.session.index` in the browser has
no server behind it: `isAuthenticated()`, `getUserName()` and `getProperties()` tell what the token says.

### Not tried out

- The sign in at Keycloak and the sign out from Vidi. Only that the sign in page reaches GC2, which shows
  "Continue with Keycloak", is seen. The same goes for the token exchange of an embedded Vidi: a real
  token of Keycloak has not been traded.
- Conflict search and symbols from the interface, the print of a conflict search, and symbols written to
  `settings.symbols` with a sub-user.
- Print against a real GC2 with several pages, PNG print as a signed in user, and the print of a snapshot
  that has a print in it.
- There are no tests in the suite for conflict search or symbols.

### Outside Vidi, before the branch can be merged

- **geocloud2:** the routes and fixes Vidi depends on are on `master` and pushed: the public SQL, feature,
  key-value and search routes, `geo_format` in the SQL API, the build of search indexes, empty objects in
  the key-value store and the settings tables. On the local `master` only, not pushed: the rate limit
  (`99010a0e`) and `email`/`properties` in the tokens of every grant (`f02546c6`), which the editor needs
  after a token is renewed. On the branch `feat/openid-login-v4`, pushed but not merged: the sign in with
  an external OpenID provider. None of it is known to be deployed.
- **gc2-js-sdk:** done. Version 0.3.16 is released and is the one in `package.json` (2026-12-04).
- **danish-search:** the options for v4 are committed and pushed (`6b11f47`), but not released: npm has
  version 0.1.0 of 2026-11-05. `package.json` points at the local checkout (`file:../danish-search`), and
  must point at a released version before the branch is merged.

### Open decisions

- The rate limit of GC2: the default is raised to 1200 calls a minute for each token (decided
  2026-12-09, geocloud2 commit `99010a0e` on local master, not pushed or deployed). A server that sets
  `apiV4.rateLimitPerMinute` itself keeps its value. Left: the conflict search waits a fixed 8 seconds on
  429, as the error of the SDK doesn't give the `Retry-After` header GC2 now sends; GC2 has no SQL batch
  without a transaction, and no limit for calls without a token.
- Should a database without a default user be an error, so the fall back to v2 `keyvalue` can go?
- Should `@mapcentia/danish-search` use v4 by default?
- Should GC2 have a client credentials grant, so the service user of the symbols is not a password in the
  configuration of Vidi?
- Nothing ends a token early: a user who is removed in GC2 is signed in until the access token expires.
- The `settings.symbols` of a database can be read by everybody through the SQL API if the table is open.
- `config/config.js` of a deployment may still have `autoLoginPossible`, `autoLogin`, `redis` and
  `sessionMaxAge`, which do nothing.

What was found on the way:

- **The editor.** Adding, changing and deleting a feature was tried out in a clean GC2 through the forms of
  the editor, both as a signed in user and without being signed in: `POST` 201, `PATCH` 303 and `DELETE` 204,
  and the rows in the database followed. Without a token GC2 lets everybody write to layers with the
  authentication "None" and answers 403 for the others (the public route is new in GC2, geocloud2 branch
  `feat/features-public`, not committed). A refused edit shows up as "rejected by server" on the layer, as
  before. The public route doesn't look at a token, so a signed in user must use the other route. Not tried
  out: layers with workflow, which can't be written to without a token, and layers with versioning.
  A table must generate its key for a feature to be added without one, as before.
- **Map images are the same in v4.** WMS with and without filters, the grid for mouse over, vector tiles and
  cached WMS and tiles are byte for byte the same from `/api/v4/ows` and `/api/v4/mapcache` as from `/wms` and
  `/mapcache`, and they have `Access-Control-Allow-Origin: *`. That is needed: Vidi reads the pixels of an
  image to tell if a layer has data in the view, and takes screenshots, which takes images loaded with CORS.
- **The token for the proxy.** The cookie is set when the user signs in and each time the token is renewed,
  and removed when the user signs out. The token is renewed two minutes before it expires, by the check of
  the session, so the one in the cookie doesn't run out.
- **Requests from MapLibre with a token cost a preflight each**, as each tile has its own URL.

- **Anonymous SQL.** The public SQL route of v4 first ran a statement as the default user of the database and
  answered 404 `NO_DEFAULT_USER_FOUND` without one, where v2 had no such requirement. It's changed in GC2
  (geocloud2 branch `feat/sql-public-no-default-user`, not committed): a statement without a token is always
  anonymous. Layers with the authentication "Write" can be read, "Read/write" and all writing give 403, also
  when the database has a default user with privileges.
- **SQL through the SDK.** The stores of Vidi stream NDJSON, abort requests and have timeouts, which
  `Sql.exec()` could not do. The SDK got `signal`, `timeoutMs` and raw answers for it (released in
  version 0.3.16). Vidi uses `Sql.execRaw()` and `SqlNoToken.postSqlNoTokenRaw()`. The
  statements that are not for offline use are marked in the URL (`?nocache=1`) for the service worker, which
  those methods can't do, so they alone go through `requestRaw()` of the SDK's client. It's the only call in
  the browser that is not a method of the SDK.
- **The SDK on the server.** The proxies of state snapshots and configurations use the SDK too (`Keyvalue`,
  `Configurations` and the guest token of `GuestFlow`). What they still send to the v2 API, and the proxy of
  map images, which passes the answer on as it is, are plain requests.
- **The CSV of v4 had no geometry.** Fixed in GC2 (`geo_format` was not passed on; geocloud2 branch
  `fix/v4-sql-geo-format`, not committed), so downloads are moved too.
- **`custom_data`.** The v2 API only uses it for feature info on raster values (a list of nine values, sent
  from `browser/modules/sqlQuery.js`), which has no counterpart in v4, so those statements stay on the proxy.
  Virtual layers don't send it: the store of a vector layer always has `custom_data: null`
  (`browser/modules/layerTree/index.js`), so their statements go to v4 like those of other vector layers
  (verified). The service worker still has code for `custom_data.virtual_layer`, which nothing sends.
- **v4 is strict about the body of a statement:** unknown fields are refused, and `srs` must be a number.
- **Rate limit:** statements with a token count against the limit of calls a minute (120 at first, 1200 by default since 2026-12-09). Feature info sends
  one statement for each layer that is on, and a vector layer with dynamic load one for each move of the map.

- **The service worker** took requests for the host of GC2 as files: it dropped the `Authorization` header and
  answered from the cache first. Requests for `/api/v4/` are handled as API calls now.
- **Requests without a token must have no content type**, or the browser sends a preflight for each.
- **A layer whose `fieldconf` in v1 has columns but nothing switched on** showed no columns in feature info.
  v4 can't tell that from a layer without settings, so such a layer shows all columns now (4 of the 143
  layers in `public` and `geodanmark` of the test database). For those 143 layers everything else Vidi reads
  is the same in v1 and in the translation of v4.
- **Empty properties** of a layer (`""` and `false`) are left out by v4, where v1 had them.

## Where we are

- The browser calls about 15 proxy routes in Node (`controllers/gc2/*.js`, `extensions/session/server`).
  They add the PHP session cookie (`PHPSESSID`), the API key or `user@db` for sub-users, and call v1/v2.
- Login already uses OAuth: `public/openid.html` gets a token with `CodeFlow` (the old `@centia-io/sdk`
  0.0.57 from a CDN), trades it for a server session at `/api/session/start` and throws the token away.
- No request from the browser carries an `Authorization` header today.
- `@mapcentia/gc2-js-client` is a dependency in `package.json`, but it looks unused.
- The SDK covers most of what Vidi needs: `CodeFlow`, `GuestFlow`, `Meta`, `Sql`, `SqlNoToken`, `Ows`,
  `Mapcache`, `Legends`, `Configurations`, `Keyvalue`, `Features`, `Search`, `Maps`.

### What the proxies call today

| Vidi route | GC2 | Auth added by the proxy |
|---|---|---|
| `/api/meta/:db/:schema` | `GET /api/v1/meta` | session cookie |
| `/api/setting/:db/:schema` | `GET /api/v1/setting` | none |
| `/api/baselayer` | `GET /api/v1/baselayerjs` | none |
| `/api/legend/:db` | `GET /api/v1/legend/json` | session cookie |
| `/api/gc2/config/:db/:id?` | `GET /api/v2/configuration` | session cookie |
| `/api/sql/:db`, `/api/sql/nocache/:db` | `POST /api/v2/sql` or `/api/v2/sqlwrapper` | API key, `user@db` |
| `/api/bulk/:db` | `POST /api/v2/sql` | API key, `user@db` |
| `/api/feature/:db/:layer/:param` | `/api/v2/feature` | session cookie, API key, `user@db` |
| `/api/elasticsearch/search/...` | `POST /api/v2/elasticsearch/search` | none |
| `/api/key-value/:db/:key?` | `/api/v2/keyvalue` | none |
| `/api/state-snapshots/...` | `/api/v2/keyvalue` | none to GC2; ownership is checked in Vidi |
| `/api/wms/...`, `/api/mapcache/...` | `/wms`, `/mapcache` | session cookie, `user@db` |
| `/api/session/start`, `status`, `check`, `stop` | `/api/v2/session/*` | - |

Server code that is more than a proxy: `conflictSearch` (builds SQL on the server), `symbols`, print and
static PNG (a headless browser that loads Vidi), and the SQL proxy's stored results and Excel download.

## Anonymous use in v4

Without a token only reading works: public meta data, SQL on layers that are open for reading, WMS, MVT and
MapCache, legends and published configurations.

Everything else needs a token. An anonymous visitor can get one with `GuestFlow`
(`POST /api/v4/oauth/guest`), which is issued for the default user of the database. That requires a default
user and a public OAuth client in each database. The public routes, SQL among them, need neither.

## Gaps in v4 that have to be closed in GC2 first

| Need in Vidi | Status in v4 |
|---|---|
| Anonymous state snapshots | All guests are the same default user, so they can read, overwrite and delete each other's. Today the ownership (browser id cookie or user) is enforced in Vidi's proxy |
| Protected layers as map images | The token is only read from the `Authorization` header, which `<img>` and Leaflet's tile layers can't send. Solved in Vidi and not in GC2, see "Protected layers as images" |
| Login with an external OpenID provider (`/api/v2/session/token`) | No replacement found |
| Preflight requests | The `OPTIONS` answers have no `Access-Control-Max-Age`, so each request with a token costs a preflight |
| Feature info on raster values | The v2 `sqlwrapper` looks the values of a raster up when `custom_data` is a list of nine values. No counterpart in v4 |
| Rate limit | 1200 calls a minute for each token by default since 2026-12-09 (it was 120, which was too low for a map client), with a counter of its own for OWS, also 1200. Answers to calls with a token have `X-RateLimit-Limit`, `-Remaining` and `-Reset`, and a 429 has `Retry-After`. Calls without a token are not limited |
| Symbols, search | Need a token; a guest token is enough for symbols, search is only allowed in `public`, the user's own schema and `publicSchemas` |

### Closed since the first version of the list

- **Extent, center and zoom of a schema.** There is a public route now,
  `GET /api/v4/map/database/{database}/schema/{schema}`, and `getMapPublic()` in the SDK. It answers without a
  token for `public` and for other schemata (verified). Neither is released yet: the route is not committed in
  geocloud2, and the SDK change is not committed and has no new version number.
- **Settings of columns.** The public meta has them under `fields`: `alias`, `queryable`, `mouseover`,
  `searchable`, `filter`, `link`, `image`, `template` and so on (verified). An adapter can make the
  `fieldconf` of v1 from them.
- **Settings of layers.** `base_layer`, `tile_cache`, `not_queryable`, `enable_sql_filter`, `legend_url`,
  `feature_id`, `meta_url`, `skip_conflict`, `enable_ows` and `editable` are in the public meta, also when
  they are not set (verified). `single_tile` is a property in `meta` of a layer and comes along in
  `properties`.
- **`wmssource`, `versioning` and `children`.** `wms_source`, `_versioning` and `_children` are in the public
  meta now (verified on `geodanmark.bygning` and `public.versionering`; no layer in the test database has
  child layers, so `_children` is only seen as an empty key). The changes are not committed in geocloud2.
- **Base layers and `gc2Options`.** `GET /api/v4/options` replaces `baselayerjs`, see "The replacement for
  `baselayerjs`".
- **Restricted extent of a schema.** `extent_restrict` (EPSG:4326) and `zoom_restrict` are in the map view of
  v4 (geocloud2 branch `feat/map-restrict`, not committed). Vidi locks the map to the first, as it did with
  `extentrestricts` of v1 (verified on the schema `adsdd`, which has one, and on `public`, which has none).
- **Missing token.** Answered with 401 and the error code `MISSING_TOKEN` now, and so is an invalid token
  (verified). The answer has no `WWW-Authenticate` header.

### Narrowed in GC2

The public meta is cut down to what a client needs (geocloud2 branch `feat/meta-public-trim`, not committed;
verified on `localhost:8080`). For each relation it has, always with all the names:

- **Description:** `title`, `abstract`, `group`, `sort_id`, `tags`, `properties`, `fields`.
- **Read-only:** `desc`, `_uuid`, `_schema`, `_rel`, `_geometry_column`, `_pkey`, `_rel_type`,
  `_coord_dimension`, `_geom_type`, `_srid`, `_authentication`, `_children`, `_versioning`, `_qgis`.
- **Settings:** `base_layer`, `not_queryable`, `skip_conflict`, `meta_url`, `legend_url`.

Closed in the public meta, as Vidi doesn't read them: `authentication` (use `_authentication`), `enable_ows`,
`editable`, `tile_cache`, `enable_sql_filter`, `note`, `feature_id` and `elasticsearch`, and for the owner
only: `wms_source`, `wms_client_epsgs`, `bitmap_source` and `trigger_table`.

`wms_source` is replaced by `_qgis`, which is true when the layer is drawn by QGIS Server. Vidi read the URL
in `browser/modules/layers.js` to send the path of the project file back to WMS as `qgs=`. GC2 doesn't read
that parameter: a QGIS layer gives the same image, byte for byte, with and without it, through `/wms` and
through `/api/v4/ows` (tried out on `geodanmark.bygning`, without filters). So Vidi can drop `qgs=` and the
check for composite layers that only controls it, and needs `_qgis` for nothing else at the moment.

### The replacement for `baselayerjs`

`GET /api/v4/options` answers without a token with JSON (geocloud2 branch `feat/options-v4`, not committed;
verified on `localhost:8080`). There is no database in the path: the settings are those of the server and the
same for all databases, as they were in `baselayerjs`. All five names are always there:

| In the answer | Replaces |
|---|---|
| `base_layers` | `window.setBaseLayers`, the same objects |
| `map_attribution` | `window.mapAttribution` |
| `sub_domains_for_tiles` | `gc2Options.subDomainsForTiles` |
| `open_id` (`client_id`, `host`, `auth_uri`, `token_uri`, `logout_uri`, `metadata_uri`, `scope`, `redirect_uris.vidi`), or null | `gc2Options.openIdConfig`, with the names in snake case |
| `client_keys` (`bing`, `google`, `digital_globe`, `here.app_id`, `here.app_code`) | `window.bingApiKey`, `window.googleApiKey`, `window.digitalGlobeKey`, `gc2Options.hereApp` |

That is everything Vidi reads from the script, apart from `gc2Options.host`, which Vidi knows as the address
it calls. The base layers, the attribution and the keys are the same as in `baselayerjs` (compared). `open_id`
is null on the test server, where no OpenID is set up, so that part is not tried out.

In Vidi the names change: `openIdConfig.clientId` becomes `open_id.client_id` and so on (`public/openid.html`
and `extensions/session/browser/index.js`), and `hereApp.App_Id` becomes `client_keys.here.app_id`. Today the
script is loaded with a `<script>` tag before the application, so the values are there when it starts. With
JSON they have to be fetched before the map is set up, without delaying the start.

### Protected layers as images

Chosen way (2026-12-02). Points 1 and 2 are done, and so is point 3 for the layers that are already drawn by
MapLibre (with `rasterLayersInMaplibre`); the proxy stays for the layers Leaflet draws:

1. **Keep the Node proxy for protected Leaflet layers** (`/api/wms`, `/api/mapcache`) for now. The requests
   for images go to Vidi's own domain, so there is no CORS, no extra requests and no dependence on a service
   worker or WebGL, and the Leaflet code is left as it is. The proxy has to know the token: the browser hands
   it to Vidi, which sets it in a `HttpOnly; Secure` cookie on its own domain, and the proxy reads it there
   and sends it to GC2 as a Bearer token. That needs no session on the server, so `express-session` and Redis
   can still go. The meta data tells which layers need login (`_authentication`), so open layers can be
   fetched straight from GC2 and only protected ones go through the proxy.
2. **Add the header in MapLibre.** `transformRequest` can put headers on all requests of MapLibre (tiles,
   vector tiles, GeoJSON sources, sprites). Vidi sets one already in `browser/modules/maplibreLayers.js` to
   rewrite tile URLs for MapCache, and it can return the `Authorization` header for requests to the GC2 host
   too. That covers vector tile and WebGL layers.
3. **Later, maybe:** draw protected raster layers through MapLibre (`MaplibreRasterLayer`, which exists
   after the MapLibre layers work) and remove the proxy. To be decided when it's tried out that the layers
   behave the same there (the check for data in the view, UTF grid, print).

What is known about the ways, none of them tried out:

| Way | Change in Vidi | Extra requests | Works embedded | Needs |
|---|---|---|---|---|
| Node proxy with the token in a cookie | small | no | hardly in Safari and Firefox | Node in the path of the tiles |
| MapLibre with the header | medium | yes | yes | WebGL |
| Service worker that adds the header | medium | yes | yes | a service worker that controls the page |
| Cookie from GC2 | none | no | no | Vidi and GC2 on the same site |

- **Extra requests:** an `Authorization` header on a request to another origin makes the browser send an
  `OPTIONS` request first, once for each URL, and each tile has its own URL. A request with a cookie doesn't.
- **Embedded:** in a frame on another site a cookie is a third party cookie, which Safari and Firefox block
  and Chrome restricts. That goes for Vidi's own cookie too, so a login in an embedded Vidi probably has the
  same limit today (not tried out).
- **Service worker:** it sees the `<img>` requests of Leaflet and can replace them by requests with the
  header, but it doesn't always control the page (first visit, hard reload, private mode in Firefox, Vidi on
  `http`), the token has to be handed to it and kept in IndexedDB, and today it skips `/wms/` and
  `/mapcache/`.
- **Cookie from GC2:** works when Vidi and GC2 are on the same site (the same registrable domain, like
  `vidi.example.dk` and `gc2.example.dk`) with `HttpOnly; Secure; SameSite=Lax`. Across sites it takes
  `SameSite=None`, which makes it a third party cookie. Not needed with the chosen way.

## Symbols

Started (2026-12-04), in `extensions/symbols/server/index.js`. Decided by the owner: the server of Vidi
is the only way in, and it writes with a service user through the Feature API.

- **Why not the SQL API, and why not straight from the browser:** symbols are often stored by people who
  are not signed in (public surveys), but not everybody is to read them or to write to the table through
  the API of GC2. Before, the route built SQL by putting the values into the text, and `settings.symbols`
  could be read by anybody through the SQL API (seen on localhost).
- **A service user** for each database is set up in `extensionConfig.symbols.store.databases`
  (`user`, `password`, and `table` when it's not the common one). Vidi gets a token for it with the
  password grant of `POST /api/v4/oauth` and keeps it until it's about to expire. GC2 has no client
  credentials grant, so it's a sub-user with a password. A guest token would not do: anybody can get one.
- **Where symbols are stored** is `store.table`, `settings.symbols` when it's not set. The table must be
  a layer with the columns of `settings.symbols` and `id` as primary key, "Read/write" as authentication,
  editable, and write for the service user.
- **"Insert or update":** the old statement was `INSERT ... ON CONFLICT (id) DO UPDATE`. The Feature API
  has no such thing, so the route asks which of the symbols are in the table
  (`GET .../features/{ids}`), updates those (`PATCH` with a collection) and inserts the others (`POST`
  with a collection). If an insert fails because another request stored the symbol in the meantime, it's
  sorted out once more. A deleted symbol is still marked (`deleted`), and the mark is removed if the
  symbol is stored again.
- **What is checked in Vidi:** the ids, the numbers and the position of each symbol, and at most 1000
  symbols in a request. Who stores is taken from the token of the signed in user (the cookie of
  `controllers/gc2/token.js`) and no longer from the session.
- **A database without a service user** can't store symbols: the route answers 501.

Tried out in a clean GC2 with a table in a schema of its own (`survey.symbols`): insert, update, delete,
storing a deleted symbol again, a quote in the SVG and the JSON of `properties`; four requests at once
with the same new symbol all succeed; nobody can read or insert through the SQL API or the public Feature
route without a token (403).

Open:

- **`settings.symbols` can only be used through the Feature API in a GC2 that has the fix** of the
  table model (branch `fix/settings-tables-in-table-model` of geocloud2, not merged). Before it every
  table in `settings` was read with the key `_key_`, so symbols could be inserted but not found or updated
  (`column "_key_" does not exist`, and the route answers 500). With an older GC2 the table has to be
  outside `settings`. Reading by key from `settings.symbols` is tried out on localhost, which has the fix.
- `settings` is a system schema that parts of GC2 leave out of their lists, so a table in a schema of the
  user is where the other tools (privileges in the GUI, snapshots, search) are known to work.
- Not tried out from the interface, and there is no test of it in the suite.

## Conflict search

Done (2026-12-04), in `extensions/conflictSearch/server/index.js`. The search is still made on the server,
which builds a statement for each layer, reports the layers over socket.io as they are done and writes the
report and the Excel file.

- **Meta data** comes from `GET /api/v4/meta/{query}` with the token of the user and from
  `GET /api/v4/meta/database/{db}/{query}` without one, through the SDK, and is translated to the shape of v1
  by `browser/modules/metaAdapter.js`, which the server uses too.
- **The statements** go to `POST /api/v4/sql` with the token and to `POST /api/v4/sql/database/{db}`
  without one, one for each layer, as before. The session and the API key of v2 are no longer used.
- **The token** is the one the browser has handed to Vidi (the cookie of `controllers/gc2/token.js`). The
  browser renews it before a search if it's about to expire.
- **The search area** is checked to be WKT before it's put into the statements.
- **The rate limit of GC2** counts every statement for a token (`apiV4.rateLimitPerMinute` in GC2: 120 a
  minute at first, 1200 by default since 2026-12-09, once a server runs that build). A search with a
  token through more layers than that is refused by GC2 for the rest of the minute. A refused statement
  is sent again after 8 seconds, up to 8 times, so the search is done, but slowly. GC2 now tells how long
  to wait in `Retry-After`, which the search can't read: the error of the SDK has no headers.
  Searches without a token are not limited. (The v4 API takes a list of statements in one call, but runs
  them in one transaction, so one failing layer would fail them all.)

Tried out: the same search through the older code and the new one on localhost (74 layers) gives the same
hits, data and errors. In a clean GC2: without a token the open layers are searched, with a token the layer
that needs a login too, and all calls are to the v4 API. Statements refused with 429 (made up by a proxy)
are sent again. Not tried out in the browser: the search from the interface and its print.

## Print

Done (2026-12-03), for the PDF and PNG of `/api/print`:

- **The browser on the server is signed in as the user** before the page is opened
  (`signIn()` in `controllers/print.js`). The server has the token of the user in the cookie of
  `controllers/gc2/token.js`, which comes with the request for the print. It puts the access token where the
  application keeps its tokens (`gc2_tokens` in localStorage) and in the cookie the proxy of map images
  reads. The print is then made as in the browser of the user:
  meta data, legends, SQL and map images come from the v4 API, with the token.
- **The session is no longer in the URL** of the page, which is written to the log of the server and was
  sent back to the browser in the answer.
- **Nobody signed in:** the print is made with the v4 API without a token.
- **The token must last the print.** The browser renews it before it asks for a print if it's about to
  expire, and the server only uses a token with three minutes left. There is no refresh token on the server.
- **A print tells nobody that the token has expired** (`IS_PRINT` in the session extension): the copy of
  the token can expire in a long print.
- **Auto login is removed** (decided 2026-12-03): it started a session on the server with a password kept
  in a cookie, so there was no token, and it didn't work with the tokens. With it went the last use of the
  proxies in a print (the session in the URL, `/api/meta`, `/api/legend` and `/api/sql` for prints). The
  options `autoLoginPossible`, `extensionConfig.session.autoLogin` and `autoLoginMaxAge` do nothing now.
- **The browser on the server must be able to reach GC2** at the address browsers are told
  (`gc2.publicHost` or `gc2.host`), as it now calls GC2 itself.
- **Fixed on the way:** a print from a browser where the order of the layers was never changed did not
  finish, as the page waited for an order in the state.
- **Fixed on the way too:** the stored state of a browser can have an empty list where the states of the
  modules are kept by name (`modules: []`). It comes from a state snapshot that has it. The ones seen were
  written that way by the API tests of Vidi, which now write an object. The v4 key-value store of GC2 also
  turned an empty object into an empty list, when writing and when reading, which is fixed in GC2 (branch
  `fix/keyvalue-empty-object`, not merged). What the modules stored by name was then lost,
  so layers and filters were not kept and a print never finished. Vidi now takes a list as no states
  (`_getInternalState()` in `browser/modules/state.js`), a print gets the state of the modules that have
  not stored theirs yet, and a print with no state of the layer tree is made at once.

Tried out in a clean GC2 with a real login, with a layer that needs a login and one that doesn't: the PDF of
the signed in user has both layers and their legends, the PDF of nobody signed in has the open one, and all
calls to GC2 in both prints are to the v4 API (`options`, `configurations`, `meta`, `map`, `ows`, `legends`).
PNG tried out for nobody signed in.

Not tried out: the prints of `conflictSearch`.

### Static PNG and the print of a snapshot

Done (2026-12-04). There was little to move:

- **Static PNG** (`/api/static`, `controllers/static.js`) is made by a browser on the server that opens
  Vidi with nobody signed in, as before, so it shows what everybody may see. The page reads the snapshot
  from the public key-value route of v4 and the rest from the v4 API. Tried out in a clean GC2 with a
  snapshot and with a filter: all calls to GC2 are to the v4 API (`keyvalue`, `options`, `configurations`,
  `meta`, `map`, `ows`, `legends`), without a token.
- **A snapshot that is not there** is answered with 404 at once; before, the request was never answered.
  An image that is not made within a minute is answered with 504.
- **The print of a snapshot** (`GET /api/print/{db}?state=`) reads the snapshot with the SDK
  (`read()` of `controllers/gc2/stateSnapshots.js`) and no longer by a request to Vidi's own proxy. A
  snapshot that is not there or has no print in it is answered with an error, also where the request was
  left without an answer before.
- **A snapshot with a layer that needs a login** is answered with 403 and the names of the layers
  (decided 2026-12-04: such a snapshot can't be shared as an image, but it must be told). Before, the
  request was never answered, as the page waited for the layer. The server asks the public meta data of
  GC2 for the layers of the snapshot; a layer that needs a login is not in it, so a layer that is no
  longer there is refused the same way.
- **Not changed:** a static PNG is made with nobody signed in, also when the one who asks is signed in.
  The link to the image is made to be shared.

## Sign in without a session

Done (2026-12-04). Vidi no longer starts a session at GC2 (`/api/v2/session/*`) and has no session of its
own for a signed in user:

- **Signed in means a token that works.** The session extension (`extensions/session/browser`) shows the
  user as signed in when `gc2Client` has an access token that is valid or can be renewed, and reads the
  name, e-mail and properties of the user from the token (`gc2Client.getUser()`). The routes
  `/api/session/start`, `stop`, `status` and `check` are gone; the server part of the extension is an empty
  router, kept because configurations list it.
- **The user is told when the sign in ends without the user asking** (required 2026-12-04), with the
  message "You have been signed out". It happens when
  - the token expires and can't be renewed (the check every `extensionConfig.session.checkInterval`
    seconds, default 60, renews it in good time, so this is a refresh token that has expired or that GC2
    refuses),
  - GC2 answers 401 or 403 to a token that should be valid,
  - the page is opened with tokens from an earlier visit that can't be renewed, also when that is found
    out by the first request for meta data, before the extension is ready (`gc2Client.hasExpired()`),
  - the user has signed out in another tab.
  A tab that has been asleep checks when it's shown again. A print tells nobody.
- **Sign out** removes the tokens and the cookie with the token, and opens the sign out page of GC2.
- **The server knows the user by the token** the browser has handed to it in a cookie
  (`getUser()` in `controllers/gc2/token.js`), where it needs to: the owner of the older state snapshots
  (`shared.getCurrentUserIdentifiers()`, now a promise). What a token says can be written by anybody, so
  the token is checked with GC2 the first time it's seen (`GET /api/v4/users/{uid}`, which every user may
  ask about itself) and remembered in memory. Tried out in a clean GC2: the owner and a sub-user are
  known, a token that is not from GC2 is not.
- **The proxy of map images** (`controllers/gc2/wms.js`) only asks the v4 API, with the token or without.
- **The tests sign in with a token** (`helpers.getAuthCookie()` and `getTokens()`), which the fake GC2
  gives out, renews and accepts. `test/puppeteer/signIn.test.js` tests what the user is told.

Attention points:

- **Feature info on raster values in a layer that needs a login** no longer works for a signed in user:
  it goes through the proxy `/api/sql` to `sqlwrapper` of v2 (`custom_data`), which took the API key from
  the session, and can't take a token. It works for layers that are open. It needs a counterpart in v4.
- **External OpenID providers:** the sign in page still lets the user pick a database and "superuser"
  when the token names more than one, but the choice was used by `/api/v2/session/token`, which is no
  longer called, so it does nothing. There is still no replacement in v4.
- **An extension outside the core that reads `req.session`** (like `fkg_foto`, with
  `req?.session?.gc2SessionId`) gets nothing from it: there is no session (see "Clean-up").
- **Nothing ends a token early.** A user who is removed in GC2 is signed in until the access token
  expires, where the old check asked GC2 every minute if the session was alive.

## Sign in with an external OpenID provider

Decided 2026-12-09 and made in GC2 on the branch `feat/openid-login-v4` (2026-12-10; not merged, pushed
or deployed, and nothing of it is tried out from Vidi). The documentation is on that branch:
`docs/pages/advanced/openid.rst` and `docs/superpowers/specs/2026-12-09-openid-login-v4-design.md`.

- **GC2 is the one that signs in.** The clients keep GC2's own code flow and device flow against
  `/api/v4/oauth`. GC2's sign in page sends the user on to the provider (Keycloak), maps the user and
  gives out an ordinary GC2 token. What Vidi does about renewal and expiry is as before. The v4 API
  doesn't take tokens of the provider. `public/openid.html` used to run the code flow against the
  provider itself when the options of GC2 had `open_id`, and kept the provider's tokens as `gc2_tokens`,
  which GC2 answered 401 to. It now always runs the code flow against GC2 (client `gc2-cli`).
- **A token of the provider can be traded for a GC2 token** with a new grant on `/api/v4/oauth`, for a
  Vidi that is opened by a portal where the user is signed in already. The shape of the call is not
  settled. A GC2 without it answers 400.
- **Sub-users are made at the first sign in**, and get their privileges and groups from the claims
  (`claim_acl.json` on the GC2 server) at every sign in. A user with no matching claims is left as is, so
  rights can be set in GC2 too; taking the last group from a user at the provider doesn't take the access.
- **"superuser" in the claims** still signs the user in as the owner of the database (`uid` is the name of
  the database).
- **`properties` of the token**, which the editor reads, come from the claim `gc2_properties`.
- **A token is for one database.** With several in the claims the user picks on GC2's sign in page, so the
  picking in `public/openid.html` can go.
- **A user who is shut out at the provider** keeps the access until the tokens run out, up to about 25
  hours after the last sign in.
- **Sign out in GC2 also signs out at the provider.** Vidi always opens `<gc2>/signout?redirect_uri=…`,
  and no longer the `logout_uri` of the provider. `open_id` of the options is not read by Vidi any more.

Proposed in GC2 (spec draft `docs/superpowers/specs/2026-12-09-openid-login-v4-design.md` in geocloud2,
not approved): the trade is `POST /api/v4/oauth` with `grant_type`
`urn:ietf:params:oauth:grant-type:token-exchange`, `subject_token`, `subject_token_type`, `client_id`,
`database` and `superuser`; `/signout?redirect_uri=` signs out at the provider and comes back; and when a
claim matches, the claims set privileges and groups at every sign in, over what is set by hand.
Decided since: the trade only takes tokens the provider has given to clients on a list on the GC2 server
(`openIdConfig.trustedClientIds` and `openIdConfig.clientId`), so the client a portal gets its token
with must be on it; and with the provider set up, its button takes the place of GC2's own form for name
and password on the sign in page.

**A token that is renewed lacked `properties` and `email`:** the refresh token of the code flow was made
without them (and the tokens of the password grant had no e-mail, those of the device flow neither of
them). Vidi reads both from the access token (`gc2Client.getUser()`), so a page opened after the first
renewal, an hour after the sign in, showed no e-mail and gave the editor no properties, where the session
had them. Fixed in GC2 (geocloud2 commit `f02546c6` on local master, with tests, not pushed or deployed
2026-12-09). Vidi has no way around it for a GC2 without the fix; it could ask
`GET /api/v4/users/{uid}`.

As made in GC2:

- **The trade** takes `subject_token` (with `kid` in its header), `subject_token_type`, `database`,
  `superuser` (to ask to be the owner) and `client_id`, and answers as the other grants plus
  `issued_token_type`. Errors have `error` and `error_description`: 400 `invalid_request` and
  `invalid_grant`, 401 `unsupported_grant_type` when the server has no provider, 502
  `temporarily_unavailable` when the provider can't be reached. An older GC2 answers 400 to a JSON body.
- **Sign in page:** with `openIdConfig.clientSecret` set on the server, "Continue with ..." is shown
  in the place of the form. With `parentdb` sent along the user is always a sub-user of that database.
- **Sign out:** `GET /signout?redirect_uri=` goes by the sign out of the provider and
  `<host>/signout/done` before it comes back to `redirect_uri`, so there is one more round of redirects.
- **At the provider:** `<host>/openid/callback` and `<host>/signout/done` must be registered on the client
  of GC2. The claims GC2 reads are `database`, `superuser`, `preferred_username`, `email` and
  `gc2_properties`.

Done in Vidi: the database picking and the calls to `/api/v2/session/nonce` and
`/api/v2/database/search` are out of `public/openid.html`, and the sign out goes through GC2. Checked:
the sign in page goes to `/auth` of a GC2 with Keycloak set up, which shows "Continue with Keycloak".
The sign in at Keycloak itself and the sign out are not tried from Vidi.

**A Vidi opened by a page where the user is signed in already** (a portal) is signed in with the token
exchange (2026-12-11):

- The page hands Vidi a token of the provider with the embed API (`public/js/embed.js`):
  `embedApi.signIn(token, frame, {tokenType, superuser})`, which posts `{method: "signIn", token, …}` to
  the frame, with the origin of Vidi as the receiver. `embedApi.signOut(frame)` signs out of Vidi only:
  such a user has no session at GC2, and the page signs out at the provider.
- The session extension takes the message only from the page around Vidi (`window.parent` or
  `window.opener`), and only from the origins in `extensionConfig.session.signInOrigins` when it's set.
- `gc2Client.exchangeToken()` posts the grant to `/api/v4/oauth` with the client `gc2-cli` and the
  database Vidi shows, keeps the tokens as the sign in page does, and hands the access token to the Vidi
  server. From there on everything is as after a sign in: renewal, expiry, layers that need a login.
- The page is told with `{type: "signInCallback", success, user}` or `{…, success: false, status, error,
  message}` (callbacks `embedApi.signedIn[frame]`), and with `{type: "signInExpired"}` when the tokens of
  GC2 can't be renewed any more (`embedApi.signInExpired[frame]`), so it can send a new token. No tokens
  are sent back. A sign in that fails leaves the user as before, so a GC2 without the grant or without
  a provider (400 or 401) gives an anonymous Vidi.
- Not done: a token in the URL (it would end in logs and the history), and a way for a page that opens
  Vidi in a new window to hand over the token other than posting the same message to that window.
- The cookie for the proxy of map images is `SameSite=Lax`, so it's not kept when Vidi is embedded in a
  page on another site. Layers that need a login and are drawn by Leaflet are then not shown; layers
  drawn by MapLibre and everything fetched by the browser itself work. A Vidi on the same site as the
  page (a subdomain) has no such limit. Not changed, as the cookie also tells the server who the user is
  when snapshots and symbols are written.

Checked with the fake GC2 (`test/puppeteer/signInEmbedded.test.js`): a sign in, a token GC2 refuses, a
message from somebody else than the page around Vidi, and a sign out. Against a real GC2 only the refusal
is seen (400 `unsupported_grant_type` from a GC2 without a provider); a real token of Keycloak has not
been traded from Vidi.

## Clean-up

Done (2026-12-04), after the last use of the session was gone:

- **Removed proxies:** `/api/meta`, `/api/setting`, `/api/baselayer`, `/api/legend`, `/api/bulk`,
  `/api/key-value` and `/api/feature` (`controllers/gc2/*.js`), which nothing in Vidi called any more, and
  the API test of `/api/key-value`.
- **Removed session:** `express-session` and its stores (Redis and files in `/tmp/sessions`) are no longer
  set up in `index.js`, and the packages `express-session`, `connect-redis`, `redis` and
  `session-file-store` are taken out. The options `redis` and `sessionMaxAge` do nothing now, and Vidi
  needs no Redis. The cookie `connect.gc2` is no longer set.
- **The `session` parameter in the URL** signed a user in with the id of a session. It can't any more, and
  is only taken out of the URL.
- **Proxies that are left**, and why:

| Route | Calls | Why it's left |
|---|---|---|
| `/api/wms`, `/api/mapcache` | v4 `ows` and `mapcache` | Images of layers that need a login can't be asked for with a token in a header |
| `/api/state-snapshots` | v4 keyvalue with a guest token, v2 keyvalue | The snapshots of browsers, and the older ones without an owner |
| `/api/gc2/config` | v4 configurations | Run-time configurations by name |
| `/api/sql` | v2 `sql` and `sqlwrapper`, always as nobody | `custom_data` (feature info on raster values) and `store`, and the extension `aau` |
| `/api/elasticsearch` | v2 `elasticsearch` | The older search module `danish` |
| `/api/symbols`, `/api/extension/conflictSearch`, `/api/print`, `/api/static` | v4 with the SDK | Work done on the server |

Not cleaned: the fake GC2 of the tests still answers the v1 routes the removed proxies called, and the
service worker still has rules for `/api/feature`.

## Search

Started (2026-12-03), not done:

- **The module `danishSearch`** is new and built on `@mapcentia/danish-search` (`file:../danish-search` in
  `package.json`, as the SDK). It's picked with `enabledSearch`, which now also works from a run-time config.
  The result is shown in the map, or handed to the caller in the shape the older module hands it over in
  (`this.layer`, `this.geoJSON`), which the conflict search uses.
- **The component** got the options `client`, `api` (`"v2"` or `"v4"`), an element as `el` and a way to
  remove itself (not committed in danish-search). Its default is v2, as the national indices on dk.gc2.io
  don't have the v4 route yet.
- **The route without a token** is new in GC2 (geocloud2, local master, not pushed):
  relations with the authentication "Write" or "None" can be searched; a geofence rule for everybody refuses
  the search.
- **Tried out** against the indices in `mydb` on localhost, through v2 and through the route of v4 without a
  token (`api: "v4"`): a full address gives suggestions, and picking one shows it in the map. The two give
  the same answers. (A geofence rule for everybody in `mydb` made every search without a token answer 403,
  until it was removed.)
- **The mapping of the indices.** The component sums up and sorts on columns, which must be `keyword` in the
  index: `vejnavn`, `postnrnavn`, `postnr` and `kommunekode` of `dar.adgangsadresser_view`, and `ejerlavsnavn`,
  `litra` and `kommunekode` of `matrikel.jordstykke_view`. It's set in the meta data of the views
  (`elasticsearch`), next to the analyzers of the `string` columns, and the indices are built again. Done
  for `mydb` on localhost; after that street names, towns, cadastral districts and parcels give suggestions
  through v4.
- **A parcel that is picked** is fetched with its geometry from a relation, which is `matrikel.jordstykke` in
  the national GC2. On localhost the parcels have no geometry of their own; it's in `matrikel.lodflade`, and
  the view `matrikel.jordstykke_m_geom` puts the two together. The relation is set with
  `searchConfig.danishSearch.tables` (`{matrikel: "matrikel.jordstykke_m_geom"}`). Tried out through v4:
  a parcel that is picked is shown in the map.
- **Extra searches** (`searchConfig.extraSearches`) are handed to the component in the format of the module
  `danish`. Tried out through v4 with place names (`geodanmark/stednavne`): a picked name is shown in the map
  at the `zoom` of the search.
- **Not moved:** the older module `danish` with its searches for properties (ESR, SFE) and the "advanced"
  results in the draw module; and the proxy `/api/elasticsearch`.

## Configurations

Done (2026-12-03). The proxy `/api/gc2/config` stays, but asks the v4 API and no longer needs the session:

- The list and the body of a published configuration are read from the public route.
- A configuration that is not published is read with the token of the signed in user (the cookie of
  `controllers/gc2/token.js`), which GC2 takes from the owner of the database only. The v2 API gave it to
  the user who made it; a sub-user now gets the published ones only.
- The proxy resolves `$ref` in a configuration, which is why the browser doesn't ask GC2 itself: the files
  pointed to would have to allow requests from other origins, and the library for it is 3 MB.
- Links to configurations (`?config=/api/v2/configuration/{db}/{key}.json`) are unchanged; only the key in
  them is used.

Tried out in a clean GC2 as anonymous, owner and sub-user, with a `$ref` in the body, and in the browser.

## State snapshots

Done (2026-12-03), in `browser/modules/stateSnapshots/store.js`:

- **Reading by id** goes to `GET /api/v4/keyvalue/database/{db}/{key}` without a token. GC2 answers for keys
  that are public and for keys without an owner (all the snapshots made through v2). Shared links (`?state=`)
  and "apply" use it. Prints and static PNG read on the server through the proxy, as before.
- **Snapshots of a signed in user** are made, changed and deleted in the key-value store of v4 with the token
  of the user (`public` is true, the owner is the user). The list is `GET /api/v4/keyvalue?prefix=state_snapshot_`,
  of which the keys the user owns are shown. The `uid` of a token is the same name the session of v2 gave a
  user, also for sub-users (tried out).
- **Snapshots of a browser** (nobody signed in) go through the proxy `/api/state-snapshots`
  (`controllers/gc2/stateSnapshots.js`). A browser has no token, so the proxy writes to the key-value store
  of v4 with a guest token (`POST /api/v4/oauth/guest`), which GC2 gives for the default user of the
  database. The snapshots of all browsers are then owned by that user in GC2, and the proxy keeps the
  browsers apart by the cookie, as before. The token is kept by the server for each database until it
  expires. The OAuth client is `gc2.clientId` in the config (default `gc2-cli`) and must be a public one.
- **A database without a default user** gives no guest token. The proxy then keeps the snapshots through
  the v2 key-value store, as before, and tells so in the log of the server.
- **Snapshots from before this**, of browsers and of users, have no owner in GC2, where only the owner of
  the database can change them through v4. They are listed with the others and changed through the proxy
  with the v2 API. (The browser sends the old snapshots of users to the proxy for that.)
- **The proxy reads** a snapshot by its id from the public route of v4, which prints and static PNG use.
- **"Seize"** deletes the snapshot of the browser through the proxy and makes it again as the user's in v4
  with the same id, so links keep working. If the second step fails, the snapshot is lost.

The two routes are new in GC2 (working copy of geocloud2, not committed). Tried out in a clean GC2 with a real
login: list, create as user and as browser, apply, update, seize, a shared link opened without being signed
in, and delete; and for a browser with and without a default user in the database.

Open, to be decided:

- **The v2 key-value store is still used** for databases without a default user and for the old snapshots.
  When the default user of a database is removed, the snapshots of browsers that were made with the guest
  token can no longer be changed.
- **The list of a browser** is all the snapshots the guest can read in the database (its own, the public
  ones and the old ones), which the proxy picks the ones of the browser from. That's heavy for a database
  with many snapshots; a filter on a property of the value in GC2 would help.
- **A migration in GC2** that sets the owner of the old snapshots from the user they name, so sub-users can
  change theirs in v4 and the proxy is not needed for them. It changes data in every database.
  Decided 2026-12-03: it waits. Until it's done the old snapshots keep the v2 key-value store alive, which
  must be kept in mind before v2 is switched off in GC2.

## Phases

1. **Clarification and work in GC2.** Close the gaps above and decide where anonymous snapshots live (see
   "Decisions").
2. **Foundation in Vidi.** Bundle the SDK (it replaces the CDN copy in `openid.html` and
   `@mapcentia/gc2-js-client`). Add a core module that owns the client and the token: a guest token at start
   up, `CodeFlow` at login, and renewal. A config option selects v2 or v4, so both ways can run side by side
   until the last phase. The fake GC2 (`test/fake-gc2`) gets the v4 endpoints, and `npm run test:gc2` becomes
   the contract test against a real GC2.
3. **Anonymous reading.** Move one module at a time: meta data, legend, configurations, extent, tiles (OWS
   and MapCache URLs), SQL (vector layers, WebGL NDJSON, feature info) and search. An adapter translates the
   answers of v4 to the shapes the modules use today (`relations` to the `data` array of meta, for one), so
   the many call sites stay as they are.
4. **Login.** Keep the token in the browser instead of trading it for a session. Protected layers: the
   proxy for `/api/wms` and `/api/mapcache` stays and gets the token from a cookie, and MapLibre gets the
   header through `transformRequest` (see "Protected layers as images"). Sub-users follow from the token, so
   the `user@db` rewrite goes away. The session check becomes handling of an expired token.
5. **Writing.** The editor (`Features` or WFS-T), state snapshots and symbols.
6. **What is more than a proxy.**
   - Print and static PNG: the headless browser has to get the user's token. Today it gets the session
     cookie in the URL.
   - `conflictSearch`, which builds SQL on the server and reports progress over socket.io.
   - Stored SQL results and Excel download in the SQL proxy.
   - The service worker: it caches `/api/*` and has offline handling keyed on `/api/sql`, which has to follow
     the calls to GC2's own URLs on another origin.
   - Extensions that call `/api/sql` and the other proxies.
7. **Clean up.** Remove the proxies except the one for protected Leaflet layers, `express-session` and Redis,
   the v2 way and the config option. Node keeps serving files, templates, print, the run-time config files
   (`configUrl`) and the images of protected Leaflet layers.

## Risks

- **Extensions of third parties** call the proxies directly, so the proxies should live on as a deprecated
  compatibility layer for a period.
- **CORS:** each GC2 installation has to allow the origin of Vidi with the `Authorization` header
  (`AccessControlAllowOrigin` in GC2's `App.php`).
- **Life time of tokens:** one hour for the access token and 24 hours for renewal. A Vidi that is left open
  must be able to renew, and otherwise fall back to guest and tell the user (as the session check does now).
- **Danish search** calls `dk.gc2.io` anonymously on v2 (search and SQL) and needs a guest token of its own
  there.
- **Databases without a default user:** everything that is moved so far works without one. What will need a
  guest token later (search, snapshots, symbols) won't.
- **Embedded Vidi:** the token is kept in the storage of the browser, which third party frames can be denied.
  Has to be tried out in the browsers that matter.

## Decisions

- Is a default user and a public OAuth client a requirement for every database, or must Vidi be able to run
  with no token at all?
- Are anonymous snapshots solved in GC2 (ownership for each browser), or does Vidi keep one small endpoint on
  the server for them?
- For how long do the proxies stay for the sake of the extensions?

## Mapping of endpoints

| v1/v2 | v4 | Note |
|---|---|---|
| `/api/v1/meta/{db}/{schema}` | `/api/v4/meta/database/{db}/{query}` (public), `/api/v4/meta/{query}` (token) | `relations` keyed by name instead of a `data` array, other names of properties; see "Gaps" for what is missing |
| `/api/v1/setting/{db}` | `/api/v4/map/database/{db}/schema/{schema}` (public, not released), `/api/v4/map/schema/{schema}` (token) | Center, zoom and extent in EPSG:4326, where v1 answers in EPSG:3857 for all schemata at once |
| `/api/v1/baselayerjs/{db}` | `/api/v4/options` (public, not released) | JSON instead of a script, other names |
| `/api/v1/legend/json/{db}` | `/api/v4/legends/database/{db}/{layers}` | Public; layers the caller can't read are left out |
| `/api/v2/configuration/{db}` | `/api/v4/configurations/database/{db}/{key}` (public), `/api/v4/configurations` (super user) | `{key}.json` gives the raw body |
| `/api/v2/session/start`, `/api/v2/session` | `/api/v4/oauth` (password, code with PKCE, refresh, device, guest) | |
| `/api/v2/session/token` | none found | |
| `/api/v2/keyvalue/{db}` | `/api/v4/keyvalue/{key}` | Token; keys have an owner and a public flag |
| `/api/v2/sql`, `/api/v2/sqlwrapper` | `/api/v4/sql` (token), `/api/v4/sql/database/{db}` (public, anonymous) | `output_format` geojson, ndjson, json, csv, excel; several statements run in one transaction |
| `/api/v2/elasticsearch/search` | `/api/v4/schemas/{schema}/tables/{table}/search` | Token |
| `/api/v2/feature` | `/api/v4/schemas/{schema}/tables/{table}/features` | Token |
| `/wms/{db}/{schema}` | `/api/v4/ows/schema/{schema}/database/{db}` | Public for layers that are not `Read/write` |
| `/mapcache/{db}/...` | `/api/v4/mapcache/database/{db}/...` | Public for layers that are not `Read/write` |
