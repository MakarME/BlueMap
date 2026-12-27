import {BoxGeometry, BufferGeometry, DataTexture, Euler, Float32BufferAttribute, Group, InstancedMesh, Matrix4, NearestFilter,
    ShaderMaterial, Texture, Vector3} from "three";
import {HIRES_VERTEX_SHADER} from "./hires/HiresVertexShader.js";
import {HIRES_FRAGMENT_SHADER} from "./hires/HiresFragmentShader.js";

const directions = ["north", "east", "south", "west"];
const limit = 2000;

function check(valid) {
    if (!valid) throw new Error("Invalid station data");
}

async function json(url, signal) {
    const response = await fetch(url, {signal});
    check(response.ok);
    return response.json();
}

const record = value => value && typeof value === "object" && !Array.isArray(value);
const finiteFloat = v => typeof v === "number" && Number.isFinite(Math.fround(v));
const tuple = (a, n) => Array.isArray(a) && a.length === n && a.every(finiteFloat);

async function modelParts({textures, elements}) {
    check(record(textures) && Array.isArray(elements));
    const parts = new Map();
    for (const {from, to, faces, rotation: transform} of elements) {
        check(tuple(from, 3) && tuple(to, 3) && record(faces));
        check(from.every((v, i) => v <= to[i]));
        const [x,y,z] = from, [X,Y,Z] = to;
        // Minecraft UVs start at top left and follow the outward winding.
        const corners = {
            north: [[X,Y,z], [X,y,z], [x,y,z], [x,Y,z]],
            east:  [[X,Y,Z], [X,y,Z], [X,y,z], [X,Y,z]],
            south: [[x,Y,Z], [x,y,Z], [X,y,Z], [X,Y,Z]],
            west:  [[x,Y,z], [x,y,z], [x,y,Z], [x,Y,Z]],
            up:    [[x,Y,z], [x,Y,Z], [X,Y,Z], [X,Y,z]],
            down:  [[x,y,Z], [x,y,z], [X,y,z], [X,y,Z]]
        };
        if (transform !== undefined) {
            const {origin, x, y, z} = transform;
            check(tuple(origin, 3) && [x,y,z].every(Number.isFinite));
            const pivot = new Vector3(...origin);
            const radians = Math.PI / 180;
            const angles = new Euler(x * radians, y * radians, z * radians, "ZYX");
            for (const face of Object.values(corners)) {
                for (const corner of face) {
                    new Vector3(...corner).sub(pivot).applyEuler(angles).add(pivot).toArray(corner);
                    check(corner.every(finiteFloat));
                }
            }
        }
        for (const [side, {uv, texture, rotation = 0}] of Object.entries(faces)) {
            check(Object.hasOwn(corners, side) && tuple(uv, 4) && uv.every(v => v >= 0 && v <= 16));
            check([0,90,180,270].includes(rotation) && typeof texture === "string" && Object.hasOwn(textures, texture));
            if (!parts.has(texture)) {
                const src = textures[texture];
                check(typeof src === "string" && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(src));
                const image = new Image();
                image.src = src;
                parts.set(texture, {image, positions: [], uvs: []});
            }
            const {positions, uvs} = parts.get(texture);
            const [u,v,U,V] = uv;
            const coords = [[u,v], [u,V], [U,V], [U,v]];
            for (const i of [0,1,2,0,2,3]) {
                positions.push(...corners[side][i]);
                uvs.push(...coords[(i + rotation / 90) % 4]);
            }
        }
    }
    check(parts.size);
    await Promise.all(Array.from(parts.values(), part => part.image.decode()));
    return parts;
}

async function loadModels(url, signal) {
    const data = await json(url, signal);
    check(record(data));
    const result = new Map();
    for (const [kind, model] of Object.entries(data)) {
        signal.throwIfAborted();
        const name = model?.name;
        const label = typeof name === "string" && name.trim() && name.length <= 100 ? name : kind;
        let parts = null;
        try { parts = await modelParts(model); } catch { /* Use the fallback cube. */ }
        result.set(kind, {name: label, parts});
    }
    signal.throwIfAborted();
    return result;
}

function createMesh({parts, name}, uniforms) {
    const geometry = parts ? new BufferGeometry() : new BoxGeometry().translate(0, 0.5, 0);
    const positions = [], uvs = [], materials = [];
    for (const part of parts?.values() ?? [null]) {
        if (part) {
            geometry.addGroup(positions.length / 3, part.positions.length / 3, materials.length);
            for (const p of part.positions) positions.push(p / 16);
            for (const v of part.uvs) uvs.push(v / 16);
        }
        const texture = part ? new Texture(part.image) : new DataTexture(new Uint8Array([211,211,211,255]), 1, 1);
        texture.magFilter = texture.minFilter = NearestFilter;
        texture.flipY = texture.generateMipmaps = false;
        texture.needsUpdate = true;
        materials.push(new ShaderMaterial({
            vertexShader: HIRES_VERTEX_SHADER, fragmentShader: HIRES_FRAGMENT_SHADER,
            uniforms: {...uniforms, textureImage: {value: texture}, animationFrameHeight: {value: 1}}
        }));
    }
    if (parts) {
        geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
        geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
        geometry.translate(-0.5, 0, -0.5);
        geometry.computeVertexNormals();
    } else {
        geometry.clearGroups();
        geometry.addGroup(0, geometry.index.count, 0);
    }
    const mesh = new InstancedMesh(geometry, materials, limit);
    mesh.stations = [];
    mesh.raycast = (raycaster, intersects) => {
        const hits = [];
        InstancedMesh.prototype.raycast.call(mesh, raycaster, hits);
        const focus = uniforms.stationFocus.value.clone().add(mesh.parent.position);
        for (const hit of hits) {
            const station = mesh.stations[hit.instanceId];
            // Match the shader's distance cutoff between rebuilds.
            if (focus.distanceToSquared(station) > 160 ** 2) continue;
            hit.station = station;
            hit.stationName = name;
            intersects.push(hit);
        }
    };
    mesh.count = 0;
    return mesh;
}

