import { CylinderGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, RingGeometry } from "three";

import { reducedMotion } from "../MenuMotion";
import type { OfficeKit } from "./office-furniture";
import type { OfficePose, OfficeSpot, Point } from "./office-layout";
import type { OfficeStatus } from "./office-status";

const SHELL = 0xf1f5f8, VISOR = 0x18222e, JOINT = 0x6c7a89;
const EYES: Record<OfficeStatus, number> = { waiting: 0xffb52e, room: 0x6cc4ff, teammate: 0x6cc4ff, working: 0x4fdc8b, failed: 0xff5d5d, idle: 0x9fe8ee };
const SPEED = 2.7;
const HEAD_TOP = 2.35;
const TOPS = ["antenna", "fin", "twin", "cap"] as const;

const LIMBS = ["leftArm", "leftElbow", "rightArm", "rightElbow", "leftLeg", "leftKnee", "rightLeg", "rightKnee"] as const;
type Limb = (typeof LIMBS)[number];
type Pose = Record<Limb | "height" | "spread" | "lean", number>;

const STAND: Pose = { leftArm: 0, leftElbow: -0.1, rightArm: 0, rightElbow: -0.1, leftLeg: 0, leftKnee: 0, rightLeg: 0, rightKnee: 0, height: 0, spread: 0.1, lean: 0 };
const SEATED: Pose = { ...STAND, leftLeg: -1.5, rightLeg: -1.5, leftKnee: 1.45, rightKnee: 1.45, height: -0.24 };

function poseAt(kind: OfficePose | "walk", time: number, busy: boolean): Pose {
  const beat = busy ? time : 0;
  switch (kind) {
    case "walk": {
      const step = Math.sin(time * 9);
      return { ...STAND, leftArm: step * 0.6, rightArm: -step * 0.6, leftElbow: -0.4, rightElbow: -0.4, leftLeg: -step * 0.6, rightLeg: step * 0.6,
        leftKnee: Math.max(0, step) * 0.7, rightKnee: Math.max(0, -step) * 0.7, height: Math.abs(step) * 0.04 };
    }
    case "type":
      return { ...SEATED, leftArm: -0.75 + Math.sin(beat * 13) * 0.05, rightArm: -0.75 + Math.sin(beat * 15) * 0.05, leftElbow: -0.75, rightElbow: -0.75, spread: -0.12, lean: 0.06 };
    case "sit": return { ...SEATED, leftArm: -0.55, rightArm: -0.55, leftElbow: -0.5, rightElbow: -0.5, spread: 0, lean: -0.08 };
    case "talk": {
      const wave = Math.max(0, Math.sin(beat * 0.9));
      return { ...STAND, rightArm: -0.9 * wave, rightElbow: -0.5 - wave * 0.5, leftArm: -0.25, leftElbow: -0.6 };
    }
    case "raise": return { ...STAND, rightArm: -2.85, rightElbow: -0.12 };
    case "stand": return STAND;
  }
}

