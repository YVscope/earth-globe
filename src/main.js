import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { places, formatCoord } from './places.js';
import {
  earthVertex,
  earthFragment,
  cloudVertex,
  cloudFragment,
  atmosVertex,
  atmosFragment,
  skyVertex,
  skyFragment,
  starVertex,
  starFragment,
} from './shaders.js';

const HOME_LAT = 20;
const HOME_LON = 18;
const MIN_DIST = 1.72;
const MAX_DIST = 4.5;
const FOCUS_DIST = 2.12;
const MARKER_RADIUS = 1.028;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const placesById = new Map(places.map((place) => [place.id, place]));

const viewport = document.getElementById('viewport');
const listEl = document.getElementById('list');
const detailEl = document.getElementById('detail');
const countEl = document.getElementById('count');
const spinBtn = document.getElementById('spin');
const statusEl = document.getElementById('status');
const loaderEl = document.getElementById('loader');
const progressEl = document.getElementById('progress');
const meterEl = document.createElement('span');

let renderer;
let camera;
let controls;
let labelRenderer;
let earthMaterial;
let cloudMaterial;
let starMaterial;
let coastMaterial;
let markers = [];
let selectedId = null;
let hoverId = null;
let autoEnabled = !reduceMotion;
let flying = false;
let flight = null;
let pointerDown = false;
let dragging = false;
let pointerOrigin = { x: 0, y: 0 };
let resumeTimer = 0;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const clock = new THREE.Clock();
const sun = latLonToVector3(8, HOME_LON + 78, 1).normalize();

function latLonToVector3(lat, lon, radius) {
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const theta = THREE.MathUtils.degToRad(lon + 180);
  const ring = Math.sin(phi) * radius;
  return new THREE.Vector3(
    -ring * Math.cos(theta),
    Math.cos(phi) * radius,
    ring * Math.sin(theta),
  );
}

