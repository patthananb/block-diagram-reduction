// --------------------------
// Block Diagram Reduction Visualizer
// Implements reduction rules from control systems theory:
// - Rule 1: Series/Cascade: G1·G2
// - Rule 4: Parallel: G1 + G2  
// - Rule 11: Feedback: G/(1 ± GH)
// --------------------------

const GRID = 10;

const state = {
    nodes: [],      // {id, type, x, y, w, h, label, sumInputs:[{id,sign}], highlight}
    wires: [],      // {id, from:{nodeId,portId}, to:{nodeId,portId}}
    sel: { nodeIds: [], wireId: null },
    connecting: null,
    drag: null,
    snap: true,
    view: { scale: 1, panX: 0, panY: 0 },
    panning: null,
    nextId: 1,
    reductionHistory: []
};

// DOM elements
const stage = document.getElementById("stage");
const svg = document.getElementById("wires");
const viewport = document.getElementById("viewport");
const toast = document.getElementById("toast");

const newLabel = document.getElementById("newLabel");
const addBlockBtn = document.getElementById("addBlock");
const addSumBtn = document.getElementById("addSum");
const addTakeoffBtn = document.getElementById("addTakeoff");

const snapToggle = document.getElementById("snapToggle");
const resetViewBtn = document.getElementById("resetView");

const alignLeftBtn = document.getElementById("alignLeft");
const alignRightBtn = document.getElementById("alignRight");
const alignTopBtn = document.getElementById("alignTop");
const alignBottomBtn = document.getElementById("alignBottom");
const alignCenterHBtn = document.getElementById("alignCenterH");
const alignCenterVBtn = document.getElementById("alignCenterV");
const distHBtn = document.getElementById("distH");
const distVBtn = document.getElementById("distV");

const hlSeriesBtn = document.getElementById("hlSeries");
const hlParallelBtn = document.getElementById("hlParallel");
const hlFeedbackBtn = document.getElementById("hlFeedback");
const hlClearBtn = document.getElementById("hlClear");
const reduceSelectedBtn = document.getElementById("reduceSelected");
const equivText = document.getElementById("equivText");

const clearSelBtn = document.getElementById("clearSel");
const clearAllBtn = document.getElementById("clearAll");
const resetWirePathBtn = document.getElementById("resetWirePath");
const rotateBlockBtn = document.getElementById("rotateBlockBtn");

const info = document.getElementById("selectionInfo");
const labelEdit = document.getElementById("labelEdit");

const sumAddInBtn = document.getElementById("sumAddIn");
const sumRemInBtn = document.getElementById("sumRemIn");
const sumInputsHint = document.getElementById("sumInputsHint");
const sumInputsList = document.getElementById("sumInputsList");

const downloadJson = document.getElementById("downloadJson");
const loadJson = document.getElementById("loadJson");

// Wire tool elements
const wireToolBtn = document.getElementById("wireToolBtn");
const cancelWireBtn = document.getElementById("cancelWire");
const wireStatus = document.getElementById("wireStatus");
const wirePreview = document.getElementById("wirePreview");

// ---------- Helpers ----------
function uid(prefix) { return prefix + (state.nextId++); }
function nodeById(id) { return state.nodes.find(n => n.id === id) || null; }
function wireById(id) { return state.wires.find(w => w.id === id) || null; }
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function snapVal(v) { return state.snap ? Math.round(v / GRID) * GRID : v; }

function viewportRect() { return viewport.getBoundingClientRect(); }

function screenToWorld(sx, sy) {
    const r = viewportRect();
    return {
        x: (sx - r.left - state.view.panX) / state.view.scale,
        y: (sy - r.top - state.view.panY) / state.view.scale
    };
}

function applyView() {
    const t = `translate(${state.view.panX}px, ${state.view.panY}px) scale(${state.view.scale})`;
    stage.style.transformOrigin = "0 0";
    svg.style.transformOrigin = "0 0";
    stage.style.transform = t;
    svg.style.transform = t;
}

function showToast(msg, duration = 3000) {
    toast.textContent = msg;
    toast.classList.remove("hidden");
    clearTimeout(toast._timeout);
    toast._timeout = setTimeout(() => toast.classList.add("hidden"), duration);
}

function autosave() {
    localStorage.setItem("block_reduction_v3", JSON.stringify({
        nodes: state.nodes,
        wires: state.wires,
        nextId: state.nextId,
        snap: state.snap,
        view: state.view
    }));
}

function autoload() {
    const raw = localStorage.getItem("block_reduction_v3");
    if (!raw) return false;
    try {
        const obj = JSON.parse(raw);
        if (obj && Array.isArray(obj.nodes) && Array.isArray(obj.wires)) {
            state.nodes = obj.nodes;
            state.wires = obj.wires;
            state.nextId = obj.nextId || 1;
            state.snap = obj.snap ?? true;
            state.view = obj.view || state.view;
            return true;
        }
    } catch (e) { }
    return false;
}

function clearHighlights() {
    state.nodes.forEach(n => n.highlight = false);
}

function setSelection({ nodeIds = null, wireId = null } = {}) {
    if (nodeIds !== null) {
        state.sel.nodeIds = nodeIds;
        state.sel.wireId = null;
    }
    if (wireId !== null) {
        state.sel.wireId = wireId;
        state.sel.nodeIds = [];
    }
    updateInspector();
    updateEquivalent();
    render();
}

function isSelectedNode(id) {
    return state.sel.nodeIds.includes(id);
}

function toggleNodeInSelection(id) {
    const set = new Set(state.sel.nodeIds);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    state.sel.nodeIds = [...set];
    state.sel.wireId = null;
    updateInspector();
    updateEquivalent();
    render();
}

function clearConnecting() {
    state.connecting = null;
    hideWirePreview();
    updateWireStatus();
    render();
}

function updateWireStatus() {
    if (state.connecting) {
        const node = nodeById(state.connecting.nodeId);
        const portType = state.connecting.portId.startsWith("in:") ? "input" : 
                        state.connecting.portId === "in" ? "input" : "output";
        wireStatus.textContent = `Wiring from ${node?.label || node?.type}'s ${portType} → click destination port`;
        wireStatus.style.color = "var(--accent)";
        cancelWireBtn.disabled = false;
        wireToolBtn.classList.add("active");
        viewport.classList.add("wiring-mode");
    } else {
        wireStatus.textContent = "Click a port to start wiring";
        wireStatus.style.color = "";
        cancelWireBtn.disabled = true;
        wireToolBtn.classList.remove("active");
        viewport.classList.remove("wiring-mode");
    }
}

function showWirePreview(fromX, fromY, toX, toY, fromKind = 'out') {
    const preview = document.getElementById("wirePreview");
    if (!preview) return;
    
    const pathD = createOrthogonalPath(fromX, fromY, toX, toY, fromKind);
    preview.setAttribute("d", pathD);
    preview.setAttribute("marker-end", "url(#arrowPreview)");
    preview.style.display = "";
}

