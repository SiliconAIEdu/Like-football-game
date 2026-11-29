import * as THREE from 'three';

const COLORS = ['purple', 'green', 'orange', 'red'];

function fillStands() {
  const groups = Array.from({length: 8}, () => []);
  function add(x, y, z, facing, close) {
    if (!close && Math.random() < 0.13) return;
    const color = Math.floor(Math.random() * COLORS.length);
    const offset = (Math.random() - 0.5) * 0.14;
    groups[color + (close ? 4 : 0)].push({
      x: x + Math.cos(facing) * offset, y, z: z - Math.sin(facing) * offset,
      yaw: facing + (Math.random() - 0.5) * 0.23,
      scale: 0.9 + Math.random() * 0.11,
      delay: Math.random() * 0.8, energy: Math.random()
    });
  }
  for (let row = 0; row < 7; row++) {
    const floor = 0.625 + row * 0.73;
    for (let col = 0; col < 43; col++) {
      if (col % 15 === 0) continue;
      const x = (col - 21) * 0.93;
      add(x, floor, -20 - row * 1.45, 0, row < 3 && Math.abs(x) < 4);
      if (row < 4) add(x, floor, 22 + row * 1.45, Math.PI, false);
    }
    if (row >= 4) continue;
    for (const side of [-1, 1]) {
      for (let col = 0; col < 26; col++) {
        if (col % 12 !== 0) add(side * (16 + row * 1.4), floor, -16 + col * 1.25, -side * Math.PI / 2, false);
      }
    }
  }
  return groups;
}

export class HumanCrowd {
  constructor(scene) {
    this.scene = scene;
    this.batches = [];
    this.transform = new THREE.Object3D();
    this.ready = false;
    this.reactionAt = -Infinity;
  }

  async load(getModel) {
    const groups = fillStands();
    const sources = await Promise.all(groups.map((_, i) =>
      getModel(`assets/crowd/${COLORS[i % 4]}-${i < 4 ? 'stand' : 'close'}.glb`)));
    sources.forEach(({scene}, i) => {
      if (!groups[i].length) return;
      scene.updateMatrixWorld(true);
      scene.traverse(part => {
        if (!part.isMesh) return;
        const geometry = part.geometry.clone().applyMatrix4(part.matrixWorld);
        const mesh = new THREE.InstancedMesh(geometry, part.material, groups[i].length);
        mesh.name = 'spectators-' + COLORS[i % 4];
        mesh.receiveShadow = true;
        this.batches.push({mesh, fans: groups[i]});
        this.scene.add(mesh);
      });
    });
    this.ready = true;
    this.draw(Infinity);
    for (const {mesh} of this.batches) mesh.computeBoundingSphere();
  }

  draw(elapsed) {
    for (const {mesh, fans} of this.batches) {
      fans.forEach((fan, i) => {
        const t = elapsed - fan.delay;
        const active = t > 0 && t < 2.4;
        const envelope = active ? Math.sin(Math.PI * t / 2.4) : 0;
        const jump = active && this.win ? Math.abs(Math.sin(t * 8)) * envelope * fan.energy * 0.12 : 0;
        this.transform.position.set(fan.x, fan.y + jump, fan.z);
        this.transform.rotation.set(0, fan.yaw, envelope * (fan.energy - 0.5) * 0.10, 'YXZ');
        this.transform.scale.setScalar(fan.scale);
        this.transform.updateMatrix();
        mesh.setMatrixAt(i, this.transform.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  react(win, time) {
    this.win = win;
    this.reactionAt = time;
  }

  update(dt, time) {
    if (!this.ready || this.reactionAt === -Infinity) return;
    const elapsed = time - this.reactionAt;
    this.draw(elapsed);
    if (elapsed > 3.2) this.reactionAt = -Infinity;
  }

  shot() {
    return {camera: new THREE.Vector3(0.9, 2.72, -18.35), look: new THREE.Vector3(-0.15, 2.57, -21.45)};
  }
}
