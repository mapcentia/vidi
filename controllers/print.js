/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2021 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

require('dotenv').config();

const express = require('express');
const router = express.Router();
const fs = require('fs');
const headless = require('./headlessBrowserPool').pool;
const shared = require('./gc2/shared');
const PDFMerge = require('pdf-merge');
const AdmZip = require('adm-zip');
const config = require("../config/config.js");
const TOKEN_COOKIE = require('./gc2/token').TOKEN_COOKIE;
const readSnapshot = require('./gc2/stateSnapshots').read;

const timeout = config?.print?.timeout || 60000; // 60 seconds

// The key the browser keeps the tokens for GC2 under (browser/modules/gc2Client.js)
const TOKENS_KEY = 'gc2_tokens';
// Seconds a token must have left to be handed to the browser that makes the print. The application treats
// a token as expired two minutes before it is, and the print takes time too.
const MIN_SECONDS_LEFT = 180;

/**
 * The token for GC2 of the user who asks for the print (the cookie of controllers/gc2/token.js), if it
 * lasts long enough to make the print with
 *
 * @returns {String|null}
 */
const getToken = (req) => {
    const token = req.cookies?.[TOKEN_COOKIE];
    try {
        const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
        return typeof payload.exp === 'number' && payload.exp - Date.now() / 1000 > MIN_SECONDS_LEFT ? token : null;
    } catch (e) {
        return null;
    }
};

/**
 * Signs the browser that makes the print in as the user, before the page is opened: the token goes where
 * the application keeps it and in the cookie the proxy of map images reads, and the session in its cookie.
 * The print is then made as in the browser of the user, with the v4 API of GC2. Nothing is done when there
 * is no token.
 */
const signIn = async (page, port, token, session) => {
    if (!token) {
        return;
    }
    const cookies = [{name: TOKEN_COOKIE, value: token, domain: '127.0.0.1', path: '/api', httpOnly: true}];
    if (session) {
        cookies.push({name: 'connect.gc2', value: encodeURIComponent(session), domain: '127.0.0.1', path: '/'});
    }
    await page.setCookie(...cookies);
    await page.evaluateOnNewDocument((key, tokens) => {
        try {
            localStorage.setItem(key, tokens);
        } catch (e) {
        }
    }, TOKENS_KEY, JSON.stringify({accessToken: token}));
};


/**
 *
 * @type {module.exports.print|{templates, scales}}
 */
router.post('/api/print', function (req, response) {
        req.setTimeout(0); // no timeout
        let body = req.body;
        let outputPng = body.png === true; // Should format be PNG?
        let returnImage = body.image === undefined ? true : body.image !== false; // Should return image if PNG is requested?
        let count = {"n": 0}; // Must be passed as copy of a reference
        let files = [];
        let poll = () => {
            setTimeout(() => {
                if (count.n === body.bounds.length) {
                    console.log("Done All. Merging...");
                    let key = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
                        let r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
                        return v.toString(16);
                    });
                    if (!outputPng) {
                        PDFMerge(files, {output: `${__dirname}/../public/tmp/print/pdf/${key}.pdf`})
                            .then(() => {
                                response.send({success: true, key, "format": "pdf"});
                            });
                    } else {
                        const zip = new AdmZip("");
                        files.forEach(path => {
                            zip.addLocalFile(path);
                        });
                        zip.writeZip(`${__dirname}/../public/tmp/print/png/${key}.zip`);
                        response.send({success: true, key, "format": "zip"});
                    }
                } else {
                    poll();
                }
            }, 1000)
        }
        if (body.bounds.length > 1) {
            poll()
        }
        for (let i = 0; i < body.bounds.length; i++) {
            let key = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
                let r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
                return v.toString(16);
            });
            if (!outputPng) {
                files.push(`${__dirname}/../public/tmp/print/pdf/${key}.pdf`);
            } else {
                files.push(`${__dirname}/../public/tmp/print/png/${key}.png`);
            }
            print(key, body, req, response, outputPng, i, count, returnImage, body.bounds.length);
        }
    }
);

router.get('/api/print/:database', async function (req, res) {
    // The snapshot is read from the key-value store of the v4 API, which everybody can read it from
    let parsedBody;
    try {
        const entry = await readSnapshot(req.params.database, req.query.state);
        // What is stored under the key: {id, title, snapshot: {map, modules}, ...}
        parsedBody = entry ? entry.snapshot : false;
    } catch (error) {
        shared.throwError(res, 'INVALID_OR_EMPTY_EXTERNAL_API_REPLY', {error: error?.message});
        return;
    }
    if (!parsedBody) {
        shared.throwError(res, 'INVALID_SNAPSHOT_ID');
        return;
    }

    try {
        if (!parsedBody.snapshot?.modules?.print) {
            shared.throwError(res, 'NO_PRINT_IN_SNAPSHOT');
            return;
        }
        let key = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            let r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
        // We need to set add necessary modules for printing
        parsedBody.snapshot.modules.print.state = {"modules": {"layerTree": parsedBody.snapshot.modules.layerTree}};
        return print(key, parsedBody.snapshot.modules.print, req, res, true);
    } catch (e) {
        console.log(e.message);
        if (!res.headersSent) {
            res.status(500).send({success: false});
        }
    }
});