function indexStations(stations, kinds) {
    check(Array.isArray(stations));
    const chunks = new Map();
    let skipped = 0;
    for (const row of stations.slice(0, 50000)) {
        const [kind,x,y,z,facing] = Array.isArray(row) && row.length === 5 ? row : [];
        const turn = directions.indexOf(facing);
        if (!kinds.has(kind) || turn < 0 || ![x,y,z].every(Number.isInteger)
            || Math.abs(x) > 30000000 || Math.abs(z) > 30000000 || Math.abs(y) > 2048) {
            skipped++;
            continue;
        }
        const key = `${x >> 4},${z >> 4}`;
        if (!chunks.has(key)) chunks.set(key, []);
        chunks.get(key).push({kind, x, y, z, turn});
    }
    if (skipped) console.debug("Skipped invalid stations", skipped);
    return chunks;
}

export class StationLayer extends Group {
    constructor(root, uniforms) {
        super();
        this.root = root;
        this.uniforms = {...uniforms, stationFocus: {value: new Vector3()}};
        this.meshes = new Map();
    }

    async load(version, models) {
        this.request?.controller.abort();
        if (models !== this.request?.models) {
            this.chunks = null;
            this.disposeMeshes();
            this.models = null;
        }
        const controller = new AbortController();
        this.request = {version, models, controller};
        const {signal} = controller;
        try {
            const [kinds, data] = await Promise.all([
                loadModels(`${this.root}/assets/ff-block-models.json?v=${models}`, signal),
                json(`${this.root}/assets/ff-stations.json?v=${version}`, signal)
            ]);
            if (signal.aborted) return;
            this.chunks = indexStations(data.stations, kinds);
            this.models = kinds;
            this.center = null;
        } catch (error) {
            if (signal.aborted) return;
            controller.abort();
            console.debug("Failed to load stations", error);
        }
    }

    update(set, controls) {
        const version = set?.stationVersion;
        const models = set?.stationModels;
        this.visible = false;
        if (set?.visible !== true || controls.distance >= 250) return;
        if (![version, models].every(v => typeof v === "string" && /^[0-9a-f]{16}$/.test(v))) return;
        if (version !== this.request?.version || models !== this.request.models) this.load(version, models);
        if (!this.chunks) return;
        const point = controls.distance === 0 ? controls.camera.position : controls.position;
        try {
            if (!this.center || this.center.distanceToSquared(point) > 16 ** 2) this.rebuild(point);
            this.uniforms.stationFocus.value.subVectors(point, this.position);
            this.visible = true;
        } catch (error) {
            this.chunks = null;
            console.debug("Failed to draw stations", error);
        }
    }

    rebuild(point) {
        this.center = point.clone();
        const near = [];
        const cx = Math.floor(point.x / 16), cz = Math.floor(point.z / 16);
        for (let dx = -10; dx <= 10; dx++) for (let dz = -10; dz <= 10; dz++) {
            for (const station of this.chunks.get(`${cx + dx},${cz + dz}`) ?? []) {
                station.d2 = point.distanceToSquared(station);
                if (station.d2 <= 160 ** 2) near.push(station);
            }
        }
        near.sort((a,b) => a.d2 - b.d2);
        // Keep float instance translations local even at the world border.
        this.position.set(Math.floor(point.x), 0, Math.floor(point.z));
        for (const mesh of this.children) {
            mesh.count = 0;
            mesh.stations.length = 0;
        }
        const matrix = new Matrix4();
        for (const station of near.slice(0, limit)) {
            const {kind,x,y,z,turn} = station;
            let mesh = this.meshes.get(kind);
            if (!mesh) {
                mesh = createMesh(this.models.get(kind), this.uniforms);
                this.meshes.set(kind, mesh);
                this.add(mesh);
            }
            matrix.makeRotationY(-turn * Math.PI / 2);
            matrix.setPosition(x + 0.5 - this.position.x, y, z + 0.5 - this.position.z);
            mesh.stations.push(station);
            mesh.setMatrixAt(mesh.count++, matrix);
        }
        for (const mesh of this.children) {
            mesh.visible = mesh.count > 0;
            mesh.instanceMatrix.needsUpdate = true;
            mesh.boundingSphere = null;
        }
    }

    disposeMeshes() {
        for (const mesh of this.children) {
            mesh.dispose();
            mesh.geometry.dispose();
            for (const material of mesh.material) {
                material.uniforms.textureImage.value.dispose();
                material.dispose();
            }
        }
        this.clear();
        this.meshes.clear();
    }

    dispose() {
        this.request?.controller.abort();
        this.removeFromParent();
        this.disposeMeshes();
        this.models = this.chunks = null;
    }
}
