import {BoxGeometry, CanvasTexture, Group, MathUtils, Mesh, NearestFilter, ShaderMaterial, Vector3} from "three";
import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";
import {HIRES_VERTEX_SHADER} from "../map/hires/HiresVertexShader.js";
import {HIRES_FRAGMENT_SHADER} from "../map/hires/HiresFragmentShader.js";

// BoxGeometry face order +X, -X, +Y, -Y, +Z (front), -Z. Skin origin is top left.
function part(w, h, d, y, u, v, outerU, outerV) {
    function box(x, z, extra) {
        const geometry = new BoxGeometry(w + extra, h + extra, d + extra).translate(0, y, 0);
        const uv = geometry.attributes.uv;
        let i = 0;
        function face(left, top, width, height) {
            for (let j = 0; j < 4; j++)
                uv.setXY(i++, (x + left + (j % 2) * width) / 64, (z + top + (j >> 1) * height) / 64);
        }
        face(d + w, d, d, h);
        face(0, d, d, h);
        face(d, 0, w, d);
        face(d + w, d, w, -d);
        face(d, d, w, h);
        face(2 * d + w, d, w, h);
        return geometry;
    }
    return mergeGeometries([box(u, v, 0), box(outerU, outerV, h === 8 ? 1 : 0.5)]);
}

function parts(arm) {
    return [
        part(8, 8, 8, 4, 0, 0, 32, 0), part(8, 12, 4, -6, 16, 16, 16, 32),
        part(arm, 12, 4, -4, 40, 16, 40, 32), part(arm, 12, 4, -4, 32, 48, 48, 48),
        part(4, 12, 4, -6, 0, 16, 0, 32), part(4, 12, 4, -6, 16, 48, 0, 48)
    ];
}

function canvas() {
    const skin = document.createElement("canvas");
    skin.width = skin.height = 64;
    return skin.getContext("2d");
}

let fallback;
async function defaultSkin() {
    const ctx = canvas();
    for (const [x,y,w,color] of [[0,0,32,"#ad795e"], [16,16,24,"#16aaaa"], [0,16,16,"#444087"],
        [16,48,16,"#444087"], [40,16,16,"#ad795e"], [32,48,16,"#ad795e"]]) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, w, 16);
    }
    const face = new Image();
    face.src = "assets/steve.png";
    await face.decode().catch(() => {});
    if (face.naturalWidth) ctx.drawImage(face, 8, 8, 8, 8);
    return ctx;
}

async function decode(bytes) {
    const header = new DataView(bytes.buffer);
    if (header.getUint32(0) !== 0x89504e47 || header.getUint32(16) !== 64 || header.getUint32(20) !== 64)
        throw new Error("Invalid player skin");
    const image = await createImageBitmap(new Blob([bytes], {type: "image/png"}));
    const ctx = canvas();
    ctx.drawImage(image, 0, 0);
    image.close();
    return ctx;
}

function hide({marker, model}) {
    if (!model.parent) return;
    model.removeFromParent();
    marker.playerHeadElement.hidden = false;
    marker.elementObject.anchor.y = 0;
    marker.elementObject.position.set(0, 0, 0);
}

export class PlayerFigures extends Group {
    constructor(root, uniforms) {
        super();
        this.root = root;
        this.uniforms = uniforms;
        this.players = new Map();
        this.geometry = new Map();
        this.near = [];
        this.feet = new Vector3();
        this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
        this.loading = 0;
    }

    raycast() { return false; } // Skip the entire subtree.