router.get('/api/postdata', function (req, response) {
    let key = req.query.k;
    fs.readFile(__dirname + "/../public/tmp/print/json/" + key, 'utf8', function (err, data) {
        if (err) {
            response.send({success: true, error: err});
            return;
        }

        response.send({success: true, data: JSON.parse(data)});
    });
});

function print(key, q, req, response, outputPng = false, frame = 0, count, returnImage = true, numberOfFrames) {
    fs.writeFile(__dirname + "/../public/tmp/print/json/" + key, JSON.stringify(q), async (err) => {
        if (err) {
            response.send({success: true, error: err});
            return;
        }

        /*
        // Randomly send an error - for testing
        if (Math.random() > 0.5) {
            response.status(500).send({
                success: false
            });
            return;
        }
        */

        const margin = q.tmpl === "_conflictPrint" ? {left: '0.4cm', top: '1cm', right: '0.4cm', bottom: '1cm'} : 0;
        const port = process.env.PORT ? process.env.PORT : 3000;
        // With a token the browser is signed in before the page is opened (see signIn). Without one the
        // print is made for nobody signed in.
        const token = getToken(req);
        const session = req.cookies?.["connect.gc2"];
        let uri = '/app/' + q.db + '/' + q.schema + '/' + (q.queryString !== "" ? q.queryString : "?") + '&frame=' + frame + '&frameN=' + numberOfFrames + '&tmpl=' + q.tmpl + '.tmpl&l=' + q.legend + '&h=' + q.header + '&px=' + q.px + '&py=' + q.py + '&td=' + q.dateTime + '&d=' + q.date + '&k=' + key + '&t=' + q.title + '&c=' + q.comment + q.anchor;
        let url = "http://127.0.0.1:" + port + uri;
        console.log(`Printing ` + url);

        let check = false;
        let delay = 1000;
        let go;
        const func = () => {
            headless.acquire().then(browser => {
                    setTimeout(() => {
                        if (headless.isBorrowedResource(browser)) {
                            headless.destroy(browser);
                            console.log("Destroying browser after timeout " + timeout);
                        }
                    }, timeout);
                    if (!outputPng) {
                        browser.newPage().then(async (page) => {
                            await page.emulateMedia('screen');
                            page.on('console', async msg => {
                                // Log error description
                                const args = await msg.args()
                                for (const arg of args) {
                                    const val = await arg.jsonValue()
                                    // value is serializable
                                    if (JSON.stringify(val) === JSON.stringify({}))  {
                                        const { type, subtype, description } = arg._remoteObject
                                        console.log(`type: ${type}, subtype: ${subtype}, description:\n ${description}`)
                                    }
                                }

                                console.log(msg.text());
                                if (msg.text().indexOf(`No active layers in print`) !== -1) { // Print as soon Vidi is loaded
                                    go = true;
                                }
                                if (msg.text().indexOf(`Active layers in print`) !== -1) { // Wait until layers from snapshot is loaded
                                    go = false; // Wait for overlays to load
                                }
                                if (
                                    // Print as soon Vidi is done loading
                                    (msg.text().indexOf(`Vidi is now loaded`) !== -1 && go) ||
                                    // Wait until all overlays and basemap are loaded
                                    (msg.text().indexOf(`Legend loaded`) !== -1 && !go)
                                ) {
                                    if (!check) {
                                        check = true;
                                        console.log('App was loaded, generating PDF');
                                        setTimeout(() => {
                                            page.pdf({
                                                path: `${__dirname}/../public/tmp/print/pdf/${key}.pdf`,
                                                landscape: (q.orientation === 'l'),
                                                format: q.pageSize,
                                                printBackground: true,
                                                margin: margin
                                            }).then(() => {
                                                    console.log('Done #', count.n);
                                                    if (q.bounds.length === 1) { // Only one page. No need to merge
                                                        console.log('Only one page. No need to merge.');
                                                        response.send({success: true, key, uri, "format": "pdf"});
                                                    }
                                                    headless.destroy(browser);
                                                    count.n++;
                                                }
                                            ).catch(() => {
                                                    console.log('Error while creating PDF');
                                                    headless.destroy(browser);
                                                    response.status(500).send({
                                                        success: false
                                                    });
                                                }
                                            );
                                        }, delay);
                                    }
                                }
                            });
                            await signIn(page, port, token, session);
                            await page.goto(url);
                        }).catch(() => {
                            console.log('Error while creating PDF');
                            headless.destroy(browser);
                            response.status(500).send({
                                success: false
                            });
                        });
                    } else {
                        let width, height;
                        browser.newPage().then(page => {
                            const check = async () => {
                                const isWebGLSupported = await page.evaluate(() => {
                                    const canvas = document.createElement('canvas');
                                    return !!(window.WebGLRenderingContext && canvas.getContext('webgl'));
                                });

                                if (!isWebGLSupported) {
                                    console.error('WebGL is not supported in this environment.');
                                }
                            }
                            //check();

                            const pxWidth = 795;
                            const pxHeight = 1125;
                            switch (q.pageSize) {
                                case "A4":
                                    switch (q.orientation) {
                                        case "p":
                                            width = pxWidth;
                                            height = pxHeight;
                                            break;
                                        case "l":
                                            width = pxHeight;
                                            height = pxWidth;
                                            break;
                                    }
                                    break;
                                case "A3":
                                    switch (q.orientation) {
                                        case "p":
                                            width = pxWidth * 1.5;
                                            height = pxHeight * 1.5;
                                            break;
                                        case "l":
                                            width = pxHeight * 1.5;
                                            height = pxWidth * 1.5;
                                            break;
                                    }
                                    break;
                                case "A2":
                                    switch (q.orientation) {
                                        case "p":
                                            width = pxWidth * 2;
                                            height = pxHeight * 2;
                                            break;
                                        case "l":
                                            width = pxHeight * 2;
                                            height = pxWidth * 2;
                                            break;
                                    }
                                    break;
                                case "A1":
                                    switch (q.orientation) {
                                        case "p":
                                            width = pxWidth * 2.5;
                                            height = pxHeight * 2.5;
                                            break;
                                        case "l":
                                            width = pxHeight * 2.5;
                                            height = pxWidth * 2.5;
                                            break;
                                    }
                                    break;
                                case "A0":
                                    switch (q.orientation) {
                                        case "p":
                                            width = pxWidth * 3;
                                            height = pxHeight * 3;
                                            break;
                                        case "l":
                                            width = pxHeight * 3;
                                            height = pxWidth * 3;
                                            break;
                                    }
                                    break;
                                default:
                                    width = 1500;
                                    height = 1500;
                                    break;
                            }
                            // nobody like non-integer pixel values, make sure to round them
                            width = Math.floor(width);
                            height = Math.floor(height);

                            page.emulate({
                                viewport: {width, height},
                                userAgent: 'Puppeteer'
                            }).then(() => {
                                page.on('console', msg => {
                                    console.log(msg.text());
                                    if (msg.text().indexOf(`Vidi is now loaded`) !== -1) {
                                        console.log('App was loaded, generating PNG');
                                        setTimeout(() => {
                                            page.evaluate(`$('.leaflet-top').remove();$('#loadscreen').remove();`).then(() => {
                                                page.screenshot({
                                                    encoding: `base64`
                                                }).then(data => {
                                                    let img = new Buffer.from(data, 'base64');

                                                    console.log('Only one page. No need to merge.');
                                                    if (!returnImage) {
                                                        fs.writeFile(`${__dirname}/../public/tmp/print/png/${key}.png`, img, (err) => {
                                                            if (q.bounds.length === 1) { // Only one page. No need to merge
                                                                response.send({success: true, key, uri, "format": "png"});
                                                            }
                                                            headless.destroy(browser);
                                                            console.log('Done #', count.n);
                                                            count.n++;
                                                        })
                                                    } else {
                                                        response.writeHead(200, {
                                                            'Content-Type': 'image/png',
                                                            'Content-Length': img.length
                                                        });
                                                        headless.destroy(browser);
                                                        response.end(img);
                                                    }
                                                }).catch(error => {
                                                    console.log(error);
                                                    headless.destroy(browser);
                                                    response.status(500);
                                                    response.send(error);
                                                });
                                            }).catch(error => {
                                                console.log('Error while creating PNG');
                                                headless.destroy(browser);
                                                response.status(500);
                                                response.send(error);
                                            });
                                        }, delay);
                                    }
                                });
                                return signIn(page, port, token, session).then(() => page.goto(url));
                            }).catch(error => {
                                headless.destroy(browser);
                                response.status(500);
                                response.send(error);
                            });
                        }).catch(error => {
                            headless.destroy(browser);
                            response.status(500);
                            response.send(error);
                        });
                    }
                }
            ).catch(error => {
                console.log("Can't get a browser right now: ", error.message);
                setTimeout(() => func(), 500)
            });
        }
        func();
    });
}
module.exports = router;
