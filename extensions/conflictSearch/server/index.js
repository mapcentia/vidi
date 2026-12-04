/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2022 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

const express = require('express');
const router = express.Router();
const fs = require('fs');
const dayjs = require('dayjs');
const XLSX = require('xlsx');
const config = require('../../../config/config.js');
const {PromisePool} = require('@supercharge/promise-pool');
const POOL_SIZE = config?.extensionConfig?.conflictSearch?.poolSize || 30;
const {createCentiaAdminClient, Sql, SqlNoToken} = require('@mapcentia/gc2-sdk');
const metaAdapter = require('../../../browser/modules/metaAdapter');
const TOKEN_COOKIE = require('../../../controllers/gc2/token').TOKEN_COOKIE;
// Set locale for date/time string
dayjs.locale("da_DK");

/*
 * The search is made with the v4 API of GC2 (see MIGRATION_V4.md): with the token of the signed in user,
 * which the browser has handed to Vidi (the cookie of controllers/gc2/token.js), or without a token for
 * the layers that are open for reading. One statement is sent for each layer, so the layers are reported
 * as they are done and an error in one layer doesn't stop the others.
 */

// GC2 limits the number of calls a minute with a token. A statement that is refused for that reason is sent
// again after a while, this many times at the most.
const RATE_LIMIT_RETRIES = 8;
const RATE_LIMIT_WAIT = 8000;
// A search area is WKT in EPSG:4326, which is put into the statements
const WKT_PATTERN = /^[A-Za-z]+[A-Za-z0-9\s(),.+-]*$/;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * A client for GC2: with the token of the user, or anonymous without one
 */
const getClient = (token) => createCentiaAdminClient({
    baseUrl: config.gc2.host,
    auth: token ? {getAccessToken: async () => token} : undefined
});

/**
 * Meta data of schemata, layers and tags in the shape of the v1 API, which the search is written for
 */
const getMeta = async (client, token, db, query) => {
    const list = query.split(',').map(part => part.trim()).filter(part => part !== '');
    const meta = token ? await client.provisioning.metadata.getMetaData(list) :
        await client.provisioning.metadata.getMetaDataPublic(db, list);
    return metaAdapter.toV1(meta);
};

/**
 * Runs a statement and gives the answer as GeoJSON. Rejects with an error that has the message of GC2.
 */
const runSql = async (client, token, db, q) => {
    const body = {q, srs: 4326, output_format: 'geojson'};
    for (let attempt = 0; ; attempt++) {
        try {
            const response = token ? await new Sql(client.http).execRaw(body) :
                await new SqlNoToken(client.http).postSqlNoTokenRaw(db, body);
            return await response.json();
        } catch (e) {
            if (e?.status === 429 && attempt < RATE_LIMIT_RETRIES) {
                await sleep(RATE_LIMIT_WAIT);
                continue;
            }
            throw e;
        }
    }
};

