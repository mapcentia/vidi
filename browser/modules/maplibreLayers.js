/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

/*global L:false */

/**
 * Leaflet layers drawn by MapLibre GL JS.
 *
 * Every layer in this module is a thin Leaflet layer (a proxy), which can be added to and removed
 * from the Leaflet map, put in the layer control and so on like any other Leaflet layer. The
 * proxies don't draw anything themselves. They hand their MapLibre sources and layers over to one
 * shared MapLibre map for each Leaflet map (the host), so all of them are drawn in one canvas with
 * one WebGL context. Browsers only allow a limited number of WebGL contexts in a page.
 *
 * The only exception is a base layer in the "two layers at once" mode (side-by-side/overlay). The
 * two base layers are clipped and faded through their own containers, so each needs its own canvas.
 *
 * The map can be in web mercator or in a projection set up in crs.js (see getMaplibreProjection). In
 * the latter case the projection is registered in MapLibre, which is an experimental feature of
 * MapLibre GL JS 6.
 */

import {getMaplibreProjection} from './crs';

/**
 * The headers a request for the v4 API of GC2 must have: the token of the signed in user, if there is one.
 * Other requests get none. The module for GC2 can't be loaded before geocloud.js is, which loads this file,
 * so it's fetched here.
 */
const getGc2Headers = (url) => require('./gc2Client').getHeadersFor(url);

const PANE = 'maplibre-shared';
// Above the tile pane (200), which holds the raster base layers, and below the pane with the
// overlays of the base layers (210)
const BASE_Z_INDEX = 205;
const OVERLAY_PREFIX = 'vidi-overlay:';
const DEFAULT_COLOR = '#3388ff';
// Pixels around a click, which are searched for features
const CLICK_TOLERANCE = 4;
// Milliseconds between the searches for a feature below the mouse (the same as the UTF grid)
const MOUSE_INTERVAL = 66;
// Paint properties scaled by the opacity of an overlay
const OPACITY_PROPERTIES = {
    fill: ['fill-opacity'],
    line: ['line-opacity'],
    circle: ['circle-opacity', 'circle-stroke-opacity'],
    symbol: ['icon-opacity', 'text-opacity'],
    raster: ['raster-opacity']
};
// The MapLibre layers an overlay can be drawn with, bottom first
const LAYER_TYPES = ['fill', 'line', 'circle', 'symbol'];
// The geometry layers can have labels: properties of a symbol layer given together with their own
// properties, like {"line": {"line-color": "#ff0000", "text-field": "{name}"}}. They are drawn by a
// symbol layer for the geometry type, above all the geometry layers.
const LABELED_TYPES = ['fill', 'line', 'circle'];
const LABEL_SUFFIX = '-labels';
const SYMBOL_PROPERTY = /^(text|icon|symbol)-/;
// All ids of layers an overlay can have, bottom first
const LAYER_IDS = ['fill', 'line', 'circle', ...LABELED_TYPES.map(type => type + LABEL_SUFFIX), 'symbol'];
// A style has the properties of a layer in one object. MapLibre keeps them apart as paint and
// layout properties, so they are sorted out with these.
const LAYOUT_PROPERTIES = {
    fill: ['fill-sort-key'],
    line: ['line-cap', 'line-join', 'line-miter-limit', 'line-round-limit', 'line-sort-key'],
    circle: ['circle-sort-key']
};
// Most properties of a symbol layer are layout properties, so here the paint properties are matched
const SYMBOL_PAINT_PROPERTY = /^(icon|text)-(opacity|color|halo-color|halo-width|halo-blur|translate|translate-anchor)$/;
const isLayoutProperty = (type, property) => {
    if (property === 'visibility') return true;
    return type === 'symbol' ? !SYMBOL_PAINT_PROPERTY.test(property) : LAYOUT_PROPERTIES[type].indexOf(property) > -1;
};
// An icon-image, which is a URL (absolute, relative to the host or a data URL), is loaded when it's needed
const IMAGE_URL = /^(https?:)?\/\/|^\/|^data:image\//;

// Marks a tile URL, which must be rewritten to the tile scheme of MapCache (see _transformRequest)
const GRID_TILE_MARKER = 'vidi_grid_tile=1';
const registeredProjections = {};

/**
 * Tells if the layers drawn by MapLibre can be shown in the projection of a Leaflet map
 */
const supportsCrs = (map) => {
    const code = map.options.crs && map.options.crs.code;
    return code === 'EPSG:3857' || !!getMaplibreProjection(code);
};

/**
 * Registers a projection in MapLibre the first time it's used
 *
 * @returns {Promise} Resolved when the workers of MapLibre can project GeoJSON too
 */
const registerProjection = (projection) => {
    if (registeredProjections[projection.name]) return registeredProjections[projection.name];
    window.maplibregl.addProjection({
        name: projection.name,
        definition: projection.definition,
        projection: window.proj4('EPSG:4326', projection.definition),
        tileMatrixSet: projection.tileMatrixSet
    });
    // GeoJSON is projected in the workers, which need proj4 for it. The script is built next to the worker of MapLibre.
    const url = new URL('maplibre-projection-worker.mjs', window.maplibregl.getWorkerUrl()).href;
    registeredProjections[projection.name] = window.maplibregl.importScriptInWorkers(url).catch(e => {
        console.error('MapLibre: could not load ' + url + '. GeoJSON (WebGL) layers are drawn in the wrong place. Run "npm run build:libs".', e);
    });
    return registeredProjections[projection.name];
};

const hosts = new WeakMap();
let uidCounter = 0;

// 1 px transparent GIF
const EMPTY_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAHAAACH5BAUAAAAALAAAAAABAAEAAAICRAEAOw==';
// The part of the map outside the view, which a single tiled raster layer is requested for (the
// same as the padding of the canvas, so the image covers it)
const SINGLE_TILE_PADDING = 0.1;
const MAX_LATITUDE = 85.0511;

const emptyStyle = () => ({version: 8, sources: {}, layers: []});
const emptyCollection = () => ({type: 'FeatureCollection', features: []});

/**
 * MapLibre fetches tiles in a web worker, where a relative URL can't be resolved. The URL can't be
 * run through the URL class, as it would encode the {z}/{x}/{y} templates.
 */
const absoluteUrl = (url) => {
    if (url.startsWith('//')) return window.location.protocol + url;
    if (url.startsWith('/')) return window.location.origin + url;
    return url;
};

/**
 * The shared MapLibre map of a Leaflet map
 */