// Generate default waypoints for orthogonal routing
function generateWaypoints(x1, y1, x2, y2, fromKind = 'out') {
    if (fromKind === 'tap') {
        const midY = y1 + Math.max(30, Math.abs(y2 - y1) / 2 + 20);
        if (y2 > y1) {
            return [{ x: x1, y: midY }, { x: x2, y: midY }];
        } else {
            const loopY = Math.max(y1, y2) + 40;
            return [{ x: x1, y: loopY }, { x: x2, y: loopY }];
        }
    } else {
        const midX = x1 + Math.max(30, (x2 - x1) / 2);
        if (x2 > x1 + 20) {
            return [{ x: midX, y: y1 }, { x: midX, y: y2 }];
        } else {
            const offsetX = x1 + 40;
            const offsetY = y1 < y2 ? Math.min(y1, y2) - 40 : Math.max(y1, y2) + 40;
            return [
                { x: offsetX, y: y1 },
                { x: offsetX, y: offsetY },
                { x: x2 - 40, y: offsetY },
                { x: x2 - 40, y: y2 }
            ];
        }
    }
}

// Create orthogonal path from start, waypoints, and end
function createPathFromWaypoints(start, waypoints, end) {
    let d = `M ${start.x} ${start.y}`;
    for (const wp of waypoints) {
        d += ` L ${wp.x} ${wp.y}`;
    }
    d += ` L ${end.x} ${end.y}`;
    return d;
}

// Create orthogonal (right-angle) path between two points (legacy for preview)
function createOrthogonalPath(x1, y1, x2, y2, fromKind = 'out') {
    const waypoints = generateWaypoints(x1, y1, x2, y2, fromKind);
    return createPathFromWaypoints({ x: x1, y: y1 }, waypoints, { x: x2, y: y2 });
}

function hideWirePreview() {
    const preview = document.getElementById("wirePreview");
    if (preview) preview.style.display = "none";
}

// ---------- Ports Model ----------
function portsFor(node) {
    if (node.type === "block") {
        return [
            { id: "in", kind: "in" },
            { id: "out", kind: "out" }
        ];
    }
    if (node.type === "sum") {
        const ins = (node.sumInputs || []).map(inp => ({
            id: `in:${inp.id}`,
            kind: "in",
            sign: inp.sign,
            inputId: inp.id
        }));
        return [...ins, { id: "out", kind: "out" }];
    }
    if (node.type === "takeoff") {
        return [
            { id: "in", kind: "in" },
            { id: "out", kind: "out" },
            { id: "tap", kind: "tap" }
        ];
    }
    return [];
}

// Rotate a point around center of node
function rotatePortPos(node, pos) {
    const rot = node.rotation || 0;
    if (rot === 0) return pos;
    
    const cx = node.w / 2;
    const cy = node.h / 2;
    const px = pos.left + 7;  // center of port
    const py = pos.top + 7;
    
    let nx, ny;
    if (rot === 90) {
        nx = cx + (py - cy);
        ny = cy - (px - cx);
    } else if (rot === 180) {
        nx = cx - (px - cx);
        ny = cy - (py - cy);
    } else if (rot === 270) {
        nx = cx - (py - cy);
        ny = cy + (px - cx);
    } else {
        return pos;
    }
    
    return { left: nx - 7, top: ny - 7 };
}

function portLocalPos(node, port) {
    let pos;
    if (node.type === "block") {
        if (port.id === "in") pos = { left: -7, top: node.h / 2 - 7 };
        else if (port.id === "out") pos = { left: node.w - 7, top: node.h / 2 - 7 };
        else pos = { left: 0, top: 0 };
    } else if (node.type === "takeoff") {
        if (port.id === "in") pos = { left: -7, top: node.h / 2 - 7 };
        else if (port.id === "out") pos = { left: node.w - 7, top: node.h / 2 - 7 };
        else if (port.id === "tap") pos = { left: node.w / 2 - 7, top: node.h - 7 };
        else pos = { left: 0, top: 0 };
    } else if (node.type === "sum") {
        if (port.id === "out") {
            pos = { left: node.w - 7, top: node.h / 2 - 7 };
        } else {
            const ins = node.sumInputs || [];
            const idx = ins.findIndex(i => `in:${i.id}` === port.id);
            const count = Math.max(1, ins.length);
            const pad = 12;
            const usable = node.h - pad * 2;
            const step = count === 1 ? 0 : usable / (count - 1);
            const y = pad + (idx < 0 ? usable / 2 : idx * step);
            pos = { left: -7, top: y - 7 };
        }
    } else {
        pos = { left: 0, top: 0 };
    }
    
    return rotatePortPos(node, pos);
}

function portWorldCenter(node, port) {
    const p = portLocalPos(node, port);
    return { x: node.x + p.left + 7, y: node.y + p.top + 7 };
}

// ---------- Graph Utilities ----------
function outWires(nodeId) {
    return state.wires.filter(w => w.from.nodeId === nodeId);
}

function inWires(nodeId) {
    return state.wires.filter(w => w.to.nodeId === nodeId);
}

function getConnectedNodes(nodeId) {
    const out = outWires(nodeId).map(w => w.to.nodeId);
    const inp = inWires(nodeId).map(w => w.from.nodeId);
    return [...new Set([...out, ...inp])];
}

// ---------- Nodes ----------
function addNode(type, opts = {}) {
    const r = viewportRect();
    const base = screenToWorld(
        r.left + r.width * 0.4 + Math.random() * 100,
        r.top + r.height * 0.3 + Math.random() * 100
    );

    const node = {
        id: uid("n"),
        type,
        x: snapVal(opts.x ?? base.x),
        y: snapVal(opts.y ?? base.y),
        w: 100,
        h: 52,
        rotation: opts.rotation ?? 0,  // 0, 90, 180, 270 degrees
        label: opts.label ?? "G",
        sumInputs: [],
        highlight: false
    };

    if (type === "sum") {
        node.w = 56;
        node.h = 56;
        node.sumInputs = [
            { id: uid("si"), sign: "+" },
            { id: uid("si"), sign: "-" }
        ];
        node.label = "Σ";
    }

    if (type === "takeoff") {
        node.w = 18;
        node.h = 18;
        node.label = "";
    }

    state.nodes.push(node);
    autosave();
    setSelection({ nodeIds: [node.id] });
    return node;
}

function deleteSelectedNodes() {
    const toDel = new Set(state.sel.nodeIds);
    if (toDel.size === 0) return;
    
    state.nodes = state.nodes.filter(n => !toDel.has(n.id));
    state.wires = state.wires.filter(w => 
        !toDel.has(w.from.nodeId) && !toDel.has(w.to.nodeId)
    );
    state.sel.nodeIds = [];
    autosave();
    render();
    updateInspector();
}

// ---------- Wiring ----------
function isValidConnection(srcPort, destPort) {
    // Check if two ports can be connected
    const srcOutish = srcPort.kind === "out" || srcPort.kind === "tap";
    const destOutish = destPort.kind === "out" || destPort.kind === "tap";
    
    // Can't connect two outputs
    if (srcOutish && destOutish) return false;
    // Can't connect two inputs (unless one is output)
    if (!srcOutish && !destOutish) return false;
    
    return true;
}

