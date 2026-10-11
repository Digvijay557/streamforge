import BufferMonitor from './BufferMoniter.js';

export default class QualityDecider {
    constructor(qualityLadder) {
        this.currentQualityIndex = 0;
        this.lastSwitchTime = 0;
        this.qualityArray = qualityLadder;
        this.Auto = true;
        this.aborted = false;
    }

   decideNextQuality(video, bandwidthEstimate, segmentDurationSeconds) {
    if (this.Auto !== true) return this.result();
    console.log("buff:");
    const bufferAhead = BufferMonitor.getBufferAheadSeconds(video);
    console.log("buff:" + bufferAhead);
    
    const sustainableIndex = this.#findSustainableTier(bandwidthEstimate, segmentDurationSeconds, bufferAhead);

    if (this.aborted) {
        this.aborted = false;
        this.currentQualityIndex = Math.max(
            0,
            Math.min(sustainableIndex, this.currentQualityIndex - 1)
        );
        this.lastSwitchTime = performance.now();
        return this.result();
    }

    // Zone 1: emergency — ignores cooldown, always jumps to sustainable tier
    if (bufferAhead < 10) {
        if (sustainableIndex < this.currentQualityIndex) {
            this.currentQualityIndex = sustainableIndex;
            this.lastSwitchTime = performance.now();
        }
        return this.result();
    }

    const now = performance.now();
    const inCooldown = now - this.lastSwitchTime < 5000;
    if (inCooldown) return this.result();

    // Zone 2: upgrade — buffer healthy, bandwidth supports jumping up
    if (bufferAhead > 20 && sustainableIndex > this.currentQualityIndex) {
        this.currentQualityIndex = sustainableIndex;
        this.lastSwitchTime = performance.now();
        return this.result();
    }

    // Zone 3: proactive downgrade — bandwidth can no longer sustain current tier
    if (sustainableIndex < this.currentQualityIndex) {
        this.currentQualityIndex = sustainableIndex;
        this.lastSwitchTime = performance.now();
    }

    return this.result();
}

#findSustainableTier(bandwidthEstimate, segmentDurationSeconds, bufferAhead) {
    if (!Number.isFinite(segmentDurationSeconds)) segmentDurationSeconds = 6;
    if (bandwidthEstimate === null) return 0;
    for (let i = this.qualityArray.length - 1; i >= 0; i--) {
        if (bandwidthEstimate >= this.qualityArray[i].bitrate * 1.3) {
            if(segmentDurationSeconds*this.qualityArray[i].bitrate/bandwidthEstimate <= bufferAhead-5){
                return i;
            }else{
                console.log("thats too much uwu");
                
            }
        }
    }
    return 0;
}

result() {
    return {
        index: this.currentQualityIndex,
        quality: this.qualityArray[this.currentQualityIndex].quality
    }
}

    setManualQuality(index) {
        if (!Number.isInteger(index) || index < 0 || index >= this.qualityArray.length) {
            return false;
        }
        this.Auto = false;
        this.aborted = false;
        this.currentQualityIndex = index;
        this.lastSwitchTime = performance.now();
        return true;
    }
    setAutoMode() {
    this.Auto = true;
    
    this.lastSwitchTime = performance.now(); // avoid an instant switch right after re-enabling
}
    requestChange(incdec){
        if (!Number.isInteger(incdec) || incdec >= this.qualityArray.length) {
            return false;
        }
        this.currentQualityIndex += incdec ; 
        this.setAutoMode();
        this.lastSwitchTime = performance.now();
    }

}
