/*
 * @author     Martin Høgh <mh@mapcentia.com>
 * @copyright  2013-2019 MapCentia ApS
 * @license    http://www.gnu.org/licenses/#AGPL  GNU AFFERO GENERAL PUBLIC LICENSE 3
 */

//process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';


let path = require('path');
require('dotenv').config({path: path.join(__dirname, ".env")});

let express = require('express');
require('express-async-errors'); // forward async route rejections to the central error handler
let http = require('http');
let cluster = require('cluster');
let sticky = require('sticky-session');
let compression = require('compression');
let bodyParser = require('body-parser');
let cookieParser = require('cookie-parser');
let cors = require('cors');
let config = require('./config/config.js');
let app = express();

if (!config?.gc2?.host) {
    if (!config?.gc2) {
        config.gc2 = {};
    }
    config.gc2.host = process.env.GC2_HOST;
}
// GC2_HOST_OVERRIDE takes priority over the host in config. The tests use it to point Vidi at a fake GC2
if (process.env.GC2_HOST_OVERRIDE) {
    config.gc2.host = process.env.GC2_HOST_OVERRIDE;
    // The browser calls GC2 too, and must be pointed at the same one
    config.gc2.publicHost = process.env.GC2_HOST_OVERRIDE;
}
if (!config?.gc2?.host) {
    console.error("No GC2 host set. Set it through the environment variable GC2_HOST or in config/config.js");
    process.exit(0)
}

app.use(compression());
app.use(cors());
app.use(cookieParser());
app.use(bodyParser.json({
        limit: '50mb'
    })
);
app.use(bodyParser.text({
        limit: '50mb'
    })
);
// to support JSON-encoded bodies
app.use(bodyParser.urlencoded({
    extended: true,
    limit: '50mb'
}));
app.set('trust proxy', 1); // trust first proxy

app.use('/app/:db/:schema?', express.static(path.join(__dirname, 'public'), {maxage: '60s'}));
if (config.staticRoutes) {
    for (let key in config.staticRoutes) {
        if (config.staticRoutes.hasOwnProperty(key)) {
            console.log(key + " -> " + config.staticRoutes[key]);
            app.use('/app/:db/:schema/' + key, express.static(path.join(__dirname, config.staticRoutes[key]), {maxage: '60s'}));
        }
    }
}
app.use('/', express.static(path.join(__dirname, 'public'), {maxage: '100d'}));
app.use('/node_modules', express.static(path.join(__dirname, 'node_modules'), {maxage: '100d'}));
app.use(require('./controllers'));
app.use(require('./extensions'));

// Central error handler — must be registered after all routes.
// express-async-errors forwards rejections from async handlers here.
app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({
        success: false,
        message: err.message || 'Internal server error'
    });
});

app.enable('trust proxy');

const port = process.env.PORT ? process.env.PORT : 3000;
const server = http.createServer(app);
if (!sticky.listen(server, port, {})) {
    // Master code
    server.once('listening', function () {
        console.log(`server started on port ${port}`);
    });
} else {
    console.log('worker: ' + cluster.worker.id);
}

global.io = require('socket.io')(server);
io.on('connection', function (socket) {
    console.log(socket.id);
});