class MaplibreHost {
    constructor(map) {
        this.map = map;
        this.glLayer = null;
        this.ready = false;
        this.overlays = [];
        this.base = null;
        this.baseToken = 0;
        this.baseIds = {sources: [], layers: []};
        this.loading = new Set();
        // Set if the map is in another projection than web mercator
        this.projection = getMaplibreProjection(map.options.crs && map.options.crs.code);
        this.hovered = null;
        this.hoveredKey = null;
        // Set while two base layers are shown at once, see _syncTwoLayersMode()
        this.baseSuspended = false;
        map.on('layeradd layerremove', this._syncTwoLayersMode, this);
        map.on('click', this._onClick, this);
        map.on('mousemove', L.Util.throttle(this._onMouseMove, MOUSE_INTERVAL, this), this);
        map.on('mouseout', () => this._setHovered(null, null));
    }

    getGlMap() {
        return this.glLayer && this.glLayer._map ? this.glLayer.getMaplibreMap() : null;
    }

    getContainer() {
        return this.glLayer ? this.glLayer.getContainer() : null;
    }

    /**
     * Creates the shared MapLibre map and makes sure it is in the Leaflet map
     */
    _ensure() {
        if (!this.map.getPane(PANE)) {
            const pane = this.map.createPane(PANE);
            pane.style.zIndex = BASE_Z_INDEX;
            // Lets the Leaflet layers below the canvas get the mouse events
            pane.style.pointerEvents = 'none';
        }
        if (!this.glLayer) {
            const style = emptyStyle();
            if (this.projection) {
                this.projectionReady = registerProjection(this.projection);
                style.projection = {type: this.projection.name};
            } else if (!supportsCrs(this.map)) {
                console.warn(`MapLibre: the projection ${this.map.options.crs.code} is not set up for MapLibre (see crs.js), so the layers are drawn in the wrong place`);
            }
            this.glLayer = L.maplibreGL({
                style,
                pane: PANE,
                canvasContextAttributes: {
                    // Needed for screenshots and print
                    preserveDrawingBuffer: true
                }
            });
            if (this.projection) this._syncZoomWithProjection(this.glLayer);
            this.glLayer.on('add', this._onGlAdded, this);
            this.glLayer.on('remove', () => {
                this.ready = false;
            });
        }
        if (!this.map.hasLayer(this.glLayer)) {
            this.map.addLayer(this.glLayer);
        }
    }

    /**
     * Returns the code of the projection of the map, like EPSG:3857
     */
    getSrs() {
        return this.projection ? this.projection.name : 'EPSG:3857';
    }

    /**
     * Returns the token for the bounding box of a tile in a tile URL
     */
    getBboxToken() {
        return this.projection ? '{bbox}' : '{bbox-epsg-3857}';
    }

    /**
     * Returns the zoom of MapLibre, which shows the same as a zoom of the Leaflet map does. MapLibre
     * has 512 px tiles, so in web mercator it's one lower. In a registered projection it follows
     * from the resolution, as the zoom levels of the Leaflet projection can be anything.
     */
    getGlZoom(zoom) {
        if (!this.projection) return zoom - 1;
        const resolution = 1 / this.map.options.crs.scale(zoom);
        return Math.log2(this.projection.tileMatrixSet.extentAtZoom0 / (512 * resolution));
    }

    /**
     * leaflet-maplibre-gl takes the map to be in web mercator, where the zoom of MapLibre is one
     * lower than the one of Leaflet. The methods where it sets the zoom are replaced.
     *
     * It also takes the north west corner of the bounds of the map to be the top left corner of the
     * view. That only holds when north is straight up everywhere, which it is not in a projection
     * like UTM, so the methods using it are replaced too. Otherwise the canvas drifts away from the
     * Leaflet layers while a zoom is animated.
     */
    _syncZoomWithProjection(glLayer) {
        const host = this;
        glLayer._transformGL = function (gl) {
            const center = this._map.getCenter();
            gl.jumpTo({center: [center.lng, center.lat], zoom: host.getGlZoom(this._map.getZoom())});
        };
        glLayer._pinchZoom = function () {
            const center = this._map.getCenter();
            this._glMap.jumpTo({center: [center.lng, center.lat], zoom: host.getGlZoom(this._map.getZoom())});
        };
        glLayer._animateZoom = function (e) {
            const map = this._map;
            // The canvas is moved and scaled, so its top left corner ends where Leaflet puts that
            // position at the end of the animation. It is what Leaflet does with its own layers.
            const padding = map.getSize().multiplyBy(this.options.padding);
            const topLeft = map.containerPointToLatLng(L.point(-padding.x, -padding.y));
            const offset = map._latLngToNewLayerPoint(topLeft, e.zoom, e.center).subtract(L.DomUtil.getPosition(this._container));
            L.DomUtil.setTransform(this._glMap._actualCanvas, offset, map.getZoomScale(e.zoom));
        };
        glLayer._transitionEnd = function () {
            L.Util.requestAnimFrame(function () {
                if (!this._map || !this._glMap) return;
                const center = this._map.getCenter();
                // The view is where it ends, so the canvas is put back in its place
                const offset = L.point(0, 0);
                this._resizeContainer();
                L.DomUtil.setTransform(this._glMap._actualCanvas, offset, 1);
                this._glMap.once('moveend', L.Util.bind(function () {
                    this._zoomEnd();
                }, this));
                this._glMap.jumpTo({center: [center.lng, center.lat], zoom: host.getGlZoom(this._map.getZoom())});
            }, this);
        };
        glLayer._resize = glLayer._transitionEnd;
    }

    /**
     * Rewrites the URL of a cached tile to the tile scheme of MapCache. A tile of MapLibre is
     * numbered from the top of the tile at zoom 0, which is bigger than the extent of the grid of
     * MapCache (see crs.js). MapCache numbers the rows from the top row of the grid, and its zoom is
     * lower. MapLibre can't do that with a URL template.
     */
    _transformRequest(url) {
        // Requests for GC2 get the token of the signed in user, so layers that need a login can be fetched
        // straight from GC2
        const headers = getGc2Headers(url);
        if (!this.projection || url.indexOf(GRID_TILE_MARKER) === -1) return {url, headers};
        const grid = this.projection.grid;
        return {
            headers,
            url: url.replace(/\/(\d+)\/(\d+)\/(\d+)(\.[a-z]+)\?/, (match, z, x, y, extension) => {
                const zoom = parseInt(z) - grid.zoomOffset;
                if (zoom < 0 || zoom >= grid.resolutions.length) return match;
                const tile = grid.tileSize * grid.resolutions[zoom];
                // Row from the bottom of the grid, which the tiles are anchored at
                const fromBottom = Math.pow(2, parseInt(z)) - 1 - parseInt(y);
                const rows = Math.ceil((grid.extent[3] - grid.extent[1]) / tile);
                return `/${zoom}/${x}/${rows - 1 - fromBottom}${extension}?`;
            })
        };
    }

