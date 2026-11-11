import { insertQualities } from "../controlFunctions/controlFunctions.js";
import detectinitialNetwork from "../util/detectinitialNetwork.js";
import request from "../util/request.js";
import { normalizeVideoName } from "../util/normalizeVideoName.mjs";

export default async function renderData(player){
    const video = normalizeVideoName(player.getAttribute("video"));
    if (!video) return;

    const metadataResponse = await request(
        player,
        `/streamforge/metadata/${encodeURIComponent(video)}`,
        "Video metadata",
        player.METADATA_TIMEOUT
    );
    const metaData = await metadataResponse.json();

    player.qualities = metaData.qualities.map((quality, index) => ({
        index,
        quality,
        bitrate: metaData.qualityBitrates?.[quality],
    }));
    player.qualityCatalog = player.qualities.map((entry) => ({ ...entry }));
    
    insertQualities(player);
    await detectinitialNetwork(player);
}
