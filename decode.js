// Fast, reliable frame access for MP4/MOV files: read the file directly and decode it with WebCodecs.
// Phone browsers sometimes play a video but hand back black frames when the page tries to read the
// picture (common with high-res / high-frame-rate HEVC phone recordings). Decoding ourselves avoids
// that and runs faster than real time. mp4box.js (jsDelivr, pinned) only parses the file's index.
const MP4BOX_URL = "https://cdn.jsdelivr.net/npm/mp4box@0.5.3/dist/mp4box.all.min.js";
let mp4boxReady = null;

function loadMp4box() {
  mp4boxReady ??= new Promise((resolve, reject) => {
    if (window.MP4Box && window.DataStream) return resolve();
    const s = document.createElement("script");
    s.src = MP4BOX_URL; s.crossOrigin = "anonymous";
    s.onload = () => (window.MP4Box ? resolve() : reject(new Error("mp4box failed to load")));
    s.onerror = () => { mp4boxReady = null; reject(new Error("mp4box failed to load")); };
    document.head.appendChild(s);
  });
  return mp4boxReady;
}

export const canDecode = (file) =>
  !!file && "VideoDecoder" in window && "EncodedVideoChunk" in window &&
  (/mp4|quicktime|m4v/i.test(file.type) || /\.(mp4|mov|m4v)$/i.test(file.name || ""));

// top-level boxes, read with small slices (the media data is never loaded whole)
async function topBoxes(file) {
  const boxes = [];
  let pos = 0;
  while (pos + 8 <= file.size && boxes.length < 64) {
    const h = new DataView(await file.slice(pos, pos + 16).arrayBuffer());
    let size = h.getUint32(0);
    const type = String.fromCharCode(h.getUint8(4), h.getUint8(5), h.getUint8(6), h.getUint8(7));
    if (size === 1) size = Number(h.getBigUint64(8));
    else if (size === 0) size = file.size - pos;
    if (size < 8) break;
    boxes.push({ type, start: pos, size });
    pos += size;
  }
  return boxes;
}

// Parse the file's index: codec, decoder config, rotation and every video sample's position and time.
export async function openMp4(file) {
  await loadMp4box();
  const boxes = await topBoxes(file);
  const need = boxes.filter((b) => b.type === "ftyp" || b.type === "moov");
  if (!need.some((b) => b.type === "moov")) throw new Error("no moov box");
  const mp = window.MP4Box.createFile(false);
  let info = null, perr = null;
  mp.onReady = (i) => (info = i);
  mp.onError = (e) => (perr = e);
  // feed only the header boxes, as if they were back to back: sample offsets come from the index
  // itself (absolute file positions), so skipping the media data in between is safe
  let pos = 0;
  for (const b of need) {
    const buf = await file.slice(b.start, b.start + b.size).arrayBuffer();
    buf.fileStart = pos; pos += b.size;
    mp.appendBuffer(buf);
  }
  mp.flush();
  if (perr || !info) throw new Error("couldn't read the video index" + (perr ? `: ${perr}` : ""));
  const vt = info.videoTracks?.[0];
  if (!vt) throw new Error("no video track");
  const trak = mp.getTrackById(vt.id);
  const entry = trak.mdia.minf.stbl.stsd.entries[0];
  const cbox = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
  let description;
  if (cbox) {
    const ds = new window.DataStream(undefined, 0, window.DataStream.BIG_ENDIAN);
    cbox.write(ds);
    description = new Uint8Array(ds.buffer, 8);   // skip the box header
  }
  const m = vt.matrix || [65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30];
  let rotation = Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI);
  rotation = ((Math.round(rotation / 90) * 90) % 360 + 360) % 360;
  const samples = mp.getTrackSamplesInfo(vt.id);
  const t0 = Math.min(...samples.slice(0, 64).map((s) => s.cts));
  return { codec: vt.codec, description, rotation, samples, timescale: vt.timescale, t0, width: entry.width, height: entry.height };
}