    /**
     * The MapLibre map is created each time its Leaflet layer is added to the map, so everything
     * is handed over again from the proxies.
     */
    _onGlAdded() {
        const gl = this.glLayer.getMaplibreMap();
        this.ready = false;
        this.baseIds = {sources: [], layers: []};
        try {
            // leaflet-maplibre-gl only sizes and positions its container when it is created
            this.glLayer._resizeContainer();
            this.glLayer._update();
        } catch (e) {
            console.warn("Could not sync MapLibre layer with the map", e);
        }
        gl.on('dataloading', (e) => this._onDataLoading(e));
        gl.on('idle', () => this._onIdle());
        gl.on('error', (e) => this._onError(e));
        gl.on('styleimagemissing', (e) => this._loadImage(e.id));
        gl.setTransformRequest((url) => this._transformRequest(url));
        const start = () => {
            // Data handed over before the workers can project it would be drawn in the wrong place
            if (this.projectionReady) {
                this.projectionReady.then(startWhenProjectionIsReady);
            } else {
                startWhenProjectionIsReady();
            }
        };
        const startWhenProjectionIsReady = () => {
            if (this.getGlMap() !== gl || this.ready) return;
            this.ready = true;
            if (this.base) this._applyBase();
            this.overlays.forEach(overlay => this._attach(overlay));
            this.reorder();
        };
        if (gl.style && gl.style._loaded) {
            start();
        } else {
            gl.once('style.load', start);
        }
    }

    /**
     * Loads an image used as icon-image, when its name is a URL. It's loaded as an HTML image, so
     * SVG works too.
     */
    _loadImage(id) {
        if (typeof id !== 'string' || !IMAGE_URL.test(id)) return;
        if (!this.images) this.images = {};
        if (this.images[id] === 'loading') return;
        const add = (image) => {
            const gl = this.getGlMap();
            if (gl && !gl.hasImage(id)) gl.addImage(id, image);
        };
        // The MapLibre map is created again when its Leaflet layer is added again
        if (this.images[id]) {
            add(this.images[id]);
            return;
        }
        this.images[id] = 'loading';
        const image = new Image();
        image.crossOrigin = 'anonymous';
        image.onload = () => {
            // An SVG without a size has none as an image
            if (!image.width || !image.height) {
                image.width = image.width || 32;
                image.height = image.height || 32;
            }
            this.images[id] = image;
            try {
                add(image);
            } catch (e) {
                console.warn('MapLibre: could not add the image ' + id, e);
            }
        };
        image.onerror = () => {
            delete this.images[id];
            console.warn('MapLibre: could not load the image ' + id);
        };
        image.src = id;
    }

    /**
     * Text is drawn with the fonts of the browser, unless a URL to glyphs (fonts) is set. It can be
     * set in the style of an overlay, and is shared by all layers in the map. The style of a
     * MapLibre base layer sets its own.
     */
    _setGlyphs(overlay) {
        const gl = this.getGlMap();
        const glyphs = overlay.options.paint?.glyphs;
        if (gl && typeof glyphs === 'string' && glyphs !== '' && gl.getGlyphs() !== glyphs) {
            gl.setGlyphs(glyphs);
        }
    }

    _markLoading(proxy) {
        if (this.loading.has(proxy)) return;
        this.loading.add(proxy);
        proxy.fire('loading');
    }

    _onDataLoading(e) {
        if (!e.sourceId) return;
        if (this.base && this.baseIds.sources.indexOf(e.sourceId) > -1) {
            this._markLoading(this.base);
            return;
        }
        this.overlays.forEach(overlay => {
            if (overlay._tracksLoading && overlay.getSourceId() === e.sourceId) this._markLoading(overlay);
        });
    }

    _onIdle() {
        this.loading.forEach(proxy => {
            // The proxy is still waiting for its sources to be handed over
            if (proxy._glPending) return;
            this.loading.delete(proxy);
            proxy.fire('load');
        });
    }

    _onError(e) {
        if (this.base && e && e.sourceId && this.baseIds.sources.indexOf(e.sourceId) > -1) {
            this.base.fire('tileerror', e);
        }
        console.warn('MapLibre: ' + (e?.error?.message || e?.message || 'unknown error'));
    }

    // ---- Overlays ----

    addOverlay(overlay) {
        if (this.overlays.indexOf(overlay) === -1) this.overlays.push(overlay);
        if (overlay._tracksLoading) {
            overlay._glPending = true;
            this._markLoading(overlay);
        }
        this._ensure();
        if (this.ready) {
            this._attach(overlay);
            this.reorder();
        }
    }

    removeOverlay(overlay) {
        this.overlays = this.overlays.filter(o => o !== overlay);
        this.loading.delete(overlay);
        overlay._glPending = false;
        if (this.hovered && this.hovered.overlay === overlay) this._setHovered(null, null);
        const gl = this.getGlMap();
        if (gl && this.ready) {
            overlay.getGlLayerIds().forEach(id => {
                if (gl.getLayer(id)) gl.removeLayer(id);
            });
            Object.keys(overlay.getGlSources()).forEach(id => {
                if (gl.getSource(id)) gl.removeSource(id);
            });
        }
        this.reorder();
    }

    _attach(overlay) {
        const gl = this.getGlMap();
        const sources = overlay.getGlSources();
        try {
            Object.keys(sources).forEach(id => {
                if (!gl.getSource(id)) gl.addSource(id, sources[id]);
            });
            this._setGlyphs(overlay);
            overlay.getGlLayers().forEach(layer => {
                if (!gl.getLayer(layer.id)) gl.addLayer(layer);
            });
        } catch (e) {
            console.error('Could not add layer to MapLibre', e);
        }
        overlay._glPending = false;
        gl.triggerRepaint();
        if (typeof overlay.onGlAttached === 'function') overlay.onGlAttached();
    }

    /**
     * Returns the MapLibre source of an overlay, if it's handed over
     */
    getSource(overlay) {
        const gl = this.getGlMap();
        return gl && this.ready ? gl.getSource(overlay.getSourceId()) : undefined;
    }

    updateOpacity(overlay) {
        const gl = this.getGlMap();
        if (!gl || !this.ready) return;
        overlay.getGlLayers().forEach(layer => {
            if (!gl.getLayer(layer.id)) return;
            OPACITY_PROPERTIES[layer.type].forEach(property => {
                if (typeof layer.paint[property] === 'number') gl.setPaintProperty(layer.id, property, layer.paint[property]);
            });
        });
    }

