/* global d3, curriculum, nodes, adjacency, catalog, format, normalize, select, persist, route, active,
   renderResults, $ */
'use strict';
// Plates of the atlas: Mathematics overview, region, topic and region-to-region crossings.
// Loaded before app.js; every figure here is computed from data/graph.json at start-up.

const REGION_PATTERNS = { Number: 'stipple', 'Geometry and Measure': 'contour', Algebra: 'hatch', 'Data and Statistics': 'crosshatch' };
const PATTERN_CYCLE = ['stipple', 'contour', 'hatch', 'crosshatch'];
const STARTING_TOPICS = ['Fractions', 'Straight Line Graphs', 'Angles', 'Probability'];
const plateMeasure = document.createElement('canvas').getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const mobileMap = matchMedia('(max-width: 760px)');
mobileMap.addEventListener('change', ({ matches }) => {
  const art = document.querySelector('.subject-map-art, .topic-map-art');
  if (art) art.toggleAttribute('inert', matches);
  for (const slot of document.querySelectorAll('.topic-directory-slot')) slot.dispatchEvent(new Event('atlas-layout-change'));
});
let atlasData;
let atlasIndexEntries = [];
let plateCrossingQuery = '';
let platePlace = null;
let plateExpanded = [];
let plateZoomFrom = null;

const plural = (n, noun, many = `${noun}s`) => `${format.format(n)} ${n === 1 ? noun : many}`;
const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const regionRoute = (region) => `subject/${region.slug}`;
const topicRoute = (name) => `topic/${encodeURIComponent(name)}`;
const orderedPair = (a, b) => [a, b].sort((left, right) => left.name.localeCompare(right.name));
const crossingRoute = (a, b) => `crossing/${orderedPair(a, b).map((subject) => subject.slug).join('~')}`;
const topicPairRoute = (a, b) => `route/${orderedPair(a, b).map((topic) => encodeURIComponent(topic.name).replace(/~/g, '%7E')).join('~')}`;

function routeTopics(path) {
  const parts = path.split('~');
  if (parts.length !== 2) return null;
  try {
    const [a, b] = parts.map((part) => atlasData.topics.get(decodeURIComponent(part)));
    return a && b && a !== b && a.shares.has(b.name) ? orderedPair(a, b) : null;
  } catch {
    return null;
  }
}
const increment = (map, key) => map.set(key, (map.get(key) || 0) + 1);

function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (name === 'class') node.className = value;
    else if (name === 'text') node.textContent = value;
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child != null && child !== false));
  return node;
}

function buildAtlas() {
  const regions = [...curriculum.keys()].sort((a, b) => a.localeCompare(b)).map((name, index) => ({
    name, slug: slugify(name), pattern: REGION_PATTERNS[name] || PATTERN_CYCLE[index % PATTERN_CYCLE.length],
    topics: [], skills: 0, misconceptions: new Set()
  }));
  const regionByName = new Map(regions.map((region) => [region.name, region]));
  const regionBySlug = new Map(regions.map((region) => [region.slug, region]));
  const topics = new Map();
  for (const region of regions) {
    for (const [name, subtopics] of curriculum.get(region.name)) {
      const skills = [...subtopics.values()].flat();
      const topic = { name, region, subtopics, skills, misconceptions: new Set(), shares: new Map() };
      topics.set(name, topic);
      region.topics.push(topic);
      region.skills += skills.length;
    }
    region.topics.sort((a, b) => a.name.localeCompare(b.name));
  }
  const crossings = [];
  const crossingByRoute = new Map();
  regions.forEach((a, i) => regions.slice(i + 1).forEach((b) => {
    const crossing = { key: crossingRoute(a, b), a, b, misconceptions: [] };
    crossings.push(crossing);
    crossingByRoute.set(crossing.key, crossing);
  }));
  const placesOf = new Map();
  const wanderers = [];
  let misconceptionTotal = 0;
  // catalog is A–Z, so every crossing list is alphabetical as it is filled.
  for (const node of catalog) {
    if (node.type !== 'misconception') continue;
    misconceptionTotal += 1;
    const regionSkills = new Map(), topicSkills = new Map();
    for (const { key } of adjacency.get(node.key)) {
      const skill = nodes.get(key);
      increment(regionSkills, skill.subject);
      increment(topicSkills, skill.topic);
    }
    placesOf.set(node.key, { regions: regionSkills, topics: topicSkills });
    for (const name of regionSkills.keys()) regionByName.get(name).misconceptions.add(node.key);
    const topicNames = [...topicSkills.keys()];
    for (const name of topicNames) {
      const topic = topics.get(name);
      topic.misconceptions.add(node.key);
      for (const other of topicNames) if (other !== name) increment(topic.shares, other);
    }
    if (regionSkills.size < 2) continue;
    wanderers.push(node.key);
    const names = [...regionSkills.keys()];
    names.forEach((a, i) => names.slice(i + 1).forEach((b) =>
      crossingByRoute.get(crossingRoute(regionByName.get(a), regionByName.get(b))).misconceptions.push(node)));
  }
  crossings.sort((a, b) => b.misconceptions.length - a.misconceptions.length || a.key.localeCompare(b.key));
  atlasData = { regions, regionByName, regionBySlug, topics, crossings, crossingByRoute, placesOf, wanderers, misconceptionTotal };
  atlasIndexEntries = [
    ...regions.map((region) => ({ key: regionRoute(region), label: region.name, type: 'subject' })),
    ...[...topics.values()].map((topic) => ({ key: topicRoute(topic.name), label: topic.name, type: 'topic' })),
    ...crossings.map((crossing) => ({ key: crossing.key, label: crossingTitle(crossing), type: 'crossing' }))
  ].map((entry) => ({ ...entry, searchLabel: normalize(entry.label), searchText: normalize(`${entry.label} ${entry.type}`) }));
}

function canonicalRoute(raw) {
  if (raw == null) return null;
  if (nodes.has(raw)) return raw;
  if (raw === '' || raw === 'atlas') return 'atlas';
  const slash = raw.indexOf('/');
  if (slash < 0 || !atlasData) return null;
  const kind = raw.slice(0, slash);
  if (kind === 'route') {
    const topics = routeTopics(raw.slice(slash + 1));
    return topics ? topicPairRoute(...topics) : null;
  }
  let name;
  try { name = decodeURIComponent(raw.slice(slash + 1)); } catch { return null; }
  if (kind === 'subject' || kind === 'region') {
    const region = atlasData.regionBySlug.get(name.toLowerCase());
    return region ? regionRoute(region) : null;
  }
  if (kind === 'topic') return atlasData.topics.has(name) ? topicRoute(name) : null;
  if (kind === 'crossing') {
    const [a, b, extra] = name.toLowerCase().split('~').map((slug) => atlasData.regionBySlug.get(slug));
    return a && b && a !== b && extra === undefined ? crossingRoute(a, b) : null;
  }
  return null;
}

// Returns { kind, region?, topic?, crossing?, node? } for a canonical route.
function describeRoute(key) {
  if (nodes.has(key)) return { kind: 'record', node: nodes.get(key) };
  if (key === 'atlas') return { kind: 'atlas' };
  const [kind, arg] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
  if (kind === 'subject') return { kind: 'region', region: atlasData.regionBySlug.get(arg) };
  if (kind === 'topic') {
    const topic = atlasData.topics.get(decodeURIComponent(arg));
    return { kind, topic, region: topic.region };
  }
  if (kind === 'route') {
    const [a, b] = routeTopics(arg);
    const shared = [...a.misconceptions].filter((id) => b.misconceptions.has(id));
    return { kind, crossing: { key, a, b, misconceptions: shared.map((id) => nodes.get(id)) } };
  }
  return { kind, crossing: atlasData.crossingByRoute.get(key) };
}

const crossingTitle = (crossing) => `${crossing.a.name} ⇄ ${crossing.b.name}`;
const displayLabel = (label) => label.split('⇄').flatMap((part, index) => index ? [h('span', { class: 'crossing-arrow' }, '⇄'), part] : [part]);

function routeTitle(key) {
  const view = describeRoute(key);
  if (view.kind === 'record') return view.node.label;
  if (view.kind === 'atlas') return 'Mathematics';
  if (view.crossing) return crossingTitle(view.crossing);
  return (view.topic || view.region).name;
}

function atlasSnapshot() {
  return { crossingQuery: plateCrossingQuery, place: platePlace, expanded: [...plateExpanded] };
}

function restoreAtlasSnapshot(saved) {
  plateCrossingQuery = saved.crossingQuery || '';
  platePlace = saved.place || null;
  plateExpanded = [...(saved.expanded || [])];
}

function resetAtlasState() {
  plateCrossingQuery = '';
  plateExpanded = [];
}

