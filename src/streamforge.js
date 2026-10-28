const requesthandler = require("./handlers/request.handler.js");
const path = require("path");
const { applyCors } = require("./middleware/cors.js");
const { getDefaultCacheRoot } = require("./utils/cache-path.js");

function streamforge(config = {}) {
    const defaultCache = config.storage?.provider === "local" && config.localStorage === true
        ? (config.storage.config?.root || ".streamforge")
        : getDefaultCacheRoot();
    config = {
        cache: defaultCache,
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
