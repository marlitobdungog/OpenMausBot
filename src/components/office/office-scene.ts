import { DirectionalLight, HemisphereLight, OrthographicCamera, PCFShadowMap, Raycaster, Scene, Vector2, Vector3, WebGLRenderer } from "three";

import { reducedMotion } from "../MenuMotion";
import { furnishOffice, OfficeKit, type FurnishedOffice, type OfficeSigns } from "./office-furniture";
import { officeLayout, pickSpot, walkTo, type OfficeLayout } from "./office-layout";
import { OfficeRobot } from "./office-robot";
import type { OfficeStatus } from "./office-status";

export interface OfficeSceneBot { id: string; color: string; status: OfficeStatus }

export interface OfficeSceneOptions {
  canvas: HTMLCanvasElement;
  bots: readonly OfficeSceneBot[];
  signs: OfficeSigns;
  fontFamily: string;
  /** The name shown over a bot, moved by the scene. */
  label: (id: string) => HTMLElement | null | undefined;
  onPick: (id: string) => void;
  onHover: (id: string | null) => void;
}

const DRAG_PX = 6;
const SETTLE_S = 1;
/** Bots at work move little, so they are drawn at half the rate of a walk. */
const WORK_FRAME_MS = 32;
const MIN_UNIT_PX = 20;

