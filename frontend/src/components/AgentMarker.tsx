import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { AnimationMixer } from "three";
import { gridToThree } from "@/lib/coordinate";
import { agentIdlePath, agentWalkPath, agentAimPath } from "@/lib/models";

interface AgentMarkerProps {
  agentId: string;
  position: { x: number; y: number; z?: number };
  animation: "idle" | "walk" | "aim" | "cast" | "shoot";
  aimVector?: { x: number; y: number };
  mapId: string;
  onLoad?: (model: THREE.Group) => void;
}

const AgentMarker: React.FC<AgentMarkerProps> = ({
  agentId,
  position,
  animation,
  aimVector,
  mapId,
  onLoad,
}) => {
  const modelRef = useRef<THREE.Group | null>(null);
  const mixerRef = useRef<AnimationMixer | null>(null);
  const clipRef = useRef<{ idle?: any; walk?: any; aim?: any; cast?: any; shoot?: any }>({});

  useEffect(() => {
    const loader = new GLTFLoader();
    const idlePath = agentIdlePath(agentId);
    const walkPath = agentWalkPath(agentId);
    const aimPath = agentAimPath(agentId);
    if (!idlePath) return;

    loader.load(idlePath, (gltf) => {
      const model = gltf.scene;
      model.name = `agent_${agentId}`;
      modelRef.current = model;

      const pos = gridToThree(position.x, position.y, mapId, position.z || 0);
      model.position.set(pos.x, pos.y, pos.z);
      model.scale.set(0.5, 0.5, 0.5);

      // Aim rotation
      if (aimVector) {
        const target = new THREE.Vector3(
          pos.x + aimVector.x * 50,
          pos.y,
          pos.z + aimVector.y * 50
        );
        model.lookAt(target);
      }

      model.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });

      // Load animations
      const mixer = new AnimationMixer(model);
      mixerRef.current = mixer;

      const loadAnim = (name: string, path: string, key: string) => {
        loader.load(path, (gltfAnim) => {
          const clip = THREE.AnimationClip.parse(gltfAnim.animations[0]);
          clipRef.current[key] = clip;
        });
      };

      loadAnim("walk", walkPath, "walk");
      loadAnim("aim", aimPath, "aim");

      // Set initial animation
      playAnimation(mixer, clipRef.current.idle, animation);

      if (onLoad) onLoad(model);
    });
  }, [agentId, mapId, onLoad]);

  // Animation state changes
  useEffect(() => {
    if (!mixerRef.current || !clipRef.current.idle) return;
    playAnimation(mixerRef.current, clipRef.current[animation] || clipRef.current.idle, animation);
  }, [animation]);

  return <primitive object={modelRef.current} />;
};

function playAnimation(mixer: AnimationMixer, clip: any, name: string) {
  mixer.stopAllAction();
  if (clip) {
    const action = mixer.clipAction(clip);
    action.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(0.2).play();
  }
}

declare global {
  namespace JSX {
    interface IntrinsicElements {
      primitive: any;
    }
  }
}

export default AgentMarker;