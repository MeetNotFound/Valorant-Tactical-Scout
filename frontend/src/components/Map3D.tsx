import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createScene, createCamera, createRenderer, createLights, createGridHelper } from "@/lib/three-setup";
import { gridToThree } from "@/lib/coordinate";

interface Map3DProps {
  mapId: string;
  agents: any[]; // { agentId, position, animation, aimVector }
  heatmapPoints: any[];
  selectedAgentId?: string;
}

const Map3D: React.FC<Map3DProps> = ({
  mapId,
  agents,
  heatmapPoints,
  selectedAgentId,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [sceneRef, setSceneRef] = useState<THREE.Scene | null>(null);
  const [cameraRef, setCameraRef] = useState<THREE.Camera | null>(null);
  const [rendererRef, setRendererRef] = useState<THREE.WebGLRenderer | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const scene = createScene();
    const camera = createCamera();
    const renderer = createRenderer(containerRef.current as HTMLCanvasElement);
    const { ambient, dirLight } = createLights();

    scene.add(ambient, dirLight);
    scene.add(createGridHelper());

    // Load map GLB
    const loader = new GLTFLoader();
    loader.load(`/models/maps/${mapId}.glb`, (gltf) => {
      const mapMesh = gltf.scene;
      mapMesh.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      scene.add(mapMesh);
    });

    setSceneRef(scene);
    setCameraRef(camera);
    setRendererRef(renderer);

    // Animation loop
    let frameId: number;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      if (renderer && scene && camera) {
        renderer.render(scene, camera);
      }
    };
    animate();

    // Resize handler
    const onResize = () => {
      if (!renderer || !camera || !containerRef.current) return;
      const { width, height } = containerRef.current.getBoundingClientRect();
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      cancelAnimationFrame(frameId);
      renderer.dispose();
    };
  }, []);

  // Load agent models when agents change
  useEffect(() => {
    if (!sceneRef) return;
    const loader = new GLTFLoader();
    const existingAgents = sceneRef.children.filter(
      (c) => c.name?.startsWith("agent_")
    );
    existingAgents.forEach((c) => sceneRef!.remove(c));

    agents.forEach((agent) => {
      const path = `/models/agents/${agent.agentId}/${agent.agentId}_Idle.glb`;
      loader.load(path, (gltf) => {
        const model = gltf.scene;
        model.name = `agent_${agent.agentId}`;

        const pos = gridToThree(
          agent.position.x,
          agent.position.y,
          mapId,
          agent.position.z || 0
        );
        model.position.set(pos.x, pos.y, pos.z);

        // Rotate to face aim direction if available
        if (agent.aimVector) {
          const target = new THREE.Vector3(
            pos.x + agent.aimVector.x * 50,
            pos.y,
            pos.z + agent.aimVector.y * 50
          );
          model.lookAt(target);
        }

        model.scale.set(0.5, 0.5, 0.5); // adjust per model
        model.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        sceneRef!.add(model);
      });
    });
  }, [agents, mapId, sceneRef]);

  // Heatmap layer
  useEffect(() => {
    if (!sceneRef) return;
    const existingHeat = sceneRef.children.filter(
      (c) => c.name === "heatmap_layer"
    );
    existingHeat.forEach((c) => sceneRef!.remove(c));

    if (heatmapPoints.length === 0) return;

    const geometry = new THREE.BufferGeometry();
    const positions: number[] = [];
    const colors: number[] = [];
    const sizes: number[] = [];

    heatmapPoints.forEach((p) => {
      const pos = gridToThree(p.x, p.y, mapId, p.z);
      positions.push(pos.x, pos.y, pos.z);

      // Color: blue -> yellow -> red based on intensity
      const intensity = Math.min(1, p.intensity || 0.5);
      const r = intensity;
      const g = 1 - intensity;
      const b = 0.2;
      colors.push(r, g, b);

      sizes.push(4 + intensity * 6);
    });

    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: 6,
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      sizeAttenuation: true,
    });

    const heatmap = new THREE.Points(geometry, material);
    heatmap.name = "heatmap_layer";
    sceneRef.add(heatmap);
  }, [heatmapPoints, mapId, sceneRef]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 w-full h-full bg-gray-900"
    />
  );
};

export default Map3D;