// Breadcrumbs show the plate a record sits in. A misconception spans topics, so use the plate the reader came from.
function crumbsFor(key) {
  const view = describeRoute(key);
  const crumbs = [{ label: 'Mathematics', key: 'atlas' }];
  const addRegion = (region) => crumbs.push({ label: region.name, key: regionRoute(region) });
  const addTopic = (topic) => crumbs.push({ label: topic.name, key: topicRoute(topic.name) });
  if (view.kind === 'region') addRegion(view.region);
  if (view.kind === 'topic') { addRegion(view.region); addTopic(view.topic); }
  if (view.crossing) crumbs.push({ label: crossingTitle(view.crossing), key });
  if (view.kind === 'record' && view.node.type === 'skill') {
    addRegion(atlasData.regionByName.get(view.node.subject));
    addTopic(atlasData.topics.get(view.node.topic));
  }
  if (view.kind === 'record' && view.node.type === 'misconception') {
    const places = atlasData.placesOf.get(key);
    const from = platePlace && describeRoute(platePlace);
    if (from?.kind === 'topic' && places.topics.has(from.topic.name)) { addRegion(from.region); addTopic(from.topic); }
    else if (from?.kind === 'region' && places.regions.has(from.region.name)) addRegion(from.region);
    else if (from?.crossing?.misconceptions.includes(view.node)) {
      crumbs.push({ label: crossingTitle(from.crossing), key: platePlace });
    } else if (places.regions.size === 1) {
      addRegion(atlasData.regionByName.get([...places.regions.keys()][0]));
      if (places.topics.size === 1) addTopic(atlasData.topics.get([...places.topics.keys()][0]));
    }
  }
  if (view.kind === 'record') crumbs.push({ label: view.node.label, key });
  return crumbs;
}

function renderWayfinding(key) {
  document.title = key === HOME ? 'Atlas of Misconceptions' : `${routeTitle(key)} · Atlas of Misconceptions`;
  const crumbs = key === HOME ? [] : crumbsFor(key);
  $('crumbs').replaceChildren(...crumbs.map((crumb, index) => {
    const last = index === crumbs.length - 1;
    if (last) return h('li', { 'aria-current': 'page', class: 'arrive', title: crumb.label }, ...displayLabel(crumb.label));
    return h('li', null, h('a', { href: `#${crumb.key}`, title: crumb.label }, h('span', null, ...displayLabel(crumb.label))));
  }));
}

function renderRecordPlaces(node) {
  const line = $('focus-regions');
  if (node.type === 'skill') {
    platePlace = topicRoute(node.topic);
    line.hidden = true;
    return;
  }
  const places = atlasData.placesOf.get(node.key);
  const regions = [...places.regions].map(([name, skills]) => [atlasData.regionByName.get(name), skills])
    .sort(([a], [b]) => a.name.localeCompare(b.name));
  const parts = [h('span', { class: 'eyebrow' }, 'Tagged in')];
  regions.forEach(([region, skills], index) => parts.push(index ? ' · ' : ' ',
    h('a', { href: `#${regionRoute(region)}` }, region.name), ` (${plural(skills, 'skill')})`));
  if (regions.length > 1) {
    parts.push(h('br'), h('span', { class: 'eyebrow' }, regions.length > 2 ? 'Crossings' : 'Crossing'));
    regions.forEach(([a], i) => regions.slice(i + 1).forEach(([b], j) => {
      const crossing = atlasData.crossingByRoute.get(crossingRoute(a, b));
      parts.push(i + j ? ' · ' : ' ', h('a', { href: `#${crossing.key}`, class: 'crossing-link' },
        ...displayLabel(crossingTitle(crossing)), ` (${format.format(crossing.misconceptions.length)} shared)`));
    }));
  }
  line.replaceChildren(...parts);
  line.hidden = false;
}

// ---------- Plate geometry ----------

function packedAtlas() {
  if (atlasData.pack) return atlasData.pack;
  const tree = {
    children: atlasData.regions.map((region) => ({
      region, children: region.topics.map((topic) => ({
        topic, children: [...topic.subtopics].map(([name, skills]) => ({ subtopic: name, value: skills.length }))
      }))
    }))
  };
  const root = d3.hierarchy(tree).sum((d) => d.value || 0).sort((a, b) => b.value - a.value || 0);
  d3.pack().size([1000, 1000]).padding((n) => [64, 6, 2][n.depth] ?? 1)(root);
  atlasData.pack = root;
  return root;
}

// Fit packed circles into a viewBox without scaling stroke widths or type.
function projector(circles, width, height, margin) {
  const x0 = d3.min(circles, (c) => c.x - c.r), x1 = d3.max(circles, (c) => c.x + c.r);
  const y0 = d3.min(circles, (c) => c.y - c.r), y1 = d3.max(circles, (c) => c.y + c.r);
  const k = Math.min((width - margin.left - margin.right) / (x1 - x0), (height - margin.top - margin.bottom) / (y1 - y0));
  const dx = margin.left + (width - margin.left - margin.right - (x1 - x0) * k) / 2 - x0 * k;
  const dy = margin.top + (height - margin.top - margin.bottom - (y1 - y0) * k) / 2 - y0 * k;
  return (c) => ({ x: dx + c.x * k, y: dy + c.y * k, r: c.r * k });
}

function wrapText(text, width, font) {
  plateMeasure.font = font;
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const joined = line ? `${line} ${word}` : word;
    if (!line || plateMeasure.measureText(joined).width <= width) line = joined;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return { lines, width: Math.max(...lines.map((l) => plateMeasure.measureText(l).width)) };
}

function svgPlate(className, width, height, label) {
  return d3.create('svg').attr('class', `plate-svg ${className}`).attr('viewBox', `0 0 ${width} ${height}`)
    .attr('role', 'group').attr('aria-label', label);
}

function drawGraticule(svg, width, height, step) {
  const g = svg.insert('g', ':first-child').attr('class', 'graticule').attr('aria-hidden', 'true');
  for (let x = step; x < width; x += step) g.append('line').attr('x1', x).attr('x2', x).attr('y1', 0).attr('y2', height);
  for (let y = step; y < height; y += step) g.append('line').attr('y1', y).attr('y2', y).attr('x1', 0).attr('x2', width);
}

function drawCoast(g, c, rings = [5, 11, 18]) {
  for (const [i, gap] of rings.entries()) {
    g.append('circle').attr('class', `waterline w${i}`).attr('cx', c.x).attr('cy', c.y).attr('r', c.r + gap).attr('aria-hidden', 'true');
  }
}

// Plate text is set in viewBox units, so it shrinks with the plate. --k (viewBox units per CSS pixel) lets labels keep a
// readable on-screen size; onScale(k) re-lays out anything whose placement depends on label size.
function watchPlateScale(svg, onScale) {
  const viewWidth = svg.viewBox.baseVal.width;
  let last = 0;
  const observer = new ResizeObserver(() => {
    if (!svg.isConnected) { observer.disconnect(); return; }
    const width = svg.getBoundingClientRect().width;
    if (!width) return;
    const k = Math.round(viewWidth / width * 50) / 50;
    if (k === last) return;
    last = k;
    svg.style.setProperty('--k', k);
    onScale?.(k);
  });
  observer.observe(svg);
}

// Boxes around each drawn glyph of an SVG <text>, in its user space (tight even for text on a curved path).
function glyphBoxes(text) {
  const boxes = [];
  const content = text.textContent;
  for (let i = 0; i < text.getNumberOfChars(); i++) {
    if (!content[i]?.trim()) continue;
    try {
      const { x, y, width, height } = text.getExtentOfChar(i);
      if (width || height) boxes.push({ x, y, width, height });
    } catch { /* glyphs past the end of a textPath are not drawn */ }
  }
  return boxes;
}

const boxesMeet = (a, b, gap = 0) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;

// ---------- Rendering ----------

function renderPlate(key) {
  const view = describeRoute(key);
  const host = $('plate-view');
  host.dataset.kind = view.kind;
  if (view.kind === 'atlas') { platePlace = null; host.replaceChildren(...atlasPlate()); }
  else { platePlace = key; }
  if (view.kind === 'region') host.replaceChildren(...regionPlate(view.region));
  if (view.kind === 'topic') host.replaceChildren(...topicPlate(view.topic));
  if (view.crossing) host.replaceChildren(...crossingPlate(view.crossing, { topicLevel: view.kind === 'route' }));
  for (const plate of host.querySelectorAll('.plate')) bindTips(plate);
  const svg = host.querySelector('.plate-svg .zoom-root')?.ownerSVGElement;
  requestAnimationFrame(() => runZoom(svg));
}

function cartouche(plate, title, lines) {
  return h('div', { class: 'cartouche' },
    h('p', { class: 'eyebrow' }, plate),
    h('h2', { id: 'plate-title', tabindex: '-1' }, title),
    lines.map((line) => h('p', null, line)));
}

function plateFigure(label, ...content) {
  return h('figure', { class: 'plate', 'aria-label': label },
    h('div', { class: 'plate-inner' }, ...content, h('div', { class: 'plate-tip', 'aria-hidden': 'true', hidden: true })));
}

function patternSwatch(pattern, size = 22) {
  const svg = d3.create('svg').attr('class', 'swatch').attr('width', size).attr('height', size)
    .attr('viewBox', `0 0 ${size} ${size}`).attr('aria-hidden', 'true');
  svg.append('circle').attr('class', `topic pat-${pattern}`).attr('cx', size / 2).attr('cy', size / 2).attr('r', size / 2 - 1)
    .attr('fill', `url(#pat-${pattern})`);
  return svg.node();
}

function routeSwatch() {
  const svg = d3.create('svg').attr('class', 'swatch route-swatch').attr('width', 34).attr('height', 12).attr('aria-hidden', 'true');
  svg.append('path').attr('d', 'M3,8 Q17,0 31,8').attr('class', 'route-ink').attr('stroke-width', 3).attr('stroke-dasharray', '0 7');
  return svg.node();
}

