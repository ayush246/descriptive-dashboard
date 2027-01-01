import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  RingGeometry,
  Scene,
  Sphere,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Layer, Spot } from '../core/places';

// Must match blender/globe.py, so that the picture shown while loading lines up with this view.
const HOME = { lon: 18, lat: 15 };
const FOV = 28;
const DISTANCE = 4.45;

const OUT = new Vector3(0, 0, 1);
const TURN_MS = 700;
// It stands on a dark card.
const LOOK = { sea: '#1c2f6e', land: '#5a73bd', sky: 1.9, sun: 1.9 };
const COLOURS = {
  rim: '#141b30',
  ring: '#eef1fa',
  /** Low to high. */
  ramp: ['#2370cd', '#338ced', '#6aabf1', '#9dc8f7', '#cce3fd'],
};

/** Warm, so that they stand out from a blue world. Shown by size, so one colour is enough. */
const MARK = '#ffa45c';

const onSphere = (lat: number, lon: number): Vector3 => {
  const a = (lat * Math.PI) / 180;
  const b = (lon * Math.PI) / 180;
  return new Vector3(Math.cos(a) * Math.cos(b), Math.sin(a), -Math.cos(a) * Math.sin(b));
};

let land: Promise<BufferGeometry> | undefined;
const loadLand = (): Promise<BufferGeometry> =>
  (land ??= new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .loadAsync('art/land.glb')
    .then(({ scene }) => {
      scene.updateMatrixWorld(true);
      let found: Mesh | undefined;
      scene.traverse((o) => {
        if (o instanceof Mesh) found = o;
      });
      // Positions are stored as small whole numbers. Floats keep the scale of the node out of the shader.
      const { index, attributes } = found!.geometry as BufferGeometry;
      const geometry = new BufferGeometry().setIndex(index);
      for (const name of ['position', 'normal']) {
        const from = attributes[name];
        const to = new Float32Array(from.count * 3);
        for (let i = 0; i < from.count; i++) {
          to.set([from.getX(i), from.getY(i), from.getZ(i)], i * 3);
        }
        geometry.setAttribute(name, new BufferAttribute(to, 3));
      }
      return geometry.applyMatrix4(found!.matrixWorld);
    })
    .catch((error) => {
      land = undefined;
      throw error;
    }));

/**
 * The globe. It draws a frame only when something changed, so it costs nothing while it stands still.
 */