function connectPorts(a, b) {
    if (a.nodeId === b.nodeId && a.portId === b.portId) return;

    const nA = nodeById(a.nodeId);
    const nB = nodeById(b.nodeId);
    if (!nA || !nB) return;

    const pA = portsFor(nA).find(p => p.id === a.portId);
    const pB = portsFor(nB).find(p => p.id === b.portId);
    if (!pA || !pB) return;

    let from = a, to = b;
    const aOutish = pA.kind === "out" || pA.kind === "tap";
    const bOutish = pB.kind === "out" || pB.kind === "tap";

    if (!aOutish && bOutish) { from = b; to = a; }

    const nF = nodeById(from.nodeId);
    const nT = nodeById(to.nodeId);
    const pF = portsFor(nF).find(p => p.id === from.portId);
    const pT = portsFor(nT).find(p => p.id === to.portId);
    
    if ((pF.kind === "out" || pF.kind === "tap") && 
        (pT.kind === "out" || pT.kind === "tap")) return;

    // Check for existing wire to same input
    const existing = state.wires.find(w => 
        w.to.nodeId === to.nodeId && w.to.portId === to.portId
    );
    if (existing && pT.kind === "in") {
        // Remove existing wire to this input
        state.wires = state.wires.filter(w => w.id !== existing.id);
    }

    state.wires.push({ id: uid("w"), from, to });
    autosave();
    clearConnecting();
}

function deleteWire(wireId) {
    state.wires = state.wires.filter(w => w.id !== wireId);
    if (state.sel.wireId === wireId) state.sel.wireId = null;
    autosave();
    render();
    updateInspector();
}

// ---------- Rendering ----------
function ensureSvg() {
    // Remove only the wire-group (not defs or wirePreview)
    const existingGroup = svg.querySelector("g.wire-group");
    if (existingGroup) {
        existingGroup.remove();
    }
}

// Track wire handle dragging
let wireHandleDrag = null;

function renderWires() {
    ensureSvg();
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "wire-group");

    for (const w of state.wires) {
        const n1 = nodeById(w.from.nodeId);
        const n2 = nodeById(w.to.nodeId);
        if (!n1 || !n2) continue;

        const p1 = portsFor(n1).find(p => p.id === w.from.portId);
        const p2 = portsFor(n2).find(p => p.id === w.to.portId);
        if (!p1 || !p2) continue;

        const a = portWorldCenter(n1, p1);
        const b = portWorldCenter(n2, p2);

        // Use stored waypoints or generate default ones
        if (!w.waypoints) {
            w.waypoints = generateWaypoints(a.x, a.y, b.x, b.y, p1.kind);
        }

        // Create path from waypoints
        const pathD = createPathFromWaypoints(a, w.waypoints, b);
        const isSelected = state.sel.wireId === w.id;

        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", pathD);
        path.setAttribute("class", "wire" + (isSelected ? " sel" : ""));
        path.setAttribute("marker-end", isSelected ? "url(#arrowSel)" : "url(#arrow)");
        path.style.pointerEvents = "stroke";

        path.addEventListener("pointerdown", (ev) => {
            ev.stopPropagation();
            ev.preventDefault();
            setSelection({ wireId: w.id });
            clearConnecting();
        });

        g.appendChild(path);

        // Render draggable handles for selected wire
        if (isSelected && w.waypoints.length > 0) {
            for (let i = 0; i < w.waypoints.length; i++) {
                const wp = w.waypoints[i];
                const handle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
                handle.setAttribute("cx", wp.x);
                handle.setAttribute("cy", wp.y);
                handle.setAttribute("r", 6);
                handle.setAttribute("class", "wire-handle");
                handle.style.pointerEvents = "all";
                handle.style.cursor = "move";
                
                const waypointIndex = i;
                handle.addEventListener("pointerdown", (ev) => {
                    ev.stopPropagation();
                    ev.preventDefault();
                    wireHandleDrag = {
                        wireId: w.id,
                        waypointIndex,
                        startX: wp.x,
                        startY: wp.y
                    };
                });
                
                g.appendChild(handle);
            }
        }
    }
    
    // Insert wires group before the preview (so preview appears on top)
    const preview = document.getElementById("wirePreview");
    if (preview && preview.parentNode === svg) {
        svg.insertBefore(g, preview);
    } else {
        svg.appendChild(g);
    }
}

function render() {
    stage.innerHTML = "";
    applyView();

    for (const node of state.nodes) {
        const el = document.createElement("div");
        el.className = "node";
        if (node.type === "sum") el.classList.add("sum");
        if (node.type === "takeoff") el.classList.add("takeoff");
        if (isSelectedNode(node.id)) el.classList.add("selected");
        if (node.highlight) el.classList.add("highlight");

        el.style.left = node.x + "px";
        el.style.top = node.y + "px";
        el.style.width = node.w + "px";
        el.style.height = node.h + "px";
        if (node.rotation) {
            el.style.transform = `rotate(${node.rotation}deg)`;
        }
        el.dataset.id = node.id;

        const title = document.createElement("div");
        title.className = "title";
        title.textContent = node.type === "block" ? node.label : 
                           node.type === "sum" ? "Σ" : "";
        el.appendChild(title);

        // Render ports
        for (const p of portsFor(node)) {
            const prt = document.createElement("div");
            prt.className = "port";
            prt.dataset.nodeId = node.id;
            prt.dataset.portId = p.id;

            const pos = portLocalPos(node, p);
            prt.style.left = pos.left + "px";
            prt.style.top = pos.top + "px";

            if (state.connecting?.nodeId === node.id && 
                state.connecting?.portId === p.id) {
                prt.classList.add("active");
            }
            
            // Highlight connectable ports when wiring
            if (state.connecting && 
                !(state.connecting.nodeId === node.id && state.connecting.portId === p.id)) {
                // Check if this would be a valid connection
                const srcNode = nodeById(state.connecting.nodeId);
                const srcPort = portsFor(srcNode).find(pp => pp.id === state.connecting.portId);
                if (srcPort && isValidConnection(srcPort, p)) {
                    prt.classList.add("connectable");
                }
            }

            prt.addEventListener("pointerdown", (ev) => {
                ev.stopPropagation();
                ev.preventDefault();

                const pick = { nodeId: node.id, portId: p.id };
                if (!state.connecting) {
                    state.connecting = pick;
                    updateWireStatus();
                    setSelection({ nodeIds: [] });
                    render();
                } else {
                    connectPorts(state.connecting, pick);
                }
            });

            // Show sign for sum inputs
            if (node.type === "sum" && p.id.startsWith("in:")) {
                const sign = document.createElement("div");
                sign.className = "portSign";
                sign.textContent = p.sign || "+";
                prt.appendChild(sign);
            }

            el.appendChild(prt);
        }

        // Node interaction
        el.addEventListener("pointerdown", (ev) => {
            if (ev.target.classList.contains("port")) return;

            if (ev.button === 1 || (ev.button === 0 && spaceDown)) {
                beginPan(ev);
                return;
            }

            ev.preventDefault();
            ev.stopPropagation();

            if (ev.shiftKey) {
                toggleNodeInSelection(node.id);
            } else {
                setSelection({ nodeIds: [node.id] });
            }
            clearConnecting();

            const s = screenToWorld(ev.clientX, ev.clientY);
            state.drag = { nodeId: node.id, dx: s.x - node.x, dy: s.y - node.y };
            el.setPointerCapture(ev.pointerId);
        });

        el.addEventListener("pointermove", (ev) => {
            if (state.panning) {
                updatePan(ev);
                return;
            }
            if (!state.drag || state.drag.nodeId !== node.id) return;

            const s = screenToWorld(ev.clientX, ev.clientY);
            const newX = snapVal(s.x - state.drag.dx);
            const newY = snapVal(s.y - state.drag.dy);
            
            // Move all selected nodes together
            if (state.sel.nodeIds.includes(node.id) && state.sel.nodeIds.length > 1) {
                const deltaX = newX - node.x;
                const deltaY = newY - node.y;
                state.sel.nodeIds.forEach(id => {
                    const n = nodeById(id);
                    if (n) {
                        n.x = snapVal(n.x + deltaX);
                        n.y = snapVal(n.y + deltaY);
                    }
                });
                render();
            } else {
                node.x = newX;
                node.y = newY;
                el.style.left = node.x + "px";
                el.style.top = node.y + "px";
                renderWires();
            }
        });

        el.addEventListener("pointerup", () => {
            if (state.drag && state.drag.nodeId === node.id) {
                state.drag = null;
                autosave();
                renderWires();
            }
        });

        stage.appendChild(el);
    }

    renderWires();
}