function lightUp(scope, { regions = [], routeKey = null } = {}) {
  const on = regions.length > 0 || routeKey;
  scope.classList.toggle('lit-mode', Boolean(on));
  for (const el of scope.querySelectorAll('[data-region]')) {
    const lit = regions.includes(el.dataset.region);
    el.classList.toggle('lit', Boolean(on) && lit);
    el.classList.toggle('dim', Boolean(on) && !lit);
  }
  for (const el of scope.querySelectorAll('[data-route]')) {
    const pair = el.dataset.regions.split('|');
    const lit = routeKey ? el.dataset.route === routeKey : regions.length === 1 && pair.includes(regions[0]);
    el.classList.toggle('lit', Boolean(on) && lit);
    el.classList.toggle('dim', Boolean(on) && !lit);
  }
}

function bindLighting(scope) {
  const target = (event) => event.target.closest?.('[data-region], [data-route]');
  const light = (event) => {
    const el = target(event);
    if (!el) return;
    if (el.dataset.route) lightUp(scope, { regions: el.dataset.regions.split('|'), routeKey: el.dataset.route });
    else lightUp(scope, { regions: [el.dataset.region] });
  };
  const clear = (event) => {
    const el = target(event);
    if (el && !el.contains(event.relatedTarget)) lightUp(scope);
  };
  scope.addEventListener('pointerover', light);
  scope.addEventListener('focusin', light);
  scope.addEventListener('pointerout', clear);
  scope.addEventListener('focusout', clear);
}

const isShown = (el) => (el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : el.getClientRects().length > 0);

// Printed text the tip must not cover, as boxes relative to the plate frame: SVG names glyph by glyph, plus the
// cartouche, legend and any route tag currently lit. Circles and dots may sit under the tip.
function plateTextBoxes(host, frame) {
  const boxes = [];
  const add = (r) => { if (r.width) boxes.push({ x: r.left - frame.left, y: r.top - frame.top, width: r.width, height: r.height }); };
  for (const pill of host.querySelectorAll('.route.lit .route-count')) add(pill.getBoundingClientRect());
  for (const text of host.querySelectorAll('.plate-svg text')) {
    if (text.closest('.route-count') || !isShown(text)) continue;
    const m = text.getScreenCTM();
    if (!m) continue;
    for (const g of glyphBoxes(text)) {
      const a = new DOMPoint(g.x, g.y).matrixTransform(m), b = new DOMPoint(g.x + g.width, g.y + g.height).matrixTransform(m);
      boxes.push({ x: Math.min(a.x, b.x) - frame.left, y: Math.min(a.y, b.y) - frame.top, width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) });
    }
  }
  for (const el of host.querySelectorAll('.cartouche, .plate-legend')) add(el.getBoundingClientRect());
  return boxes;
}

function bindTips(plate) {
  const tip = plate.querySelector('.plate-tip');
  const host = plate.querySelector('.plate-inner');
  let pending = 0;
  // The tip goes above, below, right or left of the element (then a step further out): the first spot inside the plate
  // that covers no printed text, else the spot covering least. It waits a frame so the lit route tags are known.
  const place = (el) => {
    const frame = host.getBoundingClientRect(), r = el.getBoundingClientRect();
    const box = { x: r.left - frame.left, y: r.top - frame.top, width: r.width, height: r.height };
    const obstacles = plateTextBoxes(host, frame);
    const [label, ...parts] = el.dataset.tip.split(' · ');
    const detail = parts.join(' · ');
    tip.replaceChildren(label, ...(detail ? [h('small', { class: /misconception/.test(detail) ? 'misconception' : '' }, detail)] : []));
    tip.style.left = '0px';
    tip.style.top = '0px';
    tip.hidden = false;
    const gap = 8, edge = 8, cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const attempt = (maxWidth) => {
      tip.style.maxWidth = maxWidth;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      const clampX = (x) => Math.min(Math.max(x, edge), frame.width - edge - w);
      const clampY = (y) => Math.min(Math.max(y, edge), frame.height - edge - h);
      const spots = [gap, gap + h, gap + 2 * h].flatMap((d) => {
        const above = box.y - d - h, below = box.y + box.height + d, right = box.x + box.width + d, left = box.x - d - w;
        return [
          { x: clampX(cx - w / 2), y: above }, { x: clampX(cx - w / 2), y: below },
          { x: right, y: clampY(cy - h / 2) }, { x: left, y: clampY(cy - h / 2) },
          { x: clampX(box.x), y: above }, { x: clampX(box.x + box.width - w), y: above },
          { x: clampX(box.x), y: below }, { x: clampX(box.x + box.width - w), y: below }
        ];
      }).filter((s) => s.x >= edge - .5 && s.y >= edge - .5 && s.x + w <= frame.width - edge + .5 && s.y + h <= frame.height - edge + .5);
      const covered = (s) => obstacles.reduce((sum, o) => sum + (boxesMeet({ ...s, width: w, height: h }, o, 2)
        ? (Math.min(s.x + w, o.x + o.width) - Math.max(s.x, o.x) + 2) * (Math.min(s.y + h, o.y + o.height) - Math.max(s.y, o.y) + 2) : 0), 0);
      let best = { x: clampX(cx - w / 2), y: clampY(box.y - gap - h), area: Infinity, maxWidth };
      for (const s of spots) {
        const area = covered(s);
        if (area < best.area) best = { ...s, area, maxWidth };
        if (!area) break;
      }
      if (best.area) {
        // Highlighting a region can expose three route counts at once. Look for the nearest clear spot
        // beyond the usual positions before falling back to a tip that covers any text.
        let nearest = Infinity;
        for (let y = edge; y + h + edge <= frame.height; y += 8) {
          for (let x = edge; x + w + edge <= frame.width; x += 8) {
            const distance = (x + w / 2 - cx) ** 2 + (y + h / 2 - cy) ** 2;
            if (distance < nearest && !obstacles.some((o) => boxesMeet({ x, y, width: w, height: h }, o, 2))) {
              best = { x, y, area: 0, maxWidth };
              nearest = distance;
            }
          }
        }
      }
      return best;
    };
    // A long name that cannot find clear paper at full width tries again wrapped narrower.
    let best = attempt('');
    if (best.area) {
      const narrow = attempt('180px');
      if (narrow.area < best.area) best = narrow;
    }
    tip.style.maxWidth = best.maxWidth;
    tip.style.left = `${best.x}px`;
    tip.style.top = `${best.y}px`;
  };
  const show = (event) => {
    const el = event.target.closest?.('[data-tip]');
    if (!el) return;
    cancelAnimationFrame(pending);
    // A topic already named on the plate needs no tip; the tip only returns when the names are hidden.
    const names = el.classList.contains('labelled') && el.ownerSVGElement.querySelector('.plate-labels');
    if (names && isShown(names)) { tip.hidden = true; return; }
    pending = requestAnimationFrame(() => place(el));
  };
  const hide = (event) => {
    const el = event.target.closest?.('[data-tip]');
    if (el && !el.contains(event.relatedTarget)) { cancelAnimationFrame(pending); tip.hidden = true; }
  };
  host.addEventListener('pointerover', show);
  host.addEventListener('focusin', show);
  host.addEventListener('pointerout', hide);
  host.addEventListener('focusout', hide);
}

function noteZoomOrigin(link) {
  const from = link.closest('.plate-svg') && link.querySelector('.zoom-from');
  plateZoomFrom = from ? from.getBoundingClientRect() : null;
}

// The chosen circle grows into the next plate (about 240ms). Reduced motion: the plate simply appears.
function runZoom(svg) {
  const from = plateZoomFrom;
  plateZoomFrom = null;
  const root = svg?.querySelector('.zoom-root');
  if (!from || !root || reducedMotion.matches || !from.width) return;
  const ctm = svg.getScreenCTM();
  if (!ctm) return;
  const centre = new DOMPoint(from.left + from.width / 2, from.top + from.height / 2).matrixTransform(ctm.inverse());
  const { cx, cy, r } = Object.fromEntries(['cx', 'cy', 'r'].map((name) => [name, Number(root.dataset[name])]));
  const k = from.width / 2 / ctm.a / r;
  d3.select(root).attr('transform', `translate(${centre.x - k * cx},${centre.y - k * cy}) scale(${k})`).style('opacity', .4)
    .transition().duration(240).ease(d3.easeCubicOut)
    .attr('transform', 'translate(0,0) scale(1)').style('opacity', 1)
    .on('end', function() { d3.select(this).attr('transform', null).style('opacity', null); });
}