function smoothstep(value, edge0, edge1) {
  const t = THREE.MathUtils.clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function easeInOut(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function detailFromDistance(distance) {
  return 1 - smoothstep(distance, 1.74, 3.2);
}

function fail(message) {
  loaderEl.classList.remove('is-done');
  loaderEl.querySelector('p').textContent = message;
  progressEl.textContent = '';
}

function setProgress(value) {
  progressEl.textContent = `${Math.round(value)}%`;
}

function renderStatus() {
  const paused = !controls?.autoRotate;
  statusEl.textContent = paused ? 'Пауза' : 'Медленное вращение';
  statusEl.classList.toggle('is-paused', paused);
  spinBtn.setAttribute('aria-pressed', autoEnabled ? 'true' : 'false');
  spinBtn.textContent = autoEnabled ? 'Автоповорот включён' : 'Автоповорот выключен';
}

function pauseAuto() {
  if (controls) controls.autoRotate = false;
  clearTimeout(resumeTimer);
  renderStatus();
}

function scheduleResume(delay = 2400) {
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(() => {
    if (!flying && autoEnabled && !pointerDown && controls) {
      controls.autoRotate = true;
      renderStatus();
    }
  }, delay);
}

function calmControls() {
  controls._sphericalDelta.set(0, 0, 0);
  controls._panOffset.set(0, 0, 0);
  controls._scale = 1;
}

function cancelFlight() {
  if (!flight) return;
  flight = null;
  flying = false;
  calmControls();
  controls.enabled = true;
  controls.update(0);
}

function flyTo(direction, radius, duration, resumeDelay = 2400) {
  calmControls();
  const from = camera.position.clone();
  const fromN = from.clone().normalize();
  const spherical = new THREE.Spherical().setFromVector3(direction.clone().normalize());
  spherical.phi = THREE.MathUtils.clamp(
    spherical.phi,
    controls.minPolarAngle + 0.001,
    controls.maxPolarAngle - 0.001,
  );
  spherical.radius = 1;
  const to = new THREE.Vector3().setFromSpherical(spherical).normalize();
  let turn = new THREE.Quaternion().setFromUnitVectors(fromN, to);
  if (fromN.dot(to) < -0.9995) {
    turn.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  }
  const angle = fromN.angleTo(to);
  const computed = Math.min(2200, 680 + angle * 1050);
  flight = {
    fromN,
    turn,
    startR: from.length(),
    endR: THREE.MathUtils.clamp(radius, MIN_DIST, MAX_DIST),
    t0: performance.now(),
    dur: reduceMotion ? 220 : (duration ?? computed),
    resumeDelay,
  };
  flying = true;
  controls.autoRotate = false;
  controls.enabled = false;
  renderStatus();
}

function updateFlight(now) {
  if (!flight) return;
  const t = Math.min(1, (now - flight.t0) / flight.dur);
  const eased = easeInOut(t);
  const turn = new THREE.Quaternion().slerp(flight.turn, eased);
  const direction = flight.fromN.clone().applyQuaternion(turn).normalize();
  const spherical = new THREE.Spherical().setFromVector3(direction);
  spherical.phi = THREE.MathUtils.clamp(
    spherical.phi,
    controls.minPolarAngle + 0.001,
    controls.maxPolarAngle - 0.001,
  );
  spherical.radius = flight.startR + (flight.endR - flight.startR) * eased;
  camera.position.setFromSpherical(spherical);
  camera.lookAt(0, 0, 0);
  if (t >= 1) {
    const delay = flight.resumeDelay;
    flight = null;
    flying = false;
    calmControls();
    controls.enabled = true;
    controls.update(0);
    scheduleResume(delay);
  }
}

function focusPlace(place, { scroll = true } = {}) {
  selectedId = place.id;
  const distance = camera.position.length();
  const radius = Math.min(distance, FOCUS_DIST);
  flyTo(place.position, radius);
  if (scroll) {
    document.getElementById(`place-${place.id}`)?.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  renderDetail();
  renderListState();
}

function zoomBy(factor) {
  const distance = camera.position.length();
  flyTo(camera.position, distance * factor, reduceMotion ? 180 : 420, 1800);
}

function renderDetail() {
  const place = placesById.get(hoverId || selectedId);
  const detail = detailFromDistance(camera.position.length());
  meterEl.style.width = `${Math.round(detail * 100)}%`;
  if (!place) {
    detailEl.innerHTML = `
      <p class="detail-kicker">Точка на орбите</p>
      <h2>Выберите место</h2>
      <p class="blurb">Нажмите строку списка или светящуюся точку — камера плавно повернётся к ней.</p>
      <div class="meter">
        <div class="meter-row"><span>Детализация</span><span>${Math.round(detail * 100)}%</span></div>
        <div class="bar"></div>
      </div>`;
    detailEl.querySelector('.bar').append(meterEl);
    return;
  }
  const kicker = hoverId && hoverId !== selectedId ? 'Наведение' : 'Выбрано';
  detailEl.innerHTML = `
    <p class="detail-kicker">${kicker}</p>
    <h2>${place.name}</h2>
    <p class="region">${place.region}</p>
    <p class="blurb">${place.blurb}</p>
    <p class="coords">${formatCoord(place.lat, place.lon)}</p>
    <div class="meter">
      <div class="meter-row"><span>Детализация</span><span>${Math.round(detail * 100)}%</span></div>
      <div class="bar"></div>
    </div>`;
  detailEl.querySelector('.bar').append(meterEl);
}

function renderListState() {
  for (const button of listEl.querySelectorAll('button')) {
    const id = button.dataset.id;
    button.classList.toggle('is-active', id === selectedId);
    button.classList.toggle('is-hot', id === hoverId);
    button.setAttribute('aria-pressed', id === selectedId ? 'true' : 'false');
  }
}

function buildList() {
  countEl.textContent = String(places.length);
  const fragment = document.createDocumentFragment();
  for (const place of places) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `place-${place.id}`;
    button.dataset.id = place.id;
    button.innerHTML = `<span class="dot"></span><span><strong>${place.name}</strong><em>${place.region}</em></span>`;
    button.addEventListener('pointerenter', () => {
      hoverId = place.id;
      renderListState();
      renderDetail();
    });
    button.addEventListener('pointerleave', () => {
      if (hoverId === place.id) hoverId = null;
      renderListState();
      renderDetail();
    });
    button.addEventListener('click', () => focusPlace(place));
    item.append(button);
    fragment.append(item);
  }
  listEl.append(fragment);
  renderDetail();
}

function makeGlowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const center = size / 2;
  const gradient = context.createRadialGradient(center, center, 0, center, center, center);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.14, 'rgba(255,244,220,0.95)');
  gradient.addColorStop(0.32, 'rgba(150,205,255,0.42)');
  gradient.addColorStop(0.58, 'rgba(70,140,255,0.1)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function configureTexture(texture, color = false) {
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function buildCoast(geojson) {
  const positions = [];
  const radius = 1.02;
  const maxGapSq = 0.62 * 0.62;
  const pushLine = (line) => {
    for (let i = 1; i < line.length; i += 1) {
      const previous = line[i - 1];
      const current = line[i];
      const a = latLonToVector3(previous[1], previous[0], radius);
      const b = latLonToVector3(current[1], current[0], radius);
      if (a.distanceToSquared(b) > maxGapSq) continue;
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  };
  for (const feature of geojson.features) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    if (geometry.type === 'LineString') pushLine(geometry.coordinates);
    else if (geometry.type === 'MultiLineString') geometry.coordinates.forEach(pushLine);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  coastMaterial = new THREE.LineBasicMaterial({
    color: 0xd7e7ff,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geometry, coastMaterial);
  lines.renderOrder = 2;
  return lines;
}

function buildStars() {
  const count = 1600;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const direction = new THREE.Vector3(
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
      Math.random() * 2 - 1,
    ).normalize().multiplyScalar(48 + Math.random() * 36);
    positions.set([direction.x, direction.y, direction.z], i * 3);
    const warm = Math.random() > 0.9;
    colors.set(warm
      ? [1, 0.84, 0.66]
      : [0.78 + Math.random() * 0.22, 0.84 + Math.random() * 0.16, 0.95 + Math.random() * 0.05], i * 3);
    sizes[i] = Math.random() > 0.97 ? 3.4 : 0.7 + Math.random() * 1.8;
    phases[i] = Math.random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  starMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 160 * Math.min(window.devicePixelRatio, 2) },
    },
    vertexShader: starVertex,
    fragmentShader: starFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
  });
  const points = new THREE.Points(geometry, starMaterial);
  points.frustumCulled = false;
  points.renderOrder = -1;
  return points;
}