// ---------- Pan/Zoom ----------
let spaceDown = false;

function beginPan(ev) {
    ev.preventDefault();
    ev.stopPropagation();
    state.panning = { 
        sx: ev.clientX, sy: ev.clientY, 
        panX: state.view.panX, panY: state.view.panY 
    };
    viewport.setPointerCapture?.(ev.pointerId);
}

function updatePan(ev) {
    if (!state.panning) return;
    state.view.panX = state.panning.panX + (ev.clientX - state.panning.sx);
    state.view.panY = state.panning.panY + (ev.clientY - state.panning.sy);
    applyView();
    renderWires();
}

function endPan() {
    if (!state.panning) return;
    state.panning = null;
    autosave();
}

viewport.addEventListener("pointerdown", (ev) => {
    if (ev.button === 1 || (ev.button === 0 && spaceDown)) {
        beginPan(ev);
        return;
    }
    // If clicking empty space while connecting, cancel the connection
    if (state.connecting) {
        clearConnecting();
        return;
    }
    setSelection({ nodeIds: [] });
    clearConnecting();
});

viewport.addEventListener("pointermove", (ev) => {
    // Handle wire handle dragging
    if (wireHandleDrag) {
        const world = screenToWorld(ev.clientX, ev.clientY);
        const wire = wireById(wireHandleDrag.wireId);
        if (wire && wire.waypoints[wireHandleDrag.waypointIndex]) {
            const wp = wire.waypoints[wireHandleDrag.waypointIndex];
            wp.x = snapVal(world.x);
            wp.y = snapVal(world.y);
            renderWires();
        }
        return;
    }
    
    if (state.panning) {
        updatePan(ev);
        return;
    }
    
    // Update wire preview while connecting
    if (state.connecting) {
        const srcNode = nodeById(state.connecting.nodeId);
        const srcPort = portsFor(srcNode).find(p => p.id === state.connecting.portId);
        if (srcNode && srcPort) {
            const from = portWorldCenter(srcNode, srcPort);
            const to = screenToWorld(ev.clientX, ev.clientY);
            showWirePreview(from.x, from.y, to.x, to.y, srcPort.kind);
        }
    }
});

viewport.addEventListener("pointerup", (ev) => {
    if (wireHandleDrag) {
        wireHandleDrag = null;
        autosave();
        return;
    }
    endPan(ev);
});
viewport.addEventListener("pointercancel", (ev) => {
    if (wireHandleDrag) {
        wireHandleDrag = null;
        return;
    }
    endPan(ev);
});

viewport.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 1 / 1.1 : 1.1;
    const next = clamp(state.view.scale * factor, 0.25, 3);

    const before = screenToWorld(ev.clientX, ev.clientY);
    state.view.scale = next;
    const after = screenToWorld(ev.clientX, ev.clientY);

    state.view.panX += (after.x - before.x) * state.view.scale;
    state.view.panY += (after.y - before.y) * state.view.scale;

    applyView();
    renderWires();
    autosave();
}, { passive: false });

// ---------- Inspector ----------
function selectedSingleNode() {
    return state.sel.nodeIds.length === 1 ? nodeById(state.sel.nodeIds[0]) : null;
}

function updateInspector() {
    const count = state.sel.nodeIds.length;
    const wire = state.sel.wireId ? wireById(state.sel.wireId) : null;

    if (count > 0) {
        const types = state.sel.nodeIds.map(id => nodeById(id)?.type).filter(Boolean);
        info.textContent = `Selected: ${count} node${count > 1 ? 's' : ''} (${[...new Set(types)].join(', ')})`;
    } else if (wire) {
        info.textContent = `Selected wire: ${wire.id} — drag handles to edit`;
    } else {
        info.textContent = "Nothing selected.";
    }

    const one = selectedSingleNode();

    // Reset wire path button
    resetWirePathBtn.disabled = !wire;
    
    // Rotate block button - enabled when any nodes are selected
    rotateBlockBtn.disabled = count === 0;

    // Label editor
    if (one && one.type === "block") {
        labelEdit.disabled = false;
        labelEdit.value = one.label || "";
    } else {
        labelEdit.disabled = true;
        labelEdit.value = "";
    }

    // Sum inputs editor
    if (one && one.type === "sum") {
        sumAddInBtn.disabled = false;
        sumRemInBtn.disabled = (one.sumInputs?.length || 0) <= 1;
        sumInputsHint.textContent = "Configure Σ input signs (+/−):";
        renderSumInputsList(one);
    } else {
        sumAddInBtn.disabled = true;
        sumRemInBtn.disabled = true;
        sumInputsHint.textContent = "Select a Σ node to edit its inputs.";
        sumInputsList.innerHTML = "";
    }
}

function renderSumInputsList(sumNode) {
    sumInputsList.innerHTML = "";
    const inputs = sumNode.sumInputs || [];
    
    inputs.forEach((inp, idx) => {
        const row = document.createElement("div");
        row.className = "sumInputRow";

        const pill = document.createElement("span");
        pill.className = "pill";
        pill.textContent = `Input ${idx + 1}`;
        row.appendChild(pill);

        const select = document.createElement("select");
        select.className = "select";
        select.innerHTML = `
            <option value="+"${inp.sign === "+" ? " selected" : ""}>+ (add)</option>
            <option value="-"${inp.sign === "-" ? " selected" : ""}>− (subtract)</option>
        `;
        select.addEventListener("change", () => {
            inp.sign = select.value;
            autosave();
            render();
        });
        row.appendChild(select);

        sumInputsList.appendChild(row);
    });
}

// ---------- Block Diagram Reduction Rules ----------

