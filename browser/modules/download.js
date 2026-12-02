/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2026 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

'use strict';

import utils from './utils';

/**
 *
 */

import gc2Client from './gc2Client';

const onError = function (message) {
    utils.hideInfoToast()
    utils.showDangerToast(message, {delay: 5000, autohide: true})
}

module.exports = {
    download: (sql, format, db, fileName) => {
        fileName = fileName || 'file';
        utils.showInfoToast(`<div class="d-flex">
                                    <div>${__('Creating download file')}</div>
                                    <div class="spinner-border spinner-border-sm ms-2" role="status"></div>
                                  </div>`,
            {delay: 1500, autohide: false});
        // The statement is sent to the v4 API of GC2 (see gc2Client.js), and the answer is the file
        gc2Client.fetchSql({
            geoformat: 'wkt',
            format: format,
            client_encoding: 'UTF8',
            srs: 4326,
            q: sql
        }, {noCache: true}).then(response => {
            if (!response.ok) {
                return response.text().then(text => {
                    let message;
                    try {
                        message = JSON.parse(text).message;
                    } catch (e) {
                    }
                    throw new Error(message || (response.status + ' ' + response.statusText));
                });
            }
            return response.blob();
        }).then(data => {
            utils.showInfoToast(`<div class="d-flex">
                                        <div>${__('File was downloaded')}</div>
                                        <div class="bi bi-check ms-2" role="status"></div>
                                        </div>`
                , {delay: 2000, autohide: true})
            let filename, type;
            switch (format) {
                case "csv":
                    filename = `${fileName}.csv`;
                    type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
                    break;
                case "excel":
                    filename = `${fileName}.xlsx`;
                    type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
                    break;
                case "geojson":
                    filename = `${fileName}.geojson`;
                    type = 'application/json';
                    break;
                default:
                    filename = `${fileName}.zip`;
                    type = 'application/zip';
                    break;
            }
            let blob = new Blob([data], {type: type});
            let link = document.createElement('a');
            link.href = window.URL.createObjectURL(blob);
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }).catch(error => {
            onError(error.message);
        });
    }
};