    /**
     * Draws an overlay with its current paint properties. The MapLibre layers are created again
     * (the source and its data stay), so properties which are no longer set fall back to the defaults.
     *
     * @returns {Array} Error messages from MapLibre, like an invalid paint property
     */
    restyle(overlay) {
        const gl = this.getGlMap();
        const errors = [];
        if (!gl || !this.ready || !gl.getSource(overlay.getSourceId())) return errors;
        // Validation errors are fired while the layer is added
        const onError = (e) => errors.push(e?.error?.message || e?.message || 'Unknown error');
        gl.on('error', onError);
        try {
            overlay.getGlLayerIds().forEach(id => {
                if (gl.getLayer(id)) gl.removeLayer(id);
            });
            this._setGlyphs(overlay);
            overlay.getGlLayers().forEach(layer => gl.addLayer(layer));
        } catch (e) {
            errors.push(e.message);
        } finally {
            gl.off('error', onError);
        }
        this.reorder();
        return errors;
    }

    /**
     * All layers share one canvas, so they can't be stacked between the Leaflet layers one by one.
     * The overlays are stacked among themselves by the z-index of their Leaflet panes (which follow
     * the order of the layer tree) and always above a MapLibre base layer. With a MapLibre base
     * layer the canvas takes the place of the base layers, so every Leaflet overlay is drawn above
     * it. Without one the canvas takes the place of the top most MapLibre overlay.
     */
    reorder() {
        const pane = this.map.getPane(PANE);
        if (!pane) return;
        const zIndex = (overlay) => {
            const overlayPane = overlay.options.pane ? this.map.getPane(overlay.options.pane) : null;
            const z = overlayPane ? parseInt(overlayPane.style.zIndex, 10) : NaN;
            return isNaN(z) ? 0 : z;
        };
        const sorted = this.overlays.map(overlay => ({overlay, z: zIndex(overlay)})).sort((a, b) => a.z - b.z);
        const top = sorted.length > 0 ? sorted[sorted.length - 1].z : 0;
        pane.style.zIndex = ((this.base && !this.baseSuspended) || top === 0) ? BASE_Z_INDEX : top;
        this.sorted = sorted.map(item => item.overlay);

        const gl = this.getGlMap();
        if (!gl || !this.ready) return;
        const wanted = [];
        this.sorted.forEach(overlay => overlay.getGlLayers().forEach(layer => {
            if (gl.getLayer(layer.id)) wanted.push(layer.id);
        }));
        const current = gl.getLayersOrder().filter(id => id.startsWith(OVERLAY_PREFIX));
        if (wanted.join() !== current.join()) {
            wanted.forEach(id => gl.moveLayer(id));
        }
    }

    /**
     * Returns the features at a point of all overlays, which have their features in the browser
     * (the GeoJSON layers). The features of the top most layer are first.
     *
     * @param {L.LatLng} latlng
     *
     * @returns {Array} Objects with feature and layer
     */
    queryFeatures(latlng) {
        const gl = this.getGlMap();
        const result = [];
        if (!gl || !this.ready || !latlng) return result;
        const point = gl.project([latlng.lng, latlng.lat]);
        const box = [[point.x - CLICK_TOLERANCE, point.y - CLICK_TOLERANCE], [point.x + CLICK_TOLERANCE, point.y + CLICK_TOLERANCE]];
        const overlays = (this.sorted || this.overlays).slice().reverse();
        for (const overlay of overlays) {
            if (!overlay._hasFeatures) continue;
            const ids = overlay.getGlLayers().map(layer => layer.id).filter(id => gl.getLayer(id));
            if (ids.length === 0) continue;
            // A feature is rendered once for each tile and layer it is in
            const seen = new Set();
            gl.queryRenderedFeatures(box, {layers: ids}).forEach(rendered => {
                if (seen.has(rendered.id)) return;
                seen.add(rendered.id);
                result.push({feature: overlay.resolveFeature(rendered), layer: overlay});
            });
        }
        return result;
    }

    /**
     * Mouse over: an overlay with listeners for it fires "mouseover" when the mouse enters a
     * feature and "mouseout" when it leaves it, like a Leaflet layer and the UTF grid do. The
     * properties of the feature are in the "data" property of the event, as in the UTF grid.
     */
    _onMouseMove(e) {
        const gl = this.getGlMap();
        if (!gl || !this.ready || !e.latlng) return;
        const overlays = (this.sorted || this.overlays).slice().reverse().filter(overlay => overlay.listens('mouseover'));
        if (overlays.length === 0) {
            this._setHovered(null, null);
            return;
        }
        const point = gl.project([e.latlng.lng, e.latlng.lat]);
        const box = [[point.x - CLICK_TOLERANCE, point.y - CLICK_TOLERANCE], [point.x + CLICK_TOLERANCE, point.y + CLICK_TOLERANCE]];
        for (const overlay of overlays) {
            const ids = overlay.getGlLayers().map(layer => layer.id).filter(id => gl.getLayer(id));
            if (ids.length === 0) continue;
            const rendered = gl.queryRenderedFeatures(box, {layers: ids})[0];
            if (rendered) {
                // Features in vector tiles have no id unless the server sets one
                const key = overlay._uid + ':' + (rendered.id !== undefined ? rendered.id : JSON.stringify(rendered.properties));
                this._setHovered({overlay, feature: overlay.resolveFeature(rendered)}, key, e);
                return;
            }
        }
        this._setHovered(null, null, e);
    }

    _setHovered(hovered, key, e) {
        if (key === this.hoveredKey) return;
        const container = this.map.getContainer();
        if (this.hovered) {
            container.style.cursor = this.prevCursor || '';
            this.hovered.overlay.fire('mouseout', {latlng: e?.latlng});
        }
        this.hovered = hovered;
        this.hoveredKey = key;
        if (hovered) {
            this.prevCursor = container.style.cursor;
            container.style.cursor = 'pointer';
            hovered.overlay.fire('mouseover', {
                latlng: e?.latlng,
                data: hovered.feature.properties || {},
                feature: hovered.feature
            });
        }
    }

    _onClick(e) {
        // Only the top most feature gets the click
        const hit = this.queryFeatures(e.latlng).find(item => typeof item.layer.options.onClick === 'function');
        if (hit) hit.layer.options.onClick(hit.feature, e, hit.layer);
    }

    // ---- Base layer ----