/**
 * Decode the video and call onFrame(frame, t) for one frame every 1/fps seconds.
 * onFrame draws/uses the frame synchronously or awaits; the frame is closed afterwards.
 */
export async function decodeVideo(file, { fps, onFrame, onProgress = () => {}, signal }) {
  const mp4 = await openMp4(file);
  const { samples, timescale, t0 } = mp4;
  const config = { codec: mp4.codec, description: mp4.description, codedWidth: mp4.width, codedHeight: mp4.height };
  const sup = await VideoDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
  if (!sup.supported) throw new Error(`this browser can't decode ${mp4.codec} with WebCodecs`);
  const last = samples[samples.length - 1];
  const duration = (last.cts + last.duration - t0) / timescale;

  const queue = [];
  let err = null, nextT = 0, wake = null;
  const poke = () => { const w = wake; wake = null; w?.(); };
  const dec = new VideoDecoder({
    output: (frame) => {
      const t = Math.max(0, frame.timestamp / 1e6);
      if (t >= nextT - 0.25 / fps) { queue.push({ frame, t }); while (nextT <= t + 1e-6) nextT += 1 / fps; }
      else frame.close();                           // not on the sampling grid: drop it right away
      poke();
    },
    error: (e) => { err = e; poke(); },
  });
  dec.configure(config);
  const tick = () => new Promise((r) => { wake = r; setTimeout(poke, 30); });
  const drain = async () => {
    while (queue.length) {
      const { frame, t } = queue.shift();
      try { await onFrame(frame, t); } finally { frame.close(); }
      onProgress(Math.min(0.999, t / duration));
    }
  };

  let i = 0, buf = null, bufStart = 0;
  const CHUNK = 6 * 1024 * 1024;
  try {
    while (i < samples.length) {
      if (err) throw err;
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      await drain();
      if (dec.decodeQueueSize > 12 || queue.length > 2) { await tick(); continue; }
      const s = samples[i];
      if (!buf || s.offset < bufStart || s.offset + s.size > bufStart + buf.byteLength) {
        // read the next stretch of the file (video samples are stored in order, between audio)
        let end = s.offset + s.size, j = i;
        while (j + 1 < samples.length && samples[j + 1].offset + samples[j + 1].size - s.offset <= CHUNK && samples[j + 1].offset >= end - 1) {
          j++; end = Math.max(end, samples[j].offset + samples[j].size);
        }
        bufStart = s.offset;
        buf = new Uint8Array(await file.slice(bufStart, end).arrayBuffer());
      }
      dec.decode(new EncodedVideoChunk({
        type: s.is_sync ? "key" : "delta",
        timestamp: Math.round(((s.cts - t0) * 1e6) / timescale),
        duration: Math.round((s.duration * 1e6) / timescale),
        data: buf.subarray(s.offset - bufStart, s.offset - bufStart + s.size),
      }));
      i++;
    }
    let flushed = false;
    dec.flush().then(() => { flushed = true; poke(); }, (e) => { err = e; poke(); });
    while (!flushed || queue.length) {
      if (err) throw err;
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      await drain();
      if (!flushed) await tick();
    }
  } finally {
    for (const q of queue) q.frame.close();
    if (dec.state !== "closed") dec.close();
  }
  return { duration, rotation: mp4.rotation, codec: mp4.codec };
}

// Draw a decoded frame upright (applies the file's rotation) into ctx at w x h (display size).
export function drawRotated(ctx, frame, rotation, w, h) {
  ctx.save();
  if (rotation === 90) { ctx.translate(w, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(frame, 0, 0, h, w); }
  else if (rotation === 270) { ctx.translate(0, h); ctx.rotate(-Math.PI / 2); ctx.drawImage(frame, 0, 0, h, w); }
  else if (rotation === 180) { ctx.translate(w, h); ctx.rotate(Math.PI); ctx.drawImage(frame, 0, 0, w, h); }
  else ctx.drawImage(frame, 0, 0, w, h);
  ctx.restore();
}