function buildMarkers(glow) {
  const coreGeo = new THREE.SphereGeometry(0.0072, 18, 18);
  const ringGeo = new THREE.RingGeometry(0.012, 0.0175, 64);
  const pulseGeo = new THREE.RingGeometry(0.016, 0.02, 64);
  const hitGeo = new THREE.SphereGeometry(0.042, 12, 12);
  const groupRoot = new THREE.Group();

  places.forEach((place, index) => {
    const position = latLonToVector3(place.lat, place.lon, MARKER_RADIUS);
    place.position = position;
    const normal = position.clone().normalize();
    const align = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, normal);
    const group = new THREE.Group();
    group.position.copy(position);

    const core = new THREE.Mesh(
      coreGeo,
      new THREE.MeshBasicMaterial({ color: 0xf7fbff }),
    );
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glow,
      color: 0xb7dcff,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.95,
    }));
    sprite.scale.setScalar(0.085);
    sprite.position.copy(normal.clone().multiplyScalar(0.004));

    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xc5e4ff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }));
    ring.position.copy(normal.clone().multiplyScalar(0.002));

    const pulse = new THREE.Mesh(pulseGeo, new THREE.MeshBasicMaterial({
      color: 0xffe1a8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    }));
    pulse.position.copy(ring.position);

    const hit = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    }));
    hit.userData.placeId = place.id;

    const labelEl = document.createElement('div');
    labelEl.className = 'pin-label';
    labelEl.textContent = place.name;
    const label = new CSS2DObject(labelEl);
    label.position.copy(normal.clone().multiplyScalar(0.03));
    label.center.set(0.5, 1);

    group.add(core, sprite, ring, pulse, hit, label);
    groupRoot.add(group);
    markers.push({
      place, group, core, sprite, ring, pulse, hit, label, labelEl, align, phase: index * 0.55,
    });
  });
  return groupRoot;
}

