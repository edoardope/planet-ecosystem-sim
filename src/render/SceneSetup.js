import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PLANET_RADIUS } from '../constants.js';

export function initScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x020408);

  // Stars
  const starGeo = new THREE.BufferGeometry();
  const starVerts = [];
  for (let i = 0; i < 6000; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi   = Math.acos(2 * Math.random() - 1);
    const r     = 7500 + Math.random() * 1500;
    starVerts.push(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.sin(phi) * Math.sin(theta),
      r * Math.cos(phi)
    );
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starVerts, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 1.4 })));

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.5, 20000);
  camera.position.set(0, 0, 1625);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.minDistance = 700;
  controls.maxDistance = 3750;

  // Lighting — low ambient so night side is genuinely dark
  const ambient = new THREE.AmbientLight(0x1a2438, 0.35);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(0xfff2c4, 1.6);
  sun.position.set(3000, 0, 0);
  scene.add(sun);

  const moon = new THREE.DirectionalLight(0x4060a0, 0.15);
  moon.position.set(-3000, 400, 0);
  scene.add(moon);

  // Rotational axis: visible cylinder from south to north pole + colored pole markers
  const axisLen = PLANET_RADIUS * 2.6;
  const axisGeo = new THREE.CylinderGeometry(PLANET_RADIUS * 0.008, PLANET_RADIUS * 0.008, axisLen, 12);
  const axisMat = new THREE.MeshBasicMaterial({ color: 0xe0e0e0, transparent: true, opacity: 0.55 });
  const axis = new THREE.Mesh(axisGeo, axisMat);
  scene.add(axis);

  const poleR = PLANET_RADIUS * 0.025;
  const poleGeo = new THREE.SphereGeometry(poleR, 16, 12);
  const northPole = new THREE.Mesh(poleGeo, new THREE.MeshBasicMaterial({ color: 0xff5550 }));
  northPole.position.set(0,  axisLen / 2, 0);
  scene.add(northPole);
  const southPole = new THREE.Mesh(poleGeo, new THREE.MeshBasicMaterial({ color: 0x4ea8ff }));
  southPole.position.set(0, -axisLen / 2, 0);
  scene.add(southPole);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  return { renderer, scene, camera, controls, sun, moon };
}
