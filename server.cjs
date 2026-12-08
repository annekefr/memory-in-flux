const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');

const here = __dirname;
const publicDir = path.join(here, 'public');
const dataDir = path.join(here, 'data');
const imageDir = path.join(dataDir, 'images');
const tmpDir = path.join(dataDir, 'tmp');
const manifestPath = path.join(dataDir, 'archive.json');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

fsSync.mkdirSync(imageDir, { recursive: true });
fsSync.mkdirSync(tmpDir, { recursive: true });

// Load Sharp only when an upload or visit actually needs image processing.
let sharp;
function getSharp() {
  if (!sharp) sharp = require('sharp');
  return sharp;
}

async function readArchive() {
  try { return JSON.parse(await fs.readFile(manifestPath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

async function writeArchive(archive) {
  const temporary = `${manifestPath}.${process.pid}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(archive, null, 2));
  await fs.rename(temporary, manifestPath);
}

let archiveQueue = Promise.resolve();
function mutateArchive(change) {
  const operation = archiveQueue.catch(() => {}).then(async () => {
    const archive = await readArchive();
    const result = await change(archive);
    await writeArchive(archive);
    return result;
  });
  archiveQueue = operation.catch(() => {});
  return operation;
}

function publicImage(image) {
  return {
    id: image.id,
    title: image.title,
    uploadedAt: image.uploadedAt,
    views: image.views,
    width: image.width,
    height: image.height,
    version: image.version,
    file: `/api/images/${image.id}/file?v=${image.version}`
  };
}

function publicComment(comment) {
  return { id: comment.id, name: comment.name, text: comment.text, createdAt: comment.createdAt };
}

function sendJson(res, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

async function readRequestBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error('Request is too large.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function parseMultipart(body, contentType) {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!match) throw Object.assign(new Error('Upload form boundary is missing.'), { status: 400 });
  const delimiter = Buffer.from(`--${(match[1] || match[2]).trim()}`);
  const crlf = Buffer.from('\r\n');
  const headerEndMarker = Buffer.from('\r\n\r\n');
  const fields = {};
  let cursor = 0;

  while (true) {
    const boundaryAt = body.indexOf(delimiter, cursor);
    if (boundaryAt < 0) break;
    let headerStart = boundaryAt + delimiter.length;
    if (body.subarray(headerStart, headerStart + 2).equals(Buffer.from('--'))) break;
    if (body.subarray(headerStart, headerStart + 2).equals(crlf)) headerStart += 2;
    const headerEnd = body.indexOf(headerEndMarker, headerStart);
    if (headerEnd < 0) break;
    const dataStart = headerEnd + headerEndMarker.length;
    const nextBoundary = body.indexOf(delimiter, dataStart);
    if (nextBoundary < 0) break;
    const dataEnd = Math.max(dataStart, nextBoundary - 2);
    const headers = body.subarray(headerStart, headerEnd).toString('utf8');
    const disposition = headers.match(/content-disposition:\s*form-data;([^\r\n]+)/i)?.[1] || '';
    const name = disposition.match(/name="([^"]+)"/)?.[1];
    const filename = disposition.match(/filename="([^"]*)"/)?.[1];
    if (name && filename !== undefined) {
      const mime = headers.match(/content-type:\s*([^\r\n]+)/i)?.[1]?.trim() || 'application/octet-stream';
      fields[name] = { filename, mime, data: body.subarray(dataStart, dataEnd) };
    } else if (name) {
      fields[name] = body.subarray(dataStart, dataEnd).toString('utf8');
    }
    cursor = nextBoundary;
  }
  return fields;
}

function clamp(value, low, high) { return Math.min(high, Math.max(low, value)); }

const imageQueues = new Map();
function queueForImage(id, operation) {
  const previous = imageQueues.get(id) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  imageQueues.set(id, current);
  return current.finally(() => { if (imageQueues.get(id) === current) imageQueues.delete(id); });
}

async function handleApi(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/images') {
    const archive = await readArchive();
    archive.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
    return sendJson(res, 200, archive.map(publicImage));
  }

  const fileMatch = url.pathname.match(/^\/api\/images\/([\w-]+)\/file$/);
  if (req.method === 'GET' && fileMatch) {
    const archive = await readArchive();
    const image = archive.find(item => item.id === fileMatch[1]);
    if (!image) return sendJson(res, 404, { error: 'Image not found.' });
    const imagePath = path.join(imageDir, `${image.id}.webp`);
    const stat = await fs.stat(imagePath);
    res.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': stat.size, 'Cache-Control': 'no-store' });
    return fsSync.createReadStream(imagePath).pipe(res);
  }

  const commentsMatch = url.pathname.match(/^\/api\/images\/([\w-]+)\/comments$/);
  if (req.method === 'GET' && commentsMatch) {
    const archive = await readArchive();
    const image = archive.find(item => item.id === commentsMatch[1]);
    if (!image) return sendJson(res, 404, { error: 'Image not found.' });
    return sendJson(res, 200, (image.comments || []).map(publicComment));
  }
  if (req.method === 'POST' && commentsMatch) {
    const body = await readRequestBody(req, 8 * 1024);
    let input;
    try { input = JSON.parse(body.toString('utf8') || '{}'); }
    catch { return sendJson(res, 400, { error: 'Comment must be valid JSON.' }); }
    const text = String(input.text || '').trim();
    if (!text) return sendJson(res, 400, { error: 'Write a comment before submitting.' });
    if (text.length > 500) return sendJson(res, 400, { error: 'Comments must be 500 characters or fewer.' });
    const comment = { id: crypto.randomUUID(), name: String(input.name || '').trim().slice(0, 40) || 'Anonymous', text, createdAt: new Date().toISOString() };
    const saved = await mutateArchive(archive => {
      const image = archive.find(item => item.id === commentsMatch[1]);
      if (!image) return null;
      image.comments ||= [];
      image.comments.push(comment);
      if (image.comments.length > 500) image.comments.shift();
      return publicComment(comment);
    });
    if (!saved) return sendJson(res, 404, { error: 'Image not found.' });
    return sendJson(res, 201, saved);
  }

  if (req.method === 'POST' && url.pathname === '/api/images') {
    const contentType = req.headers['content-type'] || '';
    if (!contentType.toLowerCase().startsWith('multipart/form-data')) return sendJson(res, 400, { error: 'Choose an image to upload.' });
    const body = await readRequestBody(req, MAX_UPLOAD_BYTES + 256 * 1024);
    const form = parseMultipart(body, contentType);
    const file = form.image;
    if (!file || !file.filename) return sendJson(res, 400, { error: 'Choose an image to upload.' });
    if (!file.mime.startsWith('image/')) return sendJson(res, 400, { error: 'Please upload an image file.' });
    if (file.data.length > MAX_UPLOAD_BYTES) return sendJson(res, 413, { error: 'Image must be 8 MB or smaller.' });

    const id = crypto.randomUUID();
    const destination = path.join(imageDir, `${id}.webp`);
    const converted = await getSharp()(file.data)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88 })
      .toFile(destination);
    const image = {
      id,
      title: String(form.title || file.filename.replace(/\.[^.]+$/, '')).slice(0, 100),
      uploadedAt: new Date().toISOString(),
      views: 0,
      width: converted.width,
      height: converted.height,
      version: 1,
      visits: []
    };
    const published = await mutateArchive(archive => { archive.push(image); return image; });
    return sendJson(res, 201, publicImage(published));
  }

  const visitMatch = url.pathname.match(/^\/api\/images\/([\w-]+)\/visits$/);
  if (req.method === 'POST' && visitMatch) {
    const body = await readRequestBody(req, 128 * 1024);
    const input = JSON.parse(body.toString('utf8') || '{}');
    const updated = await queueForImage(visitMatch[1], async () => {
      const archive = await readArchive();
      const image = archive.find(item => item.id === visitMatch[1]);
      if (!image) return null;
      const durationMs = clamp(Number(input.durationMs) || 0, 0, 2 * 60 * 60 * 1000);
      const seenAt = new Date(input.seenAt || Date.now());
      if (!Number.isFinite(seenAt.getTime())) return sendJson(res, 400, { error: 'Visit timestamp is invalid.' });
      const suppliedPoints = Array.isArray(input.pointerPoints) ? input.pointerPoints.slice(-500) : [];
      const pointerPoints = suppliedPoints.map(point => ({
        x: clamp(Number(point.x) || 0, 0, 1),
        y: clamp(Number(point.y) || 0, 0, 1),
        at: clamp(Number(point.at) || 0, 0, durationMs)
      }));

      const raw = await getSharp()(path.join(imageDir, `${image.id}.webp`)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const oldWidth = raw.info.width;
      const oldHeight = raw.info.height;
      const degradation = clamp(durationMs / 240000, 0, 0.5);
      const reducedWidth = Math.max(16, Math.round(oldWidth * (1 - degradation)));
      const reducedHeight = Math.max(16, Math.round(oldHeight * (1 - degradation)));
      const processed = await getSharp()(raw.data, { raw: raw.info })
        .resize(reducedWidth, reducedHeight, { kernel: 'nearest' })
        .resize(oldWidth, oldHeight, { kernel: 'nearest' })
        .raw().toBuffer({ resolveWithObject: true });

      // Copy timestamp-selected regions from other parts of the current image.
      let seed = (seenAt.getTime() ^ image.views * 2654435761) >>> 0;
      if (!seed) seed = 1;
      const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; };
      const originalPixels = Buffer.from(processed.data);
      const channels = processed.info.channels;
      const area = oldWidth * oldHeight;
      const patchCount = Math.min(24, Math.max(6, Math.floor(area * 0.00001)));
      const basePatchSize = Math.max(12, Math.round(Math.min(oldWidth, oldHeight) * 0.015));
      for (let index = 0; index < patchCount; index++) {
        const targetX = random() % oldWidth;
        const targetY = random() % oldHeight;
        const sourceX = random() % oldWidth;
        const sourceY = random() % oldHeight;
        const size = basePatchSize + random() % (basePatchSize * 2);
        const patchWidth = Math.min(size, oldWidth - targetX, oldWidth - sourceX);
        const patchHeight = Math.min(size, oldHeight - targetY, oldHeight - sourceY);
        for (let row = 0; row < patchHeight; row++) {
          const from = ((sourceY + row) * oldWidth + sourceX) * channels;
          const to = ((targetY + row) * oldWidth + targetX) * channels;
          const bytes = patchWidth * channels;
          processed.data.set(originalPixels.subarray(from, from + bytes), to);
        }
      }

      const meanX = pointerPoints.length ? pointerPoints.reduce((sum, point) => sum + point.x, 0) / pointerPoints.length : 0.5;
      const meanY = pointerPoints.length ? pointerPoints.reduce((sum, point) => sum + point.y, 0) / pointerPoints.length : 0.5;
      const sizeFactor = clamp(1 + (meanX - 0.5) * 0.12 + (meanY - 0.5) * 0.04, 0.92, 1.08);
      const width = clamp(Math.round(oldWidth * sizeFactor), 80, 2400);
      const height = clamp(Math.round(oldHeight * sizeFactor), 80, 2400);
      const nextVersion = image.version + 1;
      const temporaryFile = path.join(tmpDir, `${image.id}-${nextVersion}.webp`);
      await getSharp()(processed.data, { raw: processed.info })
        .resize(width, height, { kernel: 'nearest' })
        .webp({ quality: 92 })
        .toFile(temporaryFile);
      await fs.rename(temporaryFile, path.join(imageDir, `${image.id}.webp`));

      const visit = { seenAt: seenAt.toISOString(), durationMs, pointerPoints };
      return mutateArchive(latestArchive => {
        const latestImage = latestArchive.find(item => item.id === visitMatch[1]);
        if (!latestImage) return null;
        latestImage.views++;
        latestImage.width = width;
        latestImage.height = height;
        latestImage.version = nextVersion;
        latestImage.visits.push(visit);
        if (latestImage.visits.length > 200) latestImage.visits.shift();
        return publicImage(latestImage);
      });
    });
    if (!updated) return sendJson(res, 404, { error: 'Image not found.' });
    return sendJson(res, 200, updated);
  }

  return sendJson(res, 404, { error: 'Not found.' });
}

async function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed.' });
  const requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
  const filePath = path.resolve(publicDir, `.${requested}`);
  if (filePath !== publicDir && !filePath.startsWith(publicDir + path.sep)) return sendJson(res, 403, { error: 'Forbidden.' });
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return sendJson(res, 404, { error: 'Not found.' });
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size
    });
    if (req.method === 'HEAD') return res.end();
    return fsSync.createReadStream(filePath).pipe(res);
  } catch (error) {
    if (error.code === 'ENOENT') return sendJson(res, 404, { error: 'Not found.' });
    throw error;
  }
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(error => {
    console.error(error);
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.status ? error.message : 'The archive could not complete that request.' });
    else res.destroy(error);
  });
});

server.on('error', error => {
  console.error('Server error:', error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(`The Unreliable Archive is running at http://${host}:${port}`);
});
