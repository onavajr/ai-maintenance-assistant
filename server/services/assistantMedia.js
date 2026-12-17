const MAX_IMAGE_BYTES = 600000;
const MAX_DIMENSION = 1600;

// Accept only bounded JPEG data URLs (no remote URLs or arbitrary MIME types).
function validImage(value) {
    if (typeof value !== 'string' || value.length > 800023 || !value.startsWith('data:image/jpeg;base64,')) return false;
    const encoded = value.slice(23);
    if (!encoded || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > MAX_IMAGE_BYTES || bytes.toString('base64') !== encoded ||
        bytes.length < 12 || bytes[0] !== 255 || bytes[1] !== 216 ||
        bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return false;
    // Read JPEG frame dimensions without decompressing attacker-controlled pixels.
    let offset = 2;
    while (offset + 4 <= bytes.length) {
        if (bytes[offset++] !== 255) return false;
        while (bytes[offset] === 255) offset++;
        const marker = bytes[offset++];
        if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return false;
        const length = bytes.readUInt16BE(offset);
        if (length < 2 || offset + length > bytes.length) return false;
        if ([0xc0, 0xc1, 0xc2].includes(marker)) {
            if (length < 8 || bytes[offset + 2] !== 8) return false;
            const height = bytes.readUInt16BE(offset + 3);
            const width = bytes.readUInt16BE(offset + 5);
            return width > 0 && height > 0 && width <= MAX_DIMENSION && height <= MAX_DIMENSION;
        }
        offset += length;
    }
    return false;
}
function parseMedia(body) {
    if (body.image !== undefined && !validImage(body.image)) return null;
    if (body.webSearch !== undefined && typeof body.webSearch !== 'boolean') return null;
    return { image: body.image || null, webSearch: body.webSearch === true };
}
function providerOptions(input, media) {
    const options = { input };
    if (media.image) options.input = [{ role: 'user', content: [
        { type: 'input_text', text: input },
        { type: 'input_image', image_url: media.image, detail: 'high' }
    ] }];
    if (media.webSearch) {
        options.tools = [{ type: 'web_search' }];
        options.max_tool_calls = 1;
    }
    return options;
}
function sources(response) {
    const result = [];
    const seen = new Set();
    for (const item of response.output || []) {
        if (item.type !== 'message') continue;
        for (const content of item.content || []) {
            for (const annotation of content.annotations || []) {
                if (annotation.type !== 'url_citation' || typeof annotation.url !== 'string' || annotation.url.length > 2048) continue;
                try {
                    const url = new URL(annotation.url);
                    if (url.protocol !== 'https:' || url.username || url.password || seen.has(url.href)) continue;
                    seen.add(url.href);
                    result.push({ url: url.href, title: String(annotation.title || url.hostname).slice(0,200) });
                    if (result.length >= 8) return result;
                } catch { /* Ignore invalid citations. */ }
            }
        }
    }
    return result;
}
module.exports = { validImage, parseMedia, providerOptions, sources };