const turnBetween = (from: number, to: number, share: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * share;

export class OfficeRobot {
  readonly root = new Group();
  readonly hit: Mesh;
  spot: OfficeSpot;
  status: OfficeStatus = "idle";
  private readonly body = new Group();
  private readonly head = new Group();
  private readonly ring: Mesh;
  private readonly eyes: MeshBasicMaterial;
  private readonly joints: Record<Limb, Group>;
  private readonly pose: Pose = { ...STAND };
  private path: Point[] = [];
  private readonly offset: number;

  constructor(kit: OfficeKit, readonly id: string, color: string, index: number, spot: OfficeSpot) {
    this.spot = spot;
    this.offset = index * 1.7;
    this.eyes = kit.own(new MeshBasicMaterial({ color: EYES.idle }));
    const { body, head } = this;
    this.root.add(body);
    kit.box(body, [0.5, 0.52, 0.36], SHELL, 0, 0.84, 0, 0.13);
    kit.box(body, [0.3, 0.1, 0.3], JOINT, 0, 0.76, 0);
    kit.box(body, [0.27, 0.19, 0.03], color, 0, 1.06, 0.18, 0.01);
    kit.tube(body, [0.08, 0.09, 0.12], JOINT, 0, 1.33, 0);
    head.position.y = 1.42;
    body.add(head);
    kit.box(head, [0.72, 0.58, 0.58], SHELL, 0, 0, 0, 0.19);
    kit.box(head, [0.55, 0.36, 0.06], VISOR, 0, 0.1, 0.275, 0.1);
    for (const side of [-1, 1]) {
      kit.pill(head, 0.042, 0.07, this.eyes, side * 0.125, 0.285, 0.31).castShadow = false;
      kit.tube(head, [0.13, 0.13, 0.09], color, side * 0.385, 0.235, 0).rotation.z = Math.PI / 2;
    }
    const top = TOPS[index % TOPS.length]!;
    if (top === "antenna") { kit.tube(head, [0.022, 0.022, 0.22], JOINT, 0, 0.57, 0); kit.ball(head, 0.075, color, 0, 0.83, 0); }
    if (top === "twin") for (const side of [-0.2, 0.2]) { kit.tube(head, [0.02, 0.02, 0.2], JOINT, side, 0.57, 0); kit.ball(head, 0.065, color, side, 0.8, 0); }
    if (top === "fin") kit.box(head, [0.12, 0.13, 0.42], color, 0, 0.53, 0, 0.05);
    if (top === "cap") { kit.box(head, [0.66, 0.17, 0.56], color, 0, 0.48, 0, 0.08); kit.box(head, [0.5, 0.05, 0.26], color, 0, 0.48, 0.36, 0.02); }

    const limb = (x: number, y: number, upper: number, lower: number, radius: number, foot: boolean): [Group, Group] => {
      const shoulder = new Group(), elbow = new Group(), shell = kit.paint(SHELL);
      shoulder.position.set(x, y, 0);
      elbow.position.y = -upper;
      body.add(shoulder);
      shoulder.add(elbow);
      kit.pill(shoulder, radius, upper - radius, shell, 0, -upper / 2, 0);
      kit.ball(shoulder, radius * 1.15, JOINT, 0, 0, 0);
      kit.pill(elbow, radius * 0.95, lower - radius, shell, 0, -lower / 2, 0);
      kit.ball(elbow, radius, JOINT, 0, 0, 0);
      if (foot) kit.box(elbow, [0.19, 0.12, 0.3], color, 0, -lower - 0.07, 0.05, 0.05);
      else kit.ball(elbow, radius * 1.2, color, 0, -lower, 0);
      return [shoulder, elbow];
    };
    const [leftArm, leftElbow] = limb(-0.33, 1.26, 0.27, 0.26, 0.07, false), [rightArm, rightElbow] = limb(0.33, 1.26, 0.27, 0.26, 0.07, false);
    const [leftLeg, leftKnee] = limb(-0.14, 0.8, 0.35, 0.34, 0.085, true), [rightLeg, rightKnee] = limb(0.14, 0.8, 0.35, 0.34, 0.085, true);
    this.joints = { leftArm, leftElbow, rightArm, rightElbow, leftLeg, leftKnee, rightLeg, rightKnee };

    this.hit = kit.add(this.root, kit.own(new CylinderGeometry(0.6, 0.6, HEAD_TOP, 8)), kit.own(new MeshBasicMaterial({ visible: false })), 0, HEAD_TOP / 2, 0);
    this.hit.castShadow = false;
    this.ring = kit.add(this.root, kit.own(new RingGeometry(0.52, 0.66, 40)), kit.own(new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 })), 0, 0.05, 0);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.castShadow = false;
    this.settle();
  }

  get walking(): boolean { return this.path.length > 0; }
  get top(): number { return HEAD_TOP + this.pose.height + 0.12; }

  set selected(on: boolean) { this.ring.visible = on; }

  walk(spot: OfficeSpot, path: Point[]): void {
    this.spot = spot;
    this.path = path;
  }

  /** Puts the bot in its place at once, posed. */
  settle(): void {
    this.path = [];
    this.root.position.set(this.spot.at[0], 0, this.spot.at[1]);
    this.root.rotation.y = this.spot.turn;
    this.apply(poseAt(this.spot.pose, 0, false), 1, 1);
  }

  step(time: number, delta: number): void {
    const { position, rotation } = this.root;
    const walking = this.walking;
    let heading = rotation.y;
    let left = delta * SPEED;
    while (this.path.length && left > 0) {
      const [x, z] = this.path[0]!, dx = x - position.x, dz = z - position.z, far = Math.hypot(dx, dz);
      if (far > 0.02) heading = Math.atan2(dx, dz);
      if (far <= left) {
        position.set(x, 0, z);
        this.path.shift();
        left -= far;
      } else {
        position.set(position.x + (dx / far) * left, 0, position.z + (dz / far) * left);
        left = 0;
      }
    }
    const share = 1 - Math.exp(-10 * delta);
    rotation.y = turnBetween(rotation.y, walking ? heading : this.spot.turn, share);
    const busy = !reducedMotion() && (this.status === "working" || this.status === "room");
    this.apply(poseAt(walking ? "walk" : this.spot.pose, time + this.offset, busy), share, walking ? 1 - Math.exp(-22 * delta) : share);
  }

  private apply(target: Pose, share: number, limbShare: number): void {
    this.eyes.color.setHex(EYES[this.status]);
    const { pose } = this;
    for (const limb of LIMBS) {
      pose[limb] = MathUtils.lerp(pose[limb], target[limb], limbShare);
      this.joints[limb].rotation.x = pose[limb];
    }
    for (const part of ["height", "spread", "lean"] as const) pose[part] = MathUtils.lerp(pose[part], target[part], share);
    this.joints.leftArm.rotation.z = -pose.spread;
    this.joints.rightArm.rotation.z = pose.spread;
    this.body.position.y = pose.height;
    this.body.rotation.x = pose.lean;
  }
}
