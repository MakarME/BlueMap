import {BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, NearestFilter,
    ShaderMaterial, Texture, Vector3} from "three";
import {HIRES_VERTEX_SHADER} from "./hires/HiresVertexShader.js";
import {HIRES_FRAGMENT_SHADER} from "./hires/HiresFragmentShader.js";

const directions = ["north", "east", "south", "west"];
const limit = 2000;
let models;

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
    for (const {from, to, faces} of elements) {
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

async function loadModels(signal) {
    const data = await json("ff-station-models.json", signal);
    check(record(data));
    const result = new Map();
    for (const [kind, model] of Object.entries(data)) {
        if (kind in Object.prototype || kind === "prototype") continue;
        signal.throwIfAborted();
        try { result.set(kind, await modelParts(model)); } catch { continue; }
    }
    signal.throwIfAborted();
    check(result.size);
    if (result.size !== Object.keys(data).length) console.debug("Skipped invalid station models");
    models = result;
    return result;
}

function createMesh(parts, uniforms) {
    const geometry = new BufferGeometry(), positions = [], uvs = [], materials = [];
    for (const part of parts.values()) {
        geometry.addGroup(positions.length / 3, part.positions.length / 3, materials.length);
        for (const p of part.positions) positions.push(p / 16);
        for (const v of part.uvs) uvs.push(v / 16);
        const texture = new Texture(part.image);
        texture.magFilter = texture.minFilter = NearestFilter;
        texture.flipY = texture.generateMipmaps = false;
        texture.needsUpdate = true;
        materials.push(new ShaderMaterial({
            vertexShader: HIRES_VERTEX_SHADER, fragmentShader: HIRES_FRAGMENT_SHADER,
            uniforms: {...uniforms, textureImage: {value: texture}, animationFrameHeight: {value: 1}}
        }));
    }
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    geometry.translate(-0.5, 0, -0.5);
    geometry.computeVertexNormals();
    const mesh = new InstancedMesh(geometry, materials, limit);
    mesh.raycast = () => {};
    mesh.count = 0;
    return mesh;
}

function indexStations(stations, kinds) {
    check(Array.isArray(stations) && stations.length <= 50000);
    const chunks = new Map();
    let skipped = 0;
    for (const row of stations) {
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
        this.controller = new AbortController();
    }

    async load(version) {
        const request = this.request = {version};
        const {signal} = this.controller;
        try {
            this.modelFile ??= models ?? loadModels(signal);
            const kinds = await this.modelFile;
            if (signal.aborted || request !== this.request) return;
            const data = await json(`${this.root}/assets/ff-stations.json?v=${version}`, signal);
            if (signal.aborted || request !== this.request) return;
            this.chunks = indexStations(data.stations, kinds);
            this.center = null;
        } catch (error) {
            if (signal.aborted || request !== this.request) return;
            this.modelFile = null;
            console.debug("Failed to load stations", error);
        }
    }

    update(set, controls) {
        const version = set?.stationVersion;
        this.visible = false;
        if (set?.visible !== true || controls.distance >= 250) return;
        if (typeof version !== "string" || !/^[0-9a-f]{16}$/.test(version)) return;
        if (version !== this.request?.version) this.load(version);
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
        for (const mesh of this.children) mesh.count = 0;
        const matrix = new Matrix4();
        for (const {kind,x,y,z,turn} of near.slice(0, limit)) {
            let mesh = this.meshes.get(kind);
            if (!mesh) {
                mesh = createMesh(models.get(kind), this.uniforms);
                this.meshes.set(kind, mesh);
                this.add(mesh);
            }
            matrix.makeRotationY(-turn * Math.PI / 2);
            matrix.setPosition(x + 0.5 - this.position.x, y, z + 0.5 - this.position.z);
            mesh.setMatrixAt(mesh.count++, matrix);
        }
        for (const mesh of this.children) {
            mesh.visible = mesh.count > 0;
            mesh.instanceMatrix.needsUpdate = true;
            mesh.boundingSphere = null;
        }
    }

    dispose() {
        this.controller.abort();
        this.removeFromParent();
        for (const mesh of this.children) {
            mesh.dispose();
            mesh.geometry.dispose();
            for (const material of mesh.material) {
                material.uniforms.textureImage.value.dispose();
                material.dispose();
            }
        }
    }
}
