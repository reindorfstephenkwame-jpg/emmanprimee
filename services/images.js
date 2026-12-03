const crypto = require("crypto");
const sharp = require("sharp");

const ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function createPhotoId() {
  let id = "";
  while (id.length < 8) {
    for (const byte of crypto.randomBytes(16)) {
      const max = Math.floor(256 / ID_ALPHABET.length) * ID_ALPHABET.length;
      if (byte < max) id += ID_ALPHABET[byte % ID_ALPHABET.length];
      if (id.length === 8) break;
    }
  }
  return `PH-${id}`;
}

function matchesMagic(buffer, mimetype) {
  if (mimetype === "image/jpeg") return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimetype === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimetype === "image/webp") return buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP";
  return false;
}

async function normalizePhoto(file) {
  if (!file || file.size > 5 * 1024 * 1024 || !matchesMagic(file.buffer, file.mimetype)) {
    const error = new Error("Choose a JPEG, PNG or WebP image under 5 MB.");
    error.status = 400;
    throw error;
  }
  let metadata;
  try { metadata = await sharp(file.buffer, { limitInputPixels: 36_000_000 }).metadata(); }
  catch {
    const error = new Error("The uploaded file is not a valid image.");
    error.status = 400;
    throw error;
  }
  if (!["jpeg", "png", "webp"].includes(metadata.format) || metadata.width > 6000 || metadata.height > 6000) {
    const error = new Error("Image dimensions or format are not supported.");
    error.status = 400;
    throw error;
  }
  const data = await sharp(file.buffer, { limitInputPixels: 36_000_000 })
    .rotate()
    .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 75 })
    .toBuffer();
  const normalized = await sharp(data).metadata();
  return { data, width: normalized.width, height: normalized.height, bytes: data.length };
}

module.exports = { createPhotoId, matchesMagic, normalizePhoto };