export class OfficeScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 1, 200);
  private readonly kit = new OfficeKit();
  private readonly layout: OfficeLayout;
  private readonly office: FurnishedOffice;
  private readonly robots: OfficeRobot[];
  private readonly edges = { left: 0, right: 0, bottom: 0, top: 0 };
  private readonly view = { zoom: 1, x: 0, y: 0 };
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private readonly stop = new AbortController();
  private readonly sizes: ResizeObserver;
  private dragged = 0;
  private pinch = 0;
  private unit = 1;
  private time = 0;
  private last = 0;
  private movingUntil = 0;
  private frame = 0;

  constructor(private readonly options: OfficeSceneOptions) {
    const { canvas, bots } = options;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.layout = officeLayout(bots.length);
    this.office = furnishOffice(this.kit, this.layout, options.signs, options.fontFamily);
    this.scene.add(this.office.room);

    const taken = new Set<OfficeRobot["spot"]>();
    this.robots = bots.map((bot, index) => {
      const spot = pickSpot(this.layout, bot.status, index, undefined, taken);
      taken.add(spot);
      const robot = new OfficeRobot(this.kit, bot.id, bot.color, index, spot);
      robot.status = bot.status;
      robot.selected = false;
      robot.settle();
      this.scene.add(robot.root);
      return robot;
    });
    this.light();
    this.aim();
    this.listen(canvas);
    this.sizes = new ResizeObserver(() => this.resize());
    this.sizes.observe(canvas);
    this.resize();
    this.wake();
  }

  update(bots: readonly OfficeSceneBot[]): void {
    const taken = new Set(this.robots.map((robot) => robot.spot));
    bots.forEach((bot, index) => {
      const robot = this.robots[index];
      if (!robot || robot.id !== bot.id) return;
      robot.status = bot.status;
      const spot = pickSpot(this.layout, bot.status, index, robot.spot, taken);
      if (spot === robot.spot) return;
      taken.delete(robot.spot);
      taken.add(spot);
      const path = walkTo(this.layout, robot.spot, spot);
      robot.walk(spot, path);
      if (reducedMotion()) robot.settle();
    });
    this.wake();
  }

  select(id: string | null): void {
    for (const robot of this.robots) robot.selected = robot.id === id;
    this.wake();
  }

  /** Draws again after the names or the colours around them changed. */
  refresh(): void { this.wake(); }

  zoom(by: number): void {
    this.view.zoom = Math.min(4, Math.max(0.7, this.view.zoom * by));
    this.reframe();
  }

  fit(): void {
    Object.assign(this.view, { zoom: 1, x: 0, y: 0 });
    this.reframe();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.stop.abort();
    this.sizes.disconnect();
    this.kit.dispose();
    this.renderer.dispose();
  }

  private light(): void {
    const { width, depth } = this.layout;
    const sun = new DirectionalLight(0xfff0d8, 2.3);
    sun.position.set(width / 2 + 6, 17, depth / 2 + 11);
    sun.target.position.set(width / 2, 0, depth / 2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.normalBias = 0.04;
    const reach = Math.hypot(width, depth) / 2 + 2;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.1, far: 60 });
    this.scene.add(new HemisphereLight(0xeaf6ff, 0x59637a, 1.9), sun, sun.target);
  }

  private aim(): void {
    const { width, depth } = this.layout;
    this.camera.position.set(width / 2 + 40, 37, depth / 2 + 40);
    this.camera.lookAt(width / 2, 0, depth / 2);
    this.camera.updateMatrixWorld();
    const corners = [[0, 3.4, 0], [0, 3.4, depth], [width, 3.4, 0], [0, -0.6, depth], [width, -0.6, depth], [width, -0.6, 0]] as const;
    const seen = corners.map(([x, y, z]) => new Vector3(x, y, z).applyMatrix4(this.camera.matrixWorldInverse));
    this.edges.left = Math.min(...seen.map((point) => point.x));
    this.edges.right = Math.max(...seen.map((point) => point.x));
    this.edges.bottom = Math.min(...seen.map((point) => point.y));
    this.edges.top = Math.max(...seen.map((point) => point.y));
  }

  private size(): { width: number; height: number } {
    const { clientWidth, clientHeight } = this.options.canvas;
    return { width: Math.max(1, clientWidth), height: Math.max(1, clientHeight) };
  }

  private resize(): void {
    const { width, height } = this.size();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
    this.reframe();
    this.draw();
  }

  private reframe(): void {
    const { width, height } = this.size(), { left, right, bottom, top } = this.edges;
    const fit = Math.min((width - 32) / (right - left), (height - 48) / (top - bottom));
    this.unit = Math.max(fit, MIN_UNIT_PX) * this.view.zoom;
    const x = (left + right) / 2 - this.view.x, y = (bottom + top) / 2 - this.view.y;
    this.camera.left = x - width / 2 / this.unit;
    this.camera.right = x + width / 2 / this.unit;
    this.camera.top = y + height / 2 / this.unit;
    this.camera.bottom = y - height / 2 / this.unit;
    this.camera.updateProjectionMatrix();
    this.wake();
  }

  private listen(canvas: HTMLCanvasElement): void {
    const { signal } = this.stop;
    const ray = new Raycaster(), at = new Vector2(), hits = this.robots.map((robot) => robot.hit);
    const under = (event: PointerEvent): string | null => {
      const box = canvas.getBoundingClientRect();
      at.set(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2);
      ray.setFromCamera(at, this.camera);
      const hit = ray.intersectObjects(hits, false)[0]?.object;
      return this.robots.find((robot) => robot.hit === hit)?.id ?? null;
    };
    canvas.addEventListener("pointerdown", (event) => {
      if (this.pointers.size === 0) this.dragged = 0;
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.pinch = 0;
      canvas.setPointerCapture(event.pointerId);
    }, { signal });
    canvas.addEventListener("pointermove", (event) => {
      const from = this.pointers.get(event.pointerId);
      if (!from) {
        const id = under(event);
        canvas.style.cursor = id ? "pointer" : "grab";
        this.options.onHover(id);
        return;
      }
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const dx = event.clientX - from.x, dy = event.clientY - from.y;
      this.dragged += Math.abs(dx) + Math.abs(dy);
      const [first, second] = [...this.pointers.values()];
      if (first && second) {
        const apart = Math.hypot(first.x - second.x, first.y - second.y);
        if (this.pinch) this.zoom(apart / this.pinch);
        this.pinch = apart;
      } else if (this.dragged > DRAG_PX) {
        canvas.style.cursor = "grabbing";
        const reach = { x: (this.edges.right - this.edges.left) / 2, y: (this.edges.top - this.edges.bottom) / 2 };
        this.view.x = Math.max(-reach.x, Math.min(reach.x, this.view.x + dx / this.unit));
        this.view.y = Math.max(-reach.y, Math.min(reach.y, this.view.y - dy / this.unit));
        this.reframe();
      }
    }, { signal });
    canvas.addEventListener("pointerup", (event) => {
      this.pointers.delete(event.pointerId);
      const id = this.dragged <= DRAG_PX ? under(event) : null;
      if (id) this.options.onPick(id);
    }, { signal });
    canvas.addEventListener("pointercancel", (event) => { this.pointers.delete(event.pointerId); }, { signal });
    canvas.addEventListener("pointerleave", () => this.options.onHover(null), { signal });
    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.zoom(Math.exp(-event.deltaY * 0.0012));
    }, { signal, passive: false });
    document.addEventListener("visibilitychange", () => this.wake(), { signal });
  }

  private wake(): void {
    this.movingUntil = this.time + SETTLE_S;
    if (this.frame) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frame = 0;
    if (document.hidden) return;
    const walking = this.robots.some((robot) => robot.walking) || this.time < this.movingUntil;
    if (walking || now - this.last >= WORK_FRAME_MS) {
      const delta = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.time += delta;
      for (const robot of this.robots) robot.step(this.time, delta);
      this.draw();
    }
    const working = !reducedMotion() && this.robots.some((robot) => robot.status === "working" || robot.status === "room");
    if (walking || working) this.frame = requestAnimationFrame(this.tick);
  };

  private draw(): void {
    const here = (robot: OfficeRobot) => !robot.walking;
    this.office.hologram.visible = this.robots.some((robot) => robot.spot.room === "team" && here(robot));
    this.office.hologram.rotation.y = this.time * 0.8;
    this.office.request.visible = this.robots.some((robot) => robot.status === "waiting");
    this.office.screens.forEach((screen, index) => {
      const robot = this.robots[index];
      screen.color.setScalar(robot?.status === "working" && here(robot) ? 1 : 0.3);
    });
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
  }

  private placeLabels(): void {
    const { width, height } = this.size(), point = new Vector3();
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    const labels = this.robots.flatMap((robot) => {
      const element = this.options.label(robot.id);
      if (!element) return [];
      point.copy(robot.root.position).setY(robot.top).project(this.camera);
      const w = element.offsetWidth, x = ((point.x + 1) / 2) * width;
      // Near an edge a name stays whole; once its bot is out of view, it leaves with it.
      const inside = x > 0 && x < width ? Math.min(Math.max(x, w / 2 + 4), width - w / 2 - 4) : x;
      return [{ element, x: inside, y: ((1 - point.y) / 2) * height, w, h: element.offsetHeight }];
    }).sort((a, b) => b.y - a.y);
    for (const label of labels) {
      for (const other of placed) {
        const beside = Math.abs(label.x - other.x) >= (label.w + other.w) / 2 + 2;
        if (!beside && label.y > other.y - other.h - 2 && label.y - label.h < other.y + 2) label.y = other.y - other.h - 3;
      }
      placed.push(label);
      label.element.style.transform = `translate(${(label.x - label.w / 2).toFixed(1)}px, ${(label.y - label.h).toFixed(1)}px)`;
    }
  }
}