function topicPreview(id, title, items, limit, render, belowMap) {
  const preview = h('ol', { class: 'ranked', id: `${id}-list` }, items.slice(0, limit).map(render));
  if (items.length <= limit) return [preview];
  const heading = h('h3', { id: `${id}-directory-title`, tabindex: '-1' }, title);
  const list = h('ol', { class: 'ranked', id: `${id}-expanded-list` });
  const inlineSlot = h('div', { class: 'topic-directory-slot' });
  const header = h('header', null, heading, h('span', { class: 'eyebrow' }, `${format.format(items.length)} total`));
  const directory = h('section', { class: 'topic-directory', id: `${id}-directory`, 'aria-labelledby': heading.id }, header, list);
  const toggle = h('button', { type: 'button', class: 'show-all', 'aria-controls': directory.id }, `See all ${format.format(items.length)} ↓`);
  const update = () => {
    const open = plateExpanded.includes(id);
    const inline = mobileMap.matches;
    const mount = inline ? inlineSlot : belowMap;
    if (directory.parentNode !== mount) mount.append(directory);
    directory.hidden = !open;
    toggle.hidden = open && inline;
    toggle.setAttribute('aria-expanded', String(open));
    const first = inline ? limit : 0;
    if (open && (!list.children.length || list.start !== first + 1)) {
      list.start = first + 1;
      list.replaceChildren(...items.slice(first).map(render));
    }
  };
  toggle.addEventListener('click', () => {
    if (!plateExpanded.includes(id)) plateExpanded.push(id);
    update();
    heading.focus({ preventScroll: mobileMap.matches });
    persist();
  });
  header.append(h('button', {
    type: 'button', onclick: () => {
      plateExpanded = plateExpanded.filter((name) => name !== id);
      update();
      toggle.focus();
      persist();
    }
  }, 'Hide'));
  inlineSlot.addEventListener('atlas-layout-change', update);
  update();
  return [preview, toggle, inlineSlot];
}

// ---------- Plate I · Mathematics ----------

function atlasPlate() {
  const { regions, crossings, misconceptionTotal } = atlasData;
  const root = packedAtlas();
  const W = 920, H = 566;
  // The packed archipelago is opened out about its centre (radii unchanged) so routes have sea to cross.
  const cx = d3.mean(root.children, (n) => n.x), cy = d3.mean(root.children, (n) => n.y);
  const spread = (n) => ({ x: cx + (n.x - cx) * 1.7, y: cy + (n.y - cy) * 1.3, r: n.r });
  const fit = projector(root.children.map(spread), W, H, { top: 52, right: 60, bottom: 52, left: 60 });
  const placed = new Map(root.children.map((n) => [n.data.region, { node: n, ...fit(spread(n)) }]));
  const project = (n) => {
    const region = n.ancestors().at(-2), island = placed.get(region.data.region), k = island.r / region.r;
    return { x: island.x + (n.x - region.x) * k, y: island.y + (n.y - region.y) * k, r: n.r * k };
  };
  const svg = svgPlate('plate-wide', W, H, 'Mathematics: four subjects sized by skills, joined by dotted misconception routes');
  drawGraticule(svg, W, H, 92);
  const centroid = { x: d3.mean([...placed.values()], (p) => p.x), y: d3.mean([...placed.values()], (p) => p.y) };

  // Names are engraved last, so their paper outline cuts the dotted routes away behind every letter.
  const islands = svg.append('g').attr('class', 'islands');
  const routes = svg.append('g').attr('class', 'routes');
  const names = svg.append('g').attr('class', 'region-names plate-labels').attr('aria-hidden', 'true');
  for (const region of regions) {
    const c = placed.get(region);
    const a = islands.append('a').attr('class', 'island').attr('href', `#${regionRoute(region)}`).attr('data-region', region.name)
      .attr('aria-label', `${region.name}: ${plural(region.skills, 'skill')} in ${plural(region.topics.length, 'topic')}; ` +
        `${plural(region.misconceptions.size, 'misconception')} tagged. Open subject.`);
    drawCoast(a, c);
    a.append('circle').attr('class', 'land zoom-from').attr('cx', c.x).attr('cy', c.y).attr('r', c.r);
    for (const t of c.node.children) {
      const p = project(t);
      a.append('circle').attr('class', `topic pat-${region.pattern}`).attr('cx', p.x).attr('cy', p.y).attr('r', p.r)
        .attr('fill', `url(#pat-${region.pattern})`)
        .attr('data-tip', `${t.data.topic.name} · ${plural(t.data.topic.skills.length, 'skill')}`);
    }
    // Engraved names follow the coast: the name arcs over the island, the counts under it.
    // Gentle concentric arcs (radius well beyond the coast) leave room for long names such as Data and Statistics.
    // Name and counts sit together on whichever coast leaves the name more open sea.
    const id = `coast-${region.slug}`;
    plateMeasure.font = '600 15px Georgia, serif';
    const nameHalf = (plateMeasure.measureText(region.name).width * 1.3 + region.name.length * 3.9) / 2;
    const geometry = (north) => {
      const base = north ? 9 : 20, R0 = Math.max(2.6 * (c.r + base), 250), sign = north ? -1 : 1;
      const centre = { x: c.x, y: c.y + sign * (c.r + base) - sign * R0 };
      const arc = (gap) => {
        const R = R0 + gap - base, half = Math.min(R * .96, 190);
        const y = centre.y + sign * Math.sqrt(R * R - half * half);
        return `M${c.x - half},${y} A${R},${R} 0 0 ${north ? 1 : 0} ${c.x + half},${y}`;
      };
      const R = R0 + (north ? 27 : 40) - base;
      const samples = d3.range(-1, 1.01, .25).map((t) => {
        const angle = Math.asin(Math.min(1, t * nameHalf / R));
        return { x: centre.x + R * Math.sin(angle), y: centre.y + sign * R * Math.cos(angle) };
      });
      const clear = samples.every((p) => p.y > 14 && p.y < H - 4) ? Math.min(...samples.flatMap((p) =>
        [...placed.values()].filter((o) => o !== c).map((o) => Math.hypot(o.x - p.x, o.y - p.y) - o.r))) : -Infinity;
      return { name: arc(north ? 27 : 40), counts: arc(north ? 9 : 20), clear };
    };
    const [northern, southern] = [geometry(true), geometry(false)];
    const side = northern.clear >= southern.clear ? northern : southern;
    // data-region lets the name dim and light with its island.
    const name = names.append('g').attr('class', 'region-name').attr('data-region', region.name);
    name.append('path').attr('id', `${id}-n`).attr('class', 'coast-path').attr('d', side.name);
    name.append('path').attr('id', `${id}-s`).attr('class', 'coast-path').attr('d', side.counts);
    name.append('text').attr('class', 'region-label').append('textPath').attr('href', `#${id}-n`).attr('startOffset', '50%')
      .text(region.name.toUpperCase());
    name.append('text').attr('class', 'region-count').append('textPath').attr('href', `#${id}-s`).attr('startOffset', '50%')
      .text(`${format.format(region.skills)} skills · ${region.topics.length} topics`);
  }

  const width = d3.scaleSqrt().domain([0, d3.max(crossings, (c) => c.misconceptions.length)]).range([0, 6.5]);
  const tags = [];
  for (const crossing of crossings) {
    const pa = placed.get(crossing.a), pb = placed.get(crossing.b);
    const dx = pb.x - pa.x, dy = pb.y - pa.y, dist = Math.hypot(dx, dy);
    const ux = dx / dist, uy = dy / dist;
    // Bow each route away from the archipelago's centre so crossings stay legible.
    const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
    let nx = -uy, ny = ux;
    const away = (mid.x - centroid.x) * nx + (mid.y - centroid.y) * ny;
    if (away < 0) { nx = -nx; ny = -ny; }
    const inward = Math.hypot(mid.x - centroid.x, mid.y - centroid.y) < dist * .2;
    const bow = inward ? dist * .06 : dist * .16;
    const tilt = inward ? .12 : .32;
    const rim = (p, sign) => {
      const ax = sign * ux * Math.cos(tilt) + nx * Math.sin(tilt), ay = sign * uy * Math.cos(tilt) + ny * Math.sin(tilt);
      return { x: p.x + ax * (p.r + 7), y: p.y + ay * (p.r + 7) };
    };
    const s = rim(pa, 1), e = rim(pb, -1);
    const ctrl = { x: mid.x + nx * bow, y: mid.y + ny * bow };
    const n = crossing.misconceptions.length, w = width(n);
    const path = `M${s.x},${s.y} Q${ctrl.x},${ctrl.y} ${e.x},${e.y}`;
    const a = routes.append('a').attr('class', 'route').attr('href', `#${crossing.key}`).attr('data-route', crossing.key)
      .attr('data-regions', `${crossing.a.name}|${crossing.b.name}`)
      .attr('aria-label', `${crossingTitle(crossing)}: ${plural(n, 'misconception')} tagged in both subjects. Open the crossing.`);
    a.append('path').attr('class', 'route-hit').attr('d', path);
    a.append('path').attr('class', 'route-ink').attr('d', path).attr('stroke-width', w).attr('stroke-dasharray', `0 ${w * 2 + 4}`);
    const tag = a.append('g').attr('class', 'route-count');
    const body = tag.append('g');
    const text = `${format.format(n)} shared`;
    plateMeasure.font = '700 11px ui-monospace, monospace';
    const tw = plateMeasure.measureText(text).width + 14;
    body.append('rect').attr('x', -tw / 2).attr('y', -10).attr('width', tw).attr('height', 20).attr('rx', 10);
    body.append('text').attr('y', 4).text(text);
    tags.push({ s, ctrl, e, tag, body, tw, ink: a.select('.route-ink').node() });
  }
  watchPlateScale(svg.node(), (k) => placeRouteTags(svg.node(), tags, k));

  const mobileGrid = h('ul', { class: 'region-grid', 'aria-label': 'Subjects' }, regions.map((region) => {
    const c = placed.get(region);
    const mini = d3.create('svg').attr('class', 'mini-plate').attr('aria-hidden', 'true')
      .attr('viewBox', `${c.x - c.r - 8} ${c.y - c.r - 8} ${2 * c.r + 16} ${2 * c.r + 16}`);
    drawCoast(mini, c, [4]);
    mini.append('circle').attr('class', 'land').attr('cx', c.x).attr('cy', c.y).attr('r', c.r);
    for (const t of c.node.children) {
      const p = project(t);
      mini.append('circle').attr('class', `topic pat-${region.pattern}`).attr('cx', p.x).attr('cy', p.y).attr('r', p.r)
        .attr('fill', `url(#pat-${region.pattern})`);
    }
    return h('li', null, h('a', { href: `#${regionRoute(region)}`, class: 'region-card' }, mini.node(),
      h('strong', null, region.name),
      h('small', null, h('span', null, plural(region.skills, 'skill')), h('span', null, plural(region.topics.length, 'topic')))));
  }));

  const plate = plateFigure('Mathematics overview',
    cartouche('Overview', 'Mathematics', [
      `${format.format(regions.reduce((sum, r) => sum + r.skills, 0))} skills · ${format.format(misconceptionTotal)} misconceptions`
    ]),
    svg.node(), mobileGrid);

  const margin = h('aside', { class: 'plate-margin', 'aria-label': 'Key, subjects and crossings' },
    h('section', { class: 'margin-key' },
      h('h3', null, 'Key'),
      h('ul', { class: 'key-text' },
        h('li', null, h('span', { class: 'key-mark' }, patternSwatch('stipple', 16)), 'Skills'),
        h('li', null, h('span', { class: 'key-mark' }, routeSwatch()), 'Misconceptions shared'))),
    h('section', null,
      h('h3', null, 'Subjects'),
      h('ol', { class: 'region-rows' }, regions.map((region) => h('li', null,
        h('a', { href: `#${regionRoute(region)}`, 'data-region': region.name },
          patternSwatch(region.pattern),
          h('span', { class: 'row-name' }, region.name),
          h('span', { class: 'row-counts' },
            `${format.format(region.skills)} skills · ${region.topics.length} topics · ${format.format(region.misconceptions.size)} misconceptions`)))))),
    h('section', null,
      h('h3', null, 'Crossings'),
      h('p', { class: 'margin-note' }, 'Misconceptions tagged in both subjects'),
      crossingRows(crossings)));
  const starts = STARTING_TOPICS.filter((name) => atlasData.topics.has(name));
  const startLine = h('div', { class: 'starting-points' },
    h('p', null, h('span', { class: 'eyebrow' }, 'Set out'), ' ',
      starts.flatMap((name, i) => [i ? ' · ' : '', h('a', { href: `#${topicRoute(name)}` }, name)])),
    h('button', { type: 'button', class: 'wander', onclick: wander }, 'Wander to a random misconception'));
  // Highlighting one side of the page lights the other side too.
  const layout = h('div', { class: 'plate-layout atlas-layout' }, h('div', { class: 'plate-column' }, plate, startLine), margin);
  bindLighting(layout);
  return [layout];
}