// Rule 1: Series/Cascade detection
function findSeriesPatterns() {
    const patterns = [];
    
    for (const wire of state.wires) {
        const a = nodeById(wire.from.nodeId);
        const b = nodeById(wire.to.nodeId);
        if (!a || !b) continue;
        if (a.type !== "block" || b.type !== "block") continue;
        if (wire.from.portId !== "out" || wire.to.portId !== "in") continue;

        // Check: a has exactly 1 outgoing wire, b has exactly 1 incoming wire
        const aOutWires = outWires(a.id).filter(w => w.from.portId === "out");
        const bInWires = inWires(b.id).filter(w => w.to.portId === "in");

        if (aOutWires.length === 1 && bInWires.length === 1) {
            patterns.push({ type: "series", nodes: [a, b], wire });
        }
    }
    return patterns;
}

// Rule 4: Parallel detection
function findParallelPatterns() {
    const patterns = [];
    const blockSigs = new Map();

    for (const n of state.nodes) {
        if (n.type !== "block") continue;
        
        const inW = inWires(n.id).find(w => w.to.portId === "in");
        const outW = outWires(n.id).find(w => w.from.portId === "out");
        if (!inW || !outW) continue;

        const sig = `${inW.from.nodeId}:${inW.from.portId}=>${outW.to.nodeId}:${outW.to.portId}`;
        if (!blockSigs.has(sig)) blockSigs.set(sig, []);
        blockSigs.get(sig).push(n);
    }

    for (const [sig, blocks] of blockSigs) {
        if (blocks.length >= 2) {
            patterns.push({ type: "parallel", nodes: blocks, sig });
        }
    }
    return patterns;
}

// Rule 11: Feedback loop detection
function findFeedbackPatterns() {
    const patterns = [];

    for (const sum of state.nodes.filter(n => n.type === "sum")) {
        // Find forward path: sum.out -> G.in
        const sumOutWire = outWires(sum.id).find(w => w.from.portId === "out");
        if (!sumOutWire) continue;

        const G = nodeById(sumOutWire.to.nodeId);
        if (!G || G.type !== "block") continue;

        // Find feedback: H.out -> sum.in:*
        for (const sumInput of sum.sumInputs || []) {
            const portId = `in:${sumInput.id}`;
            const feedbackWire = inWires(sum.id).find(w => 
                w.to.portId === portId && 
                nodeById(w.from.nodeId)?.type === "block"
            );
            if (!feedbackWire) continue;

            const H = nodeById(feedbackWire.from.nodeId);
            if (!H) continue;

            // Check if G.out connects to H.in (directly or via takeoff)
            const gOutWires = outWires(G.id).filter(w => w.from.portId === "out");
            
            // Direct connection G.out -> H.in
            const directToH = gOutWires.find(w => 
                w.to.nodeId === H.id && w.to.portId === "in"
            );
            
            // Via takeoff
            let viaToH = false;
            for (const gw of gOutWires) {
                const targetNode = nodeById(gw.to.nodeId);
                if (targetNode?.type === "takeoff") {
                    const tapWires = outWires(targetNode.id);
                    viaToH = tapWires.some(tw => 
                        tw.to.nodeId === H.id && tw.to.portId === "in"
                    );
                    if (viaToH) break;
                }
            }

            if (directToH || viaToH) {
                patterns.push({
                    type: "feedback",
                    sum,
                    G,
                    H,
                    sign: sumInput.sign,
                    nodes: [sum, G, H]
                });
            }
        }
    }
    return patterns;
}

// Highlight patterns
function highlightSeries() {
    clearHighlights();
    const patterns = findSeriesPatterns();
    patterns.forEach(p => p.nodes.forEach(n => n.highlight = true));
    render();
    
    if (patterns.length === 0) {
        showToast("No series (cascade) patterns found. Connect two blocks: G1.out → G2.in");
    } else {
        showToast(`Found ${patterns.length} series pattern(s). Rule 1: G₁·G₂`);
    }
}

function highlightParallel() {
    clearHighlights();
    const patterns = findParallelPatterns();
    patterns.forEach(p => p.nodes.forEach(n => n.highlight = true));
    render();
    
    if (patterns.length === 0) {
        showToast("No parallel patterns found. Connect blocks with same source & destination.");
    } else {
        showToast(`Found ${patterns.length} parallel pattern(s). Rule 4: G₁ + G₂`);
    }
}

function highlightFeedback() {
    clearHighlights();
    const patterns = findFeedbackPatterns();
    patterns.forEach(p => p.nodes.forEach(n => n.highlight = true));
    render();
    
    if (patterns.length === 0) {
        showToast("No feedback loops found. Create: Σ → G → H → back to Σ");
    } else {
        showToast(`Found ${patterns.length} feedback loop(s). Rule 11: G/(1 ± GH)`);
    }
}

// Calculate equivalent transfer function
function updateEquivalent() {
    if (state.sel.nodeIds.length === 0) {
        equivText.textContent = "Select blocks to see equivalent transfer function";
        return;
    }

    const selectedNodes = state.sel.nodeIds.map(nodeById).filter(Boolean);
    const selectedWires = state.wires.filter(w => 
        state.sel.nodeIds.includes(w.from.nodeId) && 
        state.sel.nodeIds.includes(w.to.nodeId)
    );

    const blocks = selectedNodes.filter(n => n.type === "block");
    const sums = selectedNodes.filter(n => n.type === "sum");

    // Try series
    const seriesResult = trySeriesEquation(blocks, selectedWires);
    if (seriesResult) {
        equivText.innerHTML = `<strong>Series (Rule 1):</strong><br>G<sub>eq</sub> = ${seriesResult}`;
        return;
    }

    // Try parallel
    const parallelResult = tryParallelEquation(blocks, selectedWires);
    if (parallelResult) {
        equivText.innerHTML = `<strong>Parallel (Rule 4):</strong><br>G<sub>eq</sub> = ${parallelResult}`;
        return;
    }

    // Try feedback
    const feedbackResult = tryFeedbackEquation(selectedNodes, selectedWires);
    if (feedbackResult) {
        equivText.innerHTML = `<strong>Feedback (Rule 11):</strong><br>G<sub>eq</sub> = ${feedbackResult}`;
        return;
    }

    equivText.textContent = "No recognizable pattern. Try selecting a series, parallel, or feedback configuration.";
}

function trySeriesEquation(blocks, wires) {
    if (blocks.length < 2) return null;

    const next = new Map();
    const prev = new Map();

    for (const w of wires) {
        const a = nodeById(w.from.nodeId);
        const b = nodeById(w.to.nodeId);
        if (!a || !b || a.type !== "block" || b.type !== "block") continue;
        if (w.from.portId !== "out" || w.to.portId !== "in") continue;

        if (next.has(a.id) && next.get(a.id) !== b.id) return null;
        if (prev.has(b.id) && prev.get(b.id) !== a.id) return null;
        next.set(a.id, b.id);
        prev.set(b.id, a.id);
    }

    const starts = blocks.filter(b => !prev.has(b.id));
    if (starts.length !== 1) return null;

    const order = [];
    let cur = starts[0].id;
    const visited = new Set();
    
    while (cur) {
        if (visited.has(cur)) return null;
        visited.add(cur);
        const node = nodeById(cur);
        if (!node || node.type !== "block") return null;
        order.push(node.label || "G");
        cur = next.get(cur);
    }

    if (order.length !== blocks.length) return null;
    return order.join(" · ");
}

