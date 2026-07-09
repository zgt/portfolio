import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { getDeckProgress } from "../lib/deckState";
import { sampleFluidVelocityAt } from "../lib/fluid/fluidReadback";
import { getFluidActions } from "../lib/fluidBus";
import { getMediaEntries } from "../lib/mediaState";
import type { MediaEntry } from "../lib/mediaState";
import { getPointerSnapshot } from "../lib/pointerState";

const TILT_CLAMP = 0.06;
const TILT_DAMP_RATE = 5;
const VELOCITY_TILT_GAIN = 0.0006;
const POINTER_TILT_GAIN = 0.15;
const POINTER_RADIUS = 0.28;
// Raw solver velocities span O(10) at rest to the ±1000 clamp mid-stir, so a
// linear gain can't stay subtle across the range — the shader saturates the
// displacement instead. uRefract is the UV-offset ceiling (fraction of the
// image), uChroma the fixed RGB-split share of that offset.
const REFRACT_STRENGTH = 0.014;
const CHROMA_STRENGTH = 0.35;

// Deck choreography. Each project carries its own stack of cards anchored to
// its `.project-media` rect, so the whole stack rides in and out with the
// section. Card deals are paced by the panel's linear --p progress (see
// deckState.ts): 0.5 is dwelling centered, and card j deals off over the
// window [DEAL_START + j*DEAL_SPACING, +DEAL_WIDTH] — one card per scroll
// beat after center. With two cards the last deal ends at p ≈ 0.715, ~14vh
// of pinned scroll before the panel's sticky releases at p = 0.75 (see
// .panel-project in styles.css), so the emptied section holds centered for
// a beat before it scrolls off.
// Offsets are fractions of the card's world width/height except the Z pair,
// which stays small in absolute world units (px→world mapping is exact only
// at z=0).
const PLACEHOLDER_CARDS = 2;
const DEAL_START = 0.505;
const DEAL_WIDTH = 0.085;
// Spacing exceeds width so each freshly-promoted card lingers at the front
// (~16vh of scroll) before its own deal window opens.
const DEAL_SPACING = 0.125;
const SLOT_Y = 0.11;
const LIFT = 1.05;
const SLOT_Z = 0.12;
const DEAL_Z = 0.25;
const BASE_TILT_X = -0.05;
// Negative: the stack sits page-right, so it angles inward toward the text.
const BASE_TILT_Y = -0.2;
const DEAL_TILT = -0.17;
const DEAL_ROLL = 0.05;
const SLOT_SCALE = 0.03;
const SLOT_SHADE = 0.22;
const DEPTH_RATIO = 0.02;

const TEX_WIDTH = 1024;
const TEX_HEIGHT = 640;
/** In the same green family as PortfolioScene's fluid palette. */
const PLACEHOLDER_COLORS = {
  bgFrom: "#0c2418",
  bgTo: "#123420",
  rule: "rgba(230, 239, 232, 0.14)",
  ruleFaint: "rgba(230, 239, 232, 0.09)",
  index: "rgba(143, 208, 166, 0.88)",
  title: "#e6efe8",
  dot: "rgba(230, 239, 232, 0.24)",
};
/** Card edges/back — dark forest green, same family as the placeholder. */
const EDGE_COLOR = "#0a1f14";

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D uMap;
  uniform sampler2D uVelocity;
  uniform vec2 uScreenOrigin;
  uniform vec2 uScreenScale;
  uniform float uRefract;
  uniform float uChroma;
  uniform float uOpacity;
  uniform float uShade;

  void main() {
    vec2 screenUv = uScreenOrigin + vUv * uScreenScale;
    vec2 flow = texture2D(uVelocity, screenUv).xy;
    float mag = length(flow);
    // Saturating response: ~half strength at |v|=140, asymptotes to uRefract
    // at the solver's velocity clamp so hard stirs can't smear the image.
    vec2 offset = flow * (uRefract / (mag + 140.0));
    vec2 rOff = offset * (1.0 + uChroma);
    vec2 bOff = offset * (1.0 - uChroma);
    vec4 base = texture2D(uMap, vUv + offset);
    float r = texture2D(uMap, vUv + rOff).r;
    float b = texture2D(uMap, vUv + bOff).b;
    gl_FragColor = vec4(r, base.g, b, base.a * uOpacity);
    gl_FragColor.rgb *= uShade;
  }
