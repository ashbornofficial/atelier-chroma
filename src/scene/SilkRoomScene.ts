import * as THREE from 'three';
import {
  ART_SHEET_URL,
  PRINTS,
  getWebGLUVTransform,
} from '../data/prints';
import {
  CameraPose,
  FOCUS_GLIDE_DURATION,
  INTRO_CAMERA_DURATION,
  PRINT_H,
  PRINT_W,
  PRINT_Y,
  PrintSlot,
  ROOM_H,
  ROOM_R,
  ROOM_RIN,
  SMALL_SCREEN_QUERY,
  buildAllPrintSlots,
  computeCameraVectors,
  easeOutExpo,
  findNearestOuterSlot,
  getFocusPose,
  getWalkOffset,
  getWalkPose,
  interpolateFocusPose,
  nearestAngle,
  smoothWalkStep,
  snapNextTarget,
} from './cameraMath';

export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PillState {
  visible: boolean;
  x: number;
  y: number;
}

export interface SilkRoomCallbacks {
  onFocusChange: (slot: PrintSlot | null) => void;
  onOpenPrint: (printIndex: number, rect: ScreenRect) => void;
  onPillChange: (pill: PillState) => void;
  onCursorChange: (cursor: 'grab' | 'grabbing' | 'pointer') => void;
  onArtLoaded: () => void;
  onWalkProgress?: (th: number) => void;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function makeVerticalGradientTexture(
  stops: ReadonlyArray<readonly [number, string]>,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  for (const [offset, color] of stops) {
    grad.addColorStop(offset, color);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const innerRadius = (512 * ROOM_RIN) / ROOM_R;
  const grad = ctx.createRadialGradient(512, 512, innerRadius, 512, 512, 512);
  grad.addColorStop(0, '#CBA6C6');
  grad.addColorStop(0.55, '#E5C6D9');
  grad.addColorStop(1, '#D9ACBE');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeRadialSoftTexture(
  innerColor: string,
  innerStop: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(innerStop, innerColor);
  grad.addColorStop(1, innerColor.replace(/[\d.]+\)$/, '0)'));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function drawLabelCanvas(canvas: HTMLCanvasElement, printIndex: number): void {
  const print = PRINTS[printIndex];
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#462746';
  ctx.font = '500 58px "Newsreader", Georgia, serif';
  ctx.fillText(print.artist, 30, 82);

  ctx.font = 'italic 400 54px "Newsreader", Georgia, serif';
  ctx.fillText(print.title, 30, 150);

  ctx.fillStyle = 'rgba(30, 27, 26, 0.7)';
  ctx.font = '400 30px "DM Mono", ui-monospace, monospace';
  ctx.fillText(`${print.year} · PRINT`, 30, 215);
}

interface PrintMeshRecord {
  slot: PrintSlot;
  plane: THREE.Mesh;
  group: THREE.Group;
}

interface ActiveGlide {
  from: CameraPose;
  to: CameraPose;
  startTime: number;
  duration: number;
  mode: 'focus' | 'walk' | 'intro';
  targetSlot: PrintSlot | null;
}

export class SilkRoomScene {
  private container: HTMLElement;
  private callbacks: SilkRoomCallbacks;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private slots: PrintSlot[];
  private records: PrintMeshRecord[] = [];
  private printMeshes: THREE.Mesh[] = [];
  private printMaterials: THREE.MeshBasicMaterial[] = [];
  private labelCanvases: HTMLCanvasElement[] = [];
  private labelTextures: THREE.CanvasTexture[] = [];
  private disposableTextures: THREE.Texture[] = [];
  private disposableGeometries: THREE.BufferGeometry[] = [];
  private disposableMaterials: THREE.Material[] = [];

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private scratchCorners = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];

  private smallScreenMql: MediaQueryList;
  private reducedMotionMql: MediaQueryList;
  private isSmallScreen = false;
  private reducedMotion = false;

  private pose: CameraPose;
  private targetTh: number;
  private focusedSlot: PrintSlot | null = null;
  private glide: ActiveGlide | null = null;
  private introStarted = false;
  private isPaused = false;

  // Pointer drag state
  private pointerDown = false;
  private isDragging = false;
  private downX = 0;
  private downY = 0;
  private downTargetTh = 0;
  private lastHoverRaycast = 0;
  private hoveredSlotId: string | null = null;
  private lastPointerClientX = 0;
  private lastPointerClientY = 0;
  private currentCursor: 'grab' | 'grabbing' | 'pointer' = 'grab';
  private lastPill: PillState = { visible: false, x: 0, y: 0 };

  // Render loop state
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private lastFrameTime = 0;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: SilkRoomCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.smallScreenMql = window.matchMedia(SMALL_SCREEN_QUERY);
    this.reducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.isSmallScreen = this.smallScreenMql.matches;
    this.reducedMotion = this.reducedMotionMql.matches;

    const width = window.innerWidth;
    const height = window.innerHeight;
    const isPortraitSmall = this.isPortraitSmallScreen();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#F7E7F2');
    this.scene.fog = new THREE.Fog('#F7E7F2', 10, 46);

    const fov = width >= height ? 56 : 70;
    this.camera = new THREE.PerspectiveCamera(fov, width / Math.max(1, height), 0.05, 100);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.setSize(width, height);
    this.renderer.domElement.className = 'gallery-canvas';
    this.renderer.domElement.setAttribute('data-testid', 'silk-room-canvas');
    this.container.appendChild(this.renderer.domElement);

    // Spec lights (kept faithful to Section 5)
    this.scene.add(new THREE.HemisphereLight(0xfffdf6, 0xe9cfa6, 1.55));
    this.scene.add(new THREE.AmbientLight(0xfff6e6, 0.55));

    // Initial walk angle & intro starting offset
    const walkOffset = getWalkOffset(isPortraitSmall);
    const startWalk = getWalkPose(walkOffset, isPortraitSmall);
    this.targetTh = startWalk.th;
    this.pose = this.reducedMotion
      ? { ...startWalk }
      : {
          ...startWalk,
          th: startWalk.th + 0.16,
          r: startWalk.r - 0.35,
        };

    this.slots = buildAllPrintSlots();
    this.buildArchitecture();
    this.buildPrints();
    this.applyCameraPose();
    this.loadArtworkSheet();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.requestRender();
  }

  private isPortraitSmallScreen(): boolean {
    return this.isSmallScreen && window.innerHeight >= window.innerWidth;
  }

  private buildArchitecture(): void {
    // Outer wall
    const outerTex = makeVerticalGradientTexture([
      [0, '#EECFE9'],
      [0.2, '#FBE5E0'],
      [0.6, '#FBE5E0'],
      [0.86, '#F7C8C4'],
      [1, '#DBA6C3'],
    ]);
    const outerGeo = new THREE.CylinderGeometry(ROOM_R, ROOM_R, ROOM_H, 160, 1, true);
    const outerMat = new THREE.MeshBasicMaterial({
      map: outerTex,
      side: THREE.BackSide,
    });
    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    outerMesh.position.y = ROOM_H / 2;
    this.scene.add(outerMesh);

    // Inner pillar
    const innerTex = makeVerticalGradientTexture([
      [0, '#DDD0F3'],
      [0.3, '#F1E5FC'],
      [0.8, '#F7E7F2'],
      [1, '#BDABD9'],
    ]);
    const innerGeo = new THREE.CylinderGeometry(ROOM_RIN, ROOM_RIN, ROOM_H, 120, 1, true);
    const innerMat = new THREE.MeshBasicMaterial({
      map: innerTex,
      side: THREE.FrontSide,
    });
    const innerMesh = new THREE.Mesh(innerGeo, innerMat);
    innerMesh.position.y = ROOM_H / 2;
    this.scene.add(innerMesh);

    // Floor
    const floorTex = makeFloorTexture();
    const floorGeo = new THREE.CircleGeometry(ROOM_R, 160);
    const floorMat = new THREE.MeshBasicMaterial({ map: floorTex });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    this.scene.add(floorMesh);

    // Ceiling
    const ceilGeo = new THREE.CircleGeometry(ROOM_R, 160);
    const ceilMat = new THREE.MeshBasicMaterial({
      color: '#FAEAF6',
      side: THREE.BackSide,
    });
    const ceilMesh = new THREE.Mesh(ceilGeo, ceilMat);
    ceilMesh.rotation.x = -Math.PI / 2;
    ceilMesh.position.y = ROOM_H;
    this.scene.add(ceilMesh);

    this.disposableTextures.push(outerTex, innerTex, floorTex);
    this.disposableGeometries.push(outerGeo, innerGeo, floorGeo, ceilGeo);
    this.disposableMaterials.push(outerMat, innerMat, floorMat, ceilMat);
  }

  private buildPrints(): void {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const haloGeo = new THREE.PlaneGeometry(2.1 * PRINT_W, 1.75 * PRINT_H);
    const haloTex = makeRadialSoftTexture('rgba(255,255,255,0.95)', 0.35);
    const haloMat = new THREE.MeshBasicMaterial({
      map: haloTex,
      transparent: true,
      depthWrite: false,
      fog: true,
    });

    const shadowGeo = new THREE.PlaneGeometry(1.25 * PRINT_W, 1.18 * PRINT_H);
    const shadowTex = makeRadialSoftTexture('rgba(60,45,30,0.25)', 0.25);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      fog: true,
    });

