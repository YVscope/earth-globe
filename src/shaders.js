export const earthVertex = /* glsl */ `
uniform sampler2D uBump;
uniform float uDisp;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vUv = uv;
  float height = texture2D(uBump, uv).r;
  vec3 displaced = position + normal * height * uDisp;
  vec4 world = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const earthFragment = /* glsl */ `
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uBump;
uniform vec3 uSun;
uniform float uDetail;
uniform float uTime;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;

float hash(vec3 p) {
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453);
}

float noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash(i + vec3(0.0, 1.0, 0.0)), hash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash(i + vec3(0.0, 0.0, 1.0)), hash(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash(i + vec3(0.0, 1.0, 1.0)), hash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}

float fbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * noise(p);
    p = p * 2.07 + vec3(1.7, 9.2, 4.1);
    amp *= 0.5;
  }
  return sum;
}

void main() {
  vec3 geometric = normalize(vNormal);
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 sun = normalize(uSun);

  float mipBias = mix(0.0, 2.6, uDetail);
  float height = texture2D(uBump, vUv, mipBias).r;
  vec3 dx = dFdx(vWorldPos);
  vec3 dy = dFdy(vWorldPos);
  vec3 slope = dFdx(height) * dx + dFdy(height) * dy;
  float relief = mix(3.4, 0.45, uDetail);
  vec3 normal = normalize(geometric - slope * relief);

  vec3 tangent = normalize(dx);
  vec3 bitangent = normalize(cross(normal, tangent));

  float dayBias = mix(0.0, -0.45, uDetail);
  vec3 day = texture2D(uDay, vUv, dayBias).rgb;
  vec3 dayEncoded = pow(max(day, vec3(0.0)), vec3(0.454545));
  float luma = dot(dayEncoded, vec3(0.2126, 0.7152, 0.0722));
  day *= mix(1.0, mix(0.9, 1.14, smoothstep(0.18, 0.72, luma)), uDetail * 0.8);

  float colorWater = smoothstep(0.045, 0.16, dayEncoded.b - max(dayEncoded.r, dayEncoded.g));
  float deepWater = 1.0 - smoothstep(0.015, 0.11, height);
  float water = clamp(max(colorWater, deepWater * 0.92), 0.0, 1.0);
  float land = 1.0 - water;

  if (uDetail > 0.035) {
    float freq = mix(10.0, 64.0, uDetail);
    float n1 = fbm(normalize(vWorldPos) * freq);
    float n2 = fbm(normalize(vWorldPos) * freq * 0.73 + vec3(5.2, 1.3, 2.8));
    float landDetail = land * uDetail * 0.62;
    float wave = fbm(normalize(vWorldPos) * mix(18.0, 48.0, uDetail) + vec3(uTime * 0.035, 0.0, uTime * 0.02));
    normal = normalize(normal
      + tangent * ((n1 - 0.5) * landDetail + (wave - 0.5) * water * uDetail * 0.22)
      + bitangent * ((n2 - 0.5) * landDetail));
  }

  day = mix(day, day * vec3(0.72, 0.88, 1.12), water * 0.42);

  float ndl = dot(normal, sun);
  float wrap = 0.28;
  float diffuse = clamp((ndl + wrap) / (1.0 + wrap), 0.0, 1.0);
  diffuse = pow(diffuse, 0.9);

  float hemi = clamp(normal.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 ambient = mix(vec3(0.12, 0.11, 0.1), vec3(0.26, 0.36, 0.52), hemi);

  vec3 halfDir = normalize(sun + viewDir);
  float specPower = mix(55.0, 220.0, uDetail);
  float grazing = pow(1.0 - max(dot(normal, viewDir), 0.0), 4.0);
  float spec = pow(max(dot(normal, halfDir), 0.0), specPower) * water;
  float specWide = pow(max(dot(normal, halfDir), 0.0), 24.0) * water;
  float ice = smoothstep(0.78, 0.96, luma) * smoothstep(0.45, 0.85, height);
  float iceSpec = pow(max(dot(normal, halfDir), 0.0), mix(40.0, 110.0, uDetail)) * ice;
  vec3 specColor = vec3(1.0, 0.98, 0.94) * (spec * 0.42 * (1.0 + grazing) + specWide * 0.07 + iceSpec * 0.22);
  specColor *= smoothstep(0.05, 0.4, ndl);

  float nightOffset = mix(0.0015, 0.00028, uDetail);
  vec2 nightStep = vec2(nightOffset, nightOffset * 0.5);
  vec3 night = texture2D(uNight, vUv).rgb * 1.7;
  night += texture2D(uNight, vUv + vec2(nightStep.x, 0.0)).rgb;
  night += texture2D(uNight, vUv - vec2(nightStep.x, 0.0)).rgb;
  night += texture2D(uNight, vUv + vec2(0.0, nightStep.y)).rgb;
  night += texture2D(uNight, vUv - vec2(0.0, nightStep.y)).rgb;
  night /= 5.7;
  float nightLuma = dot(night, vec3(0.2126, 0.7152, 0.0722));
  night *= smoothstep(0.025, 0.2, nightLuma);
  night *= vec3(1.15, 0.78, 0.42) * land;
  float nightSide = smoothstep(0.28, -0.22, ndl);

  vec3 color = day * (ambient * 0.72 + diffuse * vec3(1.02, 0.96, 0.88));
  color += day * vec3(0.1, 0.12, 0.17) * nightSide * (0.75 + 0.45 * uDetail);
  color += night * nightSide * 2.35;
  color += specColor;

  float rim = pow(1.0 - max(dot(geometric, viewDir), 0.0), 3.15);
  color += vec3(0.27, 0.52, 0.98) * rim * mix(0.72, 0.28, uDetail);

  color *= 1.08;
  color = color / (vec3(1.0) + color * 0.22);
  gl_FragColor = vec4(color, 1.0);
}
`;

export const cloudVertex = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const cloudFragment = /* glsl */ `
uniform sampler2D uCloud;
uniform vec3 uSun;
uniform float uOpacity;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vec3 sampleColor = texture2D(uCloud, vUv).rgb;
  float luminance = dot(sampleColor, vec3(0.2126, 0.7152, 0.0722));
  float alpha = smoothstep(0.18, 0.72, luminance);
  if (alpha < 0.02) discard;

  vec3 normal = normalize(vNormal);
  vec3 sun = normalize(uSun);
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float wrap = 0.45;
  float light = clamp((dot(normal, sun) + wrap) / (1.0 + wrap), 0.0, 1.0);
  light = 0.28 + light * 0.82;
  float rim = pow(1.0 - max(dot(normal, viewDir), 0.0), 2.4);
  vec3 color = vec3(0.96, 0.97, 1.0) * light + vec3(0.35, 0.5, 0.8) * rim * 0.18;
  gl_FragColor = vec4(color, alpha * uOpacity);
}
`;

export const atmosVertex = /* glsl */ `
varying vec3 vNormalV;
varying vec3 vNormalW;