    /**
     * In the "two layers at once" mode (side-by-side/overlay) the two base layers are added to the
     * map on top of the base layer chosen the normal way, which stays in the map below them. A
     * MapLibre base layer is drawn in the shared canvas though, which lies above the base layers
     * of Leaflet, so it would cover the two. It's taken out of the canvas while the mode is on.
     * The overlays stay.
     */
    _syncTwoLayersMode() {
        const suspended = Object.values(this.map._layers).some(isInTwoLayersMode);
        if (suspended === this.baseSuspended) return;
        this.baseSuspended = suspended;
        if (this.base && this.getGlMap() && this.ready) {
            if (suspended) {
                this.baseToken++;
                this._removeBase();
            } else {
                this.base._glPending = true;
                this._markLoading(this.base);
                this._applyBase();
            }
        }
        this.reorder();
    }

    setBase(proxy) {
        this.base = proxy;
        proxy._glPending = true;
        this._markLoading(proxy);
        this._ensure();
        if (this.ready) this._applyBase();
        this.reorder();
    }

    clearBase(proxy) {
        this.loading.delete(proxy);
        proxy._glPending = false;
        if (this.base !== proxy) return;
        this.base = null;
        this.baseToken++;
        if (this.getGlMap() && this.ready) this._removeBase();
        this.reorder();
    }

    _removeBase() {
        const gl = this.getGlMap();
        this.baseIds.layers.forEach(id => {
            if (gl.getLayer(id)) gl.removeLayer(id);
        });
        this.baseIds.sources.forEach(id => {
            if (gl.getSource(id)) gl.removeSource(id);
        });
        this.baseIds = {sources: [], layers: []};
    }

    /**
     * Adds the sources and layers of the style of the base layer below the overlays. The style is
     * not set with setStyle(), as that would drop the overlays and all their data.
     */
    async _applyBase() {
        const proxy = this.base;
        const token = ++this.baseToken;
        if (this.baseSuspended) {
            // Applied when the "two layers at once" mode is left
            proxy._glPending = false;
            return;
        }
        let style;
        try {
            style = await proxy.getStyle();
        } catch (e) {
            console.error('Could not load the style of the base layer', e);
            if (this.base === proxy && token === this.baseToken) {
                proxy._glPending = false;
                this.loading.delete(proxy);
                proxy.fire('tileerror', {error: e});
                proxy.fire('load');
            }
            return;
        }
        const gl = this.getGlMap();
        // The base layer was switched or removed while the style was fetched
        if (!gl || !this.ready || this.base !== proxy || token !== this.baseToken) return;
        this._removeBase();
        const firstOverlay = gl.getLayersOrder().find(id => id.startsWith(OVERLAY_PREFIX));
        try {
            Object.keys(style.sources || {}).forEach(id => {
                if (gl.getSource(id)) return;
                gl.addSource(id, style.sources[id]);
                this.baseIds.sources.push(id);
            });
            if (style.glyphs) gl.setGlyphs(style.glyphs);
            if (style.sprite) gl.setSprite(style.sprite);
            (style.layers || []).forEach(layer => {
                if (gl.getLayer(layer.id)) return;
                gl.addLayer(layer, firstOverlay);
                this.baseIds.layers.push(layer.id);
            });
        } catch (e) {
            console.error('Could not add the base layer to MapLibre', e);
        }
        proxy._glPending = false;
        gl.triggerRepaint();
    }
}

/**
 * Tells if a Leaflet layer is one of the two base layers of the "two layers at once" mode
 */
const isInTwoLayersMode = (layer) => !!(layer._vidi_twolayersatonce_sidebyside || layer._vidi_twolayersatonce_overlay);

const getHost = (map) => {
    if (!hosts.has(map)) hosts.set(map, new MaplibreHost(map));
    return hosts.get(map);
};

/**
 * Base class of the overlays. A source is drawn with a fill, a line and a circle layer, so any
 * geometry type is shown. A symbol layer (icons and text) is added, if the style has one.
 */
