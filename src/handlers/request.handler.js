const path = require("path");
const fs = require("fs");
const videoHandler = require("./video.handler");
const cacheHandler = require("./cache.handler");
const progressHandler = require("./progress.handler");
const testHandler = require("./test.handler")
const metadataHandler = require("./metadata.handler");
const Storage = require('../storage/StorageHandler');

async function requesthandler(req, res, next, config = {}) {
    let storage;
    if(!storage){
        storage = new Storage(config.storage.provider,config.storage.config); 
    }
    console.log(req.path);
    

    if (isProgressRequest(req)) {
        // console.log("is progress chache" + req.url);
        return progressHandler(req, res);
    }
    if(isTestRequest(req)){
        console.log("test halde");
        
        return testHandler(req,res);
    }

    if (isMetadataRequest(req)) {
        return metadataHandler(req, res, config, storage);
    }

    if (isCacheRequest(req)) {
        // console.log("is chache" + req.url);
        // console.log(req.url);
        return cacheHandler(req, res, config, storage);
    }

    
    

    return videoHandler(req, res, config,storage);
}
function isCacheRequest(req) {
    return req.path.startsWith("/stream/");
}
function isTestRequest(req) {
    return req.path.startsWith("/test/");
}

function isMetadataRequest(req) {
    return req.path.startsWith("/metadata/");
}

function isProgressRequest(req) {
    return req.path.endsWith("/progress");
}

module.exports = requesthandler;