`;

type CardRuntime = {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  edgeMaterial: THREE.MeshBasicMaterial;
  activeTexture: THREE.Texture;
  /** Live computed style of the anchor element (choreography opacity). */
  style: CSSStyleDeclaration;
  imageUrl?: string;
  loadingImage: boolean;
  disposed: boolean;
};

function clamp01(x: number) {
  return Math.min(1, Math.max(0, x));
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
) {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * A dark forest green "browser-window" placeholder: index, title, a faint
 * rule — evokes an unloaded homepage screenshot without lorem-ipsum noise.
 * Swapped out once (if ever) the card's image loads successfully.
 */
function createPlaceholderTexture(
  entry: MediaEntry,
  card: number,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = TEX_WIDTH;
  canvas.height = TEX_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new THREE.CanvasTexture(canvas);

  const grad = ctx.createLinearGradient(0, 0, TEX_WIDTH, TEX_HEIGHT);
  grad.addColorStop(0, PLACEHOLDER_COLORS.bgFrom);
  grad.addColorStop(1, PLACEHOLDER_COLORS.bgTo);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, TEX_WIDTH, TEX_HEIGHT);

  // Minimal browser-chrome cue: a hairline under a row of muted dots.
  ctx.fillStyle = PLACEHOLDER_COLORS.dot;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(40 + i * 26, 40, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = PLACEHOLDER_COLORS.rule;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 76);
  ctx.lineTo(TEX_WIDTH, 76);
  ctx.stroke();

  ctx.fillStyle = PLACEHOLDER_COLORS.index;
  ctx.font = '600 24px "IBM Plex Mono", ui-monospace, monospace';
  ctx.textBaseline = "alphabetic";
  ctx.fillText(String(entry.index + 1).padStart(2, "0"), 44, 140);

  ctx.fillStyle = PLACEHOLDER_COLORS.title;
  // Numbered per stack position so cards stay tellable apart mid-deal (all
  // faces are near-black until real screenshots land).
  const label = `${entry.title} ${card + 1}`;
  const fontSize = label.length > 16 ? 68 : 88;
  ctx.font = `400 ${fontSize}px "Newsreader", Georgia, serif`;
  const lineHeight = fontSize * 1.08;
  const lines = wrapLines(ctx, label, TEX_WIDTH - 88);
  const blockHeight = lines.length * lineHeight;
  let y = TEX_HEIGHT / 2 - blockHeight / 2 + fontSize * 0.8;
  for (const line of lines) {
    ctx.fillText(line, 44, y);
    y += lineHeight;
  }

  ctx.strokeStyle = PLACEHOLDER_COLORS.ruleFaint;
  ctx.beginPath();
  ctx.moveTo(44, TEX_HEIGHT - 56);
  ctx.lineTo(TEX_WIDTH - 44, TEX_HEIGHT - 56);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function loadImageTexture(
  url: string,
  onLoad: (texture: THREE.Texture) => void,
  onError: () => void,
) {
  const loader = new THREE.TextureLoader();
  loader.load(
    url,
    (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      onLoad(texture);
    },
    undefined,
    // Graceful failure: keep whatever's already bound (the placeholder).
    onError,
  );
}

function disposeCard(group: THREE.Group | null, rt: CardRuntime) {
  group?.remove(rt.mesh);
  rt.material.dispose();
  rt.edgeMaterial.dispose();
  rt.activeTexture.dispose();
  rt.disposed = true;
}

/**
 * Per-project stacked card decks. Each project's `.project-media` anchor
 * carries its own thin-slab stack (one card per screenshot), which rides in
 * and out with the section. Scrolling past the dwell center deals the cards
 * off the top one by one — lift, tilt, fade — with the cards behind sliding
 * forward into the vacated slot, until the stack is empty and the rest of
 * the section scrolls away. Reduced-motion visitors keep the resting stack
 * (deck progress stays at the 0.5 default, before every deal window).
 */
export default function ProjectDeck() {
  const groupRef = useRef<THREE.Group>(null);
  const runtimes = useRef(new Map<string, CardRuntime>());
  const tilts = useRef(new Map<number, { x: number; y: number }>());
  const geometry = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);

  useEffect(() => {
    const group = groupRef.current;
    return () => {
      for (const rt of runtimes.current.values()) disposeCard(group, rt);
      runtimes.current.clear();
      tilts.current.clear();
      geometry.dispose();
    };
  }, [geometry]);

  useFrame((state, delta) => {
    const group = groupRef.current;
    if (!group) return;

    const entries = getMediaEntries();
    const cardCount = (entry: MediaEntry) =>
      entry.images?.length || PLACEHOLDER_CARDS;

    const liveKeys = new Set<string>();
    for (const entry of entries) {
      for (let card = 0; card < cardCount(entry); card++) {
        liveKeys.add(`${entry.index}:${card}`);
      }
    }
    for (const [key, rt] of runtimes.current) {
      if (!liveKeys.has(key)) {
        disposeCard(group, rt);
        runtimes.current.delete(key);
      }
    }
    const liveIndices = new Set(entries.map((entry) => entry.index));
    for (const index of tilts.current.keys()) {
      if (!liveIndices.has(index)) tilts.current.delete(index);
    }

    const { width: cw, height: ch } = state.size;
    if (cw === 0 || ch === 0 || entries.length === 0) return;

    const viewport = state.viewport;
    const velocityTexture = getFluidActions()?.getVelocityTexture() ?? null;
    const pointer = getPointerSnapshot();
    const dampK = 1 - Math.exp(-TILT_DAMP_RATE * delta);

    const zOrder: { mesh: THREE.Mesh; z: number }[] = [];

    for (const entry of entries) {
      const rect = entry.el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      const centerXpx = rect.left + rect.width / 2;
      const centerYpx = rect.top + rect.height / 2;
      const anchorX = (centerXpx / cw - 0.5) * viewport.width;
      const anchorY = -(centerYpx / ch - 0.5) * viewport.height;
      const worldW = (rect.width / cw) * viewport.width;
      const worldH = (rect.height / ch) * viewport.height;

      const originU = rect.left / cw;
      const originV = 1 - (rect.top + rect.height) / ch;
      const scaleU = rect.width / cw;
      const scaleV = rect.height / ch;

      // Damped fluid/pointer tilt, sampled at this deck's rect center and
      // shared by all of its cards.
      const centerU = originU + scaleU / 2;
      const centerV = originV + scaleV / 2;
      const flow = sampleFluidVelocityAt(centerU, centerV);
      const dx = pointer.x - centerU;
      const dy = pointer.y - centerV;
      const dist = Math.hypot(dx, dy);
      const proximity = pointer.active
        ? Math.max(0, 1 - dist / POINTER_RADIUS)
        : 0;
      const targetTiltX = THREE.MathUtils.clamp(
        flow.y * VELOCITY_TILT_GAIN + dy * proximity * POINTER_TILT_GAIN,
        -TILT_CLAMP,
        TILT_CLAMP,
      );
      const targetTiltY = THREE.MathUtils.clamp(
        -flow.x * VELOCITY_TILT_GAIN - dx * proximity * POINTER_TILT_GAIN,
        -TILT_CLAMP,
        TILT_CLAMP,
      );
      let tilt = tilts.current.get(entry.index);
      if (!tilt) {
        tilt = { x: 0, y: 0 };
        tilts.current.set(entry.index, tilt);
      }
      tilt.x += (targetTiltX - tilt.x) * dampK;
      tilt.y += (targetTiltY - tilt.y) * dampK;

      const p = getDeckProgress(entry.index);

      let slot = 0;
      for (let card = 0; card < cardCount(entry); card++) {
        const key = `${entry.index}:${card}`;
        let rt = runtimes.current.get(key);
        if (!rt) {
          const placeholder = createPlaceholderTexture(entry, card);
          const material = new THREE.ShaderMaterial({
            vertexShader,
            fragmentShader,
            depthTest: false,
            depthWrite: false,
            transparent: true,
            uniforms: {
              uMap: { value: placeholder },
              uVelocity: { value: null },
              uScreenOrigin: { value: new THREE.Vector2() },
              uScreenScale: { value: new THREE.Vector2(1, 1) },
              uRefract: { value: REFRACT_STRENGTH },
              uChroma: { value: CHROMA_STRENGTH },
              uOpacity: { value: 1 },
              uShade: { value: 1 },
            },
          });
          const edgeMaterial = new THREE.MeshBasicMaterial({
            color: EDGE_COLOR,
            transparent: true,
            depthTest: false,
            depthWrite: false,
            opacity: 1,
          });
          // BoxGeometry face group order: [+x, -x, +y, -y, +z, -z]. +z is
          // the front face (UVs run 0-1 correctly) and carries the
          // refraction shader; the other five faces share one flat edge
          // material.
          const mesh = new THREE.Mesh(geometry, [
            edgeMaterial,
            edgeMaterial,
            edgeMaterial,
            edgeMaterial,
            material,
            edgeMaterial,
          ]);
          mesh.frustumCulled = false;
          mesh.renderOrder = 1;
          group.add(mesh);
          rt = {
            mesh,
            material,
            edgeMaterial,
            activeTexture: placeholder,
            style: getComputedStyle(entry.el),
            imageUrl: undefined,
            loadingImage: false,
            disposed: false,
          };
          runtimes.current.set(key, rt);
        }

        const image = entry.images?.[card];
        if (image && image !== rt.imageUrl && !rt.loadingImage) {
          rt.imageUrl = image;
          rt.loadingImage = true;
          const target = rt;
          loadImageTexture(
            image,
            (texture) => {
              // The card may have been disposed while the load was in flight.
              if (target.disposed) {
                texture.dispose();
                return;
              }
              target.material.uniforms.uMap.value = texture;
              target.activeTexture.dispose();
              target.activeTexture = texture;
              target.loadingImage = false;
            },
            () => {
              target.loadingImage = false;
            },
          );
        }

        const deal = clamp01(
          (p - (DEAL_START + card * DEAL_SPACING)) / DEAL_WIDTH,
        );
        // Eased flight: linear scrub progress makes the card jerk into
        // motion at the window edge; smoothstep lets it peel off gently.
        // Opacity keeps the raw ramp — its own smoothstep is the easing.
        const glide = smoothstep(0, 1, deal);

        const y = anchorY + slot * SLOT_Y * worldH + glide * LIFT * worldH;
        const z = slot * -SLOT_Z + glide * DEAL_Z;
        const s = 1 - slot * SLOT_SCALE;
        const opacity =
          (parseFloat(rt.style.opacity) || 0) *
          (1 - smoothstep(0.15, 0.85, deal));
        const uShade = 1 - Math.min(slot, 2) * SLOT_SHADE;

        rt.mesh.position.set(anchorX, y, z);
        rt.mesh.rotation.set(
          BASE_TILT_X + glide * DEAL_TILT + tilt.x,
          BASE_TILT_Y + tilt.y,
          glide * DEAL_ROLL,
        );
        rt.mesh.scale.set(worldW * s, worldH * s, worldW * DEPTH_RATIO);

        rt.material.uniforms.uScreenOrigin.value.set(originU, originV);
        rt.material.uniforms.uScreenScale.value.set(scaleU, scaleV);
        rt.material.uniforms.uVelocity.value = velocityTexture;
        rt.material.uniforms.uOpacity.value = opacity;
        rt.material.uniforms.uShade.value = uShade;
        rt.edgeMaterial.opacity = opacity;

        zOrder.push({ mesh: rt.mesh, z });
        slot += 1 - glide;
      }
    }

    // Painter's sort: paint order = renderOrder since depth test is off
    // everywhere. Keep every deck under FluidTextPlanes' renderOrder 2.
    zOrder.sort((a, b) => a.z - b.z);
    zOrder.forEach((item, rank) => {
      item.mesh.renderOrder = 1 + rank * 0.01;
    });
  });

  return <group ref={groupRef} />;
}
