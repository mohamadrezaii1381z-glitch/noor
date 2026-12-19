import { Suspense, useEffect, useMemo, useRef, type RefObject } from 'react';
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
    float radialFade = smoothstep(0.7, 1.8, radius) * (1.0 - smoothstep(13.5, 14.8, radius));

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

const coreVertex = `
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec3 vView;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vPosition = position;
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    vView = normalize(-viewPosition.xyz);
    gl_Position = projectionMatrix * viewPosition;
  }
`;
const coreFragment = `
  uniform float uTime;
  varying vec3 vNormal;
  varying vec3 vPosition;
  varying vec3 vView;
  void main() {
    vec3 n = normalize(vNormal);
    float bands = 0.5 + 0.5 * sin(atan(vPosition.y, vPosition.x) * 8.0 + vPosition.z * 14.0 + uTime * 0.22);
    float plasma = 0.5 + 0.5 * sin(vPosition.y * 19.0 - vPosition.x * 13.0 + uTime * 0.16);
    float rim = pow(1.0 - max(dot(n, normalize(vView)), 0.0), 2.0);
    vec3 gold = vec3(1.0, 0.55, 0.2);
    vec3 white = vec3(1.0, 0.91, 0.7);
    vec3 blue = vec3(0.28, 0.63, 1.0);
    vec3 color = mix(gold, white, smoothstep(0.22, 0.85, bands));
    color = mix(color, blue, smoothstep(0.7, 1.0, plasma) * 0.42);
    color += vec3(0.36, 0.25, 0.12) * rim;
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function hash01(text: string) {
  let hash = 2166136261;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967296;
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

function createArmRibbon(arm: number, branch: number, layer: number, strengthScale: number) {
  const rows = 176;
  const columns = 20;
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
    const radius = 0.8 + t * 13.7;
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

function NebulaArms() {
  const geometries = useMemo(() => {
    const result: THREE.BufferGeometry[] = [];
    for (let arm = 0; arm < 3; arm++) {
      result.push(createArmRibbon(arm, 0, -0.28, 1));
      result.push(createArmRibbon(arm, 0, 0, 1));
      result.push(createArmRibbon(arm, 0, 0.28, 0.8));
      result.push(createArmRibbon(arm, arm % 2 === 0 ? 0.18 : -0.18, 0.12, 0.72));
    }
    return result;
  }, []);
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
  const core = useRef<THREE.Group>(null!);
  const ringA = useRef<THREE.Mesh>(null!);
  const ringB = useRef<THREE.Mesh>(null!);
  const ringC = useRef<THREE.Mesh>(null!);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: coreVertex,
    fragmentShader: coreFragment,
    uniforms: { uTime: { value: 0 } },
    toneMapped: false,
  }), []);

  useFrame((state, delta) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
    core.current.rotation.y += delta * 0.032;
    ringA.current.rotation.z += delta * 0.012;
    ringB.current.rotation.z -= delta * 0.008;
    ringC.current.rotation.x += delta * 0.006;
  });

  return <group ref={core}>
    <mesh material={material} raycast={ignoreRaycast}>
      <sphereGeometry args={[0.43, 48, 48]} />
    </mesh>
    <mesh raycast={ignoreRaycast}>
      <sphereGeometry args={[0.78, 32, 32]} />
      <meshBasicMaterial color="#ffcc76" transparent opacity={0.1} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
    <mesh raycast={ignoreRaycast}>
      <sphereGeometry args={[1.25, 32, 32]} />
      <meshBasicMaterial color="#78aaff" transparent opacity={0.035} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
    <mesh ref={ringA} raycast={ignoreRaycast}>
      <torusGeometry args={[0.82, 0.012, 8, 144]} />
      <meshBasicMaterial color="#ffd18a" transparent opacity={0.45} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
    <mesh ref={ringB} rotation={[0.72, 0.25, 0.18]} raycast={ignoreRaycast}>
      <torusGeometry args={[1.08, 0.008, 8, 144]} />
      <meshBasicMaterial color="#66baff" transparent opacity={0.28} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
    <mesh ref={ringC} rotation={[1.24, 0.42, 0]} raycast={ignoreRaycast}>
      <torusGeometry args={[0.94, 0.005, 8, 144]} />
      <meshBasicMaterial color="#b18bff" transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
    <pointLight color="#ffc875" intensity={8} distance={13} decay={2} />
    <pointLight color="#4c8bff" intensity={3} distance={8} decay={2} />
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
    const destination = new THREE.Vector3(0, 0, 28);
    if (selected && selectedIndex >= 0) {
      const position = new THREE.Vector3(...starPoint(selected));
      position.applyAxisAngle(new THREE.Vector3(0, 0, 1), galaxyRotation.current?.rotation.z ?? 0);
      target.copy(position);
      destination.set(position.x + 0.08, position.y + 0.08, position.z + 3.4);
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

function Scene({ people, selected, onSelect }: {
  people: Memorial[];
  selected: Memorial | null;
  onSelect: (person: Memorial) => void;
}) {
  const controls = useRef<any>(null);
  const galaxyRotation = useRef<THREE.Group>(null!);

  useFrame((state) => {
    if (galaxyRotation.current) galaxyRotation.current.rotation.z = state.clock.elapsedTime * 0.0024;
  });

  return <>
    <color attach="background" args={['#03050a']} />
    <fog attach="fog" args={['#03050a', 48, 108]} />
    <DecorativeStars mode="background" count={1500} />
    <group ref={galaxyRotation}>
      <NebulaArms />
      <DecorativeStars mode="clusters" count={2600} />
      {people.length > 0 && <StarField people={people} selected={selected} onSelect={onSelect} controls={controls} galaxyRotation={galaxyRotation} />}
    </group>
    <Core />
    <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.065}
      rotateSpeed={0.32} zoomSpeed={0.68} minDistance={3.2} maxDistance={52}
      enablePan={false} />
  </>;
}

export default function Galaxy({ people, selected, onSelect }: {
  people: Memorial[];
  selected: Memorial | null;
  onSelect: (person: Memorial) => void;
}) {
  return <Canvas className="galaxy-canvas" dpr={[1, 1.5]}
    camera={{ position: [0, 0, 28], fov: 46, near: 0.1, far: 125 }}
    gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
    onCreated={({ gl, raycaster }) => {
      gl.setClearColor('#03050a');
      raycaster.params.Points = { threshold: 0.16 };
    }}>
    <Suspense fallback={null}><Scene people={people} selected={selected} onSelect={onSelect} /></Suspense>
  </Canvas>;
}