function tryParallelEquation(blocks, wires) {
    if (blocks.length < 2) return null;

    const sigs = [];
    for (const b of blocks) {
        const inW = wires.find(w => w.to.nodeId === b.id && w.to.portId === "in");
        const outW = wires.find(w => w.from.nodeId === b.id && w.from.portId === "out");
        if (!inW || !outW) return null;
        sigs.push({
            label: b.label || "G",
            src: `${inW.from.nodeId}:${inW.from.portId}`,
            dst: `${outW.to.nodeId}:${outW.to.portId}`
        });
    }

    const first = sigs[0];
    if (!sigs.every(s => s.src === first.src && s.dst === first.dst)) return null;

    return sigs.map(s => s.label).join(" + ");
}

function tryFeedbackEquation(nodes, wires) {
    const sums = nodes.filter(n => n.type === "sum");
    const blocks = nodes.filter(n => n.type === "block");
    
    if (sums.length !== 1 || blocks.length < 1) return null;
    
    const S = sums[0];
    
    // Find G: block receiving from S.out
    const wSG = wires.find(w => 
        w.from.nodeId === S.id && 
        w.from.portId === "out" && 
        w.to.portId === "in"
    );
    if (!wSG) return null;
    
    const G = nodeById(wSG.to.nodeId);
    if (!G || G.type !== "block") return null;

    // Find H: block whose output goes to sum input
    const wHS = wires.find(w => 
        w.to.nodeId === S.id && 
        w.to.portId.startsWith("in:") &&
        nodeById(w.from.nodeId)?.type === "block"
    );
    
    if (!wHS) {
        // Unity feedback case: G alone
        const feedbackInput = (S.sumInputs || []).find(inp => inp.sign === "-");
        if (feedbackInput) {
            return `${G.label} / (1 + ${G.label})`;
        }
        return `${G.label}`;
    }

    const H = nodeById(wHS.from.nodeId);
    if (!H || H.type !== "block") return null;

    // Get feedback sign
    const portId = wHS.to.portId;
    const inputId = portId.split(":")[1];
    const sumInput = (S.sumInputs || []).find(x => x.id === inputId);
    
    // Negative feedback: subtract → denominator is 1 + GH
    // Positive feedback: add → denominator is 1 - GH
    const denomSign = sumInput?.sign === "-" ? "+" : "-";
    
    const Gs = G.label || "G";
    const Hs = H.label || "H";
    
    return `${Gs} / (1 ${denomSign} ${Gs}·${Hs})`;
}

// Perform reduction
function reduceSelected() {
    const selectedNodes = state.sel.nodeIds.map(nodeById).filter(Boolean);
    const blocks = selectedNodes.filter(n => n.type === "block");
    const selectedWires = state.wires.filter(w => 
        state.sel.nodeIds.includes(w.from.nodeId) && 
        state.sel.nodeIds.includes(w.to.nodeId)
    );

    // Try series reduction
    const seriesEq = trySeriesEquation(blocks, selectedWires);
    if (seriesEq && blocks.length >= 2) {
        performSeriesReduction(blocks, selectedWires, seriesEq);
        return;
    }

    // Try parallel reduction  
    const parallelEq = tryParallelEquation(blocks, selectedWires);
    if (parallelEq && blocks.length >= 2) {
        performParallelReduction(blocks, selectedWires, parallelEq);
        return;
    }

    // Try feedback reduction
    const feedbackEq = tryFeedbackEquation(selectedNodes, selectedWires);
    if (feedbackEq) {
        performFeedbackReduction(selectedNodes, selectedWires, feedbackEq);
        return;
    }

    showToast("Cannot reduce selection. Select a valid series, parallel, or feedback pattern.", 4000);
}

function performSeriesReduction(blocks, selectedWires, equation) {
    // Find the order of blocks
    const next = new Map();
    const prev = new Map();
    
    for (const w of selectedWires) {
        const a = nodeById(w.from.nodeId);
        const b = nodeById(w.to.nodeId);
        if (a?.type === "block" && b?.type === "block") {
            next.set(a.id, b.id);
            prev.set(b.id, a.id);
        }
    }

    const first = blocks.find(b => !prev.has(b.id));
    const last = blocks.find(b => !next.has(b.id));
    if (!first || !last) return;

    // Get external connections
    const externalIn = state.wires.filter(w => 
        w.to.nodeId === first.id && 
        w.to.portId === "in" &&
        !state.sel.nodeIds.includes(w.from.nodeId)
    );
    const externalOut = state.wires.filter(w => 
        w.from.nodeId === last.id && 
        w.from.portId === "out" &&
        !state.sel.nodeIds.includes(w.to.nodeId)
    );

    // Create new combined block
    const centerX = blocks.reduce((s, b) => s + b.x, 0) / blocks.length;
    const centerY = blocks.reduce((s, b) => s + b.y, 0) / blocks.length;
    
    const newNode = addNode("block", {
        label: `(${equation})`,
        x: centerX,
        y: centerY
    });
    newNode.w = Math.max(100, equation.length * 8 + 20);

    // Reconnect external wires
    externalIn.forEach(w => {
        w.to.nodeId = newNode.id;
        w.to.portId = "in";
    });
    externalOut.forEach(w => {
        w.from.nodeId = newNode.id;
        w.from.portId = "out";
    });

    // Remove old blocks and internal wires
    const toRemove = new Set(blocks.map(b => b.id));
    state.nodes = state.nodes.filter(n => !toRemove.has(n.id) || n.id === newNode.id);
    state.wires = state.wires.filter(w => 
        !toRemove.has(w.from.nodeId) && !toRemove.has(w.to.nodeId)
    );

    // Add back external connections
    externalIn.forEach(w => state.wires.push(w));
    externalOut.forEach(w => state.wires.push(w));

    state.reductionHistory.push({ type: "series", equation });
    autosave();
    setSelection({ nodeIds: [newNode.id] });
    showToast(`✓ Series reduction: ${equation}`, 3000);
}

function performParallelReduction(blocks, selectedWires, equation) {
    // Get the common source and destination
    const first = blocks[0];
    const inW = state.wires.find(w => w.to.nodeId === first.id && w.to.portId === "in");
    const outW = state.wires.find(w => w.from.nodeId === first.id && w.from.portId === "out");
    
    if (!inW || !outW) return;

    const sourceNodeId = inW.from.nodeId;
    const sourcePortId = inW.from.portId;
    const destNodeId = outW.to.nodeId;
    const destPortId = outW.to.portId;

    // Create combined block
    const centerX = blocks.reduce((s, b) => s + b.x, 0) / blocks.length;
    const centerY = blocks.reduce((s, b) => s + b.y, 0) / blocks.length;
    
    const newNode = addNode("block", {
        label: `(${equation})`,
        x: centerX,
        y: centerY
    });
    newNode.w = Math.max(100, equation.length * 8 + 20);

    // Remove old blocks and their wires
    const toRemove = new Set(blocks.map(b => b.id));
    state.nodes = state.nodes.filter(n => !toRemove.has(n.id) || n.id === newNode.id);
    state.wires = state.wires.filter(w => 
        !toRemove.has(w.from.nodeId) && !toRemove.has(w.to.nodeId)
    );

    // Add new connections
    state.wires.push({
        id: uid("w"),
        from: { nodeId: sourceNodeId, portId: sourcePortId },
        to: { nodeId: newNode.id, portId: "in" }
    });
    state.wires.push({
        id: uid("w"),
        from: { nodeId: newNode.id, portId: "out" },
        to: { nodeId: destNodeId, portId: destPortId }
    });

    state.reductionHistory.push({ type: "parallel", equation });
    autosave();
    setSelection({ nodeIds: [newNode.id] });
    showToast(`✓ Parallel reduction: ${equation}`, 3000);
}

