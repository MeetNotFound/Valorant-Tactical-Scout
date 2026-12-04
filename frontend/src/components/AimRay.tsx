import React, { useEffect, useRef } from "react";
import * as THREE from "three";

interface AimRayProps {
  origin: { x: number; y: number; z: number };
  direction: { x: number; y: number; z: number };
  color?: string;
  length?: number;
}

const AimRay: React.FC<AimRayProps> = ({
  origin,
  direction,
  color = "#00ff00",
  length = 100,
}) => {
  const rayRef = useRef<THREE.Line | null>(null);

  useEffect(() => {
    const start = new THREE.Vector3(origin.x, origin.y, origin.z);
    const dir = new THREE.Vector3(direction.x, direction.y, direction.z).normalize();
    const end = start.clone().add(dir.multiplyScalar(length));

    const points = [start, end];
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: 0.6 });

    const line = new THREE.Line(geometry, material);
    line.name = "aim_ray";

    // We need access to the scene - this component is designed to be used inside Map3D context
    // For now, return null and handle rays inside Map3D directly
    return null;
  }, []);

  return null;
};

export default AimRay;