const MaplibreOverlay = L.Layer.extend({
    options: {
        // Only used for stacking the layer among the other MapLibre overlays
        pane: 'overlayPane',
        opacity: 1,
        color: DEFAULT_COLOR,
        // The style: properties of the MapLibre layers, which override the default ones:
        // {fill: {}, line: {}, circle: {}, symbol: {}, glyphs: "URL"}
        paint: null,
        // Called with (feature, Leaflet click event, layer), when a feature is clicked
        onClick: null,
        sourceLayer: null
    },

    _tracksLoading: false,

    initialize: function (options) {
        L.setOptions(this, options);
        this._uid = ++uidCounter;
    },

    onAdd: function (map) {
        this._host = getHost(map);
        this._host.addOverlay(this);
    },

    onRemove: function () {
        if (this._host) this._host.removeOverlay(this);
        this._host = null;
    },

    getSourceId: function () {
        return OVERLAY_PREFIX + this._uid;
    },

    getGlSources: function () {
        return {};
    },

    /**
     * Returns the ids of all the MapLibre layers the overlay can have
     */
    getGlLayerIds: function () {
        return LAYER_IDS.map(id => this.getSourceId() + ':' + id);
    },

    getGlLayers: function () {
        const source = this.getSourceId();
        const color = this.options.color;
        const custom = this.options.paint || {};
        const opacity = isNaN(parseFloat(this.options.opacity)) ? 1 : parseFloat(this.options.opacity);
        const isSet = (type) => custom[type] && typeof custom[type] === 'object' && !Array.isArray(custom[type]);
        const symbolDefaults = {
            // Icons are markers: all of them are shown, also where they overlap
            'icon-allow-overlap': true,
            // A text which collides with another is left out, but its icon is kept
            'text-optional': true,
            'icon-opacity': 1,
            'text-opacity': 1
        };
        const defaults = {
            fill: {'fill-color': color, 'fill-opacity': 0.2},
            line: {'line-color': color, 'line-width': 2, 'line-opacity': 1},
            circle: {
                'circle-color': color,
                'circle-radius': 5,
                'circle-opacity': 1,
                'circle-stroke-color': '#ffffff',
                'circle-stroke-width': 1,
                'circle-stroke-opacity': 1
            },
            symbol: symbolDefaults
        };
        const filters = {
            fill: ['==', '$type', 'Polygon'],
            // Also draws the outline of polygons
            line: ['!=', '$type', 'Point'],
            circle: ['==', '$type', 'Point']
        };
        // Labels of lines follow the line, and are not put on the outline of polygons
        const labelDefaults = {
            fill: symbolDefaults,
            line: {...symbolDefaults, 'symbol-placement': 'line'},
            circle: symbolDefaults
        };
        const labelFilters = {
            fill: filters.fill,
            line: ['==', '$type', 'LineString'],
            circle: filters.circle
        };
        // The properties of a geometry layer, which are its own and the ones for its labels
        const split = (type) => {
            const own = {}, labels = {};
            if (isSet(type)) {
                Object.keys(custom[type]).forEach(property => {
                    (SYMBOL_PROPERTY.test(property) ? labels : own)[property] = custom[type][property];
                });
            }
            return {own, labels};
        };
        const build = (id, type, properties, filter) => {
            OPACITY_PROPERTIES[type].forEach(property => {
                if (typeof properties[property] === 'number') properties[property] = properties[property] * opacity;
            });
            const paint = {}, layout = {};
            Object.keys(properties).forEach(property => {
                (isLayoutProperty(type, property) ? layout : paint)[property] = properties[property];
            });
            const layer = {id: source + ':' + id, type, source, paint, layout};
            if (filter) layer.filter = filter;
            if (this.options.sourceLayer) layer['source-layer'] = this.options.sourceLayer;
            return layer;
        };
        // An icon takes the place of the default circle, like a marker does in a vector layer
        const hasIcon = isSet('symbol') && custom.symbol['icon-image'] !== undefined;
        const layers = [];
        LABELED_TYPES.forEach(type => {
            if (type === 'circle' && !isSet('circle') && hasIcon) return;
            layers.push(build(type, type, {...defaults[type], ...split(type).own}, filters[type]));
        });
        LABELED_TYPES.forEach(type => {
            const labels = split(type).labels;
            if (Object.keys(labels).length > 0) {
                layers.push(build(type + LABEL_SUFFIX, 'symbol', {...labelDefaults[type], ...labels}, labelFilters[type]));
            }
        });
        // Symbols for all geometry types, only with a style
        if (isSet('symbol')) {
            layers.push(build('symbol', 'symbol', {...defaults.symbol, ...custom.symbol}));
        }
        return layers;
    },

    setOpacity: function (opacity) {
        this.options.opacity = opacity;
        if (this._host) this._host.updateOpacity(this);
        return this;
    },

    /**
     * Sets the style: properties of the MapLibre layers, which override the default ones:
     * {fill: {}, line: {}, circle: {}, symbol: {}, glyphs: "URL"}. Paint and layout properties are
     * given together. If MapLibre rejects the style, the previous one is kept.
     *
     * @param {Object|null} paint
     *
     * @returns {Array} Error messages. Empty if the properties are valid or the layer is not in the map
     */
    setPaint: function (paint) {
        const previous = this.options.paint;
        this.options.paint = paint || null;
        if (!this._host) return [];
        const errors = this._host.restyle(this);
        if (errors.length > 0) {
            this.options.paint = previous;
            this._host.restyle(this);
        }
        return errors;
    },

    /**
     * Returns the feature to hand over to the click handler from a rendered feature
     */
    resolveFeature: function (rendered) {
        return rendered;
    },

    getMaplibreMap: function () {
        return this._host ? this._host.getGlMap() : null;
    }
});

/**
 * Vector tiles (MVT)
 */
const MaplibreVectorTileLayer = MaplibreOverlay.extend({
    options: {
        // Tile URL with {z}/{x}/{y} templates in the web mercator grid
        url: null,
        // Tile URL used when the map is in another projection than web mercator: a function, which
        // gets the setup of the projection (see crs.js) and returns a URL with either the {bbox}
        // template or {z}/{x}/{y} templates for a cached tile in the grid of the projection
        gridUrl: null,
        maxNativeZoom: 22,
        attribution: null
    },

    _tracksLoading: true,

    getGlSources: function () {
        const projection = this._host ? this._host.projection : null;
        const maxNativeZoom = parseInt(this.options.maxNativeZoom, 10);
        const source = {
            type: 'vector',
            tiles: [absoluteUrl(this.options.url)],
            maxzoom: isNaN(maxNativeZoom) ? 22 : Math.max(0, Math.min(maxNativeZoom, 22))
        };
        if (projection && typeof this.options.gridUrl === 'function') {
            const url = absoluteUrl(this.options.gridUrl(projection));
            if (url.indexOf('{bbox}') === -1) {
                // A cached tile: only the zoom levels of the grid exist, and the URL is rewritten to its tile scheme
                source.tiles = [url + (url.indexOf('?') === -1 ? '?' : '&') + GRID_TILE_MARKER];
                source.minzoom = projection.grid.zoomOffset;
                source.maxzoom = Math.min(source.maxzoom, projection.grid.resolutions.length - 1 + projection.grid.zoomOffset);
            } else {
                source.tiles = [url];
            }
        }
        if (typeof this.options.attribution === 'string' && this.options.attribution !== '') {
            source.attribution = this.options.attribution;
        }
        return {[this.getSourceId()]: source};
    }
});

/**
 * GeoJSON features, which can be added in batches while they are streamed from the server
 */
const MaplibreGeoJSONLayer = MaplibreOverlay.extend({
    _hasFeatures: true,

    initialize: function (options) {
        MaplibreOverlay.prototype.initialize.call(this, options);
        this._features = [];
    },

    getGlSources: function () {
        return {
            [this.getSourceId()]: {
                type: 'geojson',
                // A copy of the list, as MapLibre keeps the object and more features may be added
                data: {type: 'FeatureCollection', features: this._features.slice()}
            }
        };
    },

    /**
     * Adds features to the layer. Only the new features are sent to the worker of MapLibre and only
     * the tiles they touch are redrawn.
     *
     * @param {Array} features GeoJSON features. Their id is overwritten with the index in the layer
     */
    addFeatures: function (features) {
        if (!features || features.length === 0) return;
        const start = this._features.length;
        for (let i = 0; i < features.length; i++) {
            // MapLibre needs a unique id to update a source. The index also finds the feature again on click
            features[i].id = start + i;
            this._features.push(features[i]);
        }
        const source = this._host ? this._host.getSource(this) : undefined;
        if (source) {
            source.updateData({add: features}).catch(e => console.error('Could not add features to MapLibre', e));
        }
    },

    clear: function () {
        this._features = [];
        const source = this._host ? this._host.getSource(this) : undefined;
        if (source) source.setData(emptyCollection());
    },

    getFeatures: function () {
        return this._features;
    },

    /**
     * A rendered feature is clipped to its tile and has nested properties as strings, so the
     * original feature is returned.
     */
    resolveFeature: function (rendered) {
        return this._features[rendered.id] || rendered;
    }
});

/**
 * Raster layer from a WMS, drawn in the shared MapLibre map instead of in a Leaflet pane of its
 * own, so it can be stacked among the other MapLibre layers. It's either tiled or "single tiled":
 * one image for the view, which is requested again when the map is moved.
 */