function updateMarkers(time, detail) {
  const cameraDir = camera.position.clone().normalize();
  for (const marker of markers) {
    const facing = marker.place.position.clone().normalize().dot(cameraDir);
    const front = facing > 0.04;
    const hot = marker.place.id === hoverId || marker.place.id === selectedId;
    const edge = smoothstep(facing, 0.04, 0.42);
    marker.group.visible = front;
    if (!front) continue;

    const pulse = 1 + Math.sin(time * (hot ? 3.2 : 2.1) + marker.phase) * (hot ? 0.16 : 0.07);
    const closeScale = THREE.MathUtils.lerp(1, 0.72, detail);
    marker.sprite.scale.setScalar(0.086 * pulse * closeScale * (0.7 + edge * 0.3));
    marker.core.scale.setScalar(pulse);
    marker.sprite.material.color.set(hot ? 0xffe1a8 : 0xb7dcff);
    marker.sprite.material.opacity = (hot ? 1 : 0.82) * (0.45 + edge * 0.55);
    marker.ring.material.color.set(hot ? 0xffd48a : 0xc5e4ff);
    marker.ring.material.opacity = (hot ? 0.95 : 0.55) * edge;

    const spin = new THREE.Quaternion().setFromAxisAngle(Z_AXIS, time * (hot ? 0.7 : 0.25) + marker.phase);
    marker.ring.quaternion.copy(marker.align).multiply(spin);

    const wave = (time * 0.45 + marker.phase) % 1;
    marker.pulse.quaternion.copy(marker.align);
    marker.pulse.scale.setScalar(1 + wave * 1.7);
    marker.pulse.material.opacity = hot ? (1 - wave) * 0.55 * edge : 0;

    const showLabel = front && (hot || detail > 0.48);
    marker.label.visible = showLabel;
    marker.labelEl.classList.toggle('is-visible', showLabel);
    marker.labelEl.classList.toggle('is-active', marker.place.id === selectedId || marker.place.id === hoverId);
    marker.labelEl.style.opacity = showLabel ? String(0.35 + edge * 0.65) : '0';
  }
}

function pickPlace(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(markers.map((marker) => marker.hit), false);
  if (!hits.length) return null;
  return placesById.get(hits[0].object.userData.placeId) ?? null;
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
  labelRenderer.setSize(width, height);
  if (starMaterial) starMaterial.uniforms.uScale.value = 160 * Math.min(window.devicePixelRatio, 2);
}

function tick() {
  const delta = Math.min(clock.getDelta(), 0.05);
  const time = clock.elapsedTime;
  updateFlight(performance.now());
  if (!flying) controls.update(delta);

  const distance = camera.position.length();
  const detail = detailFromDistance(distance);
  earthMaterial.uniforms.uDetail.value = detail;
  earthMaterial.uniforms.uTime.value = time;
  cloudMaterial.uniforms.uOpacity.value = THREE.MathUtils.lerp(0.62, 0.3, detail);
  if (coastMaterial) coastMaterial.opacity = THREE.MathUtils.lerp(0.2, 0.48, detail);
  cloudMaterial.uniformsNeedUpdate = true;
  const clouds = cloudMaterial.userData.mesh;
  if (clouds) clouds.rotation.y += delta * 0.012;
  if (starMaterial) starMaterial.uniforms.uTime.value = time;

  updateMarkers(time, detail);
  meterEl.style.width = `${Math.round(detail * 100)}%`;
  const meterValue = meterEl.parentElement?.previousElementSibling?.querySelector('span:last-child');
  if (meterValue) meterValue.textContent = `${Math.round(detail * 100)}%`;

  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
}

const scene = new THREE.Scene();

