import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vendor = path.join(root, 'vendor');
const textures = path.join(root, 'public', 'textures');
const dataDir = path.join(root, 'public', 'data');
fs.mkdirSync(path.join(vendor, 'addons', 'controls'), { recursive: true });
fs.mkdirSync(path.join(vendor, 'addons', 'renderers'), { recursive: true });
fs.mkdirSync(textures, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

async function get(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': 'earth-globe-asset-fetch' },
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return buf;
}

function imageSize(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 8) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      }
      const len = buf.readUInt16BE(i + 2);
      i += 2 + len;
    }
  }
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  return { w: 0, h: 0 };
}

async function tryDownload(urls, dest) {
  for (const url of urls) {
    try {
      process.stdout.write(`GET ${url}\n`);
      const buf = await get(url);
      const size = imageSize(buf);
      fs.writeFileSync(dest, buf);
      process.stdout.write(`OK ${path.basename(dest)} ${buf.length} bytes ${size.w}x${size.h}\n`);
      return { url, bytes: buf.length, ...size };
    } catch (error) {
      process.stdout.write(`FAIL ${url} :: ${error.message}\n`);
    }
  }
  throw new Error(`No source worked for ${dest}`);
}

const pkg = JSON.parse((await get('https://cdn.jsdelivr.net/npm/three/package.json')).toString());
const version = pkg.version;
process.stdout.write(`three ${version}\n`);
const base = `https://cdn.jsdelivr.net/npm/three@${version}`;
const files = [
  ['/build/three.module.js', path.join(vendor, 'three.module.js')],
  ['/examples/jsm/controls/OrbitControls.js', path.join(vendor, 'addons', 'controls', 'OrbitControls.js')],
  ['/examples/jsm/renderers/CSS2DRenderer.js', path.join(vendor, 'addons', 'renderers', 'CSS2DRenderer.js')],
];
for (const [rel, dest] of files) {
  const buf = await get(base + rel);
  fs.writeFileSync(dest, buf);
  process.stdout.write(`three file ${rel} ${buf.length}\n`);
}

const day = await tryDownload([
  'https://www.solarsystemscope.com/textures/download/8k_earth_daymap.jpg',
  'https://eoimages.gsfc.nasa.gov/images/imagerecords/74000/74393/world.200412.3x5400x2700.jpg',
  'https://eoimages.gsfc.nasa.gov/images/imagerecords/73000/73909/world.topo.bathy.200412.3x5400x2700.jpg',
  'https://cdn.jsdelivr.net/npm/three-globe@2.45.7/example/img/earth-blue-marble.jpg',
], path.join(textures, 'earth-day.jpg'));

const night = await tryDownload([
  'https://www.solarsystemscope.com/textures/download/8k_earth_nightmap.jpg',
  'https://cdn.jsdelivr.net/npm/three-globe@2.45.7/example/img/earth-night.jpg',
], path.join(textures, 'earth-night.jpg'));

const bump = await tryDownload([
  'https://www.solarsystemscope.com/textures/download/8k_earth_normal_map.jpg',
  'https://cdn.jsdelivr.net/npm/three-globe@2.45.7/example/img/earth-topology.png',
], path.join(textures, 'earth-bump.jpg'));

const water = await tryDownload([
  'https://www.solarsystemscope.com/textures/download/8k_earth_specular_map.jpg',
  'https://cdn.jsdelivr.net/npm/three-globe@2.45.7/example/img/earth-water.png',
], path.join(textures, 'earth-water.jpg'));

const clouds = await tryDownload([
  'https://www.solarsystemscope.com/textures/download/8k_earth_clouds.jpg',
  'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/textures/planets/earth_clouds_1024.png',
  'https://raw.githubusercontent.com/mrdoob/three.js/r170/examples/textures/planets/earth_clouds_1024.png',
], path.join(textures, 'earth-clouds.jpg'));

const coast = await tryDownload([
  'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@v5.1.2/geojson/ne_50m_coastline.geojson',
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_coastline.geojson',
  'https://raw.githubusercontent.com/martynafford/natural-earth-geojson/master/50m/physical/ne_50m_coastline.json',
], path.join(dataDir, 'coastline.json'));

fs.writeFileSync(path.join(root, 'public', 'assets.json'), JSON.stringify({
  three: version,
  day, night, bump, water, clouds, coast,
}, null, 2));
process.stdout.write('done\n');
