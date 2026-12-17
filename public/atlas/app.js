'use strict';

const $ = (id) => document.getElementById(id);
const HOME = 'atlas';
const INDEX_ROW_MIN_HEIGHT = 24;
const CLOSED_INDEX_PREVIEW = 9;
const TYPES = { subject: 'Subject', topic: 'Topic', crossing: 'Crossing', skill: 'Skill', misconception: 'Misconception' };
const format = new Intl.NumberFormat('en', { maximumFractionDigits: 3 });
const normalize = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const nodes = new Map();
const adjacency = new Map();
const curriculum = new Map();
const subjectTopics = new Map();
let route, active, catalog, results = [], type = 'all', searchPage = 0, curriculumPage = 0;
let curriculumPath = [], restoring = false;
let indexPages = { browse: [0], search: [0] }, lastIndexSize = '';
const indexSize = (list) => `${list.clientWidth}×${list.clientHeight}`;
function resetCurriculumPage() {
  curriculumPage = 0;
  indexPages.browse = [0];
}
const hasCurriculumFilters = (kind) => kind === 'skill' || kind === 'misconception';
const isIndexSearch = () => Boolean($('query').value.trim());
const isTreeBrowse = () => !isIndexSearch() && (type === 'all' || type === 'subject' || type === 'topic');
const byLabel = (a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key, undefined, { numeric: true });
// Search ranks broader entries first when they match a query equally well, so a topic is not buried under its skills.
const SEARCH_RANK = { subject: 0, topic: 1, crossing: 2, skill: 3, misconception: 4 };
// Drops a plural s from each word, so "fraction" matches "Fractions" exactly.
const singular = (text) => text.replace(/(?<!s)s\b/g, '');

function install({ skills, misconceptions, links }) {
  for (const [id, label, subject, topic, subtopic] of skills) {
    nodes.set(`s${id}`, { key: `s${id}`, id, label, subject, topic, subtopic, type: 'skill' });
    if (!subjectTopics.has(subject)) subjectTopics.set(subject, new Set());
    subjectTopics.get(subject).add(topic);
    if (!curriculum.has(subject)) curriculum.set(subject, new Map());
    const topics = curriculum.get(subject);
    if (!topics.has(topic)) topics.set(topic, new Map());
    const subtopics = topics.get(topic);
    if (!subtopics.has(subtopic)) subtopics.set(subtopic, []);
    subtopics.get(subtopic).push(nodes.get(`s${id}`));
  }
  for (const [id, label] of misconceptions) {
    nodes.set(`m${id}`, { key: `m${id}`, id, label, type: 'misconception' });
  }
  for (const node of nodes.values()) {
    node.searchLabel = normalize(node.label);
    node.searchText = normalize([node.label, node.subject, node.topic, node.subtopic].filter(Boolean).join(' '));
    adjacency.set(node.key, []);
  }
  for (const [mid, sid] of links) {
    adjacency.get(`s${sid}`).push({ key: `m${mid}` });
    adjacency.get(`m${mid}`).push({ key: `s${sid}` });
  }
  for (const edges of adjacency.values()) edges.sort((a, b) => byLabel(nodes.get(a.key), nodes.get(b.key)));
  catalog = [...nodes.values()].sort(byLabel);
  setOptions('subject', 'All subjects', subjectTopics.keys());
  updateTopics();
  $('stats').textContent = `${format.format(skills.length)} skills · ${format.format(misconceptions.length)} misconceptions · ${format.format(links.length)} links`;
  buildAtlas();
}

function setOptions(id, placeholder, names) {
  $(id).replaceChildren(new Option(placeholder, ''), ...[...names].sort((a, b) => a.localeCompare(b))
    .map((name) => new Option(name, name)));
}

function updateTopics() {
  const subject = $('subject').value;
  const allTopics = () => new Set([...subjectTopics.values()].flatMap((topics) => [...topics]));
  setOptions('topic', 'All topics', subject ? subjectTopics.get(subject) : allTopics());
}

function renderSidebar() {
  $('clear-query').hidden = !$('query').value;
  for (const button of document.querySelectorAll('.filters button')) {
    button.setAttribute('aria-pressed', String(type === button.dataset.type));
  }
  $('curriculum-filters').hidden = !hasCurriculumFilters(type);
  renderResults();
}