    const frameGeo = new THREE.BoxGeometry(PRINT_W + 0.07, PRINT_H + 0.07, 0.06);
    const frameMat = new THREE.MeshBasicMaterial({ color: '#462746' });

    const printGeo = new THREE.PlaneGeometry(PRINT_W, PRINT_H);
    const labelGeo = new THREE.PlaneGeometry(0.92, (0.92 * 260) / 640);

    this.disposableTextures.push(haloTex, shadowTex);
    this.disposableGeometries.push(haloGeo, shadowGeo, frameGeo, printGeo, labelGeo);
    this.disposableMaterials.push(haloMat, shadowMat, frameMat);

    // 9 shared print materials and 9 shared label materials
    const labelMaterials: THREE.MeshBasicMaterial[] = [];
    for (let i = 0; i < PRINTS.length; i++) {
      const pMat = new THREE.MeshBasicMaterial({ color: '#F8DDDD' });
      this.printMaterials.push(pMat);
      this.disposableMaterials.push(pMat);

      const lCanvas = document.createElement('canvas');
      lCanvas.width = 640;
      lCanvas.height = 260;
      drawLabelCanvas(lCanvas, i);
      const lTex = new THREE.CanvasTexture(lCanvas);
      lTex.colorSpace = THREE.SRGBColorSpace;
      lTex.anisotropy = maxAniso;
      lTex.needsUpdate = true;
      this.labelCanvases.push(lCanvas);
      this.labelTextures.push(lTex);
      this.disposableTextures.push(lTex);

      const lMat = new THREE.MeshBasicMaterial({
        map: lTex,
        transparent: true,
        depthWrite: false,
        fog: true,
      });
      labelMaterials.push(lMat);
      this.disposableMaterials.push(lMat);
    }

