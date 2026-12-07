import * as THREE from "three";
import { WORLD_SIZE } from "./sceneFit";

export function createScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050505);
  // Distances are in the thousands of units once the map GLB is fitted into
  // +-WORLD_SIZE, so the exponential fog has to be extremely thin.
  scene.fog = new THREE.FogExp2(0x050505, 0.00006);
  return scene;
}

export function createCamera() {
  const camera = new THREE.PerspectiveCamera(
    50,
    window.innerWidth / window.innerHeight,
    1,
    40000
  );
  // Far enough back to frame a map that spans +-WORLD_SIZE on both axes.
  camera.position.set(0, 3400, 4200);
  camera.lookAt(0, 0, 0);
  return camera;
}

export function createRenderer(container: HTMLElement) {
  // WebGLRenderer needs a real <canvas>; the container is a <div>.
  const canvas = document.createElement("canvas");
  container.appendChild(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  return renderer;
}

export function createLights() {
  // The GLB ships with every material self-illuminated (see the emissiveMap
  // repair in sceneFit), so once that is stripped the level falls back to
  // plain direct lighting. These intensities are tuned to keep the dark
  // asphalt/stone surfaces readable against the black background.
  const ambient = new THREE.AmbientLight(0xffffff, 0.75);
  const dirLight = new THREE.DirectionalLight(0xffffff, 1.35);
  dirLight.position.set(500, 1000, 500);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 2048;
  dirLight.shadow.mapSize.height = 2048;
  return { ambient, dirLight };
}

export function createGridHelper(size = WORLD_SIZE * 2, divisions = 40) {
  return new THREE.GridHelper(size, divisions, 0x333333, 0x111111);
}