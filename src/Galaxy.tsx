import { Suspense, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { Memorial } from './types';

const ignoreRaycast = () => undefined;

const starVertex = `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aIndex;
  uniform float uSelected;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vSelected;
  void main() {
    vColor = aColor;
    vSelected = abs(aIndex - uSelected) < 0.5 ? 1.0 : 0.0;
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewPosition;
    gl_PointSize = min(22.0, aSize * uPixelRatio * (300.0 / max(1.0, -viewPosition.z)));
  }
`;
const starFragment = `
  varying vec3 vColor;
  varying float vSelected;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float core = exp(-d * 30.0);
    float halo = exp(-d * 8.0) * 0.32;
    float outer = exp(-d * 3.4) * 0.08;
    vec3 color = vColor + vec3(0.38, 0.24, 0.12) * vSelected;
    float alpha = (core + halo + outer) * (0.8 + vSelected * 0.2);
    gl_FragColor = vec4(color * (1.0 + vSelected * 0.9), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const nebulaVertex = `
  attribute vec3 aTint;
  attribute float aStrength;
  varying vec2 vUv;
  varying vec3 vTint;
  varying vec3 vPosition;
  varying float vStrength;
  void main() {
    vUv = uv;
    vTint = aTint;
    vPosition = position;
    vStrength = aStrength;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const nebulaFragment = `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vTint;
  varying vec3 vPosition;
  varying float vStrength;
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 4; i++) {
      value += amplitude * noise(p);
      p = p * 2.03 + 17.1;
      amplitude *= 0.5;
    }
    return value;
  }
  void main() {
    vec2 p = vec2(vUv.x * 17.0, (vUv.y - 0.5) * 7.5);
    vec2 drift = vec2(uTime * 0.055, -uTime * 0.018);
    vec2 warp = vec2(fbm(p + drift), fbm(p + vec2(6.7, 2.4) - drift));
    float cloud = fbm(p + warp * 1.65);
    float fine = fbm(p * 2.8 - warp + drift * 0.6);
    float filament = pow(max(0.0, 1.0 - abs(cloud - 0.56) * 3.7), 3.0);
    float edge = pow(max(0.0, 1.0 - abs(vUv.y * 2.0 - 1.0)), 0.72);
    float radius = length(vPosition.xy);
    float radialFade = smoothstep(0.06, 0.52, radius) * (1.0 - smoothstep(13.5, 14.8, radius));

    vec3 color = mix(vec3(0.035, 0.25, 0.64), vec3(0.24, 0.34, 0.92), smoothstep(0.35, 0.68, fine));
    color = mix(color, vec3(0.56, 0.22, 0.77), smoothstep(0.48, 0.78, cloud + fine * 0.12));
    color = mix(color, vec3(0.89, 0.22, 0.53), smoothstep(0.68, 0.88, fine) * 0.72);
    color = mix(color, vec3(1.0, 0.67, 0.31), (1.0 - smoothstep(1.0, 5.2, radius)) * 0.82);
    color = mix(color, vTint, 0.38);
    float dustLane = smoothstep(0.61, 0.78, fine) * smoothstep(0.48, 0.72, cloud);
    color *= 1.0 - dustLane * 0.42;
    float alpha = (smoothstep(0.42, 0.72, cloud) * 0.28 + filament * 0.2 + fine * 0.06);
    alpha *= edge * radialFade * vStrength;
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const decorativeVertex = `
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uPixelRatio;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewPosition;
    gl_PointSize = min(7.0, aSize * uPixelRatio * (190.0 / max(1.0, -viewPosition.z)));
  }
`;
const decorativeFragment = `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float core = exp(-d * 24.0);
    float halo = exp(-d * 7.0) * 0.16;
    gl_FragColor = vec4(vColor, core * 0.52 + halo);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const accretionVertex = `
  varying vec3 vLocal;
  void main() {
    vLocal = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const accretionFragment = `
  uniform float uTime;
  varying vec3 vLocal;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float r = length(vLocal.xy);
    float angle = atan(vLocal.y, vLocal.x);
    float turbulence = noise(vec2(angle * 5.0 + uTime * 0.12, r * 18.0 - uTime * 0.22));
    float swirl = 0.5 + 0.5 * sin(angle * 9.0 - uTime * 1.1 + r * 26.0 + turbulence * 3.5);
    float stream = pow(max(0.0, swirl), 7.0);
    float inner = 1.0 - smoothstep(0.42, 1.7, r);
    float outerFade = 1.0 - smoothstep(1.96, 2.24, r);
    float radial = smoothstep(0.32, 0.45, r) * outerFade;
    vec3 blue = vec3(0.14, 0.45, 1.0);
    vec3 violet = vec3(0.52, 0.31, 0.98);
    vec3 amber = vec3(1.0, 0.43, 0.13);
    vec3 white = vec3(1.0, 0.91, 0.73);
    vec3 color = mix(blue, violet, smoothstep(0.18, 0.66, turbulence));
    color = mix(color, amber, inner * 0.92);
    color = mix(color, white, exp(-abs(r - 0.57) * 5.4) * (0.42 + stream * 0.48));
    color += vec3(0.35, 0.2, 0.08) * stream;
    float alpha = radial * (0.4 + turbulence * 0.32 + stream * 0.46);
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
const jetVertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const jetFragment = `
  uniform float uTime;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    float radial = abs(vUv.x - 0.5) * 2.0;
    float core = exp(-radial * 13.0);
    float sheath = pow(max(0.0, 1.0 - radial), 1.7);
    float base = 1.0 - smoothstep(0.0, 0.88, vUv.y);
    float pulse = 0.9 + 0.1 * sin(uTime * 0.7 - vUv.y * 8.0);
    vec3 gold = vec3(1.0, 0.66, 0.31);
    vec3 white = vec3(0.84, 0.92, 1.0);
    vec3 blue = vec3(0.22, 0.55, 1.0);
    vec3 color = mix(gold, white, smoothstep(0.0, 0.2, vUv.y));
    color = mix(color, blue, smoothstep(0.38, 1.0, vUv.y) * 0.72);
    float alpha = (core * 0.78 + sheath * 0.12) * (0.32 + base * 0.68) * pulse * uIntensity;
    gl_FragColor = vec4(color * uIntensity, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
const inflowVertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const inflowFragment = `
  uniform float uTime;
  varying vec2 vUv;
  void main() {
    float movingLight = 0.5 + 0.5 * sin(vUv.x * 25.0 - uTime * 1.35);
    float flare = pow(max(0.0, movingLight), 5.0);
    float edge = 0.35 + 0.65 * sin(vUv.y * 3.14159);
    vec3 gold = vec3(1.0, 0.44, 0.14);
    vec3 white = vec3(1.0, 0.88, 0.68);
    vec3 color = mix(gold, white, flare * 0.9);
    gl_FragColor = vec4(color, (0.11 + flare * 0.58) * edge);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
const dustVertex = `
  attribute vec3 aDirection;
  attribute float aLength;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float travel = fract(aPhase + uTime * aSpeed);
    vec3 movingPosition = position + aDirection * travel * aLength;
    vec4 viewPosition = modelViewMatrix * vec4(movingPosition, 1.0);
    gl_Position = projectionMatrix * viewPosition;
    gl_PointSize = min(5.0, aSize * uPixelRatio * (110.0 / max(1.0, -viewPosition.z)));
    vColor = aColor;
    vFade = sin(travel * 3.14159) * (0.4 + 0.6 * (1.0 - travel));
  }
`;
const dustFragment = `
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float core = exp(-d * 20.0);
    float haze = exp(-d * 5.0) * 0.18;
    gl_FragColor = vec4(vColor, (core * 0.65 + haze) * vFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createInflowGeometry(seed: number, segments = 180, radialSegments = 5) {
  const path: THREE.Vector3[] = [];
  for (let i = 0; i <= 100; i++) {
    const t = i / 100;
    const radius = 2.08 - t * 1.55;
    const angle = seed + t * 5.1;
    path.push(new THREE.Vector3(
      Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      0.035 + Math.sin(t * 8.0 + seed) * 0.045,
    ));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(path), segments, 0.014, radialSegments, false);
}

function hash01(text: string) {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967296;
}

function createCoreDustGeometry(count: number) {
  const positions = new Float32Array(count * 3);
  const directions = new Float32Array(count * 3);
  const lengths = new Float32Array(count);
  const phases = new Float32Array(count);
  const speeds = new Float32Array(count);
  const sizes = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const palette = ['#fff5df', '#b9d9ff', '#ffd79a'].map((color) => new THREE.Color(color));

  for (let i = 0; i < count; i++) {
    const rand = (slot: string) => hash01(`core-dust:${i}:${slot}`);
    const angle = rand('angle') * Math.PI * 2;
    const spread = 0.08 + rand('spread') * 0.34;
    const hemisphere = rand('hemisphere') > 0.24 ? 1 : -1;
    const direction = new THREE.Vector3(Math.cos(angle) * spread, Math.sin(angle) * spread, hemisphere).normalize();
    positions.set([0, 0, 0], i * 3);
    directions.set([direction.x, direction.y, direction.z], i * 3);
    lengths[i] = 1.4 + rand('length') * 5.0;
    phases[i] = rand('phase');
    speeds[i] = 0.035 + rand('speed') * 0.045;
    sizes[i] = 0.55 + rand('size') * 1.4;
    const color = palette[Math.floor(rand('color') * palette.length)];
    colors.set([color.r, color.g, color.b], i * 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aDirection', new THREE.BufferAttribute(directions, 3));
  geometry.setAttribute('aLength', new THREE.BufferAttribute(lengths, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function sourceIdentity(person: Memorial) {
  return String(person.source_id ?? person.id);
}

/** A stable position derived only from the record's source ID. */
function starPoint(person: Memorial): [number, number, number] {
  const id = sourceIdentity(person);
  const arm = Math.floor(hash01(`${id}:arm`) * 3);
  const radius = 0.72 + Math.sqrt(hash01(`${id}:radius`)) * 13.6;
  const angle = arm * Math.PI * 2 / 3 + radius * 0.43 + (hash01(`${id}:angle`) - 0.5) * 0.34;
  const x = Math.cos(angle) * radius;
  const y = Math.sin(angle) * radius * 0.74;
  const z = (hash01(`${id}:depth`) - 0.5) * (0.34 + radius * 0.24);
  return [x, y, z];
}

function createArmRibbon(arm: number, branch: number, layer: number, strengthScale: number, rows: number, columns: number) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const tints: number[] = [];
  const strengths: number[] = [];
  const indices: number[] = [];
  const palette = [
    new THREE.Color('#477fe0'),
    new THREE.Color('#7751d0'),
    new THREE.Color('#39a6db'),
  ][arm % 3];

  for (let row = 0; row <= rows; row++) {
    const t = row / rows;
    const radius = 0.08 + t * 14.42;
    const theta = arm * Math.PI * 2 / 3 + radius * 0.43 + branch + Math.sin(radius * 0.71 + arm) * 0.026;
    const dx = Math.cos(theta) - radius * 0.43 * Math.sin(theta);
    const dy = 0.74 * (Math.sin(theta) + radius * 0.43 * Math.cos(theta));
    const tangentLength = Math.max(0.001, Math.hypot(dx, dy));
    const nx = -dy / tangentLength;
    const ny = dx / tangentLength;
    const width = (0.2 + 0.44 * Math.sqrt(t)) * (branch === 0 ? 1 : 0.68);
    const centerX = Math.cos(theta) * radius;
    const centerY = Math.sin(theta) * radius * 0.74;
    const centerZ = layer + Math.sin(radius * 0.67 + arm * 2.0 + branch * 4.0) * 0.2;
    const strength = (0.26 + 0.74 * Math.pow(Math.max(0.0, Math.sin(t * Math.PI)), 0.48)) * strengthScale;

    for (let column = 0; column <= columns; column++) {
      const cross = column / columns * 2 - 1;
      const turbulence = Math.sin(radius * 1.13 + cross * 8.0 + arm) * 0.045;
      positions.push(
        centerX + nx * (cross * width + turbulence),
        centerY + ny * (cross * width + turbulence),
        centerZ + cross * 0.19 + Math.sin(radius * 1.55 + cross * 5.0) * 0.055,
      );
      uvs.push(t, column / columns);
      tints.push(palette.r, palette.g, palette.b);
      strengths.push(strength);
    }
  }

  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const a = row * (columns + 1) + column;
      const b = a + columns + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('aTint', new THREE.Float32BufferAttribute(tints, 3));
  geometry.setAttribute('aStrength', new THREE.Float32BufferAttribute(strengths, 1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function createDecorativeGeometry(mode: 'background' | 'clusters', count: number) {
  const positions: number[] = [];
  const colors: number[] = [];
  const sizes: number[] = [];
  const palettes = ['#b8d8ff', '#d5c8ff', '#fff0ce', '#7eafff'].map((color) => new THREE.Color(color));

  for (let i = 0; i < count; i++) {
    const rand = (slot: string) => hash01(`${mode}:${i}:${slot}`);
    let x: number;
    let y: number;
    let z: number;
    if (mode === 'background') {
      const vertical = rand('vertical') * 2 - 1;
      const angle = rand('angle') * Math.PI * 2;
      const planar = Math.sqrt(1 - vertical * vertical);
      const distance = 48 + rand('distance') * 34;
      x = Math.cos(angle) * planar * distance;
      y = vertical * distance;
      z = Math.sin(angle) * planar * distance;
    } else if (i < count * 0.2) {
      const radius = Math.sqrt(rand('radius')) * 3.7;
      const angle = rand('angle') * Math.PI * 2;
      x = Math.cos(angle) * radius;
      y = Math.sin(angle) * radius * 0.75;
      z = (rand('depth') - 0.5) * 0.9;
    } else {
      const arm = Math.floor(rand('arm') * 3);
      const radius = 0.8 + Math.sqrt(rand('radius')) * 13.5;
      const angle = arm * Math.PI * 2 / 3 + radius * 0.43 + (rand('offset') - 0.5) * 0.72;
      x = Math.cos(angle) * radius;
      y = Math.sin(angle) * radius * 0.74;
      z = (rand('depth') - 0.5) * (0.5 + radius * 0.2);
    }
    const color = palettes[Math.floor(rand('color') * palettes.length)];
    positions.push(x, y, z);
    colors.push(color.r, color.g, color.b);
    sizes.push(mode === 'background' ? 0.5 + rand('size') * 0.8 : 0.6 + rand('size') * 1.5);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1));
  return geometry;
}

function DecorativeStars({ mode, count }: { mode: 'background' | 'clusters'; count: number }) {
  const geometry = useMemo(() => createDecorativeGeometry(mode, count), [mode, count]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: decorativeVertex,
    fragmentShader: decorativeFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) } },
    toneMapped: false,
  }), []);
  useFrame((state) => { material.uniforms.uPixelRatio.value = Math.min(state.gl.getPixelRatio(), 1.5); });
  return <points geometry={geometry} material={material} raycast={ignoreRaycast} />;
}

function CoreDust({ count }: { count: number }) {
  const { gl } = useThree();
  const geometry = useMemo(() => createCoreDustGeometry(count), [count]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: dustVertex,
    fragmentShader: dustFragment,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }), []);
  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    material.uniforms.uPixelRatio.value = Math.min(gl.getPixelRatio(), 1.5);
  });
  return <points geometry={geometry} material={material} raycast={ignoreRaycast} />;
}

function NebulaArms({ compact }: { compact: boolean }) {
  const geometries = useMemo(() => {
    const result: THREE.BufferGeometry[] = [];
    const rows = compact ? 112 : 176;
    const columns = compact ? 14 : 20;
    for (let arm = 0; arm < 3; arm++) {
      result.push(createArmRibbon(arm, 0, compact ? 0 : -0.28, 1, rows, columns));
      if (!compact) {
        result.push(createArmRibbon(arm, 0, 0, 1, rows, columns));
        result.push(createArmRibbon(arm, 0, 0.28, 0.8, rows, columns));
      }
      result.push(createArmRibbon(arm, arm % 2 === 0 ? 0.18 : -0.18, 0.12, compact ? 0.58 : 0.72, rows, columns));
    }
    return result;
  }, [compact]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: nebulaVertex,
    fragmentShader: nebulaFragment,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }), []);
  useFrame((state) => { material.uniforms.uTime.value = state.clock.elapsedTime; });
  return <group>
    {geometries.map((geometry, index) => <mesh key={index} geometry={geometry} material={material} raycast={ignoreRaycast} />)}
  </group>;
}

function Core() {
  const compact = useThree((state) => state.size.width < 760);
  const core = useRef<THREE.Group>(null!);
  const disk = useRef<THREE.Group>(null!);
  const ringA = useRef<THREE.Mesh>(null!);
  const ringB = useRef<THREE.Mesh>(null!);
  const ringC = useRef<THREE.Mesh>(null!);
  const diskMaterial = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: accretionVertex,
    fragmentShader: accretionFragment,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }), []);
  const nearJetMaterial = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: jetVertex,
    fragmentShader: jetFragment,
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 1.0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }), []);
  const farJetMaterial = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: jetVertex,
    fragmentShader: jetFragment,
    uniforms: { uTime: { value: 0 }, uIntensity: { value: 0.22 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }), []);
  const inflowMaterial = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: inflowVertex,
    fragmentShader: inflowFragment,
    uniforms: { uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  }), []);
  const inflows = useMemo(() => {
    const count = compact ? 3 : 6;
    return Array.from({ length: count }, (_, index) => createInflowGeometry(
      index * Math.PI * 2 / count,
      compact ? 100 : 180,
      compact ? 4 : 5,
    ));
  }, [compact]);

  useFrame((state, delta) => {
    const time = state.clock.elapsedTime;
    diskMaterial.uniforms.uTime.value = time;
    nearJetMaterial.uniforms.uTime.value = time;
    farJetMaterial.uniforms.uTime.value = time;
    inflowMaterial.uniforms.uTime.value = time;
    core.current.rotation.z += delta * 0.0038;
    disk.current.rotation.z += delta * 0.045;
    if (!compact) {
      ringA.current.rotation.z += delta * 0.027;
      ringB.current.rotation.z -= delta * 0.018;
      ringC.current.rotation.x += delta * 0.011;
    }
  });

  return <group ref={core}>
    <mesh raycast={ignoreRaycast}>
      <sphereGeometry args={[0.43, 32, 32]} />
      <meshBasicMaterial color="#ffb85f" transparent opacity={0.075} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
    <mesh raycast={ignoreRaycast}>
      <sphereGeometry args={[0.82, 32, 32]} />
      <meshBasicMaterial color="#4f93ff" transparent opacity={0.025} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
    <group ref={disk} rotation={[0.06, 0, 0]}>
      <mesh material={diskMaterial} raycast={ignoreRaycast}>
        <ringGeometry args={[0.32, 2.24, compact ? 180 : 360, compact ? 16 : 28]} />
      </mesh>
      <mesh scale={[1, 1, 0.9]} raycast={ignoreRaycast}>
        <sphereGeometry args={[0.31, 48, 48]} />
        <meshBasicMaterial color="#010207" toneMapped={false} />
      </mesh>
      {!compact && <mesh ref={ringA} raycast={ignoreRaycast}>
        <torusGeometry args={[0.355, 0.018, 10, 160]} />
        <meshBasicMaterial color="#fff1d4" transparent opacity={0.86} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>}
      {!compact && <mesh ref={ringB} raycast={ignoreRaycast}>
        <torusGeometry args={[0.43, 0.012, 8, 160]} />
        <meshBasicMaterial color="#ffad54" transparent opacity={0.58} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>}
      {!compact && <mesh ref={ringC} rotation={[0.08, 0.03, 0.2]} raycast={ignoreRaycast}>
        <torusGeometry args={[2.08, 0.014, 8, 192]} />
        <meshBasicMaterial color="#76aaff" transparent opacity={0.24} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>}
      {inflows.map((geometry, index) => <mesh key={`inflow-${index}`} geometry={geometry} material={inflowMaterial} raycast={ignoreRaycast} />)}
      <CoreDust count={compact ? 150 : 420} />
      <mesh material={nearJetMaterial} position={[0, 0, 2.9]} rotation={[Math.PI / 2, 0, 0]} raycast={ignoreRaycast}>
        <cylinderGeometry args={[0.012, 0.27, 5.8, 28, 12, true]} />
      </mesh>
      <mesh material={farJetMaterial} position={[0, 0, -2.9]} rotation={[-Math.PI / 2, 0, 0]} raycast={ignoreRaycast}>
        <cylinderGeometry args={[0.012, 0.27, 5.8, 28, 12, true]} />
      </mesh>
    </group>
    <pointLight color="#ffd09a" intensity={7} distance={8} decay={2} />
    <pointLight color="#63a8ff" intensity={4} distance={12} decay={2} />
  </group>;
}

function StarField({ people, selected, onSelect, controls, galaxyRotation }: {
  people: Memorial[];
  selected: Memorial | null;
  onSelect: (person: Memorial) => void;
  controls: RefObject<any>;
  galaxyRotation: RefObject<THREE.Group>;
}) {
  const { camera } = useThree();
  const travel = useRef(false);
  const selectedIdentity = selected ? sourceIdentity(selected) : null;
  useEffect(() => { travel.current = true; }, [selectedIdentity]);

  const geometry = useMemo(() => {
    const positions = new Float32Array(people.length * 3);
    const colors = new Float32Array(people.length * 3);
    const sizes = new Float32Array(people.length);
    const indices = new Float32Array(people.length);
    people.forEach((person, index) => {
      const position = starPoint(person);
      positions.set(position, index * 3);
      const radius = Math.hypot(position[0], position[1]);
      const tone = hash01(`${sourceIdentity(person)}:tone`);
      const color = new THREE.Color(radius < 2.8 || tone > 0.76 ? '#ffe4ad' : tone > 0.4 ? '#a9d5ff' : '#88a9ff');
      colors.set([color.r, color.g, color.b], index * 3);
      sizes[index] = 2.1 + hash01(`${sourceIdentity(person)}:size`) * 3.8;
      indices[index] = index;
    });
    const result = new THREE.BufferGeometry();
    result.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    result.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    result.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    result.setAttribute('aIndex', new THREE.BufferAttribute(indices, 1));
    result.computeBoundingSphere();
    return result;
  }, [people]);

  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: starVertex,
    fragmentShader: starFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uSelected: { value: -1 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.5) },
    },
    toneMapped: false,
  }), []);
  const selectedIndex = selectedIdentity === null
    ? -1
    : people.findIndex((person) => sourceIdentity(person) === selectedIdentity);

  useFrame((state, delta) => {
    material.uniforms.uSelected.value = selectedIndex;
    material.uniforms.uPixelRatio.value = Math.min(state.gl.getPixelRatio(), 1.5);
    if (!travel.current) return;

    const target = new THREE.Vector3(0, 0, 0);
    const destination = new THREE.Vector3(0, -10, 28);
    if (selected && selectedIndex >= 0) {
      const position = new THREE.Vector3(...starPoint(selected));
      position.applyAxisAngle(new THREE.Vector3(0, 0, 1), galaxyRotation.current?.rotation.z ?? 0);
      target.copy(position);
      destination.set(position.x + 0.08, position.y - 1.1, position.z + 3.4);
    }
    const easing = 1 - Math.exp(-delta * (selected ? 1.25 : 0.8));
    camera.position.lerp(destination, easing);
    if (controls.current) {
      controls.current.target.lerp(target, easing);
      controls.current.update();
    } else camera.lookAt(target);
    if (camera.position.distanceTo(destination) < 0.035 &&
      (!controls.current || controls.current.target.distanceTo(target) < 0.025)) travel.current = false;
  });

  const clickStar = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (typeof event.index === 'number' && people[event.index]) onSelect(people[event.index]);
  };

  return <points geometry={geometry} material={material}
    onClick={clickStar}
    onPointerOver={() => { document.body.style.cursor = 'pointer'; }}
    onPointerOut={() => { document.body.style.cursor = ''; }} />;
}

function Scene({ people, selected, onSelect, onZoomChange, resetSignal }: {
  people: Memorial[];
  selected: Memorial | null;
  onSelect: (person: Memorial) => void;
  onZoomChange: (zoomed: boolean) => void;
  resetSignal: number;
}) {
  const compact = useThree((state) => state.size.width < 760);
  const clock = useThree((state) => state.clock);
  const controls = useRef<any>(null);
  const galaxyRotation = useRef<THREE.Group>(null!);
  const rotationEpoch = useRef(0);
  const zoomed = useRef(false);

  useFrame((state) => {
    if (galaxyRotation.current) galaxyRotation.current.rotation.z = (state.clock.elapsedTime - rotationEpoch.current) * 0.0038;
    const target = controls.current?.target;
    const distance = target ? state.camera.position.distanceTo(target) : state.camera.position.length();
    const nextZoomed = zoomed.current ? distance < 24 : distance < 20.5;
    if (nextZoomed !== zoomed.current) {
      zoomed.current = nextZoomed;
      onZoomChange(nextZoomed);
    }
  });
  useEffect(() => () => { if (zoomed.current) onZoomChange(false); }, [onZoomChange]);
  useEffect(() => {
    if (resetSignal > 0) {
      rotationEpoch.current = clock.elapsedTime;
      if (galaxyRotation.current) galaxyRotation.current.rotation.z = 0;
      controls.current?.reset();
    }
  }, [clock, resetSignal]);

  return <>
    <color attach="background" args={['#03050a']} />
    <fog attach="fog" args={['#03050a', 48, 108]} />
    <DecorativeStars mode="background" count={compact ? 550 : 1500} />
    <group ref={galaxyRotation}>
      <NebulaArms compact={compact} />
      <DecorativeStars mode="clusters" count={compact ? 900 : 2600} />
      {people.length > 0 && <StarField people={people} selected={selected} onSelect={onSelect} controls={controls} galaxyRotation={galaxyRotation} />}
    </group>
    <Core />
    <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={compact ? 0.1 : 0.075}
      rotateSpeed={0.32} zoomSpeed={compact ? 0.78 : 0.92} minDistance={1.35} maxDistance={68}
      enablePan={compact} />
  </>;
}

function useCompactViewport() {
  const [compact, setCompact] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 760px)');
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return compact;
}

export default function Galaxy({ people, selected, onSelect, onZoomChange, resetSignal }: {
  people: Memorial[];
  selected: Memorial | null;
  onSelect: (person: Memorial) => void;
  onZoomChange: (zoomed: boolean) => void;
  resetSignal: number;
}) {
  const compact = useCompactViewport();
  return <Canvas className="galaxy-canvas" dpr={compact ? 1 : [1, 1.5]}
    camera={{ position: [0, -10, 28], fov: 46, near: 0.1, far: 125 }}
    gl={{ antialias: !compact, alpha: false, stencil: false, powerPreference: compact ? 'low-power' : 'high-performance' }}
    onCreated={({ gl, raycaster }) => {
      gl.setClearColor('#03050a');
      raycaster.params.Points = { threshold: 0.16 };
    }}>
    <Suspense fallback={null}><Scene people={people} selected={selected} onSelect={onSelect} onZoomChange={onZoomChange} resetSignal={resetSignal} /></Suspense>
  </Canvas>;
}