function performFeedbackReduction(nodes, selectedWires, equation) {
    const sums = nodes.filter(n => n.type === "sum");
    const blocks = nodes.filter(n => n.type === "block");
    
    if (sums.length !== 1) return;
    const S = sums[0];

    // Get external input to sum (not from H)
    const hIds = new Set(blocks.map(b => b.id));
    const externalInputWire = state.wires.find(w => 
        w.to.nodeId === S.id && 
        w.to.portId.startsWith("in:") &&
        !hIds.has(w.from.nodeId)
    );

    // Get output from last block
    const wSG = selectedWires.find(w => w.from.nodeId === S.id && w.from.portId === "out");
    const G = wSG ? nodeById(wSG.to.nodeId) : null;
    
    const externalOutputWire = G ? state.wires.find(w => 
        w.from.nodeId === G.id && 
        w.from.portId === "out" &&
        !state.sel.nodeIds.includes(w.to.nodeId)
    ) : null;

    // Create combined block
    const centerX = nodes.reduce((s, n) => s + n.x, 0) / nodes.length;
    const centerY = nodes.reduce((s, n) => s + n.y, 0) / nodes.length;
    
    const newNode = addNode("block", {
        label: equation,
        x: centerX,
        y: centerY
    });
    newNode.w = Math.max(120, equation.length * 7 + 20);

    // Remove old nodes and their wires
    const toRemove = new Set(nodes.map(n => n.id));
    state.nodes = state.nodes.filter(n => !toRemove.has(n.id) || n.id === newNode.id);
    state.wires = state.wires.filter(w => 
        !toRemove.has(w.from.nodeId) && !toRemove.has(w.to.nodeId)
    );

    // Reconnect external wires
    if (externalInputWire) {
        state.wires.push({
            id: uid("w"),
            from: externalInputWire.from,
            to: { nodeId: newNode.id, portId: "in" }
        });
    }
    if (externalOutputWire) {
        state.wires.push({
            id: uid("w"),
            from: { nodeId: newNode.id, portId: "out" },
            to: externalOutputWire.to
        });
    }

    state.reductionHistory.push({ type: "feedback", equation });
    autosave();
    setSelection({ nodeIds: [newNode.id] });
    showToast(`✓ Feedback reduction: ${equation}`, 3000);
}

// ---------- Event Listeners ----------
addBlockBtn.addEventListener("click", () => addNode("block", { label: newLabel.value || "G" }));
addSumBtn.addEventListener("click", () => addNode("sum"));
addTakeoffBtn.addEventListener("click", () => addNode("takeoff"));

// Wire tool
wireToolBtn.addEventListener("click", () => {
    if (state.connecting) {
        clearConnecting();
        showToast("Wire cancelled");
    } else {
        showToast("Click on any port to start wiring", 3000);
    }
});

cancelWireBtn.addEventListener("click", () => {
    clearConnecting();
    showToast("Wire cancelled");
});

snapToggle.addEventListener("change", () => {
    state.snap = snapToggle.checked;
    autosave();
});

resetViewBtn.addEventListener("click", () => {
    state.view = { scale: 1, panX: 0, panY: 0 };
    applyView();
    renderWires();
    autosave();
});

alignLeftBtn.addEventListener("click", () => alignNodes(nodes => {
    const x = Math.min(...nodes.map(n => n.x));
    nodes.forEach(n => n.x = snapVal(x));
}));
alignRightBtn.addEventListener("click", () => alignNodes(nodes => {
    const x = Math.max(...nodes.map(n => n.x + n.w));
    nodes.forEach(n => n.x = snapVal(x - n.w));
}));
alignTopBtn.addEventListener("click", () => alignNodes(nodes => {
    const y = Math.min(...nodes.map(n => n.y));
    nodes.forEach(n => n.y = snapVal(y));
}));
alignBottomBtn.addEventListener("click", () => alignNodes(nodes => {
    const y = Math.max(...nodes.map(n => n.y + n.h));
    nodes.forEach(n => n.y = snapVal(y - n.h));
}));
alignCenterHBtn.addEventListener("click", () => alignNodes(nodes => {
    const c = nodes.reduce((s, n) => s + n.x + n.w / 2, 0) / nodes.length;
    nodes.forEach(n => n.x = snapVal(c - n.w / 2));
}));
alignCenterVBtn.addEventListener("click", () => alignNodes(nodes => {
    const c = nodes.reduce((s, n) => s + n.y + n.h / 2, 0) / nodes.length;
    nodes.forEach(n => n.y = snapVal(c - n.h / 2));
}));
distHBtn.addEventListener("click", () => {
    const nodes = state.sel.nodeIds.map(nodeById).filter(Boolean);
    if (nodes.length < 3) return;
    nodes.sort((a, b) => a.x - b.x);
    const left = nodes[0].x;
    const right = nodes[nodes.length - 1].x;
    const step = (right - left) / (nodes.length - 1);
    nodes.forEach((n, i) => n.x = snapVal(left + step * i));
    autosave();
    render();
});
distVBtn.addEventListener("click", () => {
    const nodes = state.sel.nodeIds.map(nodeById).filter(Boolean);
    if (nodes.length < 3) return;
    nodes.sort((a, b) => a.y - b.y);
    const top = nodes[0].y;
    const bottom = nodes[nodes.length - 1].y;
    const step = (bottom - top) / (nodes.length - 1);
    nodes.forEach((n, i) => n.y = snapVal(top + step * i));
    autosave();
    render();
});

function alignNodes(fn) {
    const nodes = state.sel.nodeIds.map(nodeById).filter(Boolean);
    if (nodes.length < 2) return;
    fn(nodes);
    autosave();
    render();
}

hlSeriesBtn.addEventListener("click", highlightSeries);
hlParallelBtn.addEventListener("click", highlightParallel);
hlFeedbackBtn.addEventListener("click", highlightFeedback);
hlClearBtn.addEventListener("click", () => { clearHighlights(); render(); });
reduceSelectedBtn.addEventListener("click", reduceSelected);

labelEdit.addEventListener("input", () => {
    const one = selectedSingleNode();
    if (!one || one.type !== "block") return;
    one.label = labelEdit.value || "G";
    autosave();
    render();
    updateEquivalent();
});

