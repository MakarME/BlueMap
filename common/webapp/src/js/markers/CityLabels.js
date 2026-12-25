import {ShapeUtils} from "three";
export function chooseCities(ordered, previous) {
    const grid = Object.create(null), shown = new Set();
    next: for (const a of ordered) {
        if (!a.visible || !a.size?.width || Math.max(Math.abs(a.x), Math.abs(a.y)) > Number.MAX_SAFE_INTEGER) continue;
        const cells = [], gap = previous?.has(a.id) ? 3 : 6, w = a.size.width / 2 + gap, h = a.size.height / 2 + gap;
        for (let x = Math.floor((a.x - w) / 128); x <= (a.x + w) / 128; x++)
            for (let y = Math.floor((a.y - h) / 64); y <= (a.y + h) / 64; y++) {
                const cell = grid[x + "," + y] ??= [];
                if (cell.some(b => Math.abs(a.x - b.x) < w + b.size.width / 2 &&
                                   Math.abs(a.y - b.y) < h + b.size.height / 2)) continue next;
                cells.push(cell);
            }
        for (const cell of cells) cell.push(a);
        shown.add(a.id);
    }
    return shown;
}
export function updateCities(root) {
    const old = root.cities?.boxes, boxes = new Map(), areas = new Map(), area = ring => Math.abs(ShapeUtils.area(ring.getPoints()));
    for (const layer of ["ff-borders", "ff-culture"])
        root.markerSets.get(layer)?.markers.forEach(({fill}, id) => {
            const shape = fill?.geometry.parameters.shapes, city = id.slice(0, 36);
            if (shape) areas.set(city, (areas.get(city) || 0) + (fill.geometry.userData.cityArea ??=
                shape.holes.reduce((sum, hole) => sum - area(hole), area(shape))));
        });
    root.cityObserver ??= new ResizeObserver(entries => {
        for (const e of entries) root.cities.boxes.get(e.target).size = e.contentRect;
        root.cities.layout();
    });
    root.markerSets.get("ff-cities")?.markers.forEach((m, id) => {
        if (m.data.type !== "html" || !m.element.classList.contains("ff-city-name")) return;
        const el = m.elementObject.element;
        if (!old?.has(el)) { el.style.display = ""; root.cityObserver.observe(el); }
        boxes.set(el, {...old?.get(el), id, el, area: areas.get(id.slice(0, 36)) || 0});
    });
    if (old?.size === boxes.size && [...boxes.values()].every(b => old.get(b.el)?.area === b.area)) return;
    for (const el of old?.keys() ?? []) if (!boxes.has(el)) {
        root.cityObserver.unobserve(el);
        el.style.visibility = "";
    }
    const ordered = [...boxes.values()].sort((a, b) => b.area - a.area || a.id.localeCompare(b.id));
    root.cities = {boxes, dirty: true, shown: root.cities?.shown, layout() {
        this.shown = chooseCities(ordered, this.shown);
        for (const a of ordered) a.el.style.visibility = this.shown.has(a.id) ? "" : "hidden";
        this.dirty = false;
    }};
}