const MaplibreRasterLayer = MaplibreOverlay.extend({
    options: {
        // WMS URL
        url: null,
        // WMS parameters like layers, format and transparent
        wmsParams: null,
        singleTile: false,
        tileSize: 256,
        // Check if a single tiled image has any pixels. The result is in the "load" event (hasData)
        checkData: true
    },

    // Tells the code, which works on Leaflet tile layers, that this is not one of them
    drawnByMaplibre: true,

    initialize: function (options) {
        MaplibreOverlay.prototype.initialize.call(this, options);
        // The same properties as the Leaflet WMS layers have
        this._url = this._wmsUrl = this.options.url;
        this.wmsParams = L.extend({
            service: 'WMS',
            request: 'GetMap',
            version: '1.1.1',
            layers: '',
            styles: '',
            format: 'image/png',
            transparent: true
        }, this.options.wmsParams || {});
        // The host fires loading and load for a tiled layer. A single tiled one does it itself.
        this._tracksLoading = !this.options.singleTile;
        this._requestId = 0;
        // Like the Leaflet layers: only the tiled one has setUrl(), which is used for busting the
        // cache of the tiles. A single tiled layer is requested with a cache buster each time.
        if (!this.options.singleTile) {
            this.setUrl = function (url) {
                this._url = this._wmsUrl = this.options.url = url;
                return this.redraw();
            };
        }
    },

    onAdd: function (map) {
        MaplibreOverlay.prototype.onAdd.call(this, map);
        if (this.options.singleTile) map.on('moveend', this._updateImage, this);
    },

    onRemove: function (map) {
        if (this.options.singleTile) map.off('moveend', this._updateImage, this);
        this._abort();
        this._revokeImage();
        MaplibreOverlay.prototype.onRemove.call(this, map);
    },

    onGlAttached: function () {
        if (this.options.singleTile) this._updateImage();
    },

    getGlLayerIds: function () {
        return [this.getSourceId() + ':raster'];
    },

    getGlLayers: function () {
        const opacity = isNaN(parseFloat(this.options.opacity)) ? 1 : parseFloat(this.options.opacity);
        return [{
            id: this.getSourceId() + ':raster',
            type: 'raster',
            source: this.getSourceId(),
            paint: {
                'raster-opacity': opacity,
                // A new image of a single tiled layer replaces the old one in one go
                'raster-fade-duration': this.options.singleTile ? 0 : 300
            }
        }];
    },

    getGlSources: function () {
        if (this.options.singleTile) {
            return {
                [this.getSourceId()]: {
                    type: 'image',
                    url: this._image ? this._image.url : EMPTY_IMAGE,
                    coordinates: this._image ? this._image.coordinates : this._getView().coordinates
                }
            };
        }
        return {
            [this.getSourceId()]: {
                type: 'raster',
                tiles: [this._getTileUrl()],
                tileSize: this.options.tileSize
            }
        };
    },

    _getWmsUrl: function (params) {
        const url = this._url;
        return absoluteUrl(url) + L.Util.getParamString(L.extend({}, this.wmsParams, params), url);
    },

    _getTileUrl: function () {
        // The template can't be encoded as a parameter, so it's added as is
        return this._getWmsUrl({
            srs: this._host.getSrs(),
            width: this.options.tileSize,
            height: this.options.tileSize
        }) + '&bbox=' + this._host.getBboxToken();
    },

    /**
     * Returns the area of the view with a padding, as the bounding box (in the projection of the
     * map), size in pixels and corners (lng/lat) of the image to request
     */
    _getView: function () {
        const map = this._map;
        const crs = map.options.crs;
        const size = map.getSize();
        const padding = size.multiplyBy(SINGLE_TILE_PADDING);
        // Web mercator has no poles
        const mercator = crs.code === 'EPSG:3857';
        const clamp = (latlng) => mercator ? L.latLng(Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latlng.lat)), latlng.lng) : latlng;
        const nw = crs.project(clamp(map.containerPointToLatLng(L.point(-padding.x, -padding.y))));
        const se = crs.project(clamp(map.containerPointToLatLng(L.point(size.x + padding.x, size.y + padding.y))));
        const min = L.point(nw.x, se.y), max = L.point(se.x, nw.y);
        // The size follows the clamped area, so the pixels stay square
        const resolution = (max.x - min.x) / (size.x + 2 * padding.x);
        // The image is a rectangle in the projection of the map, which its corners in lng/lat are not
        const corner = (x, y) => {
            const latlng = crs.unproject(L.point(x, y));
            return [latlng.lng, latlng.lat];
        };
        return {
            bbox: [min.x, min.y, max.x, max.y].join(','),
            width: Math.max(1, Math.round((max.x - min.x) / resolution)),
            height: Math.max(1, Math.round((max.y - min.y) / resolution)),
            coordinates: [corner(min.x, max.y), corner(max.x, max.y), corner(max.x, min.y), corner(min.x, min.y)]
        };
    },

    _abort: function () {
        this._requestId++;
        if (this._controller) {
            this._controller.abort();
            this._controller = null;
        }
    },

    _revokeImage: function () {
        if (this._image) URL.revokeObjectURL(this._image.url);
        this._image = null;
    },

    /**
     * Requests the image for the current view of a single tiled layer and hands it over to MapLibre
     */
    _updateImage: function () {
        const source = this._host ? this._host.getSource(this) : undefined;
        if (!source || !this._map) return;
        this._abort();
        const requestId = this._requestId;
        const view = this._getView();
        const url = this._getWmsUrl({srs: this._host.getSrs(), width: view.width, height: view.height}) + '&bbox=' + view.bbox;
        this._controller = new AbortController();
        this.fire('loading');
        fetch(url, {signal: this._controller.signal, headers: getGc2Headers(url)}).then(response => {
            if (!response.ok) throw new Error(response.status + ' ' + response.statusText);
            return response.blob();
        }).then(blob => {
            if (!blob.type.startsWith('image/')) throw new Error('The server did not return an image');
            return this._hasData(blob).then(hasData => ({blob, hasData}));
        }).then(({blob, hasData}) => {
            // Another request was made or the layer was removed in the meantime
            if (requestId !== this._requestId) return;
            this._controller = null;
            const previous = this._image;
            this._image = {url: URL.createObjectURL(blob), coordinates: view.coordinates};
            const current = this._host ? this._host.getSource(this) : undefined;
            if (current) current.updateImage(this._image);
            // MapLibre has fetched the previous image long ago
            if (previous) URL.revokeObjectURL(previous.url);
            this.fire('load', {hasData, error: false});
        }).catch(e => {
            if (requestId !== this._requestId || e.name === 'AbortError') return;
            this._controller = null;
            console.warn('MapLibre: could not load the image of ' + (this.id || this.wmsParams.layers), e);
            this.fire('tileerror', {error: e});
            this.fire('load', {hasData: false, error: true});
        });
    },

    /**
     * Tells if an image has any pixels, which are not transparent or black
     *
     * @returns {Promise<Boolean>}
     */
    _hasData: function (blob) {
        if (!this.options.checkData || typeof createImageBitmap !== 'function') return Promise.resolve(true);
        return createImageBitmap(blob).then(bitmap => {
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const context = canvas.getContext('2d', {willReadFrequently: true});
            context.drawImage(bitmap, 0, 0);
            if (typeof bitmap.close === 'function') bitmap.close();
            return new Uint32Array(context.getImageData(0, 0, canvas.width, canvas.height).data.buffer).some(pixel => pixel !== 0);
        }).catch(() => true);
    },

    setParams: function (params) {
        L.extend(this.wmsParams, params);
        return this.redraw();
    },

    redraw: function () {
        if (this.options.singleTile) {
            this._updateImage();
        } else {
            const source = this._host ? this._host.getSource(this) : undefined;
            if (source) source.setTiles([this._getTileUrl()]);
        }
        return this;
    }
});

