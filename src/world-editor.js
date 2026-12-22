import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const STORAGE_KEY = 'open-city-world-edits-v4';
const ASSET_DB = 'open-city-editor-assets';
const ASSET_STORE = 'models';

function openAssetDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(ASSET_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(ASSET_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function storeAsset(key, blob) {
  const db = await openAssetDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(ASSET_STORE, 'readwrite');
    tx.objectStore(ASSET_STORE).put(blob, key);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
async function readAsset(key) {
  try {
    const db = await openAssetDB();
    const blob = await new Promise((resolve, reject) => {
      const request = db.transaction(ASSET_STORE).objectStore(ASSET_STORE).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (blob) return blob;
  } catch (error) { console.warn('Browser asset cache unavailable', error); }
  const response = await fetch('/editor-assets/' + encodeURIComponent(key) + '.glb');
  if (!response.ok) throw new Error('Saved model file was not found in public/editor-assets');
  return response.blob();
}

export function createWorldEditor(scene, camera, renderer, notify = () => {}) {
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.08;
  orbit.enabled = false;
  orbit.target.set(0, 1, 0);

  const transform = new TransformControls(camera, renderer.domElement);
  transform.setSize(0.9);
  transform.enabled = false;
  scene.add(transform.getHelper());

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const boxHelper = new THREE.BoxHelper(new THREE.Object3D(), 0xe7b85d);
  boxHelper.visible = false;
  scene.add(boxHelper);
  const brushHelper = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 64), new THREE.MeshBasicMaterial({ color: 0xffd36a, side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 }));
  brushHelper.rotation.x = -Math.PI / 2;
  brushHelper.renderOrder = 1000;
  brushHelper.visible = false;
  scene.add(brushHelper);

  let active = false;
  let selected = null;
  const flyKeys = new Set();
  let lookPointer = false;
  let lastLookX = 0, lastLookY = 0;
  let flyYaw = 0, flyPitch = 0;
  let sculptEnabled = false;
  let sculptDirection = 1;
  let terrainPaintMode = false;
  let terrainPaintColour = '#4f7d3b';
  let activeMaterialIndex = 0;
  const undoStack = [];
  const redoStack = [];
  const deletedObjects = new Map();
  const createdObjects = new Map();
  const deletedKeys = new Set();
  const gltfLoader = new GLTFLoader();
  const ui = document.createElement('div');
  ui.id = 'world-editor';
  ui.innerHTML = [
    '<button id="world-editor-open" type="button">EDIT WORLD <kbd>F2</kbd></button>',
    '<section class="we-panel" aria-label="World editor">',
    '<header class="we-header"><div><strong>OPEN CITY</strong><small>WORLD EDITOR</small></div><button id="we-close" type="button" title="Close editor">×</button></header>',
    '<div class="we-status" id="we-status">Select an object in the world</div>',
    '<div class="we-section-title">SCENE HIERARCHY</div>',
    '<input id="we-search" class="we-search" type="search" placeholder="Search scene objects…">',
    '<div id="we-hierarchy" class="we-hierarchy"><div class="we-empty">Loading scene objects…</div></div>',
    '<div class="we-section-title">TRANSFORM</div>',
    '<div class="we-tools"><button data-mode="translate" class="active">Move <kbd>W</kbd></button><button data-mode="rotate">Rotate <kbd>E</kbd></button><button data-mode="scale">Scale <kbd>R</kbd></button></div>',
    '<label class="we-snap"><input id="we-snap" type="checkbox"> Snap movement / rotation</label>',
    '<div class="we-section-title">CREATE OBJECT</div>',
    '<div class="we-tools we-add"><button data-add="box">＋ Cube</button><button data-add="sphere">＋ Sphere</button><button data-add="cylinder">＋ Cylinder</button><button data-add="cone">＋ Cone</button><button data-add="building">＋ Building</button><button data-add="road">＋ Road</button><button data-add="tree">＋ Tree</button><button data-add="terrain">＋ Terrain</button></div>',
    '<div class="we-section-title">MATERIAL SLOTS</div><div class="we-material"><label>Mesh / material slot<select id="we-material-slot" disabled><option value="0">Slot 1</option></select></label><label>Colour<input id="we-color" type="color" value="#b9aa91" disabled></label><label>Roughness<input id="we-roughness" type="range" min="0" max="1" step="0.01" value="0.8" disabled></label><label>Metalness<input id="we-metalness" type="range" min="0" max="1" step="0.01" value="0" disabled></label></div>',
    '<div class="we-section-title">PHYSICS / COLLISION</div><label class="we-snap"><input id="we-collision" type="checkbox" disabled> Solid collision</label><label class="we-range">Collider shape <select id="we-collider-shape" disabled><option value="box">Box</option><option value="sphere">Sphere (bounds approximation)</option><option value="capsule">Capsule (bounds approximation)</option><option value="mesh">Mesh bounds</option></select></label><div class="we-collider-edit"><label>Offset X<input id="we-col-x" type="number" step="0.1" value="0" disabled></label><label>Offset Z<input id="we-col-z" type="number" step="0.1" value="0" disabled></label><label>Width X<input id="we-col-w" type="number" min="0.1" step="0.1" value="2" disabled></label><label>Depth Z<input id="we-col-d" type="number" min="0.1" step="0.1" value="2" disabled></label></div>',
    '<div class="we-actions"><button id="we-apply-all-materials" disabled>Apply colour to all meshes</button><button id="we-texture" disabled>Apply image texture</button><input id="we-texture-file" type="file" accept="image/png,image/jpeg,image/webp" hidden></div>',
    '<div class="we-section-title">TERRAIN SIZE</div><div class="we-collider-edit"><label>Width<input id="we-terrain-width" type="number" min="10" max="2000" step="5" value="60" disabled></label><label>Depth<input id="we-terrain-depth" type="number" min="10" max="2000" step="5" value="60" disabled></label><label>Resolution<input id="we-terrain-resolution" type="number" min="8" max="1024" step="8" value="48" disabled></label></div><button id="we-terrain-resize" disabled>Apply terrain size</button>',
    '<div class="we-section-title">TERRAIN SCULPT & PAINT</div><div class="we-tools"><button id="we-sculpt" disabled>Enable sculpt</button><button id="we-raise" class="active">Raise</button><button id="we-lower">Lower</button></div><div class="we-tools"><button id="we-paint" disabled>Paint textures</button><select id="we-paint-type"><option value="#4f7d3b">Grass</option><option value="#c7ad78">Sand</option><option value="#777777">Rock</option><option value="#34383d">Road</option></select></div><div class="we-actions"><button id="we-terrain-texture" disabled>Choose PC paint texture</button><input id="we-terrain-texture-file" type="file" accept="image/png,image/jpeg,image/webp" hidden></div><p class="we-help">Choose an image, enable Paint textures, then drag on terrain to stamp it with the brush.</p><label class="we-range">Brush size <input id="we-brush-size" type="range" min="0.5" max="12" step="0.5" value="2"></label><label class="we-range">Strength <input id="we-brush-strength" type="range" min="0.1" max="3" step="0.1" value="0.8"></label>',
    '<div class="we-section-title">ASSET BROWSER</div><div id="we-assets" class="we-assets"><div class="we-empty">Built-in shapes and uploaded models appear here.</div></div>',
    '<div class="we-tools"><button id="we-undo" disabled>Undo</button><button id="we-redo" disabled>Redo</button></div>',
    '<div class="we-section-title">SELECTED OBJECT</div><div class="we-selected" id="we-selected">Nothing selected</div>',
    '<div class="we-inspector" id="we-inspector">',
    '<label>Name<input id="we-name" type="text" disabled></label>',
    '<div class="we-vector-title">POSITION</div><div class="we-vector"><label>X<input data-vector="position" data-axis="0" type="number" step="0.1" disabled></label><label>Y<input data-vector="position" data-axis="1" type="number" step="0.1" disabled></label><label>Z<input data-vector="position" data-axis="2" type="number" step="0.1" disabled></label></div>',
    '<div class="we-vector-title">ROTATION · DEGREES</div><div class="we-vector"><label>X<input data-vector="rotation" data-axis="0" type="number" step="1" disabled></label><label>Y<input data-vector="rotation" data-axis="1" type="number" step="1" disabled></label><label>Z<input data-vector="rotation" data-axis="2" type="number" step="1" disabled></label></div>',
    '<div class="we-vector-title">SCALE</div><div class="we-vector"><label>X<input data-vector="scale" data-axis="0" type="number" step="0.1" disabled></label><label>Y<input data-vector="scale" data-axis="1" type="number" step="0.1" disabled></label><label>Z<input data-vector="scale" data-axis="2" type="number" step="0.1" disabled></label></div>',
    '</div>',
    '<div class="we-tools"><button id="we-focus" disabled>Focus</button><button id="we-delete" class="danger" disabled>Delete selected object</button></div>',
    '<div class="we-section-title">UPLOAD MODEL</div><div class="we-actions"><button id="we-upload" class="primary">Upload 3D model (.glb)</button><input id="we-upload-file" type="file" accept=".glb,model/gltf-binary" hidden></div><p class="we-help">When using the local editor, uploaded GLB files are saved in the game folder.</p>',
    '<div class="we-section-title">WORLD FILE</div><div class="we-actions"><button id="we-save" class="primary">Save to game folder</button><button id="we-export">Export JSON</button><button id="we-import">Import JSON</button><input id="we-file" type="file" accept=".json,application/json" hidden></div>',
    '<p class="we-help">Unreal-style camera: hold right mouse and use WASD to fly; Q/E move down/up; Shift = faster. Mouse wheel zooms. Use the on-screen buttons for Move / Rotate / Scale.</p>',
    '</section>'
  ].join('');
  document.body.appendChild(ui);

  const $ = selector => ui.querySelector(selector);
  const status = $('#we-status');
  const selectedLabel = $('#we-selected');
  const hierarchy = $('#we-hierarchy');
  function setStatus(message) { status.textContent = message; }

  function firstMesh(object) {
    if (!object) return null;
    if (object.isMesh) return object;
    let found = null;
    object.traverse(child => { if (!found && child.isMesh) found = child; });
    return found;
  }

  function syncInspector() {
    const enabled = !!selected;
    $('#we-name').disabled = !enabled;
    $('#we-focus').disabled = !enabled;
    const mesh = firstMesh(selected);
    $('#we-color').disabled = !mesh;
    $('#we-roughness').disabled = !mesh;
    $('#we-metalness').disabled = !mesh;
    $('#we-collision').disabled = !enabled;
    ['#we-col-x','#we-col-z','#we-col-w','#we-col-d'].forEach(id => { $(id).disabled = !enabled || !selected?.userData.editorCollision; });
    $('#we-apply-all-materials').disabled = !mesh;
    $('#we-collider-shape').disabled = !enabled;
    $('#we-texture').disabled = !firstMesh(selected);
    $('#we-material-slot').disabled = !mesh;
    $('#we-sculpt').disabled = !selected?.userData.editorTerrain;
    $('#we-paint').disabled = !selected?.userData.editorTerrain;
    $('#we-terrain-texture').disabled = !selected?.userData.editorTerrain;
    $('#we-terrain-resize').disabled = !selected?.userData.editorTerrain;
    ['#we-terrain-width','#we-terrain-depth','#we-terrain-resolution'].forEach(id => { $(id).disabled = !selected?.userData.editorTerrain; });
    if (selected?.userData.editorTerrain) { $('#we-terrain-width').value = selected.userData.editorTerrainSize?.[0] || 60; $('#we-terrain-depth').value = selected.userData.editorTerrainSize?.[1] || 60; $('#we-terrain-resolution').value = selected.userData.editorTerrainSegments || 48; }
    ui.querySelectorAll('.we-inspector [data-vector]').forEach(input => { input.disabled = !enabled; });
    if (!selected) return;
    $('#we-name').value = selected.name || selected.userData.editorKind || 'Scene object';
    const slots = [];
    selected.traverse(child => { if (child.isMesh) { const materials = Array.isArray(child.material) ? child.material : [child.material]; materials.forEach((material, index) => slots.push({ material, label: (child.name || 'Mesh') + ' · ' + (index + 1) })); } });
    const slotSelect = $('#we-material-slot');
    slotSelect.replaceChildren(...slots.map((slot, index) => { const option = document.createElement('option'); option.value = String(index); option.textContent = slot.label; return option; }));
    activeMaterialIndex = Math.min(activeMaterialIndex, Math.max(0, slots.length - 1)); slotSelect.value = String(activeMaterialIndex);
    const material = slots[activeMaterialIndex]?.material;
    if (material?.color) $('#we-color').value = '#' + material.color.getHexString();
    if (material) { $('#we-roughness').value = material.roughness ?? 0.8; $('#we-metalness').value = material.metalness ?? 0; }
    $('#we-collision').checked = !!selected.userData.editorCollision;
    $('#we-collider-shape').value = selected.userData.editorColliderShape || 'box';
    const collider = selected.userData.editorCollider || {};
    $('#we-col-x').value = collider.x ?? 0; $('#we-col-z').value = collider.z ?? 0;
    const objectBounds = new THREE.Box3().setFromObject(selected).getSize(new THREE.Vector3());
    $('#we-col-w').value = collider.width ?? Math.max(0.2, objectBounds.x);
    $('#we-col-d').value = collider.depth ?? Math.max(0.2, objectBounds.z);
    const values = {
      position: selected.position.toArray(),
      rotation: [selected.rotation.x, selected.rotation.y, selected.rotation.z].map(v => THREE.MathUtils.radToDeg(v)),
      scale: selected.scale.toArray()
    };
    ui.querySelectorAll('.we-inspector [data-vector]').forEach(input => {
      if (document.activeElement !== input) input.value = Number(values[input.dataset.vector][Number(input.dataset.axis)]).toFixed(2);
    });
  }

  function refreshHierarchy() {
    if (!hierarchy) return;
    const query = ($('#we-search')?.value || '').trim().toLowerCase();
    const roots = scene.children.filter(isSelectable);
    hierarchy.replaceChildren();
    let shown = 0;
    for (const root of roots) {
      const name = root.name || root.userData.editorKind || 'Scene object';
      if (query && !name.toLowerCase().includes(query)) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'we-tree-item' + (root === selected ? ' selected' : '');
      button.textContent = name;
      button.title = name;
      button.addEventListener('click', () => {
        if (!root.userData.editorKey) root.userData.editorKey = 'scene-' + root.uuid;
        setSelected(root);
        setStatus('Selected · ' + name);
        orbit.target.copy(root.position);
      });
      hierarchy.appendChild(button);
      shown++;
      if (shown >= 160) break;
    }
    if (!shown) {
      const empty = document.createElement('div');
      empty.className = 'we-empty';
      empty.textContent = query ? 'No matching objects' : 'No editable objects found';
      hierarchy.appendChild(empty);
    } else if (roots.length > shown && !query) {
      const note = document.createElement('div');
      note.className = 'we-empty';
      note.textContent = 'Showing first ' + shown + ' objects · use search to find more';
      hierarchy.appendChild(note);
    }
  }

  function setSelected(object) {
    selected = object;
    if (selected) {
      transform.attach(selected);
      boxHelper.setFromObject(selected);
      boxHelper.visible = true;
      sculptEnabled = !!selected.userData.editorTerrain;
      terrainPaintMode = false;
      $('#we-sculpt').textContent = sculptEnabled ? 'Brush enabled' : 'Enable brush';
      $('#we-paint').textContent = 'Paint textures';
      brushHelper.visible = sculptEnabled;
      selectedLabel.textContent = selected.name || selected.userData.editorKind || 'Scene object';
      $('#we-delete').disabled = false;
    } else {
      transform.detach();
      boxHelper.visible = false;
      brushHelper.visible = false;
      sculptEnabled = false;
      selectedLabel.textContent = 'Nothing selected';
      $('#we-delete').disabled = true;
    }
    syncInspector();
    refreshHierarchy();
  }

  function sceneRoot(object) {
    let current = object;
    while (current && current.parent && current.parent !== scene) current = current.parent;
    return current && current.parent === scene ? current : null;
  }

  function isSelectable(root) {
    if (!root || root === transform.getHelper() || root === boxHelper) return false;
    if (root.userData.editorIgnore || root.isLight || root.isLine || root.isLineSegments) return false;
    if (root.name && /player|pedestrian|traffic|camera|weapon/i.test(root.name) && !root.userData.editorTerrain) return false;
    const bounds = new THREE.Box3().setFromObject(root);
    if (bounds.isEmpty()) return false;
    const size = bounds.getSize(new THREE.Vector3());
    if (Math.max(size.x, size.y, size.z) > 700 && !root.userData.editorTerrain) return false;
    return root.isMesh || root.isGroup;
  }

  function assignKeys() {
    // Assign original scene roots a stable load-order key once, before editing.
    // Do not recalculate these after a deletion or scene.children index shifts.
    scene.children.forEach((root, index) => {
      if (root !== transform.getHelper() && root !== boxHelper && !root.userData.editorKey && !root.userData.editorCreated) {
        root.userData.editorKey = 'scene-' + index;
        // Original game scene objects must not become blockers automatically. The city has its own collision system; only editor-created objects default to solid.\n        if (isSelectable(root) && root.userData.editorCollision === undefined) root.userData.editorCollision = false;
      }
    });
  }

  function serializeTransform(object) {
    return {
      key: object.userData.editorKey,
      position: object.position.toArray(),
      rotation: [object.rotation.x, object.rotation.y, object.rotation.z],
      scale: object.scale.toArray(),
      collision: !!object.userData.editorCollision,
      colliderShape: object.userData.editorColliderShape || 'box',
      collider: object.userData.editorCollider || null
    };
  }

  function makeCreated(kind, position = null, saved = null) {
    let object;
    if (kind === 'box' || kind === 'building') {
      const w = saved?.size?.[0] ?? (kind === 'building' ? 12 : 3), h = saved?.size?.[1] ?? (kind === 'building' ? 10 : 3), d = saved?.size?.[2] ?? (kind === 'building' ? 10 : 3);
      object = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: saved?.color ?? 0xb9aa91, roughness: 0.88 }));
      object.position.y = h / 2;
      object.name = kind === 'building' ? 'Editor Building' : 'Cube';
    } else if (kind === 'sphere') {
      object = new THREE.Mesh(new THREE.SphereGeometry(1.5, 24, 16), new THREE.MeshStandardMaterial({ color: saved?.color ?? 0x6d9eb7, roughness: 0.55 })); object.position.y = 1.5; object.name = 'Sphere';
    } else if (kind === 'cylinder') {
      object = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 3, 24), new THREE.MeshStandardMaterial({ color: saved?.color ?? 0xc18b55, roughness: 0.7 })); object.position.y = 1.5; object.name = 'Cylinder';
    } else if (kind === 'cone') {
      object = new THREE.Mesh(new THREE.ConeGeometry(1.5, 3, 24), new THREE.MeshStandardMaterial({ color: saved?.color ?? 0x8da86c, roughness: 0.7 })); object.position.y = 1.5; object.name = 'Cone';
    } else if (kind === 'terrain') {
      const terrainSize = saved?.terrainSize || [60, 60];
      const terrainSegments = saved?.terrainSegments || 48;
      const geometry = new THREE.PlaneGeometry(terrainSize[0], terrainSize[1], terrainSegments, terrainSegments); geometry.rotateX(-Math.PI / 2);
      object = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: saved?.color ?? 0x71865a, roughness: 1, side: THREE.DoubleSide })); object.name = 'Terrain'; object.userData.editorTerrain = true;
    } else if (kind === 'road') {
      const w = saved?.size?.[0] ?? 18, d = saved?.size?.[2] ?? 55;
      object = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ color: saved?.color ?? 0x303338, roughness: 0.96, side: THREE.DoubleSide }));
      object.rotation.x = -Math.PI / 2;
      object.position.y = 0.08;
      object.name = 'Editor Road';
    } else {
      object = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 4, 7), new THREE.MeshStandardMaterial({ color: 0x65472e }));
      trunk.position.y = 2;
      const crown = new THREE.Mesh(new THREE.ConeGeometry(2.3, 6, 8), new THREE.MeshStandardMaterial({ color: 0x356b3d }));
      crown.position.y = 6.5;
      trunk.castShadow = crown.castShadow = true;
      object.add(trunk, crown);
      object.name = 'Editor Tree';
    }
    object.userData.editorCreated = true;
    object.userData.editorKind = kind;
    object.userData.editorCollision = saved?.collision ?? !['terrain','road'].includes(kind);
    if (kind === 'terrain') { object.userData.editorTerrainSize = saved?.terrainSize || [60, 60]; object.userData.editorTerrainSegments = saved?.terrainSegments || 48; }
    object.userData.editorColliderShape = saved?.colliderShape || 'box';
    object.userData.editorCollider = saved?.collider || null;
    object.userData.editorTerrain = kind === 'terrain';
    object.userData.editorKey = saved?.key || ('created-' + Date.now() + '-' + Math.floor(Math.random() * 100000));
    if (position) object.position.set(position.x, position.y, position.z);
    if (saved) {
      const mesh = firstMesh(object);
      if (mesh?.material && saved.color != null) { mesh.material.color.setHex(saved.color); mesh.material.roughness = saved.roughness ?? mesh.material.roughness; mesh.material.metalness = saved.metalness ?? mesh.material.metalness; }
      if (saved.terrainVertices && object.userData.editorTerrain && saved.terrainVertices.length === object.geometry.attributes.position.array.length) {
        object.geometry.attributes.position.array.set(saved.terrainVertices);
        object.geometry.attributes.position.needsUpdate = true;
        object.geometry.computeVertexNormals(); object.geometry.computeBoundingBox(); object.geometry.computeBoundingSphere();
      }
      object.position.fromArray(saved.position);
      object.rotation.set(...saved.rotation);
      object.scale.fromArray(saved.scale);
    }
    scene.add(object);
    createdObjects.set(object.userData.editorKey, object);
    return object;
  }

  function saveData() {
    assignKeys();
    const transforms = [];
    for (const root of scene.children) {
      if (root.userData.editorCreated || !root.userData.editorKey || root === transform.getHelper() || root === boxHelper) continue;
      transforms.push(serializeTransform(root));
    }
    const created = [...createdObjects.values()].map(object => ({
      key: object.userData.editorKey,
      kind: object.userData.editorKind,
      position: object.position.toArray(),
      rotation: [object.rotation.x, object.rotation.y, object.rotation.z],
      scale: object.scale.toArray(),
      size: object.userData.editorSize || null,
      terrainSize: object.userData.editorTerrainSize || null,
      terrainSegments: object.userData.editorTerrainSegments || null,
      color: firstMesh(object)?.material?.color?.getHex() ?? object.userData.editorColor ?? null,
      roughness: firstMesh(object)?.material?.roughness ?? 0.8,
      metalness: firstMesh(object)?.material?.metalness ?? 0,
      collision: !!object.userData.editorCollision,
      colliderShape: object.userData.editorColliderShape || 'box',
      collider: object.userData.editorCollider || null,
      assetId: object.userData.editorAssetId || null,
      textureId: object.userData.editorTextureId || null,
      terrainVertices: object.userData.editorTerrain ? Array.from(object.geometry.attributes.position.array) : null,
      terrainPaint: object.userData.editorPaintCanvas ? object.userData.editorPaintCanvas.toDataURL('image/png') : null,
      name: object.name || ''
    }));
    return { version: 3, transforms, created, deleted: [...deletedKeys] };
  }

  function applyData(data) {
    if (!data || ![2, 3].includes(data.version)) throw new Error('Unsupported world file. Please export a fresh OPEN CITY world file.');
    assignKeys();
    const byKey = new Map(scene.children.map(root => [root.userData.editorKey, root]));
    const nextDeleted = new Set((data.deleted || []).filter(key => !byKey.get(key)?.userData.editorProtected));
    for (const [key, object] of deletedObjects) {
      if (!nextDeleted.has(key)) { scene.add(object); deletedObjects.delete(key); }
    }
    for (const key of nextDeleted) {
      const object = byKey.get(key) || deletedObjects.get(key);
      if (object) { scene.remove(object); deletedObjects.set(key, object); }
    }
    deletedKeys.clear(); for (const key of nextDeleted) deletedKeys.add(key);
    for (const item of data.transforms || []) {
      const object = byKey.get(item.key);
      if (!object || !item.position || !item.rotation || !item.scale) continue;
      object.position.fromArray(item.position);
      object.rotation.set(...item.rotation);
      object.scale.fromArray(item.scale);
      if (item.collision !== undefined) object.userData.editorCollision = item.collision;
      object.userData.editorColliderShape = item.colliderShape || 'box';
      object.userData.editorCollider = item.collider || null;
    }
    for (const object of createdObjects.values()) scene.remove(object);
    createdObjects.clear();
    for (const item of data.created || []) {
      if (item.kind === 'uploaded') continue;
      const object = makeCreated(item.kind, null, item);
      if (item.textureId) applyStoredTexture(object, item.textureId);
      if (item.terrainPaint) applyTerrainPaintData(object, item.terrainPaint);
    }
    loadSavedUploads(data.created || []);
    setSelected(null);
    refreshHierarchy(); refreshAssetBrowser();
    setStatus('World changes loaded');
  }

  function applyTerrainPaintData(object, dataUrl) {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      canvas.getContext('2d').drawImage(image, 0, 0);
      const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
      const mesh = firstMesh(object);
      if (mesh?.material) { mesh.material.map = texture; mesh.material.color.set(0xffffff); mesh.material.needsUpdate = true; }
      object.userData.editorPaintCanvas = canvas; object.userData.editorPaintTexture = texture;
    };
    image.src = dataUrl;
  }

  async function applyStoredTexture(object, textureId) {
    try {
      const blob = await readAsset(textureId);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const texture = await new THREE.TextureLoader().loadAsync(url);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      object.traverse(child => {
        if (!child.isMesh) return;
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach(material => { if (material) { material.map = texture; material.needsUpdate = true; } });
      });
      URL.revokeObjectURL(url);
    } catch (error) { console.warn('Could not restore editor texture', error); }
  }

  async function loadSavedUploads(items) {
    for (const item of items) {
      if (item.kind !== 'uploaded' || !item.assetId || createdObjects.has(item.key)) continue;
      try {
        const blob = await readAsset(item.assetId);
        if (!blob) continue;
        const buffer = await blob.arrayBuffer();
        gltfLoader.parse(buffer, '', gltf => {
          const object = gltf.scene;
          object.name = item.name || 'Uploaded model';
          object.userData.editorCreated = true;
          object.userData.editorKind = 'uploaded';
          object.userData.editorKey = item.key;
          object.userData.editorAssetId = item.assetId;
          object.userData.editorTextureId = item.textureId || null;
          if (item.textureId) applyStoredTexture(object, item.textureId);
          object.position.fromArray(item.position);
          object.rotation.set(...item.rotation);
          object.scale.fromArray(item.scale);
          scene.add(object);
          createdObjects.set(item.key, object);
        }, error => console.warn('Could not reload uploaded model', error));
      } catch (error) { console.warn('Could not read saved model', error); }
    }
  }

  async function saveLocal() {
    try {
      const data = JSON.stringify(saveData(), null, 2);
      const response = await fetch('/__open-city/world', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: data
      });
      if (!response.ok) throw new Error(await response.text());
      localStorage.setItem(STORAGE_KEY, data);
      setStatus('Saved to game folder · worlds/open-city-world.json');
      notify('OPEN CITY · World saved to game folder');
    } catch (error) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saveData())); } catch {}
      setStatus('Folder save unavailable. Start with npm run start:local. ' + error.message);
    }
  }

  function downloadJson() {
    const blob = new Blob([JSON.stringify(saveData(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'open-city-world.json';
    link.click();
    URL.revokeObjectURL(url);
    setStatus('World JSON exported');
  }

  async function uploadModel(file) {
    if (!file || !file.name.toLowerCase().endsWith('.glb')) {
      setStatus('Please choose a .glb 3D model file');
      return;
    }
    setStatus('Loading ' + file.name + '…');
    try {
      const assetId = 'upload-' + Date.now() + '-' + Math.floor(Math.random() * 100000);
      await storeAsset(assetId, file);
      const folderSave = await fetch('/__open-city/asset/' + encodeURIComponent(assetId), { method: 'PUT', body: file });
      if (!folderSave.ok) throw new Error('Could not save model into game folder. Start the local editor with npm run start:local.');
      const buffer = await file.arrayBuffer();
      gltfLoader.parse(buffer, '', gltf => {
        const object = gltf.scene;
        object.name = file.name.replace(/\\.glb$/i, '');
        object.userData.editorCreated = true;
        object.userData.editorKind = 'uploaded';
        object.userData.editorAssetId = assetId;
        object.userData.editorKey = assetId;
        object.position.copy(camera.position).add(new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).multiplyScalar(12));
        object.position.y = 0;
        scene.add(object);
        createdObjects.set(assetId, object);
        setSelected(object);
        refreshHierarchy(); refreshAssetBrowser();
        setStatus('Model uploaded · Move, rotate or scale it');
        notify('3D model uploaded');
      }, error => { setStatus('Could not load GLB: ' + (error?.message || 'invalid model')); console.error(error); });
    } catch (error) { setStatus('Upload failed: ' + error.message); }
  }

  function addObject(kind) {
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    const point = camera.position.clone().addScaledVector(forward, 18);
    point.y = kind === 'building' ? 5 : 0.1;
    historyMark();
    const object = makeCreated(kind, point);
    object.userData.editorSize = kind === 'building' ? [12, 10, 10] : kind === 'road' ? [18, 1, 55] : null;
    object.userData.editorColor = kind === 'building' ? 0xb9aa91 : kind === 'road' ? 0x303338 : null;
    setSelected(object);
    refreshHierarchy(); refreshAssetBrowser();
    setStatus('Added ' + kind + ' · use Move to position it');
  }

  function getActiveMaterial() {
    if (!selected) return null;
    const slots = [];
    selected.traverse(child => { if (child.isMesh) { const materials = Array.isArray(child.material) ? child.material : [child.material]; materials.forEach(material => slots.push({ child, material })); } });
    return slots[activeMaterialIndex] || slots[0] || null;
  }

  function refreshAssetBrowser() {
    const root = $('#we-assets'); if (!root) return; root.replaceChildren();
    const add = (label, detail, action) => { const button = document.createElement('button'); button.type = 'button'; button.className = 'we-asset-item'; const strong = document.createElement('strong'); strong.textContent = label; const small = document.createElement('small'); small.textContent = detail; button.append(strong, small); button.addEventListener('click', action); root.appendChild(button); };
    for (const [kind, label] of [['box','Cube'],['sphere','Sphere'],['cylinder','Cylinder'],['cone','Cone'],['building','Building'],['road','Road'],['tree','Tree'],['terrain','Terrain']]) add(label, 'Built-in object', () => addObject(kind));
    for (const object of createdObjects.values()) if (object.userData.editorKind === 'uploaded') add(object.name || 'Imported GLB', 'Imported model · select', () => { setSelected(object); orbit.target.copy(object.position); });
  }

  function historyMark() {
    try { undoStack.push(JSON.stringify(saveData())); if (undoStack.length > 30) undoStack.shift(); redoStack.length = 0; $('#we-undo').disabled = false; $('#we-redo').disabled = true; } catch (error) { console.warn('Editor history snapshot failed', error); }
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(JSON.stringify(saveData())); applyData(JSON.parse(undoStack.pop()));
    $('#we-undo').disabled = !undoStack.length; $('#we-redo').disabled = false; setStatus('Undo complete');
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(JSON.stringify(saveData())); applyData(JSON.parse(redoStack.pop()));
    $('#we-undo').disabled = false; $('#we-redo').disabled = !redoStack.length; setStatus('Redo complete');
  }

  let terrainBrushImage = null;
  function paintTerrain(uv) {
    if (!selected || !uv) return;
    if (!selected.userData.editorPaintCanvas) {
      const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1024;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#71865a'; ctx.fillRect(0, 0, 1024, 1024);
      selected.userData.editorPaintCanvas = canvas;
      const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
      const mesh = firstMesh(selected); if (mesh?.material) { mesh.material.map = texture; mesh.material.color.set(0xffffff); mesh.material.needsUpdate = true; }
      selected.userData.editorPaintTexture = texture;
    }
    const canvas = selected.userData.editorPaintCanvas, ctx = canvas.getContext('2d');
    const x = uv.x * canvas.width, y = (1 - uv.y) * canvas.height, radius = Number($('#we-brush-size').value) * 5;
    ctx.save();
    ctx.globalAlpha = THREE.MathUtils.clamp(Number($('#we-brush-strength').value) / 2, 0.15, 1);
    ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.clip();
    if (terrainBrushImage) ctx.drawImage(terrainBrushImage, x - radius, y - radius, radius * 2, radius * 2);
    else { ctx.fillStyle = terrainPaintColour; ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2); }
    ctx.restore();
    selected.userData.editorPaintTexture.needsUpdate = true;
  }

  function sculptAt(event) {
    const leftPressed = event.type === 'pointerdown' ? event.button === 0 : !!(event.buttons & 1);
    if (!active || (!sculptEnabled && !terrainPaintMode) || !selected?.userData.editorTerrain || !leftPressed || transform.dragging) return false;
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObject(selected, true)[0];
    if (!hit) { brushHelper.visible = false; return false; }
    brushHelper.visible = true;
    brushHelper.position.copy(hit.point).add(new THREE.Vector3(0, 0.035, 0));
    const radius = Number($('#we-brush-size').value);
    brushHelper.scale.setScalar(radius);
    if (event.type === 'pointerdown') historyMark();
    if (terrainPaintMode) {
      if (hit.uv) paintTerrain(hit.uv);
      return true;
    }
    const geometry = hit.object?.geometry || selected.geometry;
    const position = geometry?.attributes?.position;
    if (!position) return false;
    const targetObject = hit.object || selected;
    const point = targetObject.worldToLocal(hit.point.clone());
    const strength = Number($('#we-brush-strength').value) * sculptDirection * 0.45;
    for (let i = 0; i < position.count; i++) {
      const dx = position.getX(i) - point.x;
      const dz = position.getZ(i) - point.z;
      const distance = Math.hypot(dx, dz);
      if (distance < radius) {
        const falloff = 1 - distance / radius;
        position.setY(i, THREE.MathUtils.clamp(position.getY(i) + strength * falloff, -12, 24));
      }
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    targetObject.updateMatrixWorld(true);
    selected.updateMatrixWorld(true);
    boxHelper.setFromObject(selected);
    return true;
  }

  function pick(event) {
    if (!active || sculptEnabled || terrainPaintMode || transform.dragging || event.button !== 0) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const roots = scene.children.filter(isSelectable);
    const hits = raycaster.intersectObjects(roots, true);
    if (!hits.length) { setSelected(null); setStatus('Nothing selected'); return; }
    const root = sceneRoot(hits[0].object);
    if (isSelectable(root)) {
      if (!root.userData.editorKey) root.userData.editorKey = 'scene-' + root.uuid;
      setSelected(root);
      setStatus('Selected · ' + (root.name || 'Scene object'));
    }
  }

  function setMode(mode) {
    transform.setMode(mode);
    ui.querySelectorAll('[data-mode]').forEach(button => button.classList.toggle('active', button.dataset.mode === mode));
  }

  function toggle(force = !active) {
    active = force;
    ui.classList.toggle('active', active);
    orbit.enabled = active;
    transform.enabled = active;
    if (active) {
      assignKeys();
      orbit.target.copy(selected ? selected.position : new THREE.Vector3(0, 1, 0));
      orbit.update();
      refreshHierarchy(); refreshAssetBrowser();
      setStatus('Editor active · select an object from the scene hierarchy or viewport');
      notify('World editor enabled · F2 to return to game');
    } else {
      setSelected(null);
      notify('Returned to game');
    }
  }

  transform.addEventListener('dragging-changed', event => { if (event.value) historyMark(); orbit.enabled = active && !event.value; });
  transform.addEventListener('change', () => { if (selected) { boxHelper.setFromObject(selected); syncInspector(); } });
  $('#world-editor-open').addEventListener('click', () => toggle(true));
  $('#we-close').addEventListener('click', () => toggle(false));
  $('#we-search').addEventListener('input', refreshHierarchy);
  ['#we-color', '#we-roughness', '#we-metalness'].forEach(selector => $(selector).addEventListener('pointerdown', historyMark));
  $('#we-color').addEventListener('input', event => { getActiveMaterial()?.material?.color?.set(event.target.value); });
  $('#we-material-slot').addEventListener('change', event => { activeMaterialIndex = Number(event.target.value) || 0; syncInspector(); });
  $('#we-roughness').addEventListener('input', event => { const material = getActiveMaterial()?.material; if (material && 'roughness' in material) material.roughness = Number(event.target.value); });
  $('#we-metalness').addEventListener('input', event => { const material = getActiveMaterial()?.material; if (material && 'metalness' in material) material.metalness = Number(event.target.value); });
  $('#we-texture').addEventListener('click', () => $('#we-texture-file').click());
  $('#we-texture-file').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file || !selected) return;
    try {
      const textureId = 'texture-' + Date.now() + '-' + Math.floor(Math.random() * 100000);
      await storeAsset(textureId, file);
      const url = URL.createObjectURL(file);
      const texture = await new THREE.TextureLoader().loadAsync(url);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      selected.traverse(child => {
        if (!child.isMesh) return;
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        materials.forEach(material => {
          if (!material) return;
          material.map = texture;
          material.needsUpdate = true;
          material.userData = material.userData || {};
          material.userData.editorTextureId = textureId;
        });
      });
      selected.userData.editorTextureId = textureId;
      setStatus('Texture applied · save changes to keep it');
      URL.revokeObjectURL(url);
    } catch (error) { setStatus('Texture failed: ' + error.message); }
    event.target.value = '';
  });
  $('#we-collision').addEventListener('change', event => { if (!selected) return; historyMark(); selected.userData.editorCollision = event.target.checked; setStatus(event.target.checked ? 'Solid collision enabled' : 'Collision disabled'); });
  $('#we-collider-shape').addEventListener('change', event => { if (!selected) return; historyMark(); selected.userData.editorColliderShape = event.target.value; setStatus('Collider shape set to ' + event.target.value + ' (current physics uses box bounds)'); });
  ['#we-col-x','#we-col-z','#we-col-w','#we-col-d'].forEach(id => $(id).addEventListener('change', () => { if (!selected) return; historyMark(); const number = selector => Number($(selector).value); selected.userData.editorCollider = { x: number('#we-col-x'), z: number('#we-col-z'), width: Math.max(.1, number('#we-col-w')), depth: Math.max(.1, number('#we-col-d')) }; syncInspector(); boxHelper.setFromObject(selected); setStatus('Custom collision box updated'); }));
  $('#we-apply-all-materials').addEventListener('click', () => { if (!selected) return; historyMark(); const colour = $('#we-color').value; selected.traverse(child => { if (!child.isMesh) return; const materials = Array.isArray(child.material) ? child.material : [child.material]; materials.forEach(material => { if (material?.color) { material.color.set(colour); material.needsUpdate = true; } }); }); setStatus('Colour applied to all model meshes'); });
  $('#we-paint').addEventListener('click', () => { terrainPaintMode = !terrainPaintMode; sculptEnabled = false; $('#we-sculpt').textContent = 'Enable sculpt'; $('#we-paint').textContent = terrainPaintMode ? 'Painting enabled' : 'Paint textures'; setStatus(terrainPaintMode ? 'Choose a terrain material and paint' : 'Painting disabled'); });
  $('#we-paint-type').addEventListener('change', event => { terrainPaintColour = event.target.value; });
  $('#we-terrain-texture').addEventListener('click', () => $('#we-terrain-texture-file').click());
  $('#we-terrain-texture-file').addEventListener('change', event => {
    const file = event.target.files?.[0]; if (!file) return;
    const url = URL.createObjectURL(file); const image = new Image();
    image.onload = () => { terrainBrushImage = image; URL.revokeObjectURL(url); setStatus('Paint texture loaded · enable Paint textures and drag on terrain'); };
    image.onerror = () => { URL.revokeObjectURL(url); setStatus('Could not load paint image'); };
    image.src = url; event.target.value = '';
  });
  $('#we-terrain-resize').addEventListener('click', () => {
    if (!selected?.userData.editorTerrain) return;
    const width = THREE.MathUtils.clamp(Number($('#we-terrain-width').value) || 60, 10, 2000);
    const depth = THREE.MathUtils.clamp(Number($('#we-terrain-depth').value) || 60, 10, 2000);
    const segments = Math.round(THREE.MathUtils.clamp(Number($('#we-terrain-resolution').value) || 48, 8, 1024));
    historyMark();
    const old = selected.geometry, attr = old.attributes.position;
    const oldWidth = selected.userData.editorTerrainSize?.[0] || 60, oldDepth = selected.userData.editorTerrainSize?.[1] || 60;
    const oldX = old.parameters?.widthSegments ?? (attr.count ? Math.round(Math.sqrt(attr.count)) - 1 : 48);
    const oldZ = old.parameters?.heightSegments ?? oldX;
    const heights = Array.from({length: oldZ + 1}, (_, z) => Array.from({length: oldX + 1}, (_, x) => attr.getY(z * (oldX + 1) + x)));
    const geometry = new THREE.PlaneGeometry(width, depth, segments, segments); geometry.rotateX(-Math.PI / 2);
    const next = geometry.attributes.position;
    const sample = (gx, gz) => {
      const fx = THREE.MathUtils.clamp((gx / segments + .5) * oldX, 0, oldX), fz = THREE.MathUtils.clamp((gz / segments + .5) * oldZ, 0, oldZ);
      const x0 = Math.floor(fx), z0 = Math.floor(fz), x1 = Math.min(oldX, x0 + 1), z1 = Math.min(oldZ, z0 + 1), tx = fx - x0, tz = fz - z0;
      return THREE.MathUtils.lerp(THREE.MathUtils.lerp(heights[z0][x0], heights[z0][x1], tx), THREE.MathUtils.lerp(heights[z1][x0], heights[z1][x1], tx), tz);
    };
    for (let z = 0; z <= segments; z++) for (let x = 0; x <= segments; x++) next.setY(z * (segments + 1) + x, sample(x, z));
    next.needsUpdate = true; geometry.computeVertexNormals(); geometry.computeBoundingBox(); geometry.computeBoundingSphere();
    selected.geometry = geometry; old.dispose(); selected.userData.editorTerrainSize = [width, depth]; selected.userData.editorTerrainSegments = segments;
    selected.updateMatrixWorld(true); boxHelper.setFromObject(selected); setStatus('Terrain resized · sculpted heights preserved; triangle collision follows new surface');
  });
  $('#we-sculpt').addEventListener('click', () => { terrainPaintMode = false; $('#we-paint').textContent = 'Paint textures';
    if (!selected?.userData.editorTerrain) return;
    sculptEnabled = !sculptEnabled;
    brushHelper.visible = sculptEnabled;
    $('#we-sculpt').textContent = sculptEnabled ? 'Brush enabled' : 'Enable brush';
    setStatus(sculptEnabled ? 'Drag on the terrain to sculpt' : 'Terrain brush disabled');
  });
  $('#we-raise').addEventListener('click', () => { sculptDirection = 1; $('#we-raise').classList.add('active'); $('#we-lower').classList.remove('active'); });
  $('#we-lower').addEventListener('click', () => { sculptDirection = -1; $('#we-lower').classList.add('active'); $('#we-raise').classList.remove('active'); });
  $('#we-name').addEventListener('change', event => {
    if (!selected) return;
    historyMark();
    selected.name = event.target.value.trim() || 'Scene object';
    selectedLabel.textContent = selected.name;
    refreshHierarchy();
    setStatus('Object renamed');
  });
  ui.querySelectorAll('.we-inspector [data-vector]').forEach(input => input.addEventListener('change', () => {
    if (!selected) return;
    const vector = input.dataset.vector;
    const axis = Number(input.dataset.axis);
    const value = Number(input.value);
    if (!Number.isFinite(value)) { syncInspector(); return; }
    if (vector === 'position') selected.position.setComponent(axis, value);
    else if (vector === 'rotation') selected.rotation.setComponent(axis, THREE.MathUtils.degToRad(value));
    else selected.scale.setComponent(axis, Math.max(0.001, value));
    boxHelper.setFromObject(selected);
    syncInspector();
    setStatus('Transform updated');
  }));
  $('#we-focus').addEventListener('click', () => {
    if (!selected) return;
    orbit.target.copy(selected.position);
    const direction = camera.position.clone().sub(selected.position);
    if (direction.lengthSq() < 0.01) direction.set(0, 0.5, 1);
    direction.normalize();
    camera.position.copy(selected.position).addScaledVector(direction, 18);
    orbit.update();
    setStatus('Focused on ' + (selected.name || 'object'));
  });
  ui.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => setMode(button.dataset.mode)));
  ui.querySelectorAll('[data-add]').forEach(button => button.addEventListener('click', () => addObject(button.dataset.add)));
  $('#we-snap').addEventListener('change', event => {
    const enabled = event.target.checked;
    transform.setTranslationSnap(enabled ? 1 : null);
    transform.setRotationSnap(enabled ? THREE.MathUtils.degToRad(15) : null);
    transform.setScaleSnap(enabled ? 0.25 : null);
  });
  $('#we-delete').addEventListener('click', () => {
    if (!selected) {
      setStatus('Select an object first');
      return;
    }
    if (selected.userData.editorProtected) {
      setStatus('The main island terrain is protected and cannot be deleted');
      return;
    }
    historyMark();
    const object = selected;
    const key = object.userData.editorKey;
    if (!key) {
      setStatus('Cannot delete: object has no editor ID');
      return;
    }
    if (object.userData.editorCreated) {
      createdObjects.delete(key);
    } else {
      deletedKeys.add(key);
      deletedObjects.set(key, object);
    }
    transform.detach();
    boxHelper.visible = false;
    scene.remove(object);
    selected = null;
    selectedLabel.textContent = 'Nothing selected';
    $('#we-delete').disabled = true;
    refreshHierarchy(); refreshAssetBrowser(); syncInspector();
    setStatus('Object deleted · click Save changes to keep it');
  });
  $('#we-upload').addEventListener('click', () => $('#we-upload-file').click());
  $('#we-upload-file').addEventListener('change', event => { const file = event.target.files?.[0]; if (file) uploadModel(file); event.target.value = ''; });
  $('#we-save').addEventListener('click', saveLocal);
  $('#we-undo').addEventListener('click', undo);
  $('#we-redo').addEventListener('click', redo);
  $('#we-export').addEventListener('click', downloadJson);
  $('#we-import').addEventListener('click', () => $('#we-file').click());
  $('#we-file').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try { applyData(JSON.parse(await file.text())); notify('World file imported'); }
    catch (error) { setStatus('Import failed: ' + error.message); }
    event.target.value = '';
  });
  renderer.domElement.addEventListener('pointerdown', event => {
    if (!active || (!sculptEnabled && !terrainPaintMode) || !selected?.userData.editorTerrain || event.button !== 0) return;
    if (sculptAt(event)) {
      event.preventDefault();
      event.stopPropagation();
      setStatus(terrainPaintMode ? 'Terrain painted' : (sculptDirection > 0 ? 'Terrain raised' : 'Terrain lowered'));
    }
  }, true);
  renderer.domElement.addEventListener('pointermove', event => {
    if (!active || !selected?.userData.editorTerrain || (!sculptEnabled && !terrainPaintMode)) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObject(selected, false)[0];
    if (hit) { brushHelper.visible = true; brushHelper.position.copy(hit.point).add(new THREE.Vector3(0, 0.035, 0)); brushHelper.scale.setScalar(Number($('#we-brush-size').value)); }
    else brushHelper.visible = false;
    if ((event.buttons & 1) && (sculptEnabled || terrainPaintMode)) {
      if (sculptAt(event)) event.preventDefault();
    }
  });
  renderer.domElement.addEventListener('click', pick);
  addEventListener('keydown', event => {
    if (event.code === 'F2') { event.preventDefault(); toggle(); return; }
    if (!active || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target?.isContentEditable) return;
    if (['KeyW','KeyA','KeyS','KeyD','KeyQ','KeyE','ShiftLeft','ShiftRight'].includes(event.code)) { flyKeys.add(event.code); event.preventDefault(); }
    if (event.code === 'Escape') { if (lookPointer) { lookPointer = false; orbit.enabled = true; } else toggle(false); }
  });
  addEventListener('keyup', event => { flyKeys.delete(event.code); });
  let lookPointerId = null;
  const stopEditorLook = () => {
    if (!lookPointer) return;
    lookPointer = false;
    lookPointerId = null;
    orbit.enabled = active;
  };
  renderer.domElement.addEventListener('pointerdown', event => {
    if (!active || event.button !== 2) return;
    event.preventDefault();
    lookPointer = true;
    lookPointerId = event.pointerId;
    lastLookX = event.clientX;
    lastLookY = event.clientY;
    orbit.enabled = false;
    try { renderer.domElement.setPointerCapture(event.pointerId); } catch {}
  });
  addEventListener('pointerup', event => {
    if (lookPointer && (lookPointerId === null || event.pointerId === lookPointerId)) stopEditorLook();
  });
  renderer.domElement.addEventListener('pointercancel', stopEditorLook);
  addEventListener('blur', stopEditorLook);
  renderer.domElement.addEventListener('pointermove', event => {
    if (!active) return;
    // Recover the drag if the browser drops the initial right-button pointer event.
    if (!lookPointer && (event.buttons & 2) === 2) {
      lookPointer = true;
      lookPointerId = event.pointerId;
      lastLookX = event.clientX;
      lastLookY = event.clientY;
      orbit.enabled = false;
      return;
    }
    if (!lookPointer || (lookPointerId !== null && event.pointerId !== lookPointerId)) return;
    const dx = event.clientX - lastLookX, dy = event.clientY - lastLookY;
    lastLookX = event.clientX;
    lastLookY = event.clientY;
    const direction = camera.getWorldDirection(new THREE.Vector3());
    flyYaw = Math.atan2(direction.x, -direction.z) - dx * 0.003;
    flyPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(direction.y, -1, 1)) - dy * 0.003, -1.45, 1.45);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(flyPitch, flyYaw, 0);
  });
  renderer.domElement.addEventListener('contextmenu', event => { if (active) event.preventDefault(); });

  (async () => {
    try {
      const response = await fetch('/__open-city/world', { cache: 'no-store' });
      if (response.ok) {
        const data = await response.json();
        applyData(data);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        setStatus('Loaded world from game folder');
        return;
      }
    } catch (error) { console.warn('Could not load folder world file', error); }
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) applyData(JSON.parse(saved));
    } catch (error) { console.warn('OPEN CITY world editor: saved changes could not be loaded', error); }
  })();

  return {
    get isActive() { return active; },
    getTerrainHeight(x, z) {
      // Triangle-accurate terrain contact: raycast the live, deformed terrain
      // geometry so hills and valleys are followed instead of using an AABB.
      const terrains = scene.children.filter(object => object.userData.editorTerrain && object.visible);
      if (!terrains.length) return 0;
      for (const terrain of terrains) terrain.updateMatrixWorld(true);
      const down = new THREE.Raycaster(new THREE.Vector3(x, 10000, z), new THREE.Vector3(0, -1, 0), 0, 20000);
      const hits = down.intersectObjects(terrains, true);
      return hits.length ? hits[0].point.y : 0;
    },
    getTerrainSurface(x, z) {
      // Expose the exact triangle hit and normal for grounded actors and vehicles.
      const terrains = scene.children.filter(object => object.userData.editorTerrain && object.visible);
      if (!terrains.length) return null;
      for (const terrain of terrains) terrain.updateMatrixWorld(true);
      const down = new THREE.Raycaster(new THREE.Vector3(x, 10000, z), new THREE.Vector3(0, -1, 0), 0, 20000);
      const hit = down.intersectObjects(terrains, true)[0];
      if (!hit) return null;
      return { height: hit.point.y, point: hit.point.clone(), normal: hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0), object: hit.object };
    },
    getCollisionBounds() {
      const bounds = [];
      assignKeys();
      for (const object of scene.children) {
        if (!isSelectable(object)) continue;
        // Terrain collision is handled by its real triangles in getTerrainHeight,
        // never by a rectangular box collider.
        if (object.userData.editorTerrain || !object.userData.editorCollision) continue;
        const box = new THREE.Box3().setFromObject(object);
        if (box.isEmpty()) continue;
        const dimensions = box.getSize(new THREE.Vector3());
        // Flat road, pavement and ground surfaces are walkable floors, not walls.
        // Their top height is handled by terrain/floor sampling, never by a blocking footprint.
        const label = String(object.name || object.userData.editorKind || '').toLowerCase();
        if (/road|sidewalk|pavement|ground|floor|marking|lane|terrain/.test(label) || dimensions.y < 0.32) continue;
        const custom = object.userData.editorCollider;
        if (custom) {
          const center = box.getCenter(new THREE.Vector3());
          const localOffset = new THREE.Vector3(custom.x || 0, 0, custom.z || 0).multiply(object.scale).applyEuler(object.rotation);
          center.add(localOffset);
          const width = Math.max(.1, custom.width || box.max.x - box.min.x);
          const depth = Math.max(.1, custom.depth || box.max.z - box.min.z);
          bounds.push({ minX: center.x - width / 2, maxX: center.x + width / 2, minZ: center.z - depth / 2, maxZ: center.z + depth / 2, shape: 'box' });
        } else bounds.push({ minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, shape: 'box' });
      }
      return bounds;
    },
    update(dt = 1 / 60) {
      if (!active) return;
      if (flyKeys.size) {
        const forward = camera.getWorldDirection(new THREE.Vector3());
        const flatForward = new THREE.Vector3(forward.x, 0, forward.z).normalize();
        const right = new THREE.Vector3().crossVectors(flatForward, new THREE.Vector3(0, 1, 0)).normalize().negate();
        const move = new THREE.Vector3();
        if (flyKeys.has('KeyW')) move.add(flatForward);
        if (flyKeys.has('KeyS')) move.sub(flatForward);
        if (flyKeys.has('KeyD')) move.add(right);
        if (flyKeys.has('KeyA')) move.sub(right);
        if (flyKeys.has('KeyE')) move.y += 1;
        if (flyKeys.has('KeyQ')) move.y -= 1;
        if (move.lengthSq()) {
          move.normalize().multiplyScalar((flyKeys.has('ShiftLeft') || flyKeys.has('ShiftRight') ? 90 : 30) * Math.min(dt, .05));
          camera.position.add(move);
          orbit.target.add(move);
        }
      }
      if (lookPointer) orbit.enabled = false; else orbit.update();
      if (selected) { boxHelper.setFromObject(selected); syncInspector(); }
    },
    toggle,
    dispose() {
      renderer.domElement.removeEventListener('click', pick);
      brushHelper.geometry.dispose(); brushHelper.material.dispose(); scene.remove(brushHelper);
      transform.dispose();
      orbit.dispose();
      ui.remove();
    }
  };
}
