const { addAbortSignal } = require('node:stream');
const { isUuid } = require('../controllers/review.validation');

// AES-GCM version + nonce + tag, followed by the encrypted rendered PDF.
const HEADER = 29;
const LIMIT = HEADER + 8 * 1024 * 1024;
const TIMEOUT_MS = 12_000;
const unavailable = () => new Error('Private Resume storage unavailable.');

function transferSignal(cancellation) {
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  return cancellation ? AbortSignal.any([cancellation, deadline]) : deadline;
}

function validEnvelope(data) {
  return Buffer.isBuffer(data) && data.length > HEADER && data.length <= LIMIT && data[0] === 1;
}

function objectKey(id) {
  if (!isUuid(id)) throw unavailable();
  return 'resumes/v1/' + id.toLowerCase();
}

function trustedEndpoint(provider, endpoint, region) {
  if (provider === 'railway') return /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.storageapi\.dev\/?$/.test(endpoint);
  if (provider !== 'neon') return false;
  // Only the dedicated branch S3 host, never a database, console, or
  // customer-controlled function host. Sign for the endpoint's own region.
  const neon = /^https:\/\/br-[a-z0-9][a-z0-9-]{0,58}[a-z0-9]\.storage\.c-\d{1,4}\.(us-east-[12]|eu-central-1|ap-southeast-1)\.aws\.neon\.tech\/?$/;
  return neon.exec(endpoint)?.[1] === region;
}

// Read only the bucket's own variables, never ambient AWS credentials.
// Existing Railway deployments can omit RESUME_PROVIDER. Neon only supports
// path-style S3 requests and uses a branch-scoped read/write credential.
function createResumeBucket(env = process.env) {
  const {
    RESUME_PROVIDER: provider = 'railway',
    RESUME_BUCKET: Bucket, RESUME_REGION: region, RESUME_ENDPOINT: endpoint,
    RESUME_ACCESS_KEY_ID: accessKeyId, RESUME_SECRET_ACCESS_KEY: secretAccessKey,
    RESUME_FORCE_PATH_STYLE: pathStyle = provider === 'neon' ? 'true' : 'false',
  } = env;
  if (!['railway', 'neon'].includes(provider)) throw new Error('Set RESUME_PROVIDER to railway or neon.');
  if (!Bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(Bucket) ||
      !region || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(region) ||
      !endpoint || !trustedEndpoint(provider, endpoint, region) ||
      !accessKeyId || !/^[\w.+/=-]{1,256}$/.test(accessKeyId) ||
      !secretAccessKey || !/^[!-~]{1,512}$/.test(secretAccessKey) ||
      !['true', 'false'].includes(pathStyle) || (provider === 'neon' && pathStyle !== 'true')) {
    if (provider === 'neon') throw new Error('Configure the private Neon bucket using the backend RESUME_ variables.');
    throw new Error('Configure the private Railway bucket using the backend RESUME_ variables.');
  }

  // Load the AWS SDK only for deployments using a real bucket.
  const { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
  const client = new S3Client({
    endpoint, region, credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: pathStyle === 'true', followRegionRedirects: false,
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    // Retries are coordinated by the application, including ambiguous writes.
    maxAttempts: 1,
  });

  // No raw S3 errors, request metadata or object identifiers leave this module.
  async function send(command, signal) {
    try {
      return await client.send(command, { abortSignal: signal });
    } catch (error) {
      if (command instanceof DeleteObjectCommand &&
          error.$metadata?.httpStatusCode === 404 && error.name === 'NoSuchKey') return;
      throw unavailable();
    }
  }

  return {
    provider,
    async put(id, bytes, cancellation) {
      if (!validEnvelope(bytes)) throw unavailable();
      await send(new PutObjectCommand({
        Bucket, Key: objectKey(id), Body: bytes, ContentLength: bytes.length,
        ContentType: 'application/octet-stream', CacheControl: 'no-store',
        IfNoneMatch: '*',
      }), transferSignal(cancellation));
    },

    async get(id, cancellation) {
      const signal = transferSignal(cancellation);
      const { Body, ContentLength } = await send(new GetObjectCommand({ Bucket, Key: objectKey(id) }), signal);
      try {
        if (ContentLength != null && (!Number.isSafeInteger(ContentLength) ||
            ContentLength <= HEADER || ContentLength > LIMIT)) throw unavailable();

        // The SDK resolves when the response headers arrive. Keep the deadline
        // and the size cap in force through the last byte of a chunked body.
        const chunks = [];
        let length = 0;
        for await (const chunk of addAbortSignal(signal, Body)) {
          length += chunk.length;
          if (length > LIMIT) throw unavailable();
          chunks.push(chunk);
        }
        if (ContentLength != null && ContentLength !== length) throw unavailable();
        const bytes = Buffer.concat(chunks, length);
        if (!validEnvelope(bytes)) throw unavailable();
        return bytes;
      } catch {
        throw unavailable();
      } finally {
        Body?.destroy();
      }
    },

    async remove(id) {
      await send(new DeleteObjectCommand({ Bucket, Key: objectKey(id) }), AbortSignal.timeout(TIMEOUT_MS));
    },
  };
}

module.exports = { createResumeBucket };