/**
 * A base layer with a MapLibre style (URL or object)
 */
const MaplibreBaseLayer = L.Layer.extend({
    options: {
        style: null,
        attribution: null
    },

    initialize: function (options) {
        L.setOptions(this, options);
    },

    _inTwoLayersMode: function () {
        return isInTwoLayersMode(this);
    },

    /**
     * Tells if the layer is drawn in a canvas of its own instead of in the shared one: in the "two
     * layers at once" mode, and when it's faded. MapLibre can't fade a group of layers, and fading
     * the shared canvas would fade the overlays too, so a faded base layer is faded as an element.
     */
    _usesOwnCanvas: function () {
        return this._inTwoLayersMode() || (this._opacity !== undefined && this._opacity < 1);
    },

    onAdd: function (map) {
        if (this._usesOwnCanvas()) {
            this._addOwnCanvas(map);
        } else {
            this._addToSharedCanvas(map);
        }
    },

    onRemove: function (map) {
        this._removeOwnCanvas(map);
        this._removeFromSharedCanvas();
    },

    _addToSharedCanvas: function (map) {
        this._host = getHost(map);
        this._host.setBase(this);
    },

    _removeFromSharedCanvas: function () {
        if (this._host) {
            this._host.clearBase(this);
            this._host = null;
        }
    },

    _addOwnCanvas: function (map) {
        // The side-by-side control clips the container of each of the two layers, and the
        // overlap mode and the opacity fade it. They take the container to lie at the origin of the
        // map pane, like the container of a tile layer does. The container of a MapLibre map
        // does not (it's moved with the view, and is not absolutely positioned, so it can't be
        // clipped at all), so the map gets a pane of its own to be the container. The pane is
        // inside the tile pane, where it's stacked with the other base layer like two tile
        // layers are: by the z-index the layer control gives each layer it gets (see setZIndex).
        this._paneName = 'maplibre-base-' + (++uidCounter);
        this._pane = map.createPane(this._paneName, map.getPane('tilePane'));
        this._pane.style.zIndex = this._zIndex !== undefined ? this._zIndex : 1;
        if (this._opacity !== undefined) this._pane.style.opacity = this._opacity;
        const layer = this._standalone = L.maplibreGL({
            style: this.options.style,
            pane: this._paneName,
            canvasContextAttributes: {
                preserveDrawingBuffer: true
            }
        });
        layer.on('add', () => {
            try {
                layer._resizeContainer();
                layer._update();
            } catch (e) {
                console.warn("Could not sync MapLibre layer with the map", e);
            }
            // The same events as the shared canvas gives the layer
            this.fire('loading');
            layer.getMaplibreMap().once('idle', () => {
                if (this._standalone === layer) this.fire('load');
            });
        });
        map.addLayer(layer);
    },

    _removeOwnCanvas: function (map) {
        if (this._standalone) {
            map.removeLayer(this._standalone);
            this._standalone = null;
        }
        if (this._pane) {
            L.DomUtil.remove(this._pane);
            delete map._panes[this._paneName];
            delete map._paneRenderers[this._paneName];
            this._pane = null;
        }
    },

    /**
     * Returns the style object. A style URL is only fetched once.
     *
     * @returns {Promise<Object>}
     */
    getStyle: function () {
        const style = this.options.style;
        if (typeof style !== 'string') return Promise.resolve(style || emptyStyle());
        if (!this._stylePromise) {
            this._stylePromise = fetch(style).then(response => {
                if (!response.ok) throw new Error(`${response.status} ${response.statusText} (${style})`);
                return response.json();
            }).catch(e => {
                // Try again next time
                this._stylePromise = null;
                throw e;
            });
        }
        return this._stylePromise;
    },

    getMaplibreMap: function () {
        if (this._standalone) return this._standalone.getMaplibreMap();
        return this._host ? this._host.getGlMap() : null;
    },

    /**
     * Returns the element to clip or fade the layer through
     */
    getContainer: function () {
        if (this._pane) return this._pane;
        return this._host ? this._host.getContainer() : null;
    },

    /**
     * Called by the layer control of Leaflet with a rising number for each layer added to it, like
     * it does with tile layers. It decides which of two base layers shown at once is on top.
     */
    setZIndex: function (zIndex) {
        this._zIndex = zIndex;
        if (this._pane) this._pane.style.zIndex = zIndex;
        return this;
    },

    /**
     * Fades the layer. A faded layer is moved to a canvas of its own, and back to the shared one
     * when it's opaque again (see _usesOwnCanvas).
     */
    setOpacity: function (opacity) {
        opacity = parseFloat(opacity);
        this._opacity = isNaN(opacity) ? 1 : opacity;
        const map = this._map;
        if (map) {
            const own = this._usesOwnCanvas();
            if (own && !this._standalone) {
                this._removeFromSharedCanvas();
                this._addOwnCanvas(map);
            } else if (!own && this._standalone) {
                this._removeOwnCanvas(map);
                this._addToSharedCanvas(map);
            }
        }
        if (this._pane) {
            this._pane.style.opacity = this._opacity;
        }
        return this;
    },

    getAttribution: function () {
        return this.options.attribution || null;
    }
});

export {MaplibreVectorTileLayer, MaplibreGeoJSONLayer, MaplibreRasterLayer, MaplibreBaseLayer, getHost, supportsCrs};