    async load(f) {
        const {signal} = f.request = new AbortController();
        this.loading++;
        try {
            let ctx, bytes;
            try {
                const url = `${this.root}/assets/playerskins/${f.marker.data.playerUuid}.png`;
                const response = await fetch(url, {cache: "no-cache", signal});
                if (!response.ok || response.status === 204) throw new Error("Missing player skin");
                bytes = new Uint8Array(await response.arrayBuffer());
                if (bytes.length === f.bytes?.length && bytes.every((b,i) => b === f.bytes[i])) return;
                ctx = await decode(bytes);
            } catch {
                if (signal.aborted) return;
                ctx = await (fallback ??= defaultSkin());
                bytes = null;
            }
            if (signal.aborted || !f.marker.parent || ctx.canvas === f.texture?.image) return;
            const arm = ctx.getImageData(54, 20, 1, 1).data[3] === 0 ? 3 : 4;
            if (!this.geometry.has(arm)) this.geometry.set(arm, parts(arm));
            if (f.texture && bytes) {
                const {data, playerHeadElement} = f.marker;
                data.playerHead = data.playerHead.split("?")[0] + `?v=${Date.now()}`;
                playerHeadElement.src = data.playerHead;
            }
            f.bytes = bytes;
            f.texture?.dispose();
            f.texture = new CanvasTexture(ctx.canvas);
            f.texture.magFilter = f.texture.minFilter = NearestFilter;
            f.texture.flipY = f.texture.generateMipmaps = false;
            f.material ??= new ShaderMaterial({
                defines: {PLAYER_FIGURE: 1}, vertexShader: HIRES_VERTEX_SHADER, fragmentShader: HIRES_FRAGMENT_SHADER,
                uniforms: {...this.uniforms, animationFrameHeight: {value: 1}, textureImage: {value: null}}
            });
            f.material.uniforms.textureImage.value = f.texture;
            const offset = 4 + arm / 2;
            this.geometry.get(arm).forEach((geometry, i) => {
                if (!f.model.children[i]) f.model.add(new Mesh(geometry, f.material));
                const mesh = f.model.children[i];
                mesh.geometry = geometry;
                mesh.position.set([0, 0, -offset, offset, -2, 2][i], [24, 24, 22, 22, 12, 12][i], 0);
            });
        } finally {
            this.loading--;
            f.request = null;
            f.next = signal.aborted ? 0 : performance.now() + 60000;
        }
    }

    positionOf(marker) {
        if (this.reduced.matches) return this.feet.copy(marker.figureTarget.position);
        this.feet.copy(marker.position).y -= 1.8;
        return this.feet;
    }

    update(set, controls, delta) {
        const {near, players} = this, now = performance.now();
        const {ortho, angle, distance, camera, position} = controls;
        near.length = 0;
        if (set?.visible && distance < 1000 && !(ortho && angle === 0)) {
            for (const marker of set.markers.values()) {
                if (!marker.visible || !marker.figureTarget) continue;
                const keep = players.get(marker)?.selected;
                const range = this.positionOf(marker).distanceTo(ortho ? position : camera.position);
                const zoom = ortho ? distance : range;
                if (keep ? zoom > 66 : zoom >= 60) continue;
                // Keep a bounded shortlist, favouring incumbents by the same 66/60 ratio.
                marker.figureRank = keep ? range / 1.1 : range;
                let i = near.length;
                while (i && near[i - 1].figureRank > marker.figureRank) {
                    near[i] = near[i - 1];
                    i--;
                }
                if (i < 32) near[i] = marker;
                if (near.length > 32) near.pop();
            }
        }
        for (const f of players.values()) {
            f.selected = near.includes(f.marker);
            if (f.selected) continue;
            hide(f);
            f.request?.abort();
            if (f.marker.parent !== set || now - f.last >= 60000) this.release(f);
        }
        for (const marker of near) {
            let f = players.get(marker);
            if (!f) {
                f = {marker, model: new Group(), next: 0, phase: 0, selected: true};
                f.model.scale.setScalar(0.9375 / 16);
                players.set(marker, f);
            }
            f.last = now;
            if (!f.request && now >= f.next && this.loading < 4) this.load(f);
            if (!f.texture) continue;

            const {model} = f, feet = this.positionOf(marker), reduced = this.reduced.matches;
            const {yaw, pitch} = reduced ? marker.figureTarget.rotation : marker.data.rotation;
            const step = reduced || !model.parent ? 0 : Math.hypot(feet.x - model.position.x, feet.z - model.position.z);
            f.phase += step * 3;
            const swing = Math.sin(f.phase) * Math.min(0.8, step * 150 / Math.max(delta, 1));
            model.position.copy(feet);
            model.rotation.y = -yaw * MathUtils.DEG2RAD;
            const [head, , rightArm, leftArm, rightLeg, leftLeg] = model.children;
            head.rotation.x = pitch * MathUtils.DEG2RAD;
            rightArm.rotation.x = leftLeg.rotation.x = swing;
            leftArm.rotation.x = rightLeg.rotation.x = -swing;
            if (!model.parent) {
                this.add(model);
                marker.playerHeadElement.hidden = true;
                marker.elementObject.anchor.y = 16;
            }
            marker.elementObject.position.subVectors(feet, marker.position).y += 2.1;
        }
    }

    release(f) {
        f.request?.abort();
        hide(f);
        f.texture?.dispose();
        f.material?.dispose();
        this.players.delete(f.marker);
    }

    dispose() {
        this.removeFromParent();
        for (const f of this.players.values()) this.release(f);
        for (const parts of this.geometry.values()) for (const geometry of parts) geometry.dispose();
        this.geometry.clear();
        this.near.length = 0;
    }
}