function bootScene(textures, coastline) {
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x02040a, 1);
  renderer.domElement.setAttribute('aria-label', 'Интерактивный глобус');
  viewport.append(renderer.domElement);

  camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 280);
  camera.position.copy(latLonToVector3(HOME_LAT, HOME_LON, reduceMotion ? 3.12 : 4.7));
  camera.lookAt(0, 0, 0);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.rotateSpeed = 0.62;
  controls.zoomSpeed = 0.7;
  controls.autoRotate = false;
  controls.autoRotateSpeed = 0.55;
  controls.minDistance = MIN_DIST;
  controls.maxDistance = MAX_DIST;
  controls.minPolarAngle = 0.16;
  controls.maxPolarAngle = Math.PI - 0.16;
  controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
  controls.target.set(0, 0, 0);
  controls.update(0);

  labelRenderer = new CSS2DRenderer();
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.domElement.className = 'labels';
  viewport.append(labelRenderer.domElement);

  configureTexture(textures.day, true);
  configureTexture(textures.night, true);
  configureTexture(textures.clouds, true);
  configureTexture(textures.bump, false);

  earthMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uDay: { value: textures.day },
      uNight: { value: textures.night },
      uBump: { value: textures.bump },
      uSun: { value: sun },
      uDisp: { value: 0.014 },
      uDetail: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: earthVertex,
    fragmentShader: earthFragment,
  });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 192), earthMaterial);
  earth.renderOrder = 0;
  scene.add(earth);

  const coast = buildCoast(coastline);
  scene.add(coast);

  cloudMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uCloud: { value: textures.clouds },
      uSun: { value: sun },
      uOpacity: { value: 0.62 },
    },
    vertexShader: cloudVertex,
    fragmentShader: cloudFragment,
    transparent: true,
    depthWrite: false,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(1.045, 128, 96), cloudMaterial);
  clouds.renderOrder = 3;
  cloudMaterial.userData.mesh = clouds;
  scene.add(clouds);

  scene.add(buildMarkers(makeGlowTexture()));

  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(1.085, 96, 64),
    new THREE.ShaderMaterial({
      uniforms: { uSun: { value: sun } },
      vertexShader: atmosVertex,
      fragmentShader: atmosFragment,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
    }),
  );
  atmosphere.renderOrder = 5;
  scene.add(atmosphere);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(150, 48, 32),
    new THREE.ShaderMaterial({
      uniforms: { uSun: { value: sun } },
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      side: THREE.BackSide,
      depthWrite: false,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -2;
  scene.add(sky);
  scene.add(buildStars());

  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (flying) cancelFlight();
    dragging = false;
    pointerOrigin = { x: event.clientX, y: event.clientY };
    renderer.domElement.classList.add('is-dragging');
  }, { capture: true });

  renderer.domElement.addEventListener('pointermove', (event) => {
    if (pointerDown) {
      const moved = Math.hypot(event.clientX - pointerOrigin.x, event.clientY - pointerOrigin.y);
      if (moved > 4) dragging = true;
    }
    if (dragging || flying) return;
    const place = pickPlace(event);
    const next = place?.id ?? null;
    if (next !== hoverId) {
      hoverId = next;
      renderListState();
      renderDetail();
    }
    renderer.domElement.classList.toggle('is-hover', Boolean(place));
  });

  renderer.domElement.addEventListener('pointerup', (event) => {
    renderer.domElement.classList.remove('is-dragging');
    const moved = Math.hypot(event.clientX - pointerOrigin.x, event.clientY - pointerOrigin.y);
    if (moved <= 5 && !dragging) {
      const place = pickPlace(event);
      if (place) focusPlace(place);
    }
    dragging = false;
  });

  renderer.domElement.addEventListener('wheel', () => {
    if (flying) cancelFlight();
  }, { capture: true, passive: true });

  window.addEventListener('pointerdown', () => {
    pointerDown = true;
    pauseAuto();
  });
  window.addEventListener('pointerup', () => {
    pointerDown = false;
    scheduleResume();
  });
  window.addEventListener('pointercancel', () => {
    pointerDown = false;
    scheduleResume();
  });
  window.addEventListener('resize', resize);

  spinBtn.addEventListener('click', () => {
    autoEnabled = !autoEnabled;
    clearTimeout(resumeTimer);
    controls.autoRotate = autoEnabled && !flying && !pointerDown;
    renderStatus();
  });
  document.getElementById('zoom-in').addEventListener('click', () => zoomBy(0.86));
  document.getElementById('zoom-out').addEventListener('click', () => zoomBy(1.16));

  buildList();
  renderStatus();
  resize();

  loaderEl.classList.add('is-done');
  if (reduceMotion) {
    controls.autoRotate = false;
    renderStatus();
  } else {
    flyTo(latLonToVector3(HOME_LAT, HOME_LON, 1), 3.12, 1700, 700);
  }
  renderer.setAnimationLoop(tick);
}

async function loadTexture(loader, url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, () => reject(new Error(url)));
  });
}

async function main() {
  buildListSkeleton();
  try {
    renderer = null;
    const probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) {
      fail('В этом браузере нет WebGL2.');
      return;
    }
  } catch {
    fail('В этом браузере нет WebGL2.');
    return;
  }

  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => setProgress((loaded / total) * 82);
  const loader = new THREE.TextureLoader(manager);
  try {
    const [day, night, bump, clouds, coastline] = await Promise.all([
      loadTexture(loader, './textures/earth-day.jpg'),
      loadTexture(loader, './textures/earth-night.jpg'),
      loadTexture(loader, './textures/earth-bump.png'),
      loadTexture(loader, './textures/earth-clouds.jpg'),
      fetch('./data/coastline.json').then((response) => {
        if (!response.ok) throw new Error('coastline');
        return response.json();
      }),
    ]);
    setProgress(100);
    bootScene({ day, night, bump, clouds }, coastline);
  } catch (error) {
    console.error(error);
    fail('Не удалось загрузить карту Земли.');
  }
}

function buildListSkeleton() {
  countEl.textContent = String(places.length);
}

main();