function renderCurriculumPath() {
  const path = $('curriculum-path');
  path.replaceChildren();
  const depth = curriculumPath.length;
  if (!depth) return;
  const labels = [type === 'topic' ? 'Topics' : 'Subjects', ...curriculumPath];
  const step = (index, label) => h('button', {
    type: 'button', title: labels[index], 'aria-label': `Browse ${labels[index]}`,
    onclick: () => {
      curriculumPath = curriculumPath.slice(0, index);
      resetCurriculumPage();
      renderResults();
      persist();
      $('results').querySelector('button')?.focus();
    }
  }, label);
  path.append(h('ol', null,
    h('li', { class: 'path-up' }, depth > 1 ? step(depth - 2, '..') : h('span', { 'aria-hidden': 'true' }, '..')),
    h('li', { class: depth === 1 ? 'path-parent path-root' : 'path-parent' }, step(depth - 1, labels[depth - 1])),
    h('li', { class: 'path-current' }, h('span', { 'aria-current': 'location', title: labels[depth] }, labels[depth]))));
}

function searchCatalog(text, { type = 'all', subject = '', topic = '' } = {}) {
  const query = normalize(text);
  const terms = query.split(' ').filter(Boolean);
  const matchesSkill = (skill) => (!subject || skill.subject === subject) && (!topic || skill.topic === topic);
  const matching = [...atlasIndexEntries, ...catalog].filter((node) => {
    if (type !== 'all' && node.type !== type) return false;
    if (!subject && !topic) return true;
    if (node.type === 'misconception') return adjacency.get(node.key).some(({ key }) => matchesSkill(nodes.get(key)));
    return matchesSkill(node);
  });
  if (!terms.length) return matching;
  const singularQuery = singular(query);
  const score = (n) => (singular(n.searchLabel) === singularQuery ? 100 : 0) + (n.searchLabel.includes(query) ? 20 : 0) +
    terms.filter((term) => n.searchLabel.includes(term)).length;
  return matching.filter((n) => terms.every((word) => n.searchText.includes(word)))
    .map((n) => ({ node: n, score: score(n) }))
    .sort((a, b) => b.score - a.score || SEARCH_RANK[a.node.type] - SEARCH_RANK[b.node.type] || byLabel(a.node, b.node))
    .map(({ node }) => node);
}

function curriculumMatches() {
  const level = curriculumPath.length;
  if (!level && type === 'topic') {
    return {
      noun: 'topic',
      matching: [...atlasData.topics.values()].sort((a, b) => a.name.localeCompare(b.name)).map((topic) => ({
        label: topic.name, path: [topic.region.name, topic.name], subjectLabel: topic.region.name, map: topicRoute(topic.name)
      }))
    };
  }
  let branch = curriculum;
  for (const name of curriculumPath) branch = branch.get(name);
  return {
    noun: ['subject', 'topic', 'subtopic', 'skill'][level],
    matching: level === 3 ? [...branch].sort(byLabel) : [...branch.keys()].sort((a, b) => a.localeCompare(b)).map((label) => ({
      label, path: [...curriculumPath, label],
      map: level === 0 ? regionRoute(atlasData.regionByName.get(label)) : level === 1 ? topicRoute(label) : null
    }))
  };
}

