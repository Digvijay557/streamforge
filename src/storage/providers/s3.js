const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { pipeline } = require('stream/promises');
const {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

class S3Storage {
  constructor({ region, bucket, credentials,endpoint}) {
    this.bucket = bucket;
    this.s3 = new S3Client({
      region,
      ...(endpoint && {endpoint}),        
      ...(credentials && { credentials })
        }); 
    this.TYPES = {
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.ts':   'video/mp2t',
    '.mp4':  'video/mp4',          // init.mp4
    '.m4s':  'video/iso.segment',  // fMP4 segments ('video/mp4' also works)
    '.sf':   'application/json',  
     // manifest.sf (JSON)
};
  }
  async read(key) {
  try {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return await res.Body.transformToString();
  } catch (e) {
    if (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

async stream(key) {
  try {
    return await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
  } catch (e) {
    if (e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}
  
async download(key, localPath) {
  const timeoutSignal = AbortSignal.timeout(120000);
  try {
    const res = await this.s3.send(new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
    }), { abortSignal: timeoutSignal });
    await fsp.mkdir(path.dirname(localPath), { recursive: true });
    await pipeline(res.Body, fs.createWriteStream(localPath), { signal: timeoutSignal });
    return localPath;
  } catch (err) {
    throw new Error(`S3 download failed for ${key}: ${err.message}`, { cause: err });
  }
}

async exists(key) {
  try {
    await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    return true;
  } catch (e) {
    if (e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return false;
    throw e;
  }
}

async head(key) {
  try {
    console.log("uuw");
    
    const response = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    console.log("res" + response);
    
    return {
      etag: response.ETag ?? null,
      size: response.ContentLength ?? null,
      lastModified: response.LastModified?.toISOString() ?? null,
    };
  } catch (e) {
    if (e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

  async presignedUrl(key, expiresIn = 21600) {
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn }
    );
  }

async list(folderPath) {
  const prefix = String(folderPath || '').replace(/^\/+/, '');
  const keys = [];
  let continuationToken;

  do {
    const response = await this.s3.send(new ListObjectsV2Command({
      Bucket: this.bucket,
      Prefix: prefix,
      ...(continuationToken && { ContinuationToken: continuationToken }),
    }));

    for (const object of response.Contents || []) {
      if (object.Key) keys.push(object.Key);
    }

    continuationToken = response.IsTruncated
      ? response.NextContinuationToken
      : undefined;
    if (response.IsTruncated && !continuationToken) {
      throw new Error(`S3 listing for ${prefix} was truncated without a continuation token`);
    }
  } while (continuationToken);

  return keys;
}

async upload(localPath, key) {
  const ext = path.extname(localPath).toLowerCase();
  const body = await fsp.readFile(localPath);
  try {
    await this.s3.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: body,
      ContentLength: body.byteLength,
      ContentType: this.TYPES[ext] || 'application/octet-stream',
      CacheControl: ext === '.m3u8' || ext === '.sf'
        ? 'public, max-age=60'
        : 'public, max-age=31536000, immutable',
    }));
  } catch (err) {
    throw new Error(`S3 upload failed for ${key}: ${err.message}`, { cause: err });
  }
}

}

module.exports = S3Storage;