void main() {
  vNormalV = normalize(normalMatrix * normal);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const atmosFragment = /* glsl */ `
uniform vec3 uSun;
varying vec3 vNormalV;
varying vec3 vNormalW;

void main() {
  float facing = dot(vNormalV, vec3(0.0, 0.0, 1.0));
  float rim = pow(clamp(0.72 - facing, 0.0, 1.0), 3.6);
  float day = 0.28 + 0.72 * clamp(dot(normalize(vNormalW), normalize(uSun)), 0.0, 1.0);
  vec3 color = mix(vec3(0.16, 0.28, 0.62), vec3(0.55, 0.78, 1.0), day);
  gl_FragColor = vec4(color * rim * 1.35, 1.0);
}
`;

export const skyVertex = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const skyFragment = /* glsl */ `
uniform vec3 uSun;
varying vec3 vDir;

void main() {
  vec3 dir = normalize(vDir);
  float height = dir.y;
  vec3 color = mix(vec3(0.012, 0.018, 0.034), vec3(0.003, 0.005, 0.012), smoothstep(-0.15, 0.75, height));
  float band = pow(1.0 - abs(height), 7.0);
  color += vec3(0.035, 0.055, 0.11) * band * 0.85;
  float sunGlow = pow(max(dot(dir, normalize(uSun)), 0.0), 36.0);
  color += vec3(0.28, 0.22, 0.14) * sunGlow;
  gl_FragColor = vec4(color, 1.0);
}
`;

export const starVertex = /* glsl */ `
attribute float aSize;
attribute float aPhase;
attribute vec3 aColor;
uniform float uScale;

varying vec3 vColor;
varying float vPhase;

void main() {
  vColor = aColor;
  vPhase = aPhase;
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(1.0, -view.z);
  gl_Position = projectionMatrix * view;
}
`;

export const starFragment = /* glsl */ `
uniform float uTime;
varying vec3 vColor;
varying float vPhase;

void main() {
  float dist = length(gl_PointCoord - vec2(0.5));
  float alpha = smoothstep(0.5, 0.08, dist);
  float twinkle = 0.72 + 0.28 * sin(uTime * 1.6 + vPhase * 6.28318);
  gl_FragColor = vec4(vColor * alpha * twinkle, 1.0);
}
`;