sumAddInBtn.addEventListener("click", () => {
    const one = selectedSingleNode();
    if (!one || one.type !== "sum") return;
    one.sumInputs = one.sumInputs || [];
    one.sumInputs.push({ id: uid("si"), sign: "+" });
    autosave();
    updateInspector();
    render();
});

sumRemInBtn.addEventListener("click", () => {
    const one = selectedSingleNode();
    if (!one || one.type !== "sum") return;
    if ((one.sumInputs?.length || 0) <= 1) return;
    
    const removed = one.sumInputs.pop();
    const portId = `in:${removed.id}`;
    state.wires = state.wires.filter(w =>
        !(w.from.nodeId === one.id && w.from.portId === portId) &&
        !(w.to.nodeId === one.id && w.to.portId === portId)
    );
    
    autosave();
    updateInspector();
    render();
});

clearSelBtn.addEventListener("click", () => {
    setSelection({ nodeIds: [] });
    clearConnecting();
});

resetWirePathBtn.addEventListener("click", () => {
    const wire = state.sel.wireId ? wireById(state.sel.wireId) : null;
    if (!wire) return;
    
    // Get connected nodes and ports
    const n1 = nodeById(wire.from.nodeId);
    const n2 = nodeById(wire.to.nodeId);
    if (!n1 || !n2) return;
    
    const p1 = portsFor(n1).find(p => p.id === wire.from.portId);
    const p2 = portsFor(n2).find(p => p.id === wire.to.portId);
    if (!p1 || !p2) return;
    
    const a = portWorldCenter(n1, p1);
    const b = portWorldCenter(n2, p2);
    
    // Regenerate waypoints using auto-routing
    wire.waypoints = generateWaypoints(a.x, a.y, b.x, b.y, p1.kind);
    
    autosave();
    renderWires();
    showToast("Wire path reset to auto-routing");
});

rotateBlockBtn.addEventListener("click", () => {
    // Rotate all selected nodes by 90 degrees
    if (state.sel.nodeIds.length === 0) return;
    
    for (const nodeId of state.sel.nodeIds) {
        const node = nodeById(nodeId);
        if (node) {
            node.rotation = ((node.rotation || 0) + 90) % 360;
        }
    }
    
    // Reset waypoints for connected wires since port positions changed
    const affectedWires = state.wires.filter(w => 
        state.sel.nodeIds.includes(w.from.nodeId) || 
        state.sel.nodeIds.includes(w.to.nodeId)
    );
    for (const wire of affectedWires) {
        wire.waypoints = null; // Will be regenerated on render
    }
    
    autosave();
    render();
    showToast(`Rotated ${state.sel.nodeIds.length} block(s) by 90°`);
});

clearAllBtn.addEventListener("click", () => {
    if (!confirm("Clear entire canvas?")) return;
    state.nodes = [];
    state.wires = [];
    state.sel = { nodeIds: [], wireId: null };
    state.connecting = null;
    state.reductionHistory = [];
    clearHighlights();
    autosave();
    render();
    updateInspector();
    updateEquivalent();
});

// Keyboard
window.addEventListener("keydown", (ev) => {
    if (ev.key === " ") spaceDown = true;
    if (ev.key === "Escape") {
        clearConnecting();
        setSelection({ nodeIds: [] });
    }
    if ((ev.key === "Delete" || ev.key === "Backspace") && !ev.target.matches("input")) {
        ev.preventDefault();
        if (state.sel.wireId) deleteWire(state.sel.wireId);
        else if (state.sel.nodeIds.length) deleteSelectedNodes();
    }
    // R to rotate selected blocks
    if ((ev.key === "r" || ev.key === "R") && !ev.target.matches("input") && state.sel.nodeIds.length > 0) {
        ev.preventDefault();
        rotateBlockBtn.click();
    }
});

window.addEventListener("keyup", (ev) => {
    if (ev.key === " ") spaceDown = false;
});

// Save/Load
downloadJson.addEventListener("click", () => {
    const data = JSON.stringify({ 
        nodes: state.nodes, 
        wires: state.wires,
        reductionHistory: state.reductionHistory 
    }, null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "block-diagram.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
});

loadJson.addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    
    try {
        const text = await file.text();
        const obj = JSON.parse(text);
        if (!obj || !Array.isArray(obj.nodes) || !Array.isArray(obj.wires)) {
            throw new Error("Invalid format");
        }
        
        state.nodes = obj.nodes;
        state.wires = obj.wires;
        state.reductionHistory = obj.reductionHistory || [];
        
        // Rebuild nextId
        const nums = [];
        for (const n of state.nodes) {
            nums.push(parseInt(String(n.id).replace(/\D/g, "")) || 0);
            (n.sumInputs || []).forEach(si => 
                nums.push(parseInt(String(si.id).replace(/\D/g, "")) || 0)
            );
        }
        for (const w of state.wires) {
            nums.push(parseInt(String(w.id).replace(/\D/g, "")) || 0);
        }
        state.nextId = (nums.length ? Math.max(...nums) : 0) + 1;

        autosave();
        setSelection({ nodeIds: [] });
        clearHighlights();
        render();
        updateInspector();
        showToast("Diagram loaded successfully!");
    } catch (e) {
        alert("Could not load: " + e.message);
    } finally {
        ev.target.value = "";
    }
});

// ---------- Initial Setup ----------
function createDemoSystem() {
    // Create a classic feedback control system example
    const sum = addNode("sum", { x: 100, y: 150 });
    const g1 = addNode("block", { label: "G₁", x: 220, y: 150 });
    const g2 = addNode("block", { label: "G₂", x: 380, y: 150 });
    const takeoff = addNode("takeoff", { x: 490, y: 159 });
    const h = addNode("block", { label: "H", x: 300, y: 280 });

    // Wire them up: Σ → G1 → G2 → takeoff, takeoff.tap → H → Σ (feedback)
    state.wires.push({ 
        id: uid("w"), 
        from: { nodeId: sum.id, portId: "out" }, 
        to: { nodeId: g1.id, portId: "in" } 
    });
    state.wires.push({ 
        id: uid("w"), 
        from: { nodeId: g1.id, portId: "out" }, 
        to: { nodeId: g2.id, portId: "in" } 
    });
    state.wires.push({ 
        id: uid("w"), 
        from: { nodeId: g2.id, portId: "out" }, 
        to: { nodeId: takeoff.id, portId: "in" } 
    });
    state.wires.push({ 
        id: uid("w"), 
        from: { nodeId: takeoff.id, portId: "tap" }, 
        to: { nodeId: h.id, portId: "in" } 
    });
    
    // Feedback to negative input of sum
    const negInput = sum.sumInputs.find(inp => inp.sign === "-");
    if (negInput) {
        state.wires.push({ 
            id: uid("w"), 
            from: { nodeId: h.id, portId: "out" }, 
            to: { nodeId: sum.id, portId: `in:${negInput.id}` } 
        });
    }

    autosave();
    setSelection({ nodeIds: [] });
}

// Initialize
const loaded = autoload();
snapToggle.checked = state.snap;
applyView();

if (!loaded || state.nodes.length === 0) {
    createDemoSystem();
}

render();
updateInspector();
updateEquivalent();

showToast("Welcome! Build a block diagram and use Reduce Selected to simplify patterns.", 5000);
