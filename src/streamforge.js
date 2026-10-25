const requesthandler = require("./handlers/request.handler.js");
const path = require("path");
const { applyCors } = require("./middleware/cors.js");
const { getDefaultCacheRoot } = require("./utils/cache-path.js");

function streamforge(config = {}) {
    config = {
        cache: getDefaultCacheRoot(),
        origin: "*",
        ...config
    };

    return async function (req, res, next) {
        if (applyCors(req, res, config)) {
            return;
        }

        // //console.log(req.url);

        try {
            await requesthandler(req, res, next, config);
        } catch (err) {
            next(err);
        }
    };
}

module.exports = streamforge;