function renderResults() {
  let matching, resultPage, noun;
  const browsing = isTreeBrowse();
  $('curriculum-browser').hidden = !browsing || !curriculumPath.length;
  if (browsing) {
    renderCurriculumPath();
    const [subject, topic] = curriculumPath;
    const level = curriculumPath.length;
    const mapLink = $('directory-map');
    mapLink.hidden = !level;
    if (!mapLink.hidden) mapLink.href = `#${topic ? topicRoute(topic) : regionRoute(atlasData.regionByName.get(subject))}`;
    ({ matching, noun } = curriculumMatches());
    resultPage = curriculumPage;
  } else {
    matching = searchCatalog($('query').value, {
      type, subject: hasCurriculumFilters(type) ? $('subject').value : '', topic: hasCurriculumFilters(type) ? $('topic').value : ''
    });
    noun = type === 'all' ? 'match' : type;
    resultPage = searchPage;
  }
  const starts = indexPages[browsing ? 'browse' : 'search'];
  const offset = starts[resultPage] ?? 0;
  const list = $('results');
  const height = indexIsOpen() ? list.clientHeight : 0;
  const measuredSize = height ? indexSize(list) : '';
  // Render just enough candidates to cover the panel, then measure the wrapped rows in their actual column.
  const candidateCount = height ? Math.ceil(height / INDEX_ROW_MIN_HEIGHT) + 1 : CLOSED_INDEX_PREVIEW;
  const candidates = matching.slice(offset, offset + candidateCount);
  const rows = candidates.map((n) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'result';
    if (!browsing && type === 'all') button.dataset.kindLabel = TYPES[n.type];
    button.setAttribute('aria-label', n.path ? `Browse ${noun}: ${n.label}` : `${TYPES[n.type]}: ${n.label}`);
    if (active && n.key === active.key) button.setAttribute('aria-current', 'true');
    if (n.path) {
      button.append(h('span', null, n.label, n.subjectLabel ? h('small', { class: 'result-subject' }, n.subjectLabel) : null),
        h('span', { class: 'result-arrow', 'aria-hidden': 'true' }, '→'));
    } else {
      const dot = document.createElement('span');
      dot.className = `dot ${n.type}`;
      dot.setAttribute('aria-hidden', 'true');
      button.append(dot, h('span', null, ...displayLabel(n.label)));
    }
    button.addEventListener('click', () => {
      if (!n.path) { closeIndex(); select(n.key, { focus: true }); return; }
      curriculumPath = n.path;
      resetCurriculumPage();
      renderResults();
      persist();
      $('results').querySelector('button')?.focus();
    });
    li.append(button);
    if (n.map) {
      li.className = 'result-with-map';
      li.append(h('a', { class: 'result-map', href: `#${n.map}`, 'aria-label': `Open map: ${n.label}` }, 'Open map'));
    }
    return li;
  });
  const oldScroll = list.scrollTop;
  list.replaceChildren(...rows);
  list.scrollTop = 0;
  let count = rows.length;
  if (height && rows.length) {
    const bottom = list.getBoundingClientRect().top + height;
    const overflowAt = rows.findIndex((li) => li.getBoundingClientRect().bottom > bottom + .5);
    // If a single row is taller than the panel, let it scroll instead of showing an empty page.
    if (overflowAt !== -1) count = Math.max(1, overflowAt);
    for (const row of rows.slice(count)) row.remove();
  }
  list.scrollTop = oldScroll;
  results = candidates.slice(0, count);
  const end = offset + count;
  const hasNext = end < matching.length;
  if (height && (hasNext ? starts[resultPage + 1] !== end : starts.length > resultPage + 1)) {
    starts.length = resultPage + 1;
    if (hasNext) starts.push(end);
  }
  const paginated = offset > 0 || hasNext;
  const range = paginated ? `${format.format(offset + 1)}–${format.format(end)} of ` : '';
  $('results-info').textContent = !count ? 'No matches' :
    `${range}${format.format(matching.length)} ${noun}${matching.length === 1 ? '' : noun === 'match' ? 'es' : 's'}`;
  $('browse-pager').classList.toggle('pager-empty', !paginated);
  $('browse-prev').disabled = offset === 0;
  $('browse-next').disabled = !hasNext;
  lastIndexSize = measuredSize;
}

function snapshot() {
  return {
    key: route, connectionQuery: $('connection-query').value,
    curriculumPath: [...curriculumPath], curriculumPage, searchPage, type,
    indexPages: { browse: [...indexPages.browse], search: [...indexPages.search] },
    query: $('query').value, subject: $('subject').value, topic: $('topic').value,
    scrollX: window.scrollX, scrollY: window.scrollY, resultsScroll: indexIsOpen() ? $('results').scrollTop : indexResultsScroll,
    ...atlasSnapshot()
  };
}

function historyEntry() {
  return { atlas: true, snapshot: snapshot() };
}

function persist() {
  if (route && !restoring && location.hash.slice(1) === route) {
    history.replaceState(historyEntry(), '', `#${route}`);
  }
}

function restoreEntry(entry) {
  const saved = entry.snapshot;
  if (canonicalRoute(location.hash.slice(1)) !== saved.key) return;
  restoring = true;
  closeIndex();
  route = saved.key;
  active = nodes.get(saved.key) || null;
  restoreAtlasSnapshot(saved);
  curriculumPath = curriculum.has(saved.curriculumPath[0]) ? [...saved.curriculumPath] : [];
  indexPages = { browse: [...(saved.indexPages?.browse || [0])], search: [...(saved.indexPages?.search || [0])] };
  curriculumPage = curriculumPath.length && indexPages.browse[saved.curriculumPage] != null ? saved.curriculumPage : 0;
  searchPage = indexPages.search[saved.searchPage] != null ? saved.searchPage : 0;
  type = saved.type;
  $('query').value = saved.query;
  $('subject').value = saved.subject;
  updateTopics();
  $('topic').value = saved.topic;
  $('connection-query').value = saved.connectionQuery;
  indexResultsScroll = saved.resultsScroll;
  renderView();
  // Focus without jumping away from the filtered row the reader left behind.
  (active ? $('focus-title') : $('plate-title')).focus({ preventScroll: true });
  requestAnimationFrame(() => {
    window.scrollTo(saved.scrollX, saved.scrollY);
    restoring = false;
    persist();
  });
}