router.post('/api/extension/conflictSearch', function (req, response) {
    req.setTimeout(0); // no timeout
    let db = req.body.db;
    let schema = req.body.schema;
    let wkt = req.body.wkt;
    let socketId = req.body.socketId;
    let text = req.body.text;
    let fileName = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        let r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
    let addedSchemata = typeof config.addedSchemata !== "undefined" ? "," + config.addedSchemata : "";
    let count = 0,
        metaDataFinal = {data: []}, metaDataKeys = [];
    const token = req.cookies?.[TOKEN_COOKIE];
    const client = getClient(token);
    let emptyReport = {
        hits: {},
        file: null,
        text: null,
        dateTime: dayjs().format('MMMM Do YYYY, H:mm')
    };
    if (typeof wkt !== "string" || !WKT_PATTERN.test(wkt)) {
        response.status(400).send({success: false, message: "The search area is not valid WKT"});
        return;
    }
    getMeta(client, token, db, (schema || "") + addedSchemata).catch(e => {
        console.log("Could not get the meta data for the conflict search:", e?.message || e);
        return null;
    }).then(function (metaData) {
        if (!metaData || metaData.data === undefined || metaData.data.length === 0) {
            response.send(emptyReport);
            return;
        }
        // Count layers
        for (let i = 0; i < metaData.data.length; i = i + 1) {
            if (metaData.data[i].type !== "RASTER" &&
                metaData.data[i].baselayer !== true &&
                metaData.data[i].skipconflict !== true) {
                metaDataFinal.data.push(metaData.data[i]);
                metaDataKeys[metaData.data[i].f_table_schema + '.' + metaData.data[i].f_table_name] = metaData.data[i];
            }
        }
        const createPool = async function () {
            const {results, errors} = await PromisePool
                .withConcurrency(POOL_SIZE)
                .for(metaDataFinal.data)
                .process(async (data, index, pool) => {
                    return await makeSearch(data);
                });

            // Sort alpha by layer title. This only works in Node v12+ with stable sort
            results.sort((a, b) => (a.title > b.title) ? 1 : ((b.title > a.title) ? -1 : 0));
            results.reverse();
            results.sort((a, b) => (a.group > b.group) ? 1 : ((b.group > a.group) ? -1 : 0));
            results.reverse();
            let report = {
                hits: results,
                file: fileName,
                text: text,
                dateTime: dayjs().format('MMMM Do YYYY, H:mm')
            };
            response.send(report);
            // Add meta data and date/time to report before writing to file
            report.metaData = metaDataFinal;
            fs.writeFile(__dirname + "/../../../tmp/" + fileName, JSON.stringify(report, null, 4), function (err) {
                if (err) {
                    console.log(err);
                } else {
                    console.log("Report saved");
                }
            });
            // Create Excel workbook with hits
            let wb = XLSX.utils.book_new();
            let dataAdded = false;
            let names = [];
            let postfixNumber = 1;
            const obj = report.hits;
            for (const hit in obj) {
                if (obj.hasOwnProperty(hit)) {
                    if (obj[hit].hits > 0) {
                        let data = [];
                        let name = obj[hit].title || obj[hit].table;
                        name = name.slice(0, 30); // TODO also strip invalid characters
                        if (names.includes(name)) {
                            name = name.slice(0, -1) + postfixNumber;
                            postfixNumber++;
                            names.push(name);
                        }
                        names.push(name);
                        if (obj[hit].data.length > 0) {
                            let header = obj[hit].data[0].map((cell) => {
                                return cell.alias
                            });
                            data = obj[hit].data.map((row) => {
                                return row.map((cell) => {
                                    if (!cell.key) {
                                        return cell.value
                                    }
                                })
                            });
                            data.unshift(header)
                        }
                        let ws = XLSX.utils.aoa_to_sheet(data);
                        dataAdded = true;
                        try {
                            XLSX.utils.book_append_sheet(wb, ws, name);
                        } catch (e) {
                            console.log(e.message);
                        }
                    }
                }
            }
            if (!dataAdded) {
                XLSX.utils.book_append_sheet(wb, [[]]);
            }
            try {
                XLSX.writeFile(wb, __dirname + "/../../../public/tmp/excel/" + fileName + ".xlsb");
            } catch (e) {
                console.log(e.message, "Could not create excel file. Check if folder exists.")
            }

        };
        const makeSearch = (data) => {
            const startTime = new Date().getTime();
            const table = data.f_table_schema + "." + data.f_table_name;
            const geomField = data.f_geometry_column;
            const srid = data.srid;
            const fields = data.fields;
            const fieldConf = data?.fieldconf ? JSON.parse(data.fieldconf) : null;

            let fieldStr, fieldNames = [];
            if (fields) {
                for (const [i, v] of Object.entries(fields)) {
                    if (v.type !== "geometry" && fieldConf?.[i]?.ignore !== true) {
                        fieldNames.push("\"" + i + "\"");
                    }
                }
                fieldStr = fieldNames.join(",");
            } else {
                fieldStr = "*";
            }

            let quotedTableName;
            const split = table.split('.');
            if (split.length > 1) {
                quotedTableName = `"${split[0]}"."${split[1]}"`;
            } else {
                quotedTableName = `"${table}"`;
            }
            let bufferValue = JSON.parse(metaDataKeys[table].meta)?.buffer_conflict;
            bufferValue = bufferValue && bufferValue !== '' && !isNaN(parseInt(bufferValue)) ? parseInt(bufferValue) : 0;
            let searchBuffer
            if (bufferValue > 0) {
                searchBuffer = "ST_Buffer(ST_geomfromtext('" + wkt + "',4326)::geography, " + bufferValue + ")::geometry";
            } else {
                searchBuffer = "ST_geomfromtext('" + wkt + "',4326)";
            }
            const where = "ST_intersects(" + geomField + ", ST_Transform(" + searchBuffer + "," + srid + "))";
            const $sqlConflict = JSON.parse(metaDataKeys[table].meta)?.sql_conflict ? "(" + JSON.parse(metaDataKeys[table].meta)?.sql_conflict?.replace("@WHERE@", where) + ") as _extra," : "";
            const sql = "SELECT " + $sqlConflict + fieldStr + ", ST_AsGeoJSON(" + searchBuffer + ") as _buffer, ST_LENGTH(ST_Intersection(" + geomField + ", ST_Transform(" + searchBuffer + "," + srid + "))) as _length, ST_AREA(ST_Intersection(" + geomField + ", ST_Transform(" + searchBuffer + "," + srid + "))) as _area FROM " + quotedTableName + " WHERE " + where;
            const queryables = JSON.parse(metaDataKeys[table].fieldconf);
            return new Promise((resolve, reject) => {
                try {
                    // An error from GC2 is reported for the layer, as an answer with a message
                    runSql(client, token, db, sql).catch(e => ({message: e?.message || "Network connection error", failed: true}))
                        .then(result => {
                            let time, data = [], tmp = [], error;
                            if (result.failed) {
                                error = result.message;
                            }
                            time = new Date().getTime() - startTime;
                            let totalLength = 0;
                            let totalArea = 0;
                            let buffer;
                            let extra;
                            if (result?.features) {
                                for (let i = 0; i < result.features.length; i++) {
                                    for (let prop in queryables) {
                                        if (queryables.hasOwnProperty(prop)) {
                                            if (queryables[prop].conflict) {
                                                tmp.push({
                                                    name: prop,
                                                    alias: queryables[prop].alias || prop,
                                                    value: result.features[i].properties[prop],
                                                    sort_id: queryables[prop].sort_id,
                                                    link: queryables[prop].link,
                                                    linkprefix: queryables[prop].linkprefix,
                                                    template: queryables[prop].template,
                                                    key: false
                                                })
                                            }
                                        }
                                    }
                                    totalLength += parseFloat(result.features[i].properties._length);
                                    totalArea += parseFloat(result.features[i].properties._area);
                                    buffer = JSON.parse(result.features[i].properties._buffer);
                                    extra = JSON.parse(result.features[i].properties?._extra || "[]");

                                    if (tmp.length > 0) {
                                        tmp.push({
                                            name: metaDataKeys[table].pkey,
                                            alias: queryables[metaDataKeys[table].pkey]?.alias || metaDataKeys[table].pkey,
                                            value: result.features[i].properties[metaDataKeys[table].pkey],
                                            sort_id: null,
                                            key: true
                                        });
                                        data.push(tmp);
                                    }
                                    tmp = [];
                                }
                            }
                            let meta = metaDataKeys[table];
                            let hit = {
                                table: table,
                                title: metaDataKeys[table].f_table_title || metaDataKeys[table].f_table_name,
                                group: metaDataKeys[table].layergroup,
                                hits: result?.features?.length || 0,
                                data: data,
                                num: ++count + "/" + metaDataFinal.data.length,
                                time: time,
                                id: socketId,
                                error: error || null,
                                message: result?.message,
                                sql: meta.sql,
                                meta: {
                                    meta: meta.meta,
                                    layergroup: meta.layergroup,
                                    f_table_name: meta.f_table_name,
                                    f_table_title: meta.f_table_title || meta.f_table_name,
                                    meta_url: meta.meta_url,
                                },
                                totalLength,
                                totalArea,
                                buffer,
                                bufferValue,
                                extra
                            };
                            io.emit(socketId, hit);
                            resolve(hit)
                        });
                } catch (e) {
                    let meta = metaDataKeys[table];
                    let hit = {
                        table: table,
                        title: metaDataKeys[table].f_table_title || metaDataKeys[table].f_table_name,
                        group: metaDataKeys[table].layergroup,
                        hits: 0,
                        data: data,
                        num: ++count + "/" + metaDataFinal.data.length,
                        time: null,
                        id: socketId,
                        error: "Network connection error",
                        message: "Network connection error",
                        sql: meta.sql,
                        meta: {
                            meta: meta.meta,
                            layergroup: meta.layergroup,
                            f_table_name: meta.f_table_name,
                            f_table_title: meta.f_table_title || meta.f_table_name,
                            meta_url: meta.meta_url,
                        }
                    };
                    io.emit(socketId, hit);
                    resolve(hit)
                }
            });
        }
        createPool().then(r => {
        });
    });
});
module.exports = router;
