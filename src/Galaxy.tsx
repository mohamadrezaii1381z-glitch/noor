import { Suspense, useEffect, useMemo, useRef, type RefObject } from 'react';
import { Canvas, ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { Memorial } from './types';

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
    gl_PointSize = min(15.0, aSize * uPixelRatio * (250.0 / max(1.0, -viewPosition.z)));
  }
`;
const starFragment = `
  varying vec3 vColor;
  varying float vSelected;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float core = exp(-d * 19.0);
    float halo = exp(-d * 8.0) * 0.24;
    vec3 color = vColor + vec3(0.32, 0.22, 0.10) * vSelected;
    float alpha = (core + halo) * (0.82 + vSelected * 0.18);
    gl_FragColor = vec4(color * (1.0 + vSelected * 0.75), alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
const nebulaVertex = `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const nebulaFragment = `
  varying vec2 vUv;
  float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y); }
  void main(){
    vec2 p=(vUv-0.5)*2.0; p.x*=1.16;
    float r=length(p); float a=atan(p.y,p.x);
    float arms=pow(max(0.0,0.5+0.5*cos(a*3.0-r*5.3)),5.0);
    float cloud=noise(p*5.4)*0.55+noise(p*11.0)*0.28;
    float fade=exp(-r*1.38)*(1.0-smoothstep(0.22,1.28,r));
    float glow=exp(-r*8.0)*0.15;
    float dust=clamp((arms*0.55+cloud*0.22-0.15),0.0,0.4)*fade+glow;
    vec3 blue=vec3(0.10,0.25,0.52); vec3 gold=vec3(0.62,0.39,0.16);
    vec3 color=mix(blue,gold,smoothstep(0.0,0.8,arms+cloud*0.4));
    color=mix(color,vec3(1.0,0.72,0.40),glow*3.0);
    gl_FragColor=vec4(color,dust);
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

/** Stable source-ID-seeded spiral placement: no random state or time-based drift. */
function starPoint(person: Memorial): [number, number, number] {
  const id = sourceIdentity(person);
  const arm = Math.floor(hash01(`${id}:arm`) * 3);
  const radius = 0.72 + Math.sqrt(hash01(`${id}:radius`)) * 7.5;
  const angle = arm * Math.PI * 2 / 3 + radius * 0.57 + (hash01(`${id}:angle`) - 0.5) * 0.38;
  const x = Math.cos(angle) * radius;
  const y = Math.sin(angle) * radius * 0.72;
  const z = (hash01(`${id}:depth`) - 0.5) * (0.18 + radius * 0.12);
  return [x, y, z];
}

function GalaxyCloud() {
  return <mesh position={[0, 0, -0.48]}>
    <planeGeometry args={[19, 15, 1, 1]} />
    <shaderMaterial vertexShader={nebulaVertex} fragmentShader={nebulaFragment} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
  </mesh>;
}

function Core() {
  return <group>
    <mesh>
      <sphereGeometry args={[0.29, 24, 24]} />
      <meshBasicMaterial color="#ffe7b3" toneMapped={false} />
    </mesh>
    <mesh>
      <sphereGeometry args={[0.75, 24, 24]} />
      <meshBasicMaterial color="#f7bf71" transparent opacity={0.085} blending={THREE.AdditiveBlending} depthWrite={false} />
    </mesh>
    <pointLight color="#efb66d" intensity={14} distance={10} decay={2} />
  </group>;
}

function StarField({ people, selected, onSelect, controls }: {
  people: Memorial[];
  selected: Memorial | null;
  onSelect: (person: Memorial) => void;
  controls: RefObject<any>;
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
      positions.set(starPoint(person), index * 3);
      const warm = hash01(`${sourceIdentity(person)}:tone`) > 0.56;
      const color = new THREE.Color(warm ? '#f0ce87' : '#91bdf5');
      colors.set([color.r, color.g, color.b], index * 3);
      sizes[index] = 1.7 + hash01(`${sourceIdentity(person)}:size`) * 2.2;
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
  }), []);
  const selectedIndex = selectedIdentity === null
    ? -1
    : people.findIndex((person) => sourceIdentity(person) === selectedIdentity);

  useFrame((state, delta) => {
    material.uniforms.uSelected.value = selectedIndex;
    material.uniforms.uPixelRatio.value = Math.min(state.gl.getPixelRatio(), 1.5);
    if (!travel.current) return;

    const target = new THREE.Vector3(0, 0, 0);
    const destination = new THREE.Vector3(0, 0, 17);
    if (selected && selectedIndex >= 0) {
      const position = starPoint(selected);
      target.set(...position);
      destination.set(position[0] + 0.08, position[1] + 0.08, position[2] + 3.0);
    }
    const easing = 1 - Math.exp(-delta * (selected ? 1.35 : 0.85));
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
  return <>
    <color attach="background" args={['#03050a']} />
    <fog attach="fog" args={['#03050a', 20, 42]} />
    <GalaxyCloud />
    <Core />
    {people.length > 0 && <StarField people={people} selected={selected} onSelect={onSelect} controls={controls} />}
    <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.075}
      rotateSpeed={0.36} zoomSpeed={0.72} minDistance={2.4} maxDistance={25}
      enablePan={false} />
  </>;
}

export default function Galaxy({ people, selected, onSelect }: {
  people: Memorial[];
  selected: Memorial | null;
  onSelect: (person: Memorial) => void;
}) {
  return <Canvas className="galaxy-canvas" dpr={[1, 1.5]}
    camera={{ position: [0, 0, 17], fov: 46, near: 0.1, far: 60 }}
    gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
    onCreated={({ gl, raycaster }) => {
      gl.setClearColor('#03050a');
      raycaster.params.Points = { threshold: 0.16 };
    }}>
    <Suspense fallback={null}><Scene people={people} selected={selected} onSelect={onSelect} /></Suspense>
  </Canvas>;
}