// Each route's count tag sits on its own curve, at the point nearest the middle that is clear of the region names, the
// cartouche, the tags already placed and, if possible, the other routes. If it cannot fit on the curve, place it
// beside the route so it can remain visible when either region highlights all of its connections.
function placeRouteTags(svg, tags, k) {
  const scale = Math.max(1, k * 10.5 / 11);
  const { width: W, height: H } = svg.viewBox.baseVal;
  const fixed = [...svg.querySelectorAll('.region-label, .region-count')].flatMap(glyphBoxes);
  const cartouche = svg.closest('.plate-inner')?.querySelector('.cartouche');
  const ctm = svg.getScreenCTM();
  if (cartouche && ctm && isShown(cartouche)) {
    const r = cartouche.getBoundingClientRect(), inverse = ctm.inverse();
    const a = new DOMPoint(r.left, r.top).matrixTransform(inverse), b = new DOMPoint(r.right, r.bottom).matrixTransform(inverse);
    fixed.push({ x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y });
  }
  const inkDots = new Map(tags.map((t) => {
    const length = t.ink.getTotalLength(), w = Number(t.ink.getAttribute('stroke-width'));
    return [t, d3.range(0, length, 5).map((at) => {
      const p = t.ink.getPointAtLength(at);
      return { x: p.x - w / 2, y: p.y - w / 2, width: w, height: w };
    })];
  }));
  const placed = [];
  for (const t of tags) {
    const halfW = t.tw / 2 * scale, halfH = 10 * scale;
    const crossing = tags.filter((o) => o !== t).flatMap((o) => inkDots.get(o));
    const spotsAt = (offset) => [.5, .44, .56, .38, .62, .32, .68, .26, .74, .2, .8].flatMap((u) => {
      const x = (1 - u) ** 2 * t.s.x + 2 * u * (1 - u) * t.ctrl.x + u * u * t.e.x;
      const y = (1 - u) ** 2 * t.s.y + 2 * u * (1 - u) * t.ctrl.y + u * u * t.e.y;
      const dx = 2 * (1 - u) * (t.ctrl.x - t.s.x) + 2 * u * (t.e.x - t.ctrl.x), dy = 2 * (1 - u) * (t.ctrl.y - t.s.y) + 2 * u * (t.e.y - t.ctrl.y);
      const n = Math.hypot(dx, dy) || 1;
      return (offset ? [offset, -offset] : [0]).map((d) => ({ x: x - dy / n * d - halfW, y: y + dx / n * d - halfH, width: 2 * halfW, height: 2 * halfH }));
    }).filter((b) => b.x >= 2 && b.y >= 2 && b.x + b.width <= W - 2 && b.y + b.height <= H - 2);
    const onCurve = spotsAt(0), beside = [halfH + 8, 2 * halfH + 14, 3 * halfH + 20].flatMap(spotsAt);
    const clearOfNames = (b) => ![...fixed, ...placed].some((o) => boxesMeet(b, o, 3));
    const clearOfRoutes = (b) => !crossing.some((o) => boxesMeet(b, o, 1));
    const spot = onCurve.find((b) => clearOfNames(b) && clearOfRoutes(b)) || beside.find((b) => clearOfNames(b) && clearOfRoutes(b)) ||
      onCurve.find(clearOfNames) || beside.find(clearOfNames);
    const chosen = spot || onCurve[0] || { x: t.s.x - halfW, y: t.s.y - halfH, width: 2 * halfW, height: 2 * halfH };
    t.tag.attr('transform', `translate(${chosen.x + halfW},${chosen.y + halfH})`);
    t.body.attr('transform', scale === 1 ? null : `scale(${scale})`);
    placed.push(chosen);
  }
}

function crossingRows(crossings, max = d3.max(atlasData.crossings, (c) => c.misconceptions.length)) {
  return h('ol', { class: 'crossing-rows' }, crossings.map((crossing) => {
    const n = crossing.count ?? crossing.misconceptions.length;
    return h('li', null, h('a', {
      href: `#${crossing.key}`, 'data-route': crossing.key, 'data-regions': `${crossing.a.name}|${crossing.b.name}`,
      'aria-label': `${crossingTitle(crossing)}: ${plural(n, 'shared misconception')}`
    },
      h('span', { class: 'row-name' }, ...displayLabel(crossingTitle(crossing))),
      h('span', { class: 'bar', style: `--share:${n / max}`, 'aria-hidden': 'true' }),
      h('span', { class: 'row-count' }, format.format(n))));
  }));
}

function wander() {
  const { wanderers } = atlasData;
  select(wanderers[Math.floor(Math.random() * wanderers.length)], { focus: true });
}

// ---------- Plate II · region ----------

