import {
  BoxGeometry, type BufferGeometry, CanvasTexture, CapsuleGeometry, ConeGeometry, CylinderGeometry, Group, IcosahedronGeometry, type Material, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, type Object3D, PlaneGeometry, SphereGeometry, SRGBColorSpace,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import { HALL_Z, LOUNGE_Z, type OfficeLayout } from "./office-layout";

/** Shares shapes and materials between everything in one office, and frees them together. */
export class OfficeKit {
  private readonly geometries = new Map<string, BufferGeometry>();
  private readonly materials = new Map<string, Material>();
  private readonly extra: Array<{ dispose(): void }> = [];

  private shape(key: string, make: () => BufferGeometry): BufferGeometry {
    let geometry = this.geometries.get(key);
    if (!geometry) this.geometries.set(key, (geometry = make()));
    return geometry;
  }

  paint(color: number | string, glow = 0): Material {
    const key = `${color}/${glow}`;
    let material = this.materials.get(key);
    if (!material) {
      material = new MeshStandardMaterial({ color, roughness: 0.72, ...(glow ? { emissive: color, emissiveIntensity: glow } : {}) });
      this.materials.set(key, material);
    }
    return material;
  }

  own<T extends { dispose(): void }>(thing: T): T {
    this.extra.push(thing);
    return thing;
  }

  add(parent: Object3D, geometry: BufferGeometry, material: Material, x: number, y: number, z: number): Mesh {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  /** `y` is the bottom of the box. */
  box(parent: Object3D, [w, h, d]: readonly [number, number, number], color: number | string, x: number, y: number, z: number, round = 0.04): Mesh {
    const radius = Math.min(round, w / 2, h / 2, d / 2);
    const geometry = this.shape(`box ${w} ${h} ${d} ${radius}`, () => (radius ? new RoundedBoxGeometry(w, h, d, 2, radius) : new BoxGeometry(w, h, d)));
    return this.add(parent, geometry, this.paint(color), x, y + h / 2, z);
  }

  tube(parent: Object3D, [head, foot, h]: readonly [number, number, number], color: number | string, x: number, y: number, z: number): Mesh {
    return this.add(parent, this.shape(`tube ${head} ${foot} ${h}`, () => new CylinderGeometry(head, foot, h, 24)), this.paint(color), x, y + h / 2, z);
  }

  ball(parent: Object3D, radius: number, color: number | string, x: number, y: number, z: number): Mesh {
    return this.add(parent, this.shape(`ball ${radius}`, () => new SphereGeometry(radius, 14, 10)), this.paint(color), x, y, z);
  }

  pill(parent: Object3D, radius: number, length: number, material: Material, x: number, y: number, z: number): Mesh {
    return this.add(parent, this.shape(`pill ${radius} ${length}`, () => new CapsuleGeometry(radius, length, 4, 10)), material, x, y, z);
  }

  picture(w: number, h: number, pixels: number, draw: (pen: CanvasRenderingContext2D, w: number, h: number) => void): Mesh {
    const canvas = document.createElement("canvas");
    canvas.width = pixels;
    canvas.height = Math.round((pixels * h) / w);
    const pen = canvas.getContext("2d");
    if (pen) draw(pen, canvas.width, canvas.height);
    const map = this.own(new CanvasTexture(canvas));
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    return new Mesh(this.own(new PlaneGeometry(w, h)), this.own(new MeshBasicMaterial({ map, transparent: true })));
  }

  dispose(): void {
    for (const thing of [...this.geometries.values(), ...this.materials.values(), ...this.extra]) thing.dispose();
  }
}

const WOOD = 0xd9a56c, DARK_WOOD = 0x8a5631, STEEL = 0x55616f, SLATE = 0x2a3442, CAP = 0xeef3f5, SOFA = 0xe6d3b3;

function codeScreen(pen: CanvasRenderingContext2D, w: number, h: number, seed: number): void {
  pen.fillStyle = "#0c1a22";
  pen.fillRect(0, 0, w, h);
  for (let line = 0; line < 13; line++) {
    const long = Math.sin(line * 7.3 + seed) * 0.5 + 0.5, deep = Math.sin(line * 3.1 + seed * 2) * 0.5 + 0.5;
    const x = 12 + Math.floor(deep * 3) * 14;
    pen.fillStyle = line % 4 === 1 ? "#7fd8ff" : "#5fe39a";
    pen.fillRect(x, 8 + line * 12, 30 + long * 60, 5);
    pen.fillStyle = "#d8b56a";
    if (line % 3) pen.fillRect(x + 100, 8 + line * 12, 20 + deep * 50, 5);
  }
}

/** A desk whose sitter is at local +z, looking to -z. Returns the material its screens light up through. */
function desk(kit: OfficeKit, room: Object3D, x: number, z: number, seed: number): MeshBasicMaterial {
  const set = new Group();
  set.position.set(x, 0, z);
  set.rotation.y = Math.PI / 2;
  room.add(set);
  kit.box(set, [2.1, 0.09, 0.95], WOOD, 0, 0.74, 0);
  for (const side of [-0.95, 0.95]) kit.box(set, [0.09, 0.74, 0.8], 0x4b3b36, side, 0, 0);
  const picture = kit.picture(0.95, 0.58, 256, (pen, w, h) => codeScreen(pen, w, h, seed));
  // SAFETY: OfficeKit.picture always gives its mesh one MeshBasicMaterial.
  const light = picture.material as MeshBasicMaterial;
  for (const [side, angle] of [[-0.5, 0.16], [0.52, -0.16]] as const) {
    const screen = new Group();
    screen.position.set(side, 1.27, -0.22);
    screen.rotation.y = angle;
    set.add(screen);
    kit.box(screen, [1.02, 0.66, 0.06], 0x1d2733, 0, -0.33, 0);
    kit.box(screen, [0.08, 0.3, 0.06], 0x1d2733, 0, -0.5, -0.05);
    const glass = new Mesh(picture.geometry, light);
    glass.position.z = 0.036;
    screen.add(glass);
  }
  kit.box(set, [0.72, 0.035, 0.24], 0x2c3947, 0, 0.83, 0.24);
  kit.tube(set, [0.07, 0.06, 0.15], 0x4aa3a0, -0.8, 0.83, 0.2);
  kit.box(set, [0.62, 0.1, 0.6], SLATE, 0, 0.38, 1.05, 0.05);
  kit.box(set, [0.58, 0.62, 0.09], SLATE, 0, 0.56, 1.39, 0.05);
  kit.tube(set, [0.04, 0.04, 0.3], STEEL, 0, 0.1, 1.05);
  for (let foot = 0; foot < 3; foot++) kit.box(set, [0.64, 0.05, 0.08], SLATE, 0, 0.05, 1.05).rotation.y = (foot * Math.PI) / 3;
  return light;
}

function plant(kit: OfficeKit, room: Object3D, leaf: BufferGeometry, x: number, z: number, size = 1): void {
  const pot = new Group();
  pot.position.set(x, 0, z);
  pot.scale.setScalar(size);
  room.add(pot);
  kit.tube(pot, [0.32, 0.23, 0.5], 0xf0ece4, 0, 0, 0);
  for (let index = 0; index < 9; index++) {
    kit.add(pot, leaf, kit.paint(index % 2 ? 0x3f9c5c : 0x57b56f), 0, 0.5, 0).rotation.set(0.2 + (index % 3) * 0.18, index * 2.4, 0, "YXZ");
  }
}

export interface OfficeSigns { desks: string; team: string; you: string; lounge: string }

export interface FurnishedOffice {
  room: Group;
  /** One per desk, in the layout's order. */
  screens: MeshBasicMaterial[];
  /** Lit while bots are at the team table. */
  hologram: Object3D;
  /** On your desk while something waits for you. */
  request: Object3D;
}

export function furnishOffice(kit: OfficeKit, layout: OfficeLayout, signs: OfficeSigns, fontFamily: string): FurnishedOffice {
  const { width, depth, split } = layout;
  const room = new Group();
  const block = (w: number, h: number, d: number, color: number, x: number, y: number, z: number) => kit.box(room, [w, h, d], color, x, y, z, 0);
  const floor = (x1: number, x2: number, z1: number, z2: number, color: number) => { block(x2 - x1, 0.12, z2 - z1, color, (x1 + x2) / 2, -0.12, (z1 + z2) / 2).castShadow = false; };
  const wall = (w: number, h: number, d: number, color: number, x: number, z: number) => {
    block(w, h, d, color, x, 0, z);
    block(w + 0.04, 0.1, d + 0.04, CAP, x, h, z);
  };
  const youX = split + 6.5;

  block(width + 0.6, 0.5, depth + 0.6, 0x2b3a52, width / 2, -0.62, depth / 2);
  floor(0, split, 0, depth, 0x55697b);
  floor(split, youX, 0, LOUNGE_Z, 0x4e6a8d);
  floor(youX, width, 0, LOUNGE_Z, 0xc48b55);
  floor(split, width, LOUNGE_Z, depth, 0x8a6a78);
  wall(0.3, 3.3, depth + 0.3, 0x5fae8c, -0.15, depth / 2 - 0.15);
  wall(split, 3.3, 0.3, 0x9fb4c2, split / 2, -0.15);
  wall(6.5, 3.3, 0.3, 0x3f7fb5, split + 3.25, -0.15);
  wall(width - youX, 3.3, 0.3, 0xe2bd86, (youX + width) / 2, -0.15);
  wall(0.25, 1.25, 4.4, 0x3f7fb5, split, 2.2);
  wall(0.25, 1.25, 4.2, 0xd6a969, youX, 2.1);
  wall(0.25, 1.05, depth - 9.4, 0x93a9b8, split, (depth + 9.4) / 2);
  wall(4.5, 0.95, 0.25, 0xc9a071, split + 10.75, LOUNGE_Z - 0.1);

  const sign = (text: string, color: string) => kit.picture(4.6, 0.575, 1024, (pen, w, h) => {
    pen.font = `600 80px ${fontFamily}`;
    pen.fillStyle = color;
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillText(text, w / 2, h / 2, w - 24);
  });
  const hang = (text: string, x: number) => { const name = sign(text, "#ffffff"); name.position.set(x, 2.9, 0.02); room.add(name); };
  hang(signs.desks, split / 2);
  hang(signs.team, split + 3.25);
  hang(signs.you, (youX + width) / 2);
  const loungeName = sign(signs.lounge, "#f4e4ea");
  loungeName.rotation.x = -Math.PI / 2;
  loungeName.position.set(split + 9.6, 0.015, LOUNGE_Z + 2.35);
  room.add(loungeName);

  const screens = layout.desks.map(({ at: [x, z] }, index) => desk(kit, room, x - 1.05, z, index * 2.7));

  kit.box(room, [0.1, 1.7, 2.6], 0x2d3a4a, 0.06, 0.75, HALL_Z);
  const board = kit.picture(2.4, 1.5, 480, (pen, w, h) => {
    const paper = ["#f7d154", "#ff8fa3", "#7cc8f2", "#8fe0a8"];
    pen.fillStyle = "#40536a";
    pen.fillRect(0, 0, w, h);
    [5, 3, 4].forEach((cards, column) => {
      pen.fillStyle = "#6d8199";
      if (column) pen.fillRect(column * 160 - 2, 14, 3, h - 28);
      for (let card = 0; card < cards; card++) {
        pen.fillStyle = paper[(card * 3 + column) % 4]!;
        pen.fillRect(18 + column * 160 + (card % 2) * 66, 26 + Math.floor(card / 2) * 82, 56, 56);
      }
    });
  });
  board.rotation.y = Math.PI / 2;
  board.position.set(0.12, 1.6, HALL_Z);
  room.add(board);

  const tableX = split + 3.25, tableZ = 3.1;
  kit.box(room, [4.1, 1.75, 0.1], 0xd4dde4, tableX, 0.72, 0.06);
  const plan = kit.picture(3.9, 1.55, 780, (pen, w, h) => {
    pen.fillStyle = "#fbfdfe";
    pen.fillRect(0, 0, w, h);
    pen.lineWidth = 5;
    pen.strokeStyle = "#3f7fb5";
    pen.setLineDash([14, 10]);
    pen.beginPath();
    pen.moveTo(190, 110);
    pen.bezierCurveTo(300, 20, 330, 250, 450, 170);
    pen.lineTo(610, 90);
    pen.stroke();
    for (const [x, y, color] of [[110, 60, "#f7d154"], [400, 125, "#7cc8f2"], [600, 45, "#ff8fa3"], [580, 205, "#f7d154"], [200, 210, "#8fe0a8"]] as const) {
      pen.fillStyle = color;
      pen.fillRect(x, y, 82, 72);
    }
  });
  plan.position.set(tableX, 1.6, 0.125);
  room.add(plan);
  kit.tube(room, [1.05, 1.05, 0.1], 0xe9eef1, tableX, 0.68, tableZ);
  kit.tube(room, [0.16, 0.5, 0.68], 0x8295a6, tableX, 0, tableZ);
  kit.tube(room, [0.34, 0.42, 0.07], 0x2d3a4a, tableX, 0.78, tableZ);
  const hologram = new Group();
  hologram.position.set(tableX, 1.4, tableZ);
  room.add(hologram);
  kit.add(hologram, kit.own(new IcosahedronGeometry(0.34, 0)), kit.own(new MeshBasicMaterial({ color: 0xbfe8ff, wireframe: true })), 0, 0, 0).castShadow = false;
  kit.add(hologram, kit.own(new IcosahedronGeometry(0.17, 0)), kit.paint(0x6cc4ff, 0.8), 0, 0, 0).castShadow = false;

  const deskX = split + 10.3;
  kit.box(room, [1.15, 0.1, 2.6], DARK_WOOD, deskX, 0.78, 3);
  for (const z of [2.1, 3.9]) kit.box(room, [0.95, 0.78, 0.55], 0x75472a, deskX, 0, z);
  kit.box(room, [0.5, 0.1, 0.66], 0xe9a33b, deskX - 0.25, 0.88, 3.5);
  const request = kit.box(room, [0.4, 0.03, 0.55], 0xffffff, deskX - 0.25, 0.98, 3.5);
  kit.box(room, [0.4, 0.03, 0.6], 0x3a4552, deskX + 0.2, 0.88, 2.7);
  kit.box(room, [0.04, 0.4, 0.6], 0x3a4552, deskX - 0.02, 0.9, 2.7).rotation.z = 0.25;
  kit.box(room, [0.75, 0.13, 0.8], 0x2b2b33, deskX + 1.4, 0.42, 3, 0.06);
  kit.box(room, [0.13, 1.05, 0.8], 0x2b2b33, deskX + 1.77, 0.5, 3, 0.06);
  kit.tube(room, [0.05, 0.3, 0.42], STEEL, deskX + 1.4, 0, 3);
  const shelfX = split + 11.3;
  block(2.3, 2.1, 0.4, DARK_WOOD, shelfX, 0, 0.25);
  for (let shelf = 0; shelf < 3; shelf++) {
    block(2.1, 0.52, 0.1, 0x5b3820, shelfX, 0.12 + shelf * 0.66, 0.44);
    for (let book = 0; book < 8; book++) {
      block(0.15, 0.34 + ((book * 7 + shelf) % 3) * 0.05, 0.24, [0xd2553f, 0x3f7fb5, 0xf2c14e, 0x4f9c74, 0xe9eef1][(book + shelf * 2) % 5]!, shelfX - 0.85 + book * 0.2 + (book > 4 ? 0.2 : 0), 0.13 + shelf * 0.66, 0.52);
    }
  }

  const loungeAt = (x: number, z: number): [number, number] => [split + x, LOUNGE_Z + z];
  const soft = (size: readonly [number, number, number], color: number, x: number, z: number, y = 0) => kit.box(room, size, color, split + x, y, LOUNGE_Z + z, 0.1);
  block(5.2, 0.03, 3.9, 0xe9d9c4, split + 4.3, 0, LOUNGE_Z + 3.35);
  block(4.8, 0.035, 3.5, 0xd38b6a, split + 4.3, 0, LOUNGE_Z + 3.35);
  soft([1.05, 0.42, 3.5], SOFA, 0.9, 3.4);
  soft([0.32, 0.95, 3.5], SOFA, 0.45, 3.4);
  for (const z of [1.72, 5.08]) soft([1.05, 0.66, 0.3], SOFA, 0.9, z);
  soft([1.1, 0.1, 2], 0xb27442, 4.1, 3.4, 0.42);
  for (const [x, z] of [[3.7, 2.6], [4.5, 2.6], [3.7, 4.2], [4.5, 4.2]] as const) soft([0.1, 0.42, 0.1], DARK_WOOD, x, z);
  soft([0.45, 0.04, 0.32], 0xf5f5f0, 4, 4, 0.52);
  for (const [x, color] of [[6.6, 0xe0733c], [8.2, 0x3f7fb5]] as const) {
    soft([1.1, 0.4, 1], color, x, 1.05);
    soft([1.1, 0.95, 0.28], color, x, 0.6);
    for (const side of [-0.5, 0.5]) soft([0.24, 0.62, 1], color, x + side, 1.05);
  }
  soft([1.7, 0.95, 0.6], 0x4d5d70, 11.1, 0.55);
  soft([0.55, 0.62, 0.42], 0xc7402f, 10.8, 0.55, 0.95);
  for (let cup = 0; cup < 3; cup++) kit.tube(room, [0.07, 0.06, 0.14], 0xffffff, split + 11.35 + cup * 0.18, 0.95, LOUNGE_Z + 0.55);
  layout.poufs.forEach(([x, z], index) => kit.tube(room, [0.42, 0.46, 0.42], [0x2f8f8b, 0xe0a13c, 0x7d6bb0][index % 3]!, x, 0, z));
  soft([2.6, 0.1, 1.5], 0x2f8f6a, 10.3, 3.6, 0.72);
  soft([0.04, 0.24, 1.6], 0xf2f5f7, 10.3, 3.6, 0.82);
  for (const [x, z] of [[9.2, 3], [11.4, 3], [9.2, 4.2], [11.4, 4.2]] as const) soft([0.1, 0.72, 0.1], 0x2d3a4a, x, z);

  const leaf = kit.own(new ConeGeometry(0.13, 1.1, 5));
  leaf.translate(0, 0.5, 0);
  for (const [x, z, size] of [[split - 0.7, 0.8, 0.9], [split + 5.9, 0.7, 0.9], [youX + 0.7, 0.7, 0.9], [...loungeAt(12.4, 2.3), 0.9], [...loungeAt(0.7, 1.05), 0.8]] as const) plant(kit, room, leaf, x, z, size);
  return { room, screens, hologram, request };
}
