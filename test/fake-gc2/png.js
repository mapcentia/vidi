/**
 * Makes PNG images for the fake GC2 (see index.js), without any image library.
 */

const zlib = require(`zlib`);

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[n] = c >>> 0;
    }
    return table;
})();

const crc32 = (buffer) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buffer.length; i++) {
        c = CRC_TABLE[(c ^ buffer[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
};

const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typeAndData = Buffer.concat([Buffer.from(type, `ascii`), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typeAndData));
    return Buffer.concat([length, typeAndData, crc]);
};

const cache = {};

/**
 * Returns a transparent PNG with a filled square in the middle, which stands in for the data of a layer
 *
 * @param {Number} width
 * @param {Number} height
 * @param {Array}  color  RGBA of the square
 *
 * @returns {Buffer}
 */
const getImage = (width, height, color = [0, 150, 255, 255]) => {
    width = Math.max(1, Math.min(4096, parseInt(width) || 256));
    height = Math.max(1, Math.min(4096, parseInt(height) || 256));
    const key = `${width}x${height}:${color.join(`,`)}`;
    if (cache[key]) {
        return cache[key];
    }
    // Each row starts with a byte that tells the filter of the row (0 is none)
    const raw = Buffer.alloc((width * 4 + 1) * height);
    const left = Math.floor(width * 0.4), right = Math.ceil(width * 0.6);
    const top = Math.floor(height * 0.4), bottom = Math.ceil(height * 0.6);
    for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
            const offset = y * (width * 4 + 1) + 1 + x * 4;
            raw[offset] = color[0];
            raw[offset + 1] = color[1];
            raw[offset + 2] = color[2];
            raw[offset + 3] = color[3];
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8; // Bit depth
    header[9] = 6; // RGBA
    const image = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
        chunk(`IHDR`, header),
        chunk(`IDAT`, zlib.deflateSync(raw, {level: 1})),
        chunk(`IEND`, Buffer.alloc(0))
    ]);
    cache[key] = image;
    return image;
};

module.exports = {getImage};