function regionPlate(region) {
  const root = packedAtlas();
  const node = root.children.find((n) => n.data.region === region);
  const S = 640;
  const project = projector([node], S, S, { top: 30, right: 30, bottom: 30, left: 30 });
  const c = project(node);
  const svg = svgPlate('plate-region', S, S, `${region.name}: ${plural(region.topics.length, 'topic')} sized by skills`);
  drawGraticule(svg, S, S, 80);
  const zoom = svg.append('g').attr('class', 'zoom-root').attr('data-cx', c.x).attr('data-cy', c.y).attr('data-r', c.r);
  drawCoast(zoom, c);
  zoom.append('circle').attr('class', 'land').attr('cx', c.x).attr('cy', c.y).attr('r', c.r);
  const labels = [];
  for (const t of node.children) {
    const topic = t.data.topic, p = project(t);
    const a = zoom.append('a').attr('class', 'topic-link').attr('href', `#${topicRoute(topic.name)}`)
      .attr('data-tip', `${topic.name} · ${plural(topic.skills.length, 'skill')}`)
      .attr('aria-label', `${topic.name}: ${plural(topic.skills.length, 'skill')}; ${plural(topic.misconceptions.size, 'misconception')} tagged. Open topic.`);
    a.append('circle').attr('class', `topic zoom-from pat-${region.pattern}`).attr('cx', p.x).attr('cy', p.y).attr('r', p.r)
      .attr('fill', `url(#pat-${region.pattern})`);
    for (const s of t.children || []) {
      const q = project(s);
      a.append('circle').attr('class', 'subtopic-ring').attr('cx', q.x).attr('cy', q.y).attr('r', q.r);
    }
    labels.push({ topic, p, link: a });
  }
  const labelLayer = zoom.append('g').attr('class', 'plate-labels').attr('aria-hidden', 'true');
  // Names keep at least 11 CSS px and counts 10, so at narrower plates fewer circles have room for a name;
  // the rest are named by the tip and the index. Labelled circles skip the tip.
  watchPlateScale(svg.node(), (k) => {
    labelLayer.selectAll('*').remove();
    const size = Math.max(13, 11 * k), countSize = Math.max(10.5, 10 * k), lead = size * 1.15, countLead = countSize * 1.5;
    for (const { topic, p, link } of labels) {
      const { lines, width } = wrapText(topic.name, p.r * 1.6, `italic 600 ${size}px Georgia, serif`);
      const fits = p.r >= 24 && width <= p.r * 1.9 && (lines.length - 1) * lead + countLead + size <= p.r * 1.5;
      link.classed('labelled', fits);
      if (!fits) continue;
      const y = p.y - ((lines.length - 1) * lead + countLead) / 2 + size * .3;
      const name = labelLayer.append('text').attr('class', 'topic-label').attr('x', p.x).attr('y', y).style('font-size', `${size}px`);
      lines.forEach((line, i) => name.append('tspan').attr('x', p.x).attr('dy', i ? lead : 0).text(line));
      const countY = y + (lines.length - 1) * lead + countLead, count = plural(topic.skills.length, 'skill');
      plateMeasure.font = `700 ${countSize}px ui-monospace, monospace`;
      const backing = labelLayer.append('rect').attr('class', 'count-backing');
      const text = labelLayer.append('text').attr('class', 'topic-count').attr('x', p.x).attr('y', countY).style('font-size', `${countSize}px`).text(count);
      const w = text.node().getComputedTextLength() || plateMeasure.measureText(count).width;
      backing.attr('x', p.x - w / 2 - 4).attr('y', countY - countSize * .82).attr('width', w + 8).attr('height', countSize * 1.12).attr('rx', countSize * .56);
    }
  });
  const plate = plateFigure(`Subject map: ${region.name}`,
    cartouche('Subject', region.name, [
      `${plural(region.skills, 'skill')} · ${plural(region.topics.length, 'topic')}`,
      plural(region.misconceptions.size, 'misconception')
    ]),
    h('div', { class: 'subject-map-art', inert: mobileMap.matches }, svg.node()),
    h('p', { class: 'plate-legend' }, patternSwatch(region.pattern, 16), h('span', null, 'Area: skills. Faint rings: subtopics. ',
      h('span', { class: 'wide-only' }, 'Unlabelled circles are named on hover and in the index.'),
      h('span', { class: 'narrow-only' }, 'Every topic is named in the index below.'))));
  const crossings = atlasData.crossings.filter((x) => x.a === region || x.b === region);
  const index = h('section', { class: 'plate-index', 'aria-label': `Topics in ${region.name}` },
    h('table', { class: 'index-table', 'aria-label': `Topics in ${region.name}` },
      h('thead', null, h('tr', null,
        h('th', { scope: 'col' }, 'Topic'), h('th', { scope: 'col', class: 'num' }, 'Skills'),
        h('th', { scope: 'col', class: 'num' }, 'Misconceptions'),
        h('th', { scope: 'col', class: 'shares' }, 'Shares misconceptions with'))),
      h('tbody', null, region.topics.map((topic) => {
        const top = [...topic.shares].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3);
        return h('tr', null,
          h('th', { scope: 'row' }, h('a', { href: `#${topicRoute(topic.name)}` }, topic.name)),
          h('td', { class: 'num', 'data-label': 'Skills' }, format.format(topic.skills.length)),
          h('td', { class: 'num', 'data-label': 'Misconceptions' }, format.format(topic.misconceptions.size)),
          h('td', { class: 'shares', 'data-label': 'Shares misconceptions with' }, top.length ? top.flatMap(([name, n], i) => [
            i ? ' · ' : '', h('a', { href: `#${topicRoute(name)}` }, name), h('span', { class: 'share-count' }, ` ${format.format(n)}`)
          ]) : '—'));
      }))),
    h('h3', null, `Crossings from ${region.name}`),
    h('p', { class: 'margin-note' }, 'Misconceptions tagged in both subjects'),
    crossingRows(crossings));
  return [h('div', { class: 'plate-layout region-layout' }, plate, index)];
}

// ---------- Plate III · topic ----------

// A subtopic's name follows an arc inside its circle (top, bottom, then turned a little either way), else just outside
// it, at the first spot where no drawn letter touches a skill dot or another name. Names are drawn above the dots with
// a paper outline and take no pointer events, so every dot stays clickable. Bigger subtopics choose first. An arc can
// hold only about 2.4 radii of text, so a long name on a small circle never fits one; such names, and any other with no
// clear arc, are then set level beside their circle (see placeLevelNames). A name with no clear spot at all is left to
// the subtopic's tip and the skill index. avoid lists boxes outside the map, such as the dot key, that level names keep
// clear of.
function placeDistrictNames(layer, districts, dots, size, { bounds, avoid = [] } = {}) {
  layer.selectAll('*').remove();
  plateMeasure.font = `italic 600 ${size}px Georgia, serif`;
  const taken = [];
  const unplaced = [];
  const onDot = (b) => dots.some((d) => Math.hypot(Math.max(b.x, Math.min(d.x, b.x + b.width)) - d.x,
    Math.max(b.y, Math.min(d.y, b.y + b.height)) - d.y) < d.r + 1);
  const order = districts.map((d, i) => ({ ...d, i })).sort((a, b) => b.p.r - a.p.r);
  for (const { name, p, i } of order) {
    const width = plateMeasure.measureText(name).width + name.length * size * .03, id = `district-arc-${i}`;
    const path = layer.append('path').attr('id', id).attr('fill', 'none');
    const text = layer.append('text').attr('class', 'district-label').style('font-size', `${size}px`).style('stroke-width', `${size * .4}px`);
    text.append('textPath').attr('href', `#${id}`).attr('startOffset', '50%').text(name);
    // R is the baseline radius. Letters stand outward on a top arc and inward on a bottom arc.
    const arcs = [false, true].flatMap((outside) => [[true, 0], [false, 0], [true, -.6], [true, .6], [false, -.6], [false, .6]]
      .map(([top, turn]) => ({ top, turn, R: top ? p.r + (outside ? .3 : -.7) * size : p.r + (outside ? 1 : -.25) * size })));
    const clear = arcs.some(({ R, top, turn }) => {
      if (R < size || width > R * 2.4) return false;
      const centre = (top ? -Math.PI / 2 : Math.PI / 2) + turn, half = Math.min(width / 2 / R + .1, Math.PI / 2);
      const [from, to] = top ? [centre - half, centre + half] : [centre + half, centre - half];
      path.attr('d', `M${p.x + R * Math.cos(from)},${p.y + R * Math.sin(from)} A${R},${R} 0 0 ${top ? 1 : 0} ${p.x + R * Math.cos(to)},${p.y + R * Math.sin(to)}`);
      const boxes = glyphBoxes(text.node());
      if (boxes.length < name.replace(/\s/g, '').length || boxes.some((b) => onDot(b) || taken.some((t) => boxesMeet(b, t, 1)))) return false;
      taken.push(...boxes);
      return true;
    });
    if (!clear) { path.remove(); text.remove(); unplaced.push({ name, p, i }); }
  }
  if (unplaced.length && bounds) placeLevelNames(layer, unplaced, { districts, onDot, taken: [...taken, ...avoid], bounds, size });
}