    for (const slot of this.slots) {
      const group = new THREE.Group();
      const radius = slot.wall === 'outer' ? 17.98 : 12.22;
      const gx = radius * Math.cos(slot.angle);
      const gz = radius * Math.sin(slot.angle);
      group.position.set(gx, 0, gz);
      if (slot.wall === 'outer') {
        group.lookAt(0, 0, 0);
      } else {
        group.lookAt(gx * 2, 0, gz * 2);
      }

      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.set(0, PRINT_Y + 0.05, 0.005);
      halo.renderOrder = 1;
      group.add(halo);

      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.position.set(0.05, PRINT_Y - 0.06, 0.01);
      shadow.renderOrder = 2;
      group.add(shadow);

      const frame = new THREE.Mesh(frameGeo, frameMat);
      frame.position.set(0, PRINT_Y, 0.045);
      group.add(frame);

      const plane = new THREE.Mesh(printGeo, this.printMaterials[slot.printIndex]);
      plane.position.set(0, PRINT_Y, 0.077);
      plane.userData.slot = slot;
      group.add(plane);

      const label = new THREE.Mesh(labelGeo, labelMaterials[slot.printIndex]);
      label.position.set(-PRINT_W / 2 + 0.46, PRINT_Y - PRINT_H / 2 - 0.42, 0.02);
      label.renderOrder = 3;
      group.add(label);

      this.scene.add(group);
      this.printMeshes.push(plane);
      this.records.push({ slot, plane, group });
    }
  }

  private loadArtworkSheet(): void {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const applySheetTexture = (baseTexture: THREE.Texture) => {
      if (this.disposed) {
        baseTexture.dispose();
        return;
      }
      baseTexture.colorSpace = THREE.SRGBColorSpace;
      baseTexture.anisotropy = maxAniso;
      baseTexture.wrapS = THREE.ClampToEdgeWrapping;
      baseTexture.wrapT = THREE.ClampToEdgeWrapping;
      this.disposableTextures.push(baseTexture);

      for (let i = 0; i < PRINTS.length; i++) {
        const cloned = baseTexture.clone();
        const uv = getWebGLUVTransform(i);
        cloned.repeat.set(uv.repeatX, uv.repeatY);
        cloned.offset.set(uv.offsetX, uv.offsetY);
        cloned.colorSpace = THREE.SRGBColorSpace;
        cloned.anisotropy = maxAniso;
        cloned.needsUpdate = true;
        this.disposableTextures.push(cloned);

        const mat = this.printMaterials[i];
        mat.color.setHex(0xffffff);
        mat.map = cloned;
        mat.needsUpdate = true;
      }

      this.requestRender();
      this.callbacks.onArtLoaded();
    };

    loader.load(
      ART_SHEET_URL,
      applySheetTexture,
      undefined,
      () => {
        if (!this.disposed) this.callbacks.onArtLoaded();
      },
    );
  }

  public redrawLabels(): void {
    if (this.disposed) return;
    for (let i = 0; i < PRINTS.length; i++) {
      drawLabelCanvas(this.labelCanvases[i], i);
      this.labelTextures[i].needsUpdate = true;
    }
    this.requestRender();
  }

  public startIntro(): void {
    if (this.introStarted || this.disposed) return;
    this.introStarted = true;
    if (this.focusedSlot) return;
    const targetPose = getWalkPose(this.targetTh, this.isPortraitSmallScreen());
    if (this.reducedMotion) {
      this.pose = { ...targetPose };
      this.glide = null;
      this.applyCameraPose();
      this.requestRender();
      return;
    }
    this.glide = {
      from: { ...this.pose },
      to: targetPose,
      startTime: performance.now(),
      duration: INTRO_CAMERA_DURATION * 1000,
      mode: 'intro',
      targetSlot: null,
    };
    this.requestRender();
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
    if (paused) {
      this.updatePill({ visible: false, x: 0, y: 0 });
    } else {
      this.requestRender();
    }
  }

  public stepArrow(direction: 1 | -1): void {
    if (this.isPaused) return;
    const walkOffset = getWalkOffset(this.isPortraitSmallScreen());
    if (this.focusedSlot) {
      const nextTarget = snapNextTarget(this.pose.th + walkOffset, direction, walkOffset);
      this.stepBackTo(nextTarget);
      return;
    }
    if (this.glide && this.glide.mode === 'intro') {
      this.glide = null;
    }
    this.targetTh = snapNextTarget(this.targetTh, direction, walkOffset);
    this.requestRender();
  }

  public focusNearestPrint(printIndex: number): void {
    const slot = findNearestOuterSlot(this.slots, printIndex, this.pose.th);
    this.startFocusGlide(slot);
  }

  public stepBack(): void {
    if (!this.focusedSlot) return;
    const walkOffset = getWalkOffset(this.isPortraitSmallScreen());
    this.stepBackTo(this.pose.th + walkOffset);
  }

  public isFocused(): boolean {
    return this.focusedSlot !== null;
  }

  public getFocusedPrintIndex(): number | null {
    return this.focusedSlot ? this.focusedSlot.printIndex : null;
  }

  public getCurrentTh(): number {
    return this.pose.th;
  }

  private stepBackTo(walkTh: number): void {
    this.focusedSlot = null;
    this.callbacks.onFocusChange(null);
    this.updatePill({ visible: false, x: 0, y: 0 });

    const toPose = getWalkPose(walkTh, this.isPortraitSmallScreen());
    this.targetTh = walkTh;

    if (this.reducedMotion) {
      this.pose = { ...toPose };
      this.glide = null;
      this.applyCameraPose();
      this.requestRender();
      return;
    }

    this.glide = {
      from: { ...this.pose },
      to: toPose,
      startTime: performance.now(),
      duration: FOCUS_GLIDE_DURATION * 1000,
      mode: 'walk',
      targetSlot: null,
    };
    this.requestRender();
  }

  private startFocusGlide(slot: PrintSlot): void {
    const wrappedAngle = nearestAngle(this.pose.th, slot.angle);
    const toPose = getFocusPose(wrappedAngle, slot.wall, this.isPortraitSmallScreen());
    this.focusedSlot = slot;
    this.targetTh = wrappedAngle;
    this.callbacks.onFocusChange(slot);

    if (this.reducedMotion) {
      this.pose = { ...toPose };
      this.glide = null;
      this.applyCameraPose();
      this.requestRender();
      this.refreshSmallScreenPill();
      return;
    }

    this.glide = {
      from: { ...this.pose },
      to: toPose,
      startTime: performance.now(),
      duration: FOCUS_GLIDE_DURATION * 1000,
      mode: 'focus',
      targetSlot: slot,
    };
    this.requestRender();
  }

  private getRecordBySlot(slot: PrintSlot): PrintMeshRecord | undefined {
    return this.records.find((r) => r.slot.id === slot.id);
  }

  public getSlotScreenRect(slot: PrintSlot): ScreenRect | null {
    const record = this.getRecordBySlot(slot);
    if (!record) return null;
    record.plane.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);

    const hw = PRINT_W / 2;
    const hh = PRINT_H / 2;
    const corners = this.scratchCorners;
    corners[0].set(-hw, -hh, 0);
    corners[1].set(hw, -hh, 0);
    corners[2].set(hw, hh, 0);
    corners[3].set(-hw, hh, 0);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < 4; i++) {
      corners[i].applyMatrix4(record.plane.matrixWorld);
      corners[i].project(this.camera);
      const sx = ((corners[i].x + 1) * 0.5) * vw;
      const sy = ((1 - corners[i].y) * 0.5) * vh;
      if (sx < minX) minX = sx;
      if (sx > maxX) maxX = sx;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }

    return {
      left: minX,
      top: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }

  private refreshSmallScreenPill(): void {
    if (!this.isSmallScreen || !this.focusedSlot || this.isPaused) return;
    const rect = this.getSlotScreenRect(this.focusedSlot);
    if (!rect) return;
    this.updatePill({
      visible: true,
      x: rect.left + rect.width * 0.5,
      y: rect.top + rect.height * 0.55,
    });
  }

  private updatePill(next: PillState): void {
    if (
      next.visible === this.lastPill.visible &&
      Math.abs(next.x - this.lastPill.x) < 0.5 &&
      Math.abs(next.y - this.lastPill.y) < 0.5
    ) {
      return;
    }
    this.lastPill = next;
    this.callbacks.onPillChange(next);
  }

  private setCursor(cursor: 'grab' | 'grabbing' | 'pointer'): void {
    if (cursor === this.currentCursor) return;
    this.currentCursor = cursor;
    this.callbacks.onCursorChange(cursor);
  }

  private raycastAt(clientX: number, clientY: number): PrintSlot | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.printMeshes, false);
    if (hits.length === 0) return null;
    return (hits[0].object.userData.slot as PrintSlot) ?? null;
  }

  private onWheel = (e: WheelEvent): void => {
    if (this.isPaused) return;
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 33;
    else if (e.deltaMode === 2) dy *= window.innerHeight;

    if (this.focusedSlot) {
      this.stepBack();
      return;
    }
    if (this.glide && this.glide.mode === 'intro') {
      this.glide = null;
    }
    this.targetTh += -dy * 0.0016;
    this.requestRender();
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.isPaused || e.button !== 0) return;
    this.pointerDown = true;
    this.isDragging = false;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.downTargetTh = this.targetTh;
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.isPaused) return;
    this.lastPointerClientX = e.clientX;
    this.lastPointerClientY = e.clientY;

    if (this.pointerDown) {
      const dx = e.clientX - this.downX;
      const dy = e.clientY - this.downY;
      if (!this.isDragging && Math.hypot(dx, dy) > 6) {
        this.isDragging = true;
        this.setCursor('grabbing');
        if (this.focusedSlot) {
          this.stepBack();
          this.downTargetTh = this.targetTh;
          this.downX = e.clientX;
          this.downY = e.clientY;
        }
        if (this.glide && this.glide.mode === 'intro') {
          this.glide = null;
        }
      }
      if (this.isDragging) {
        const curDx = e.clientX - this.downX;
        const curDy = e.clientY - this.downY;
        const dominant = Math.abs(curDx) > Math.abs(curDy) ? curDx : curDy;
        const factor = this.isSmallScreen ? 0.0042 : 0.0022;
        this.targetTh = this.downTargetTh + dominant * factor;
        this.requestRender();
        return;
      }
    }

    // Hover raycasting (throttled to ~30Hz on desktop)
    if (this.isSmallScreen) return;
    const now = performance.now();
    if (now - this.lastHoverRaycast < 32) {
      if (this.focusedSlot && this.hoveredSlotId === this.focusedSlot.id) {
        this.updatePill({ visible: true, x: e.clientX, y: e.clientY });
      }
      return;
    }
    this.lastHoverRaycast = now;

    const hit = this.raycastAt(e.clientX, e.clientY);
    this.hoveredSlotId = hit ? hit.id : null;
    this.setCursor(hit ? 'pointer' : 'grab');

    if (this.focusedSlot && hit && hit.id === this.focusedSlot.id) {
      this.updatePill({ visible: true, x: e.clientX, y: e.clientY });
    } else {
      this.updatePill({ visible: false, x: e.clientX, y: e.clientY });
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.pointerDown) return;
    this.pointerDown = false;
    try {
      this.renderer.domElement.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (this.isDragging) {
      this.isDragging = false;
      this.setCursor('grab');
      return;
    }

    if (this.isPaused) return;
    const hit = this.raycastAt(e.clientX, e.clientY);
    if (hit) {
      if (this.focusedSlot && hit.id === this.focusedSlot.id) {
        const rect = this.getSlotScreenRect(hit) ?? {
          left: window.innerWidth * 0.35,
          top: window.innerHeight * 0.15,
          width: window.innerWidth * 0.3,
          height: window.innerHeight * 0.55,
        };
        this.updatePill({ visible: false, x: 0, y: 0 });
        this.callbacks.onOpenPrint(hit.printIndex, rect);
      } else {
        this.startFocusGlide(hit);
      }
    } else if (this.focusedSlot) {
      this.stepBack();
    }
  };

  private onPointerCancel = (): void => {
    this.pointerDown = false;
    this.isDragging = false;
    this.setCursor('grab');
  };

  private onPointerLeave = (): void => {
    if (!this.isSmallScreen) {
      this.hoveredSlotId = null;
      this.updatePill({ visible: false, x: 0, y: 0 });
      if (!this.isDragging) this.setCursor('grab');
    }
  };

  private onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.isSmallScreen = this.smallScreenMql.matches;
    this.camera.fov = width >= height ? 56 : 70;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.setSize(width, height);

    // Update target pose height/radius for new viewport orientation
    if (!this.glide) {
      if (this.focusedSlot) {
        this.pose = getFocusPose(
          this.pose.th,
          this.focusedSlot.wall,
          this.isPortraitSmallScreen(),
        );
      } else {
        const wPose = getWalkPose(this.pose.th, this.isPortraitSmallScreen());
        this.pose.r = wPose.r;
        this.pose.yaw = wPose.yaw;
        this.pose.y = wPose.y;
        this.pose.pitch = wPose.pitch;
      }
    }

    this.applyCameraPose();
    this.requestRender();
    this.refreshSmallScreenPill();
  };

  private onReducedMotionChange = (): void => {
    this.reducedMotion = this.reducedMotionMql.matches;
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointercancel', this.onPointerCancel);
    dom.addEventListener('pointerleave', this.onPointerLeave);
    window.addEventListener('resize', this.onResize);
    this.reducedMotionMql.addEventListener('change', this.onReducedMotionChange);
  }

  private applyCameraPose(): void {
    const { position, lookAt } = computeCameraVectors(this.pose);
    this.camera.position.set(position[0], position[1], position[2]);
    this.camera.lookAt(lookAt[0], lookAt[1], lookAt[2]);
  }

  private stepSimulation(now: number): boolean {
    const dt =
      this.lastFrameTime > 0
        ? Math.min(0.1, Math.max(0.001, (now - this.lastFrameTime) / 1000))
        : 0.016;
    this.lastFrameTime = now;

    if (this.glide) {
      const elapsed = now - this.glide.startTime;
      const t = this.glide.duration <= 0 ? 1 : Math.min(1, elapsed / this.glide.duration);

      if (this.glide.mode === 'intro') {
        const e = easeOutExpo(t);
        this.pose.th = this.glide.from.th + (this.glide.to.th - this.glide.from.th) * e;
        this.pose.r = this.glide.from.r + (this.glide.to.r - this.glide.from.r) * e;
        this.pose.yaw = this.glide.to.yaw;
        this.pose.y = this.glide.to.y;
        this.pose.pitch = this.glide.to.pitch;
      } else {
        this.pose = interpolateFocusPose(this.glide.from, this.glide.to, t);
      }

      if (t >= 1) {
        const finishedMode = this.glide.mode;
        this.pose = { ...this.glide.to };
        this.glide = null;
        if (finishedMode === 'focus') {
          this.refreshSmallScreenPill();
          if (!this.isSmallScreen && this.lastPointerClientX > 0) {
            const hit = this.raycastAt(this.lastPointerClientX, this.lastPointerClientY);
            if (this.focusedSlot && hit && hit.id === this.focusedSlot.id) {
              this.hoveredSlotId = hit.id;
              this.updatePill({
                visible: true,
                x: this.lastPointerClientX,
                y: this.lastPointerClientY,
              });
            }
          }
        }
      }
      this.applyCameraPose();
      this.callbacks.onWalkProgress?.(this.pose.th);
      return this.glide !== null;
    }

    if (!this.focusedSlot) {
      const diff = this.targetTh - this.pose.th;
      if (Math.abs(diff) > 0.00008) {
        this.pose.th = smoothWalkStep(
          this.pose.th,
          this.targetTh,
          dt,
          this.reducedMotion,
        );
        const walkTarget = getWalkPose(this.pose.th, this.isPortraitSmallScreen());
        this.pose.r = walkTarget.r;
        this.pose.yaw = walkTarget.yaw;
        this.pose.y = walkTarget.y;
        this.pose.pitch = walkTarget.pitch;
        this.applyCameraPose();
        this.callbacks.onWalkProgress?.(this.pose.th);
        return Math.abs(this.targetTh - this.pose.th) > 0.00008;
      } else if (diff !== 0) {
        this.pose.th = this.targetTh;
        this.applyCameraPose();
      }
    } else if (this.isSmallScreen) {
      this.refreshSmallScreenPill();
    }

    return false;
  }

  private afterSoftwareDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 60);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 60);
    }
  }

  public requestRender(): void {
    if (this.disposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = window.requestAnimationFrame((now) => {
      if (this.disposed) return;
      this.renderDirty = false;
      const keepAnimating = this.stepSimulation(now);
      this.renderer.render(this.scene, this.camera);

      const finish = () => {
        if (this.disposed) return;
        this.renderBusy = false;
        if (keepAnimating || this.renderDirty) {
          this.requestRender();
        } else {
          this.lastFrameTime = 0;
        }
      };

      if (this.isSoftwareGl) {
        this.afterSoftwareDraw(finish);
      } else {
        finish();
      }
    });
  }

  public dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    const dom = this.renderer.domElement;
    dom.removeEventListener('wheel', this.onWheel);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointercancel', this.onPointerCancel);
    dom.removeEventListener('pointerleave', this.onPointerLeave);
    window.removeEventListener('resize', this.onResize);
    this.reducedMotionMql.removeEventListener('change', this.onReducedMotionChange);

    for (const geo of this.disposableGeometries) geo.dispose();
    for (const mat of this.disposableMaterials) mat.dispose();
    for (const tex of this.disposableTextures) tex.dispose();
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