// Routes are node keys (`s639`, `m19849`) or atlas maps (`atlas`, `subject/…`, `topic/…`, `crossing/…`).
function select(requested, { focus = false, fromHash = false } = {}) {
  const key = canonicalRoute(requested);
  if (!key || route === key) return;
  const hasPrevious = Boolean(route);
  if (hasPrevious && !fromHash) persist();
  closeIndex();
  route = key;
  active = nodes.get(key) || null;
  $('connection-query').value = '';
  resetAtlasState();
  renderView();
  if (focus) focusView();
  // Each explored view gets a history entry so browser Back and Forward restore its context.
  history[hasPrevious && !fromHash ? 'pushState' : 'replaceState'](historyEntry(), '', `#${key}`);
}

function renderView() {
  document.body.dataset.view = active ? 'record' : 'plate';
  $('record').hidden = !active;
  $('plate-view').hidden = Boolean(active);
  renderWayfinding(route);
  if (active) renderActive();
  else {
    renderSidebar();
    renderPlate(route);
  }
}

function focusView() {
  if (active) { $('focus-title').focus(); return; }
  $('plate-title').focus({ preventScroll: true });
  const top = $('plate-view').getBoundingClientRect().top;
  if (top < 0 || top > innerHeight * .6) document.querySelector('.titlebar').scrollIntoView({ block: 'start' });
}

function renderActive() {
  const { label, subject, topic, subtopic, id } = active;
  $('record').dataset.kind = active.type;
  $('focus-type').textContent = TYPES[active.type];
  $('focus-type').className = `badge ${active.type}`;
  $('focus-title').textContent = label;
  $('focus-meta').textContent = subject ? `${subject} / ${topic} / ${subtopic} · Skill #${id}` : `Misconception #${id}`;
  $('connection-query-label').textContent = active.type === 'skill' ? 'Filter linked misconceptions' : 'Filter linked skills';
  renderRecordPlaces(active);
  renderSidebar();
  renderConnectionList();
}

function connectionRow({ key }) {
  const node = nodes.get(key);
  const li = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `connection-row ${node.type}`;
  const text = document.createElement('span');
  text.append(h('span', { class: 'connection-name' }, node.label));
  const meta = document.createElement('small');
  meta.textContent = node.subject ? `${node.subject} / ${node.topic} / ${node.subtopic} · #${node.id}` : `#${node.id}`;
  text.append(meta);
  button.append(text);
  button.addEventListener('click', () => select(key, { focus: true }));
  li.append(button);
  return li;
}

function renderConnectionList() {
  const edges = adjacency.get(active.key);
  const terms = normalize($('connection-query').value).split(' ').filter(Boolean);
  const matches = edges.filter(({ key }) => terms.every((term) => nodes.get(key).searchText.includes(term)));
  const grouping = active.type === 'misconception';
  $('connection-info').textContent = (terms.length ? `Showing ${matches.length} of ${edges.length}` : `Showing all ${edges.length}`) +
    ` · ${grouping ? 'grouped by curriculum topic' : 'A–Z'}`;
  if (!grouping) {
    $('connection-list').replaceChildren(...matches.map(connectionRow));
    return;
  }
  const groups = new Map();
  const sorted = [...matches].sort((a, b) => {
    const left = nodes.get(a.key), right = nodes.get(b.key);
    return left.subject.localeCompare(right.subject) || left.topic.localeCompare(right.topic) || byLabel(left, right);
  });
  for (const edge of sorted) {
    const { subject, topic } = nodes.get(edge.key);
    const key = JSON.stringify([subject, topic]);
    if (!groups.has(key)) groups.set(key, { subject, topic, edges: [] });
    groups.get(key).edges.push(edge);
  }
  $('connection-list').replaceChildren(...[...groups.values()].map((group) => {
    const li = document.createElement('li');
    li.className = 'connection-group';
    const heading = document.createElement('h3');
    const topicLink = document.createElement('a');
    topicLink.href = `#${topicRoute(group.topic)}`;
    topicLink.textContent = group.topic;
    topicLink.title = `Open the ${group.topic} plate`;
    heading.append(`${group.subject} / `, topicLink, ` (${group.edges.length})`);
    const list = document.createElement('ul');
    list.className = 'topic-connections';
    list.append(...group.edges.map(connectionRow));
    li.append(heading, list);
    return li;
  }));
}