// A name that found no arc is wrapped to one, two or three level lines and set just outside its own circle, at the
// nearest spot (top first, then around) that stays on the plate, touches no skill dot or other name, and does not sit
// inside another subtopic's circle. A name that has to stand off its circle gets a short leader line back to it.
function placeLevelNames(layer, unplaced, { districts, onDot, taken, bounds, size }) {
  const font = `italic 600 ${size}px Georgia, serif`;
  const lineHeight = size * 1.15;
  const spacing = size * .03;
  const meetsCircle = (b, c) => Math.hypot(Math.max(b.x, Math.min(c.x, b.x + b.width)) - c.x,
    Math.max(b.y, Math.min(c.y, b.y + b.height)) - c.y) < c.r;
  const angles = [-90, -60, -120, 90, 60, 120, -30, -150, 30, 150, 0, 180, -75, -105, 75, 105, -45, -135, 45, 135, -15, -165, 15, 165]
    .map((degrees) => degrees * Math.PI / 180);
  for (const { name, p } of unplaced) {
    const longest = Math.max(...name.split(/\s+/).map((word) => wrapText(word, Infinity, font).width));
    const wraps = [];
    for (const limit of [Infinity, Math.max(2 * p.r, 9 * size), Math.max(2 * p.r, 6 * size), longest]) {
      const { lines } = wrapText(name, limit, font);
      if (lines.length <= 3 && !wraps.some((w) => w.lines.length === lines.length)) {
        const widths = lines.map((line) => wrapText(line, Infinity, font).width + line.length * spacing);
        wraps.push({ lines, width: Math.max(...widths), height: lines.length * lineHeight });
      }
    }
    const fitsOnPlate = (b) => b.x >= bounds.x + 2 && b.y >= bounds.y + 2 &&
      b.x + b.width <= bounds.x + bounds.width - 2 && b.y + b.height <= bounds.y + bounds.height - 2;
    const clearOf = (b) => fitsOnPlate(b) && !onDot(b) && !taken.some((t) => boxesMeet(b, t, 1)) &&
      !districts.some((d) => d.p !== p && meetsCircle(b, d.p));
    const g = layer.append('g').attr('class', 'district-level');
    let placed = false;
    for (const gap of [.35, 1, 2, 3.2, 4.5, 6].map((step) => step * size)) {
      for (const { lines, width, height } of wraps) {
        for (const angle of angles) {
          const ux = Math.cos(angle), uy = Math.sin(angle);
          const reach = p.r + gap + Math.abs(ux) * width / 2 + Math.abs(uy) * height / 2;
          const box = { x: p.x + ux * reach - width / 2, y: p.y + uy * reach - height / 2, width, height };
          if (!clearOf(box)) continue;
          // The leader runs from the circle's edge to the nearest point of the name; check it misses the dots too.
          const from = { x: p.x + ux * p.r, y: p.y + uy * p.r };
          const to = { x: Math.max(box.x, Math.min(from.x, box.x + box.width)), y: Math.max(box.y, Math.min(from.y, box.y + box.height)) };
          const leader = Math.hypot(to.x - from.x, to.y - from.y) > size * .8;
          if (leader && d3.range(.15, 1, .1).some((u) => onDot({ x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u, width: 0, height: 0 }))) continue;
          g.selectAll('*').remove();
          if (leader) g.append('line').attr('class', 'district-leader').attr('x1', from.x).attr('y1', from.y).attr('x2', to.x).attr('y2', to.y)
            .style('stroke-width', `${size / 12}px`);
          const text = g.append('text').attr('class', 'district-label').style('font-size', `${size}px`)
            .style('stroke-width', `${size * .4}px`);
          lines.forEach((line, n) => text.append('tspan').attr('x', box.x + width / 2)
            .attr('y', box.y + n * lineHeight + (lineHeight + size * .7) / 2).text(line));
          const boxes = glyphBoxes(text.node());
          if (boxes.some((b) => onDot(b) || taken.some((t) => boxesMeet(b, t, 1)) || districts.some((d) => d.p !== p && meetsCircle(b, d.p)))) continue;
          taken.push(...boxes);
          placed = true;
          break;
        }
        if (placed) break;
      }
      if (placed) break;
    }
    if (!placed) g.remove();
  }
}

function topicPlate(topic) {
  const { region } = topic;
  const degree = (skill) => adjacency.get(skill.key).length;
  const tree = { children: [...topic.subtopics].map(([name, skills]) => ({ name, children: skills.map((skill) => ({ skill })) })) };
  const root = d3.hierarchy(tree).sum((d) => (d.skill ? degree(d.skill) : 0)).sort((a, b) => b.value - a.value);
  // Small topics stay small: cap the ink scale so a 4-skill topic is not drawn with giant dots.
  const pack = (size) => d3.pack().size([size, size]).padding((n) => [14, 3][n.depth] ?? 1)(root);
  const leafScale = () => root.leaves()[0].r / Math.sqrt(root.leaves()[0].value);
  pack(580);
  if (leafScale() > 6.5) pack(Math.max(220, 580 * 6.5 / leafScale()));
  const S = Math.max(2 * root.r + 60, 340);
  const project = (n) => ({ x: n.x - root.x + S / 2, y: n.y - root.y + S / 2, r: n.r });
  const c = project(root);
  const dotScale = .86 * leafScale();
  const H = S + 40;
  const svg = svgPlate('plate-topic', S, H, `${topic.name}: ${plural(topic.skills.length, 'skill')} in ${plural(topic.subtopics.size, 'subtopic')}`)
    .style('max-width', `${S}px`);
  drawGraticule(svg, S, H, 80);
  const zoom = svg.append('g').attr('class', 'zoom-root').attr('data-cx', c.x).attr('data-cy', c.y).attr('data-r', c.r);
  drawCoast(zoom, c, [4, 9]);
  zoom.append('circle').attr('class', 'land').attr('cx', c.x).attr('cy', c.y).attr('r', c.r);
  const districts = zoom.append('g').attr('class', 'districts').attr('aria-hidden', 'true');
  const districtNames = (root.children || []).map((district) => {
    const p = project(district);
    districts.append('circle').attr('class', `district pat-${region.pattern}`).attr('cx', p.x).attr('cy', p.y).attr('r', p.r)
      .attr('fill', `url(#pat-${region.pattern})`).attr('data-tip', `${district.data.name} · ${plural(district.children.length, 'skill')}`);
    return { name: district.data.name, p };
  });
  const dots = zoom.append('g').attr('class', 'skill-dots');
  const dotCircles = [];
  for (const n of root.leaves()) {
    const p = project(n), skill = n.data.skill, links = degree(skill);
    const a = dots.append('a').attr('class', 'skill-dot').attr('href', `#${skill.key}`)
      .attr('data-tip', `${skill.label} · ${plural(links, 'linked misconception')}`)
      .attr('aria-label', `Skill: ${skill.label}. ${plural(links, 'linked misconception')}.`);
    const dot = { x: p.x, y: p.y, r: Math.max(p.r * .86, 1.8) };
    a.append('circle').attr('cx', dot.x).attr('cy', dot.y).attr('r', dot.r);
    dotCircles.push(dot);
  }
  const names = zoom.append('g').attr('class', 'plate-labels').attr('aria-hidden', 'true');
  // Dot key, drawn at map scale along the foot of the plate. Values are real skill counts from this topic where they fit.
  // It is laid out about its lower-right corner so it can be enlarged on small screens without moving into the map.
  const degrees = topic.skills.map(degree).sort((a, b) => a - b);
  const fits = (value) => dotScale * Math.sqrt(value) <= 24;
  let samples = [...new Set([degrees[0], degrees[Math.floor(degrees.length / 2)], degrees.at(-1)])].filter(fits);
  if (samples.length < 2) samples = [...new Set([1, 2, 5, 10, 20, 50, 100].filter((v) => v <= degrees.at(-1) && fits(v)).slice(-3))];
  const key = svg.append('g').attr('class', 'dot-key').attr('aria-hidden', 'true');
  let kx = 0, keyRadius = 0;
  for (const value of [...samples].reverse()) {
    const r = Math.max(dotScale * Math.sqrt(value), 1.8);
    key.append('circle').attr('class', 'sample-dot').attr('cx', kx - r).attr('cy', -28 - r).attr('r', r);
    key.append('text').attr('x', kx - r).attr('y', -14).text(format.format(value));
    kx -= 2 * r + 16;
    keyRadius = Math.max(keyRadius, r);
  }
  key.append('text').attr('class', 'dot-key-title').attr('x', 0).attr('y', 0).text('linked misconceptions per skill');
  key.attr('transform', `translate(${S - 14},${H - 14})`);
  // Subtopic names and the key keep at least about 10.5 CSS px. The plate grows downwards to fit a larger key.
  watchPlateScale(svg.node(), (k) => {
    const grow = Math.min(Math.max(1, k), (S - 28) / 200);
    const height = S + 12 - 2 * keyRadius + grow * (28 + 2 * keyRadius);
    svg.attr('viewBox', `0 0 ${S} ${height}`);
    svg.select('.graticule').remove();
    drawGraticule(svg, S, height, 80);
    key.attr('transform', `translate(${S - 14},${height - 14})${grow > 1 ? ` scale(${grow})` : ''}`);
    // Names set level beside their circles keep off the key.
    const keyBox = key.node().getBBox();
    const keyArea = { x: S - 14 + keyBox.x * grow - 4, y: height - 14 + keyBox.y * grow - 4, width: keyBox.width * grow + 8, height: keyBox.height * grow + 8 };
    placeDistrictNames(names, districtNames, dotCircles, Math.min(Math.max(12, 10.5 * k), 20),
      { bounds: { x: 0, y: 0, width: S, height }, avoid: [keyArea] });
  });
  const plate = plateFigure(`Topic map: ${topic.name}`,
    cartouche('Topic', topic.name, [
      region.name,
      `${plural(topic.skills.length, 'skill')} in ${plural(topic.subtopics.size, 'subtopic')}`,
      plural(topic.misconceptions.size, 'misconception')
    ]),
    h('button', { type: 'button', class: 'skip-map', onclick: () => document.querySelector('#recurring-title')?.focus() },
      'Skip the map to the topic lists'),
    h('div', { class: 'topic-map-art', inert: mobileMap.matches }, svg.node()),
    h('div', { class: 'plate-legend dot-legend' }, h('p', null, h('span', { class: 'swatch-dot', 'aria-hidden': 'true' }),
      ' One dot per skill. Dot area: how many misconceptions the skill is linked to (key, lower right; scale is per plate). Circles: subtopic districts.')));

  const counts = new Map();
  for (const skill of topic.skills) for (const { key } of adjacency.get(skill.key)) increment(counts, key);
  const recurring = [...counts].filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1] || nodes.get(a[0]).label.localeCompare(nodes.get(b[0]).label));
  const routesOut = [...topic.shares].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const maxShare = routesOut[0]?.[1] || 1;
  const belowMap = h('div', { class: 'topic-directories' });
  const side = h('aside', { class: 'plate-margin topic-margin', 'aria-label': `${topic.name} lists` },
    h('section', null,
      h('h3', { id: 'recurring-title', tabindex: '-1' }, 'Recurring in this topic'),
      h('p', { class: 'margin-note' },
        `${plural(recurring.length, 'misconception')} linked to two or more of these skills, sorted by skills in this topic.`),
      recurring.length ? topicPreview('recurring', 'Recurring in this topic', recurring, 10, ([key, n]) => h('li', null,
        h('a', { href: `#${key}`, class: 'misconception-row' },
          h('span', { class: 'dot misconception', 'aria-hidden': 'true' }),
          h('span', { class: 'row-name' }, nodes.get(key).label),
          h('span', { class: 'row-count' }, `${n} skills in this topic`))), belowMap) : h('p', null, 'None: every misconception here links to one skill in this topic.')),
    h('section', null,
      h('h3', null, 'Routes out'),
      h('p', { class: 'margin-note' }, `Explore the misconceptions ${topic.name} shares with other topics.`),
      routesOut.length ? topicPreview('routes-out', 'Routes out', routesOut, 8, ([name, n]) => h('li', null,
        h('a', { href: `#${topicPairRoute(topic, atlasData.topics.get(name))}`, class: 'route-row',
          'aria-label': `Route to ${name}, ${atlasData.topics.get(name).region.name}: ${plural(n, 'shared misconception')}` },
          h('span', { class: 'row-name' }, name, h('small', null, atlasData.topics.get(name).region.name)),
          h('span', { class: 'bar', style: `--share:${n / maxShare}`, 'aria-hidden': 'true' }),
          h('span', { class: 'row-count' }, `${format.format(n)} shared`))), belowMap) : h('p', null, 'No misconception here is tagged in another topic.')));

  const index = h('section', { class: 'plate-index skill-index', 'aria-labelledby': 'skill-index-title' },
    h('h3', { id: 'skill-index-title' }, `Index of skills in ${topic.name}`),
    h('p', { class: 'margin-note' }, `${plural(topic.skills.length, 'skill')} by subtopic, A–Z, with how many misconceptions each is linked to.`),
    h('div', { class: 'subtopic-columns' }, [...topic.subtopics].sort(([a], [b]) => a.localeCompare(b)).map(([name, skills]) =>
      h('section', { class: 'subtopic' },
        h('h4', null, `${name} (${skills.length})`),
        h('ul', null, [...skills].sort((a, b) => a.label.localeCompare(b.label)).map((skill) => h('li', null,
          h('a', { href: `#${skill.key}` }, h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', null, skill.label),
            h('small', null, plural(degree(skill), 'linked misconception'))))))))));
  return [h('div', { class: 'plate-layout topic-layout' }, plate, side), belowMap, index];
}