export class GlobeScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 10);
  private readonly globe = new Group();
  private readonly sea = new MeshLambertMaterial();
  private readonly ground = new MeshLambertMaterial();
  private readonly sky = new AmbientLight(0xffffff);
  private readonly sun = new DirectionalLight(0xffffff);
  private readonly rim = new MeshBasicMaterial();
  private readonly dot = new MeshBasicMaterial();
  private readonly disc = new CircleGeometry(1, 24);
  private readonly marker: Mesh<RingGeometry, MeshBasicMaterial>;
  private marks: InstancedMesh[] = [];
  private spots: { spot: Spot; at: Vector3; size: number }[] = [];
  private layer?: Layer;
  private lon = HOME.lon;
  private lat = HOME.lat;
  private turn?: { from: [number, number]; to: [number, number]; start: number };
  private frame = 0;
  private gone = false;

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly calm: boolean,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.camera.position.z = DISTANCE;
    this.sun.position.set(-0.6, 0.8, 1);
    this.marker = new Mesh(new RingGeometry(1, 1.12, 48), new MeshBasicMaterial());
    this.marker.visible = false;
    this.globe.rotation.order = 'XYZ';
    this.globe.add(new Mesh(new SphereGeometry(1, 96, 64), this.sea), this.marker);
    this.scene.add(this.globe, this.sky, this.sun);
  }

  /** Throws when the browser has no WebGL. */
  static async create(canvas: HTMLCanvasElement, calm: boolean): Promise<GlobeScene> {
    const geometry = await loadLand();
    const scene = new GlobeScene(canvas, calm);
    scene.globe.add(new Mesh(geometry, scene.ground));
    return scene;
  }

  resize(size: number): void {
    if (!size) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(size, size, false);
    this.draw();
  }

  show(layer: Layer | undefined): void {
    this.layer = layer;
    this.sea.color.set(LOOK.sea);
    this.ground.color.set(LOOK.land);
    this.sky.intensity = LOOK.sky;
    this.sun.intensity = LOOK.sun;
    this.rim.color.set(COLOURS.rim);
    this.marker.material.color.set(COLOURS.ring);
    this.marker.visible = false;
    for (const m of this.marks) {
      this.globe.remove(m);
      m.dispose();
    }
    // Small circles go on top, so that a large one never hides them.
    this.spots = [...(layer?.spots ?? [])]
      .sort((a, b) => b.weight - a.weight)
      .map((spot) => ({ spot, at: onSphere(spot.lat, spot.lon), size: this.sizeOf(spot) }));
    const n = this.spots.length;
    this.marks = [
      new InstancedMesh(this.disc, this.rim, n),
      new InstancedMesh(this.disc, this.dot, n),
    ];
    this.spots.forEach(({ spot, at, size }, i) => {
      // Each a little higher than the one before, or they would flicker where they overlap.
      const height = 1.016 + (i / Math.max(n, 40)) * 0.012;
      this.marks[0].setMatrixAt(i, this.place(at, height, size + 0.007));
      this.marks[1].setMatrixAt(i, this.place(at, height + 0.0002, size));
      this.marks[1].setColorAt(i, new Color(this.colourOf(spot)));
    });
    for (const m of this.marks) m.frustumCulled = false;
    this.globe.add(...this.marks);
    this.draw();
  }

  colourOf(spot: Spot): string {
    return this.layer?.by === 'shade' ? COLOURS.ramp[Math.round(spot.weight * 4)] : MARK;
  }

  /** Marks a place, and turns the globe until it faces the viewer. */
  focus(spot: Spot | null, turn = true): void {
    const found = this.spots.find((s) => s.spot === spot);
    this.marker.visible = !!found;
    if (found) {
      this.marker.matrixAutoUpdate = false;
      this.marker.matrix.copy(this.place(found.at, 1.03, found.size + 0.026));
    }
    if (found && turn) {
      const lon = this.lon + ((((found.spot.lon - this.lon) % 360) + 540) % 360) - 180;
      // Not quite head on, which keeps the poles where people expect them.
      const to: [number, number] = [lon, found.spot.lat * 0.75];
      if (this.calm) [this.lon, this.lat] = to;
      else this.turn = { from: [this.lon, this.lat], to, start: performance.now() };
    }
    this.draw();
  }

  /** Turns by a drag of this many pixels. */
  drag(dx: number, dy: number): void {
    this.turn = undefined;
    const perPixel = 130 / (this.canvas.clientWidth || 1);
    this.lon -= dx * perPixel;
    this.lat = Math.max(-75, Math.min(75, this.lat + dy * perPixel));
    this.draw();
  }

  /** The place under the pointer. */
  spotAt(x: number, y: number): Spot | null {
    const box = this.canvas.getBoundingClientRect();
    const ray = new Raycaster();
    const point = new Vector2(
      ((x - box.left) / box.width) * 2 - 1,
      1 - ((y - box.top) / box.height) * 2,
    );
    ray.setFromCamera(point, this.camera);
    const hit = ray.ray.intersectSphere(new Sphere(new Vector3(), 1.02), new Vector3());
    if (!hit) return null;
    this.globe.updateMatrixWorld();
    const at = this.globe.worldToLocal(hit).normalize();
    let best: Spot | null = null;
    let least = 0;
    for (const s of this.spots) {
      // A little room around small circles, so they are not hard to hit.
      const room = at.distanceTo(s.at) - s.size - 0.02;
      if (room < least) [best, least] = [s.spot, room];
    }
    return best;
  }

  /** Where a place is on the screen. */
  screenPosition(spot: Spot): { x: number; y: number } {
    this.globe.updateMatrixWorld();
    const p = this.globe.localToWorld(onSphere(spot.lat, spot.lon)).project(this.camera);
    const box = this.canvas.getBoundingClientRect();
    return {
      x: box.left + ((p.x + 1) / 2) * box.width,
      y: box.top + ((1 - p.y) / 2) * box.height,
    };
  }

  dispose(): void {
    this.gone = true;
    cancelAnimationFrame(this.frame);
    for (const m of this.marks) m.dispose();
    this.renderer.dispose();
    // Browsers allow only a few of these at a time, and are slow to clean them up.
    this.renderer.forceContextLoss();
  }

  private sizeOf(spot: Spot): number {
    return this.layer?.by === 'shade' ? 0.045 : 0.012 + 0.07 * Math.sqrt(spot.weight);
  }

  private place(at: Vector3, height: number, size: number): Matrix4 {
    return new Matrix4().compose(
      at.clone().multiplyScalar(height),
      new Quaternion().setFromUnitVectors(OUT, at),
      new Vector3(size, size, size),
    );
  }

  private draw(): void {
    if (this.frame || this.gone) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      if (this.turn) {
        const { from, to, start } = this.turn;
        const t = Math.min(1, Math.max(0, now - start) / TURN_MS);
        const eased = 1 - (1 - t) ** 3;
        this.lon = from[0] + (to[0] - from[0]) * eased;
        this.lat = from[1] + (to[1] - from[1]) * eased;
        if (t === 1) this.turn = undefined;
      }
      this.globe.rotation.set((this.lat * Math.PI) / 180, ((-90 - this.lon) * Math.PI) / 180, 0);
      this.renderer.render(this.scene, this.camera);
      if (this.turn) this.draw();
    });
  }
}