function bindBackToTop() {
  const button = $('back-to-top');
  const refresh = () => { button.hidden = window.scrollY < Math.max(320, window.innerHeight * .75); };
  window.addEventListener('scroll', refresh, { passive: true });
  window.addEventListener('resize', refresh);
  button.addEventListener('click', () => {
    document.querySelector('.home-link').focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  });
  refresh();
}

function bind() {
  history.scrollRestoration = 'manual';
  bindBackToTop();
  $('query').disabled = false;
  const resetSearch = () => {
    searchPage = 0;
    indexPages.search = [0];
    if (isTreeBrowse()) {
      curriculumPath = [];
      resetCurriculumPage();
    }
    renderSidebar();
    $('results').scrollTop = 0;
    persist();
  };
  $('query').addEventListener('input', resetSearch);
  $('clear-query').addEventListener('click', () => {
    $('query').value = '';
    $('query').focus();
    resetSearch();
  });
  $('subject').addEventListener('change', () => { updateTopics(); resetSearch(); });
  $('topic').addEventListener('change', resetSearch);
  const changeBrowsePage = (delta) => {
    if (isTreeBrowse()) curriculumPage += delta;
    else searchPage += delta;
    renderResults();
    $('results').scrollTop = 0;
    persist();
    if (document.activeElement.disabled) $(delta > 0 ? 'browse-prev' : 'browse-next').focus();
  };
  $('browse-prev').addEventListener('click', () => changeBrowsePage(-1));
  $('browse-next').addEventListener('click', () => changeBrowsePage(1));
  $('search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (isIndexSearch() && results.length) { closeIndex(); select(results[0].key, { focus: true }); }
  });
  for (const button of document.querySelectorAll('.filters button')) button.addEventListener('click', () => {
    type = button.dataset.type;
    resetSearch();
  });
  $('connection-query').addEventListener('input', () => { renderConnectionList(); persist(); });
  // Avoid rewriting history on every animation frame during a long scroll.
  let scrollTimer;
  const saveScroll = () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(persist, 100);
  };
  window.addEventListener('scroll', saveScroll, { passive: true });
  $('results').addEventListener('scroll', saveScroll, { passive: true });
  window.addEventListener('popstate', (event) => {
    if (event.state?.atlas) restoreEntry(event.state);
  });
  window.addEventListener('hashchange', () => {
    const key = canonicalRoute(location.hash.slice(1));
    if (key && key !== route) select(key, { fromHash: true });
  });
  // In-app links get the same history entries as buttons; modified clicks still open new tabs.
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[href^="#"]');
    const key = link && canonicalRoute(link.getAttribute('href').slice(1));
    if (!key) return;
    event.preventDefault();
    closeIndex();
    noteZoomOrigin(link);
    select(key, { focus: true });
  });
  bindIndexDrawer();
  const resultList = $('results');
  new ResizeObserver(() => {
    if (!indexIsOpen() || indexSize(resultList) === lastIndexSize) return;
    const focused = resultList.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
    renderResults();
    if (focused) {
      const rows = [...resultList.querySelectorAll('button, a')];
      (rows.find((row) => row.getAttribute('aria-label') === focused) || rows[0])?.focus({ preventScroll: true });
    }
  }).observe(resultList);
}

async function start() {
  try {
    const response = await fetch('data/graph.json');
    if (!response.ok) throw new Error(`Graph request returned ${response.status}`);
    install(await response.json());
    bind();
    // An empty or unknown hash opens Plate I; node deep links such as #m19849 still open their record.
    select(canonicalRoute(location.hash.slice(1)) || HOME);
    $('workspace').setAttribute('aria-busy', 'false');
  } catch (error) {
    console.error(error);
    $('workspace').hidden = true;
    $('plate-view').hidden = true;
    $('load-error').hidden = false;
    $('load-error').textContent = 'Could not load the graph. Serve this folder over HTTP (for example, python3 -m http.server 8000) rather than opening index.html directly.';
  }
}

start();