// ---------- Crossing ----------

function crossingSides(crossing, node, topicLevel) {
  if (topicLevel) {
    const skills = adjacency.get(node.key).map(({ key }) => nodes.get(key));
    return [crossing.a, crossing.b].map((topic) => skills.filter((skill) => skill.topic === topic.name)
      .map((skill) => skill.label).sort((a, b) => a.localeCompare(b)));
  }
  const topics = [...atlasData.placesOf.get(node.key).topics.keys()].sort((a, b) => a.localeCompare(b));
  return [crossing.a, crossing.b].map((region) => topics.filter((name) => atlasData.topics.get(name).region === region));
}

function relatedTopicRoutes(crossing) {
  return [crossing.a, crossing.b].flatMap((topic) => [...topic.shares].flatMap(([name, count]) => {
    const other = atlasData.topics.get(name);
    const key = topicPairRoute(topic, other);
    if (key === crossing.key) return [];
    const [a, b] = orderedPair(topic, other);
    return [{ key, a, b, count }];
  })).sort((a, b) => b.count - a.count || crossingTitle(a).localeCompare(crossingTitle(b))).slice(0, 5);
}

function crossingPlate(crossing, { topicLevel = false } = {}) {
  const n = crossing.misconceptions.length;
  const linkedKind = topicLevel ? 'skills' : 'topics';
  const separator = topicLevel ? '; ' : ', ';
  const emblem = d3.create('svg').attr('class', 'crossing-emblem').attr('viewBox', '0 0 200 70').attr('aria-hidden', 'true');
  [[crossing.a, 38], [crossing.b, 162]].forEach(([place, cx]) => {
    const region = topicLevel ? place.region : place;
    emblem.append('circle').attr('class', 'waterline w0').attr('cx', cx).attr('cy', 35).attr('r', 30);
    emblem.append('circle').attr('class', `topic pat-${region.pattern}`).attr('cx', cx).attr('cy', 35).attr('r', 25).attr('fill', `url(#pat-${region.pattern})`);
  });
  emblem.append('path').attr('class', 'route-ink').attr('d', 'M70,30 Q100,8 130,30').attr('stroke-width', 4).attr('stroke-dasharray', '0 10');
  const list = h('ol', { class: 'crossing-list', id: 'crossing-list' });
  const info = h('p', { class: 'results-info eyebrow', id: 'crossing-info', role: 'status' });
  const input = h('input', { id: 'crossing-query', type: 'search', placeholder: 'Type to filter…', autocomplete: 'off', value: plateCrossingQuery });
  const rows = crossing.misconceptions.map((node) => {
    const sides = crossingSides(crossing, node, topicLevel);
    const text = normalize([node.label, ...sides.flat()].join(' '));
    const li = h('li', null, h('a', { href: `#${node.key}`, class: 'crossing-row' },
      h('span', { class: 'row-text' }, h('strong', null, node.label), h('small', null, `#${node.id}`)),
      h('span', { class: 'chips' },
        h('span', { class: 'chip' }, h('b', null, `${crossing.a.name}: `), sides[0].join(separator)),
        h('span', { class: 'chip chip-far' }, h('b', null, `${crossing.b.name}: `), sides[1].join(separator)))));
    return { li, text };
  });
  const filter = () => {
    const terms = normalize(input.value).split(' ').filter(Boolean);
    const shown = rows.filter((row) => terms.every((term) => row.text.includes(term)));
    list.replaceChildren(...shown.map((row) => row.li));
    info.textContent = `${terms.length ? `Showing ${format.format(shown.length)} of ${format.format(n)}` : `Showing all ${format.format(n)}`} · A–Z`;
  };
  input.addEventListener('input', () => { plateCrossingQuery = input.value; filter(); persist(); });
  filter();
  const others = topicLevel ? relatedTopicRoutes(crossing) : atlasData.crossings.filter((other) => other !== crossing);
  const otherLabel = topicLevel ? 'Related routes' : 'Other crossings';
  return [h('article', { class: `atlas-card crossing-page${topicLevel ? ' topic-route-page' : ''}` },
    h('header', { class: 'atlas-card-head crossing-head' },
      emblem.node(),
      h('div', null,
        h('p', { class: 'eyebrow plum' }, topicLevel ? 'Topic route' : 'Crossing'),
        h('h2', { id: 'plate-title', tabindex: '-1' }, ...displayLabel(crossingTitle(crossing))),
        h('p', { class: 'crossing-count' }, `${plural(n, 'shared misconception')}`),
        h('p', { class: 'crossing-explain' }, topicLevel ? 'Each misconception below is linked to at least one skill in each topic. ' :
          `Each misconception below is tagged to at least one ${crossing.a.name} skill and at least one ${crossing.b.name} skill. `,
          'A shared tag is not a prerequisite or a measure of how often students make the mistake.'),
        topicLevel ? h('p', { class: 'crossing-map-links' }, 'Topic maps: ',
          h('a', { href: `#${topicRoute(crossing.a.name)}` }, crossing.a.name), ' · ',
          h('a', { href: `#${topicRoute(crossing.b.name)}` }, crossing.b.name)) : null)),
    others.length ? h('details', { class: 'other-crossings' },
      h('summary', null, otherLabel),
      h('nav', { 'aria-label': otherLabel }, crossingRows(others, topicLevel ? others[0].count : undefined))) : null,
    h('div', { class: 'connection-search' },
      h('label', { for: 'crossing-query' }, `Filter shared misconceptions or ${linkedKind}`), input, info),
    h('div', { class: 'crossing-columns', 'aria-hidden': 'true' }, h('span', null, 'Misconception'), h('span', null, `Linked ${linkedKind}`)),
    list)];
}

// ---------- Shared Atlas index ----------

const indexIsOpen = () => $('index-slot').open;
let indexResultsScroll = 0;

function openIndex({ search = false } = {}) {
  if (!indexIsOpen()) {
    $('index-slot').showModal();
    $('index-toggle').setAttribute('aria-expanded', 'true');
    renderResults();
    $('results').scrollTop = indexResultsScroll;
  }
  $(search ? 'query' : 'index-close').focus({ preventScroll: true });
  if (search) $('query').select();
  persist();
}

function closeIndex(returnFocus = false) {
  if (!indexIsOpen()) return;
  indexResultsScroll = $('results').scrollTop;
  $('index-slot').close();
  $('index-toggle').setAttribute('aria-expanded', 'false');
  if (returnFocus) $('index-toggle').focus({ preventScroll: true });
}

function bindIndexDrawer() {
  $('index-toggle').addEventListener('click', () => (indexIsOpen() ? closeIndex(true) : openIndex()));
  $('index-close').addEventListener('click', () => closeIndex(true));
  const dialog = $('index-slot');
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); closeIndex(true); });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) closeIndex(true); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && indexIsOpen()) { event.preventDefault(); closeIndex(true); return; }
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey ||
      event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    openIndex({ search: true });
  });
}
