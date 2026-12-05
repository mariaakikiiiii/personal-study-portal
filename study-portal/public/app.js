'use strict';
const $ = id => document.getElementById(id);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const icon = name => `<svg><use href="#i-${name}"/></svg>`;

// ---------------------------------------------------------------------------
// Local data (this browser only)
// ---------------------------------------------------------------------------
const store = {
  get(key, fallback) { try { const v = localStorage.getItem('sp-' + key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem('sp-' + key, JSON.stringify(value)); } catch {} },
};
const uid = () => Math.random().toString(36).slice(2, 10);
const SEED = [
  {id: 'gel474', code: 'GEL474', number: '10787', title: '', tone: 'blue'},
  {id: 'gel521', code: 'GEL521', number: '10799', title: '', tone: 'gray'},
  {id: 'gin400', code: 'GIN400', number: '11089', title: '', tone: 'gold'},
].map(c => ({...c, progress: 0, starred: false, hidden: false, lastAccess: 0, topics: [], notes: ''}));

let prefs = store.get('prefs', {name: 'Student', term: 'FALL 2026–2027', termCode: '202710'});
let courses = store.get('courses', null) || SEED;
let events = store.get('events', []);
let badges = store.get('badges', []);
const save = () => { store.set('courses', courses); store.set('events', events); store.set('badges', badges); store.set('prefs', prefs); };
const courseById = id => courses.find(c => c.id === id);
const courseLabel = c => `${prefs.termCode || '202710'} - ${c.code}${c.number ? ' - ' + c.number : ''}`;
const courseFull = c => c.title ? `${c.code} – ${c.title}` : courseLabel(c);
const progressOf = c => c.topics.length ? Math.round(100 * c.topics.filter(t => t.done).length / c.topics.length) : Number(c.progress) || 0;

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

const BADGES = {
  first: {title: 'First question', text: 'Asked the AI tutor for the first time'},
  quiz: {title: 'Quiz taker', text: 'Generated a practice quiz'},
  cards: {title: 'Card maker', text: 'Built a set of flashcards'},
  planner: {title: 'Planner', text: 'Added an event to the calendar'},
  finisher: {title: 'Finisher', text: 'Completed every topic in a course'},
};
function award(key) {
  if (badges.some(b => b.key === key)) return;
  badges.unshift({key, at: Date.now()});
  save();
  renderBadges();
  toast(`🏅 Badge earned: ${BADGES[key].title}`);
}

// ---------------------------------------------------------------------------
// Header: names, menus, edit mode
// ---------------------------------------------------------------------------
function renderIdentity() {
  $$('.js-name').forEach(el => { el.textContent = prefs.name || 'Student'; });
  $$('.js-term').forEach(el => { el.textContent = prefs.term || 'FALL 2026–2027'; });
  $('avatar').textContent = (prefs.name || 'S').trim()[0].toUpperCase();
  $('menu-name').textContent = prefs.name || 'Student';
}

function togglePopover(btn, pop) {
  const open = pop.hidden;
  $$('.popover').forEach(p => { p.hidden = true; });
  pop.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
}
$('user-btn').onclick = e => { e.stopPropagation(); togglePopover($('user-btn'), $('user-menu')); };
$('bell').onclick = e => { e.stopPropagation(); togglePopover($('bell'), $('bell-pop')); };
document.addEventListener('click', e => {
  if (!e.target.closest('.popover')) $$('.popover').forEach(p => { p.hidden = true; });
  if (!e.target.closest('.card-menu')) $$('.card-menu .dropdown').forEach(d => { d.hidden = true; });
});

$('editmode').checked = store.get('editmode', false);
document.body.classList.toggle('editing', $('editmode').checked);
$('editmode').onchange = () => { document.body.classList.toggle('editing', $('editmode').checked); store.set('editmode', $('editmode').checked); };

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  $$('.popover').forEach(p => { p.hidden = true; });
  const action = btn.dataset.action;
  if (action === 'add-course') { $('new-course-form').reset(); $('dlg-course').showModal(); }
  if (action === 'add-event') openEventDialog();
  if (action === 'profile') {
    const f = $('profile-form');
    f.name.value = prefs.name || '';
    f.term.value = prefs.term || '';
    $('dlg-profile').showModal();
  }
  if (action === 'export') {
    const blob = new Blob([JSON.stringify({prefs, courses, events, badges}, null, 2)], {type: 'application/json'});
    const a = Object.assign(document.createElement('a'), {href: URL.createObjectURL(blob), download: 'study-portal-backup.json'});
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  if (action === 'lock') lockAssistant();
});

$('dlg-profile').onclose = () => {
  if ($('dlg-profile').returnValue !== 'ok') return;
  const f = $('profile-form');
  prefs.name = f.name.value.trim() || 'Student';
  prefs.term = f.term.value.trim() || 'FALL 2026–2027';
  save();
  renderAll();
};
$('dlg-course').onclose = () => {
  if ($('dlg-course').returnValue !== 'ok') return;
  const f = $('new-course-form');
  const tones = ['blue', 'gray', 'gold', 'green', 'purple'];
  const c = {id: uid(), code: f.code.value.trim().toUpperCase(), number: f.number.value.trim(), title: f.title.value.trim(),
    tone: tones[courses.length % tones.length], progress: 0, starred: false, hidden: false, lastAccess: 0, topics: [], notes: ''};
  courses.push(c);
  save();
  renderAll();
  toast(`Added ${c.code}`);
};

// ---------------------------------------------------------------------------
// Course overview block (Moodle "block_myoverview")
// ---------------------------------------------------------------------------
const overview = store.get('overview', {group: 'all', sort: 'name', view: 'card', q: ''});

function overviewControls() {
  return `<div class="filters" role="search">
    <select data-ov="group" aria-label="Grouping">
      <option value="all">All (except removed from view)</option>
      <option value="inprogress">In progress</option>
      <option value="past">Completed</option>
      <option value="starred">Starred</option>
      <option value="hidden">Removed from view</option>
    </select>
    <input data-ov="q" type="search" placeholder="Search" aria-label="Search courses">
    <select data-ov="sort" aria-label="Sort courses"><option value="name">Sort by course name</option><option value="access">Sort by last accessed</option></select>
    <select data-ov="view" aria-label="Display"><option value="card">Card</option><option value="list">List</option><option value="summary">Summary</option></select>
  </div><div class="ov-body"></div>`;
}

function filteredCourses() {
  const q = overview.q.toLowerCase();
  return courses.filter(c => {
    if (q && !`${c.code} ${c.number} ${c.title}`.toLowerCase().includes(q)) return false;
    if (overview.group === 'hidden') return c.hidden;
    if (c.hidden) return false;
    if (overview.group === 'starred') return c.starred;
    if (overview.group === 'inprogress') return progressOf(c) < 100;
    if (overview.group === 'past') return progressOf(c) === 100;
    return true;
  }).sort((a, b) => overview.sort === 'access' ? b.lastAccess - a.lastAccess : a.code.localeCompare(b.code));
}

function cardMenu(c) {
  return `<div class="card-menu"><button class="icon-btn sm kebab" aria-label="Actions for ${esc(c.code)}">${icon('dots')}</button>
    <div class="dropdown" hidden>
      <button data-card="star">${c.starred ? 'Unstar this course' : 'Star this course'}</button>
      <button data-card="hide">${c.hidden ? 'Restore to view' : 'Remove from view'}</button>
      <button data-card="ai">Study with AI</button>
      <button data-card="delete" class="edit-only danger-text">Delete course</button>
    </div></div>`;
}

function courseCard(c, kind) {
  const p = progressOf(c);
  const star = c.starred ? `<span class="starred" title="Starred">${icon('star')}</span>` : '';
  const progress = `<div class="progress" data-progress="${p}"><div class="bar"></div></div><small class="pct">${p}% complete</small>`;
  if (kind === 'list' || kind === 'summary') {
    return `<article class="course-row tone-${c.tone}" data-id="${c.id}">
      <a class="row-img pattern" href="#course/${c.id}" aria-hidden="true" tabindex="-1"></a>
      <div class="row-body">
        <span class="cat">${esc(prefs.term)}</span>
        <a class="coursename" href="#course/${c.id}">${star}${esc(courseLabel(c))}</a>
        ${c.title ? `<div class="subtitle">${esc(c.title)}</div>` : ''}
        ${kind === 'summary' ? `<p class="summary">${c.topics.length ? `${c.topics.length} topics · ${c.topics.filter(t => t.done).length} done` : 'No topics added yet. Open the course to add chapters and notes.'}</p>` : ''}
        ${progress}
      </div>${cardMenu(c)}</article>`;
  }
  return `<article class="course-card tone-${c.tone}" data-id="${c.id}">
    <a class="card-img pattern" href="#course/${c.id}" tabindex="-1" aria-hidden="true"><span class="categoryarea">${esc(prefs.term)}</span></a>
    <div class="course-info">
      <div class="info-top"><a class="coursename" href="#course/${c.id}">${star}${esc(courseLabel(c))}</a>${cardMenu(c)}</div>
      ${c.title ? `<div class="subtitle">${esc(c.title)}</div>` : ''}
    </div>
    <div class="card-footer">${progress}</div>
  </article>`;
}

function paintProgress(root) {
  $$('.progress', root).forEach(el => { el.querySelector('.bar').style.width = el.dataset.progress + '%'; });
}

function renderOverview() {
  $$('[data-overview]').forEach(host => {
    if (!host.dataset.ready) {
      host.innerHTML = overviewControls();
      host.dataset.ready = '1';
      $$('[data-ov]', host).forEach(el => el.addEventListener('input', () => {
        overview[el.dataset.ov] = el.value;
        store.set('overview', overview);
        renderOverview();
      }));
    }
    $$('[data-ov]', host).forEach(el => { if (document.activeElement !== el) el.value = overview[el.dataset.ov]; });
    const list = filteredCourses();
    const body = host.querySelector('.ov-body');
    const empty = overview.group === 'hidden' ? 'No courses are removed from view.' : courses.length ? 'No courses match.' : 'You have no courses yet. Turn on Edit mode and add one.';
    body.className = 'ov-body ' + (overview.view === 'card' ? 'course-grid' : 'course-list');
    body.innerHTML = list.length ? list.map(c => courseCard(c, overview.view)).join('') : `<div class="empty"><div class="empty-art">${icon('book')}</div><p>${empty}</p></div>`;
    paintProgress(body);
  });
}

function renderHomeAndRecent() {
  const visible = courses.filter(c => !c.hidden);
  $('home-courses').innerHTML = visible.map(c => courseCard(c, 'card')).join('') || '<p class="muted">No courses yet.</p>';
  paintProgress($('home-courses'));
  const recent = [...visible].sort((a, b) => b.lastAccess - a.lastAccess);
  $('recent-courses').innerHTML = recent.map(c => `<a class="recent-card tone-${c.tone}" href="#course/${c.id}"><span class="pattern"></span><span class="cat">${esc(prefs.term)}</span><strong>${esc(courseLabel(c))}</strong></a>`).join('')
    || '<p class="muted">No recent courses</p>';
}
$('recent-prev').onclick = () => $('recent-courses').scrollBy({left: -300, behavior: 'smooth'});
$('recent-next').onclick = () => $('recent-courses').scrollBy({left: 300, behavior: 'smooth'});

document.addEventListener('click', e => {
  const kebab = e.target.closest('.kebab');
  if (kebab) {
    e.stopPropagation();
    const dd = kebab.nextElementSibling;
    const wasHidden = dd.hidden;
    $$('.card-menu .dropdown').forEach(d => { d.hidden = true; });
    dd.hidden = !wasHidden;
    return;
  }
  const item = e.target.closest('[data-card]');
  if (!item) return;
  const c = courseById(item.closest('[data-id]').dataset.id);
  const act = item.dataset.card;
  if (act === 'star') c.starred = !c.starred;
  if (act === 'hide') { c.hidden = !c.hidden; toast(c.hidden ? `${c.code} removed from view` : `${c.code} restored`); }
  if (act === 'ai') return openAssistant({course: c.id});
  if (act === 'delete') {
    if (!confirm(`Delete ${c.code} and its notes from this browser?`)) return;
    courses = courses.filter(x => x !== c);
    events = events.filter(ev => ev.course !== c.id);
  }
  save();
  renderAll();
});

// ---------------------------------------------------------------------------
// Events: timeline, calendar, upcoming, notifications
// ---------------------------------------------------------------------------
const DAY = 86_400_000;
const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const eventTime = ev => new Date(`${ev.date}T${ev.time || '23:59'}`);
const fmtDay = d => d.toLocaleDateString(undefined, {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'});
const fmtTime = d => d.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
const isoDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function openEventDialog(date) {
  const f = $('event-form');
  f.reset();
  f.date.value = date || isoDate(new Date());
  $('event-course').innerHTML = '<option value="">No course</option>' + courses.map(c => `<option value="${c.id}">${esc(courseFull(c))}</option>`).join('');
  const current = location.hash.match(/^#course\/(.+)/)?.[1];
  if (current) f.course.value = current;
  $('dlg-event').showModal();
}
$('dlg-event').onclose = () => {
  if ($('dlg-event').returnValue !== 'ok') return;
  const f = $('event-form');
  events.push({id: uid(), title: f.title.value.trim(), date: f.date.value, time: f.time.value || '23:59', course: f.course.value});
  save();
  award('planner');
  renderEvents();
  toast('Event saved');
};

function eventItem(ev, withDelete = true) {
  const c = courseById(ev.course);
  const t = eventTime(ev);
  const overdue = t < new Date();
  return `<div class="event${overdue ? ' overdue' : ''}" data-ev="${ev.id}">
    <span class="ev-time">${fmtTime(t)}</span>
    <span class="ev-icon">${icon('calendar')}</span>
    <div class="ev-body"><strong>${esc(ev.title)}</strong><small>${c ? esc(courseFull(c)) : 'Personal event'}${overdue ? ' · <b>Overdue</b>' : ''}</small></div>
    <button class="btn btn-sm" data-ev-ai>Prepare with AI</button>
    ${withDelete ? `<button class="icon-btn sm" data-ev-del aria-label="Delete event">${icon('trash')}</button>` : ''}
  </div>`;
}

function renderTimeline() {
  const range = $('tl-range').value;
  const q = $('tl-search').value.toLowerCase();
  const now = new Date();
  let list = events.filter(ev => {
    const t = eventTime(ev);
    if (q && !ev.title.toLowerCase().includes(q) && !(courseById(ev.course)?.code || '').toLowerCase().includes(q)) return false;
    if (range === 'overdue') return t < now;
    if (range === 'all') return true;
    return t >= startOfDay(now) && t <= new Date(now.getTime() + Number(range) * DAY);
  });
  if (!list.length) {
    $('timeline').innerHTML = `<div class="empty"><div class="empty-art">${icon('calendar')}</div><p>No activities require action</p></div>`;
    return;
  }
  if ($('tl-sort').value === 'course') {
    const groups = {};
    for (const ev of list) (groups[ev.course || ''] ??= []).push(ev);
    $('timeline').innerHTML = Object.entries(groups).map(([cid, evs]) => `<h4 class="tl-day">${esc(courseById(cid) ? courseFull(courseById(cid)) : 'Personal')}</h4>${evs.sort((a, b) => eventTime(a) - eventTime(b)).map(ev => eventItem(ev)).join('')}`).join('');
    return;
  }
  list.sort((a, b) => eventTime(a) - eventTime(b));
  let html = '', last = '';
  for (const ev of list) {
    const day = fmtDay(eventTime(ev));
    if (day !== last) { html += `<h4 class="tl-day">${day}</h4>`; last = day; }
    html += eventItem(ev);
  }
  $('timeline').innerHTML = html;
}
['tl-range', 'tl-sort', 'tl-search'].forEach(id => $(id).addEventListener('input', renderTimeline));

let calMonth = startOfDay(new Date());
calMonth.setDate(1);
function renderCalendar() {
  $('cal-title').textContent = calMonth.toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
  const first = (calMonth.getDay() + 6) % 7; // Monday first
  const days = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 0).getDate();
  const today = isoDate(new Date());
  const withEvents = new Set(events.map(e => e.date));
  let html = '<thead><tr>' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<th>${d}</th>`).join('') + '</tr></thead><tbody><tr>';
  for (let i = 0; i < first; i++) html += '<td></td>';
  for (let d = 1; d <= days; d++) {
    const iso = isoDate(new Date(calMonth.getFullYear(), calMonth.getMonth(), d));
    const cls = [iso === today && 'today', withEvents.has(iso) && 'hasevent'].filter(Boolean).join(' ');
    const names = events.filter(e => e.date === iso).map(e => e.title).join(', ');
    html += `<td><button class="${cls}" data-day="${iso}" title="${esc(names || 'Add event')}">${d}</button></td>`;
    if ((first + d) % 7 === 0 && d < days) html += '</tr><tr>';
  }
  $('calendar').innerHTML = html + '</tr></tbody>';
}
$('cal-prev').onclick = () => { calMonth.setMonth(calMonth.getMonth() - 1); renderCalendar(); };
$('cal-next').onclick = () => { calMonth.setMonth(calMonth.getMonth() + 1); renderCalendar(); };
$('calendar').onclick = e => { const b = e.target.closest('[data-day]'); if (b) openEventDialog(b.dataset.day); };

function renderUpcoming() {
  const now = new Date();
  const next = events.filter(ev => eventTime(ev) >= now).sort((a, b) => eventTime(a) - eventTime(b));
  $('upcoming').innerHTML = next.length
    ? next.slice(0, 5).map(ev => `<div class="up-item"><strong>${esc(ev.title)}</strong><small>${fmtDay(eventTime(ev))}, ${fmtTime(eventTime(ev))}</small></div>`).join('') + '<button class="link" data-action="add-event">New event…</button>'
    : '<p>There are no upcoming events</p><button class="link" data-action="add-event">New event…</button>';
  const soon = next.filter(ev => eventTime(ev) - now < 3 * DAY);
  $('bell-count').hidden = !soon.length;
  $('bell-count').textContent = soon.length;
  $('bell-list').innerHTML = soon.length ? soon.map(ev => `<div class="up-item"><strong>${esc(ev.title)}</strong><small>Due ${fmtDay(eventTime(ev))}, ${fmtTime(eventTime(ev))}</small></div>`).join('') : '<p class="muted">You have no notifications</p>';
}

function renderBadges() {
  $('badges').innerHTML = badges.length
    ? `<div class="badge-list">${badges.slice(0, 6).map(b => `<div class="badge" title="${esc(BADGES[b.key].text)}"><span>${icon('medal')}</span><small>${esc(BADGES[b.key].title)}</small></div>`).join('')}</div>`
    : '<p>You have no badges to display</p>';
}

function renderEvents() { renderTimeline(); renderCalendar(); renderUpcoming(); }

document.addEventListener('click', e => {
  const row = e.target.closest('[data-ev]');
  if (!row) return;
  const ev = events.find(x => x.id === row.dataset.ev);
  if (e.target.closest('[data-ev-del]')) { events = events.filter(x => x !== ev); save(); renderEvents(); }
  if (e.target.closest('[data-ev-ai]')) openAssistant({course: ev.course, mode: 'explain', text: `Help me prepare for "${ev.title}". Make a short study plan for the days left and list what I should review.`});
});

// ---------------------------------------------------------------------------
// Course page
// ---------------------------------------------------------------------------
let currentCourse = null;
const TOOLS = [
  {mode: 'explain', title: 'Explain a topic', text: 'Step-by-step explanation with a worked example.', prompt: 'Explain this topic: '},
  {mode: 'simple', title: 'Explain it simply', text: 'Plain words and an everyday analogy.', prompt: 'Explain simply: '},
  {mode: 'summarize', title: 'Summarize material', text: 'Attach slides or a PDF and get a study sheet.', prompt: 'Summarize the attached material.'},
  {mode: 'quiz', title: 'Quiz me', text: '5 multiple-choice questions with answers at the end.', prompt: 'Quiz me on: '},
  {mode: 'flashcards', title: 'Flashcards', text: '10 short question / answer cards.', prompt: 'Make flashcards on: '},
  {mode: 'exam', title: 'Exam question', text: 'One exam-style question with a full-marks answer.', prompt: 'Give me an exam question on: '},
];

function renderCourse(id) {
  const c = courseById(id);
  if (!c) { location.hash = '#courses'; return; }
  currentCourse = c;
  c.lastAccess = Date.now();
  save();
  document.title = `${courseLabel(c)} | Personal study portal`;
  $('course-banner').className = `course-banner tone-${c.tone}`;
  $('crumb-course').textContent = c.code;
  $('course-title').textContent = courseFull(c);
  $('course-progress-label').textContent = `${progressOf(c)}% complete · ${c.topics.length} topic${c.topics.length === 1 ? '' : 's'}`;

  $('topics').innerHTML = `<details class="section" open><summary><span>General</span></summary>
      <div class="activity"><span class="act-icon ai">${icon('spark')}</span><div><strong>AI study assistant</strong><small>Ask questions about ${esc(c.code)}, attach slides, PDFs or photos of exercises.</small></div><button class="btn btn-sm btn-primary" data-topic-ai="">Open</button></div>
      <div class="activity"><span class="act-icon">${icon('book')}</span><div><strong>My notes</strong><small>${c.notes ? `${c.notes.length.toLocaleString()} characters saved` : 'Nothing written yet'}</small></div><button class="btn btn-sm" data-goto-tab="notes">Open</button></div>
    </details>`
    + c.topics.map((t, i) => `<details class="section" data-topic="${i}"><summary><span>${esc(t.name)}</span>${t.done ? '<span class="done-pill">Done</span>' : ''}</summary>
      <div class="activity"><label class="check"><input type="checkbox" data-topic-done ${t.done ? 'checked' : ''}> Mark as done</label>
        <div class="row-actions"><button class="btn btn-sm" data-topic-ai="explain">Explain</button><button class="btn btn-sm" data-topic-ai="quiz">Quiz me</button><button class="btn btn-sm" data-topic-ai="flashcards">Flashcards</button><button class="icon-btn sm edit-only" data-topic-del aria-label="Delete topic">${icon('trash')}</button></div></div>
    </details>`).join('');

  $('course-notes').value = c.notes || '';
  $('tools-grid').innerHTML = TOOLS.map(t => `<button class="tool" data-tool="${t.mode}"><span class="tool-icon">${icon('spark')}</span><strong>${t.title}</strong><small>${t.text}</small></button>`).join('');
  const f = $('course-form');
  f.code.value = c.code; f.number.value = c.number; f.title.value = c.title; f.progress.value = progressOf(c); f.tone.value = c.tone;
  f.progress.disabled = c.topics.length > 0;
  f.progress.title = c.topics.length ? 'Calculated from completed topics' : '';
}

function selectTab(name) {
  $$('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  $$('[data-tabpanel]').forEach(p => { p.hidden = p.dataset.tabpanel !== name; });
}
$$('[data-tab]').forEach(b => { b.onclick = () => selectTab(b.dataset.tab); });

$('topics').addEventListener('click', e => {
  const c = currentCourse;
  const sec = e.target.closest('[data-topic]');
  const topic = sec && c.topics[sec.dataset.topic];
  if (e.target.closest('[data-goto-tab]')) return selectTab(e.target.closest('[data-goto-tab]').dataset.gotoTab);
  const ai = e.target.closest('[data-topic-ai]');
  if (ai) {
    const mode = ai.dataset.topicAi;
    return openAssistant({course: c.id, mode: mode || undefined, text: topic ? `${topic.name}` : '', autoSend: !!topic});
  }
  if (e.target.closest('[data-topic-del]')) { c.topics.splice(sec.dataset.topic, 1); save(); renderCourse(c.id); }
});
$('topics').addEventListener('change', e => {
  if (!e.target.matches('[data-topic-done]')) return;
  const c = currentCourse;
  c.topics[e.target.closest('[data-topic]').dataset.topic].done = e.target.checked;
  save();
  if (c.topics.every(t => t.done)) award('finisher');
  renderCourse(c.id);
});
$('add-topic').onsubmit = e => {
  e.preventDefault();
  const name = $('topic-name').value.trim();
  if (!name) return;
  currentCourse.topics.push({name, done: false});
  $('topic-name').value = '';
  save();
  renderCourse(currentCourse.id);
};
$('expand-all').onclick = () => {
  const all = $$('#topics details');
  const open = !all.every(d => d.open);
  all.forEach(d => { d.open = open; });
  $('expand-all').textContent = open ? 'Collapse all' : 'Expand all';
};

let notesTimer;
$('course-notes').addEventListener('input', () => {
  $('notes-saved').textContent = 'Saving…';
  clearTimeout(notesTimer);
  notesTimer = setTimeout(() => { currentCourse.notes = $('course-notes').value; save(); $('notes-saved').textContent = 'Saved on this device'; }, 400);
});
$$('[data-notes-mode]').forEach(b => {
  b.onclick = () => {
    const notes = $('course-notes').value.trim();
    if (!notes) return toast('Write some notes first');
    openAssistant({course: currentCourse.id, mode: b.dataset.notesMode, text: 'My notes:\n\n' + notes.slice(0, 11500), autoSend: true});
  };
});
$('tools-grid').onclick = e => {
  const b = e.target.closest('[data-tool]');
  if (!b) return;
  const t = TOOLS.find(x => x.mode === b.dataset.tool);
  openAssistant({course: currentCourse.id, mode: t.mode, text: t.prompt});
};
$('course-form').onsubmit = e => {
  e.preventDefault();
  const f = e.target, c = currentCourse;
  Object.assign(c, {code: f.code.value.trim().toUpperCase(), number: f.number.value.trim(), title: f.title.value.trim(), tone: f.tone.value});
  if (!c.topics.length) c.progress = Math.max(0, Math.min(100, Number(f.progress.value) || 0));
  save();
  renderCourse(c.id);
  toast('Course saved');
};
$('delete-course').onclick = () => {
  if (!confirm(`Delete ${currentCourse.code} and its notes from this browser?`)) return;
  courses = courses.filter(c => c !== currentCourse);
  events = events.filter(ev => ev.course !== currentCourse.id);
  save();
  location.hash = '#courses';
};

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
function route() {
  const hash = location.hash.slice(1) || 'dashboard';
  const [view, id] = hash.split('/');
  const name = ['home', 'dashboard', 'courses', 'course'].includes(view) ? view : 'dashboard';
  $$('.view').forEach(v => { v.hidden = v.dataset.view !== name; });
  $$('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === (name === 'course' ? 'courses' : name)));
  if (name === 'course') { renderCourse(id); selectTab('content'); }
  else document.title = `${{home: 'Home', dashboard: 'Dashboard', courses: 'My courses'}[name]} | Personal study portal`;
  renderOverview();
  renderHomeAndRecent();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

function renderAll() {
  renderIdentity();
  renderOverview();
  renderHomeAndRecent();
  renderEvents();
  renderBadges();
  if (location.hash.startsWith('#course/') && currentCourse) renderCourse(currentCourse.id);
  fillCourseSelect();
}

// ---------------------------------------------------------------------------
// AI assistant drawer
// ---------------------------------------------------------------------------
const ai = {busy: false, controller: null, mode: 'chat', files: [], status: null, course: 'general', ready: false};
const MODE_LABELS = {explain: 'Explain step by step', simple: 'Explain simply', summarize: 'Summarize', quiz: 'Quiz me', flashcards: 'Flashcards', exam: 'Exam question'};

async function api(url, body) {
  const opts = body === undefined ? {} : {
    method: 'POST',
    headers: {'X-Study-Request': '1', ...(body instanceof FormData ? {} : {'Content-Type': 'application/json'})},
    body: body instanceof FormData ? body : JSON.stringify(body),
  };
  const r = await fetch(url, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && url !== '/api/login') showLogin();
    throw new Error(d.error || `Request failed (${r.status}).`);
  }
  return d;
}

function fillCourseSelect() {
  const sel = $('ai-course');
  sel.innerHTML = '<option value="general">General (no course)</option>' + courses.map(c => `<option value="${c.id}">${esc(courseFull(c))}</option>`).join('');
  sel.value = courseById(ai.course) ? ai.course : 'general';
}

function setDrawer(open) {
  $('ai-drawer').classList.toggle('open', open);
  $('ai-drawer').setAttribute('aria-hidden', String(!open));
  $('scrim').hidden = !open;
  document.body.classList.toggle('drawer-open', open);
}

async function openAssistant({course, mode, text, autoSend} = {}) {
  setDrawer(true);
  if (course !== undefined) ai.course = course || 'general';
  fillCourseSelect();
  if (mode) setMode(mode);
  if (text !== undefined) $('question').value = text;
  let session;
  try { session = await api('/api/session'); } catch (e) { $('login-error').textContent = e.message; return; }
  if (!session.authenticated) { showLogin(); ai.pending = {autoSend}; return; }
  await showConversation();
  if (autoSend && $('question').value.trim()) send();
  else { $('question').focus(); const q = $('question'); q.setSelectionRange(q.value.length, q.value.length); }
}
function closeAssistant() { setDrawer(false); }

$('ai-fab').onclick = () => openAssistant();
$('nav-ai').onclick = () => openAssistant();
$('msg-btn').onclick = () => openAssistant();
$('ai-close').onclick = closeAssistant;
$('scrim').onclick = closeAssistant;
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('ai-drawer').classList.contains('open') && !document.querySelector('dialog[open]')) closeAssistant(); });
document.addEventListener('click', e => {
  if (e.target.closest('[data-open-ai]')) openAssistant();
});

function showLogin() {
  $('login').hidden = false;
  $('conversation').hidden = true;
  ai.ready = false;
  setStatus('locked', 'Locked');
  setTimeout(() => $('password').focus(), 50);
}

async function showConversation() {
  $('login').hidden = true;
  $('conversation').hidden = false;
  if (!ai.ready) { ai.ready = true; await loadStatus(); }
  await loadHistory();
}

$('login').onsubmit = async e => {
  e.preventDefault();
  const b = e.submitter;
  b.disabled = true;
  $('login-error').textContent = '';
  try {
    await api('/api/login', {password: $('password').value});
    $('password').value = '';
    await showConversation();
    if (ai.pending?.autoSend && $('question').value.trim()) send();
    ai.pending = null;
    $('question').focus();
  } catch (err) {
    $('login-error').textContent = err.message;
  } finally {
    b.disabled = false;
  }
};

async function lockAssistant() {
  try { await api('/api/logout', {}); } catch {}
  $('messages').replaceChildren();
  showLogin();
  toast('Assistant locked');
}
$('logout').onclick = lockAssistant;

function setStatus(kind, text) {
  $('ai-status').className = 'status-' + kind;
  $('ai-status').querySelector('span').textContent = text;
}

async function loadStatus() {
  setStatus('wait', 'Connecting to Ollama…');
  try {
    const s = await api('/api/status');
    ai.status = s;
    const sel = $('ai-model');
    const names = s.models.map(m => m.name);
    if (!names.includes(s.defaultModel) && !names.includes(s.defaultModel + ':latest')) names.unshift(s.defaultModel);
    sel.innerHTML = names.map(n => {
      const m = s.models.find(x => x.name === n);
      const extra = m?.parameters ? ` · ${m.parameters}` : '';
      return `<option value="${esc(n)}">${esc(n)}${extra}</option>`;
    }).join('');
    const saved = store.get('model', null);
    sel.value = names.includes(saved) ? saved : names.find(n => n === s.defaultModel || n === s.defaultModel + ':latest') || names[0];

    const banner = $('ai-banner');
    if (!s.ok) {
      setStatus('error', `${s.mode === 'cloud' ? 'Ollama Cloud' : 'Local Ollama'} · offline`);
      banner.hidden = false;
      banner.className = 'ai-banner warn';
      banner.innerHTML = `<strong>Ollama is not reachable.</strong><span>${esc(s.error)}</span><button class="link" id="retry-status">${icon('redo')} Try again</button>`;
      $('retry-status').onclick = () => loadStatus();
    } else if (s.mode === 'local' && !s.models.length) {
      setStatus('error', 'Local Ollama · no models');
      banner.hidden = false;
      banner.className = 'ai-banner warn';
      banner.innerHTML = `<strong>No models installed yet.</strong><span>Open a terminal and run <code>ollama pull ${esc(s.defaultModel)}</code>, then press retry.</span><button class="link" id="retry-status">${icon('redo')} Try again</button>`;
      $('retry-status').onclick = () => loadStatus();
    } else {
      banner.hidden = true;
      setStatus('ok', `${s.mode === 'cloud' ? 'Ollama Cloud' : 'Local Ollama'} · connected`);
    }
    $('side-status').textContent = s.ok ? `Connected to ${s.mode === 'cloud' ? 'Ollama Cloud' : 'local Ollama'}` : 'Ollama is offline';
    checkVision();
  } catch (e) {
    setStatus('error', 'Status unavailable');
  }
}

async function checkVision() {
  const model = $('ai-model').value;
  if (!model) return;
  try {
    const {capabilities} = await api(`/api/models/${encodeURIComponent(model)}/capabilities`);
    ai.vision = capabilities ? capabilities.includes('vision') : null;
    ai.thinking = capabilities ? capabilities.includes('thinking') : false;
  } catch { ai.vision = null; }
  $('ai-model').title = ai.vision === true ? 'This model can read images' : ai.vision === false ? 'Text only: this model cannot read images' : '';
  renderFiles();
}
$('ai-model').onchange = () => { store.set('model', $('ai-model').value); checkVision(); };
$('ai-course').onchange = () => { ai.course = $('ai-course').value; loadHistory(); };

async function loadHistory() {
  const box = $('messages');
  box.replaceChildren();
  try {
    const {messages} = await api('/api/history?course=' + encodeURIComponent(ai.course));
    if (!messages.length) return showWelcome();
    for (const m of messages) addMessage(m.role, m.content, {files: m.files});
    box.lastElementChild?.classList.add('last');
    box.scrollTop = box.scrollHeight;
  } catch {
    showWelcome();
  }
}

function showWelcome() {
  const c = courseById(ai.course);
  const ideas = c
    ? [`What are the key topics in ${c.title || c.code}?`, 'Make me a 1-week revision plan', 'Quiz me on the last chapter']
    : ['Explain recursion with an example', 'How do I study for an engineering exam?', 'Check my solution step by step'];
  $('messages').innerHTML = `<div class="welcome">
    <div class="welcome-icon">${icon('spark')}</div>
    <h3>What would you like to understand today?</h3>
    <p>${c ? `Working on <b>${esc(courseFull(c))}</b>.` : 'Pick a course above to keep separate chats per course.'} Attach slides, PDFs or photos of exercises.</p>
    <div class="ideas">${ideas.map(i => `<button data-idea>${esc(i)}</button>`).join('')}</div>
  </div>`;
}
$('messages').addEventListener('click', e => {
  const idea = e.target.closest('[data-idea]');
  if (idea) { $('question').value = idea.textContent; send(); return; }
  const copy = e.target.closest('.copy-code');
  if (copy) { navigator.clipboard?.writeText(copy.closest('.code').querySelector('code').textContent); copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1200); return; }
  const act = e.target.closest('[data-msg]');
  if (!act) return;
  const msg = act.closest('.msg');
  if (act.dataset.msg === 'copy') { navigator.clipboard?.writeText(msg.dataset.raw); toast('Answer copied'); }
  if (act.dataset.msg === 'redo') send({regenerate: true});
});

function addMessage(role, text, {files = [], pending = false} = {}) {
  $('messages').querySelector('.welcome')?.remove();
  $$('.msg.last', $('messages')).forEach(m => m.classList.remove('last'));
  const el = document.createElement('div');
  el.className = `msg ${role === 'user' ? 'user' : 'bot'}`;
  if (role === 'user') {
    el.innerHTML = `<div class="bubble"></div>${files.length ? `<div class="msg-files">${files.map(f => `<span>${icon('clip')}${esc(f)}</span>`).join('')}</div>` : ''}`;
    el.querySelector('.bubble').textContent = text;
  } else {
    el.innerHTML = `<div class="bot-avatar">${icon('spark')}</div><div class="bot-body"><div class="md"></div><div class="msg-meta"></div><div class="msg-actions"><button data-msg="copy" title="Copy">${icon('copy')} Copy</button><button data-msg="redo" title="Regenerate">${icon('redo')} Regenerate</button></div></div>`;
    setBotText(el, text, pending);
  }
  $('messages').append(el);
  return el;
}
function setBotText(el, text, pending) {
  el.dataset.raw = text;
  el.classList.toggle('pending', pending);
  el.querySelector('.md').innerHTML = text ? window.renderMarkdown(text) + (pending ? '<span class="cursor"></span>' : '') : '<span class="typing"><i></i><i></i><i></i></span>';
}

// Modes / chips
function setMode(mode) {
  ai.mode = mode && mode !== 'chat' ? mode : 'chat';
  $$('#chips [data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === ai.mode));
  const tag = $('mode-tag');
  tag.hidden = ai.mode === 'chat';
  tag.innerHTML = ai.mode === 'chat' ? '' : `${icon('spark')} ${MODE_LABELS[ai.mode]} <button type="button" aria-label="Clear mode">${icon('x')}</button>`;
  $('question').placeholder = ai.mode === 'chat' ? 'Ask anything… (Enter to send, Shift+Enter for a new line)' : 'Type the topic, paste text or attach material…';
}
$('mode-tag').onclick = e => { if (e.target.closest('button')) setMode('chat'); };
$('chips').onclick = e => {
  const b = e.target.closest('[data-mode]');
  if (!b) return;
  setMode(ai.mode === b.dataset.mode ? 'chat' : b.dataset.mode);
  if (ai.mode !== 'chat' && ($('question').value.trim() || ai.files.length)) send();
  else $('question').focus();
};

// Files: picker, drag & drop, paste
const ALLOWED = /\.(png|jpe?g|webp|pdf|txt|md|csv|json|py|js|java|c|cpp|cs|sql|html|css)$/i;
function addFiles(list) {
  for (const f of list) {
    if (!ALLOWED.test(f.name)) { $('chat-error').textContent = `${f.name}: unsupported file type.`; continue; }
    if (f.size > 8 * 1024 * 1024) { $('chat-error').textContent = `${f.name} is larger than 8 MB.`; continue; }
    if (ai.files.length >= 3) { $('chat-error').textContent = 'Up to 3 files per message.'; break; }
    ai.files.push(f);
  }
  renderFiles();
}
function renderFiles() {
  $$('#file-list img').forEach(img => URL.revokeObjectURL(img.src));
  $('file-list').innerHTML = ai.files.map((f, i) => {
    const image = /^image\//.test(f.type);
    const warn = image && ai.vision === false ? ' warn' : '';
    return `<span class="file-chip${warn}" title="${warn ? 'The selected model cannot read images' : esc(f.name)}">${image ? `<img alt="" data-i="${i}">` : icon('clip')}<span>${esc(f.name)}</span><button type="button" data-rm="${i}" aria-label="Remove ${esc(f.name)}">${icon('x')}</button></span>`;
  }).join('');
  $$('#file-list img').forEach(img => { img.src = URL.createObjectURL(ai.files[img.dataset.i]); });
}
$('file-list').onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { ai.files.splice(b.dataset.rm, 1); renderFiles(); } };
$('files').onchange = () => { addFiles($('files').files); $('files').value = ''; };
$('question').addEventListener('paste', e => {
  const imgs = [...(e.clipboardData?.items || [])].filter(it => it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean);
  if (!imgs.length) return;
  e.preventDefault();
  addFiles(imgs.map((f, i) => new File([f], `pasted-${Date.now()}-${i}.${f.type.split('/')[1] || 'png'}`, {type: f.type})));
});
const drawer = $('ai-drawer');
drawer.addEventListener('dragover', e => { e.preventDefault(); drawer.classList.add('dropping'); });
drawer.addEventListener('dragleave', e => { if (!drawer.contains(e.relatedTarget)) drawer.classList.remove('dropping'); });
drawer.addEventListener('drop', e => { e.preventDefault(); drawer.classList.remove('dropping'); if (!$('conversation').hidden) addFiles(e.dataTransfer.files); });

// Composer
const q = $('question');
const autosize = () => { q.style.height = 'auto'; q.style.height = Math.min(q.scrollHeight, 200) + 'px'; };
q.addEventListener('input', autosize);
q.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
$('composer').onsubmit = e => { e.preventDefault(); ai.busy ? ai.controller?.abort() : send(); };
$('new-chat').onclick = async () => {
  if (ai.busy) return;
  try { await api('/api/reset', {course: ai.course}); showWelcome(); $('chat-error').textContent = ''; } catch (e) { $('chat-error').textContent = e.message; }
};

function setBusy(on) {
  ai.busy = on;
  $('send').classList.toggle('stop', on);
  $('send').innerHTML = icon(on ? 'stop' : 'send');
  $('send').setAttribute('aria-label', on ? 'Stop generating' : 'Send');
  $('new-chat').disabled = on;
  $('ai-model').disabled = on;
  $('ai-course').disabled = on;
}

async function send({regenerate = false} = {}) {
  if (ai.busy) return;
  const text = q.value.trim();
  const files = [...ai.files];
  $('chat-error').textContent = '';
  if (!regenerate && !text && !files.length) return;

  const form = new FormData();
  form.append('model', $('ai-model').value);
  form.append('course', ai.course);
  form.append('mode', ai.mode);
  const c = courseById(ai.course);
  if (c) form.append('courseName', courseFull(c));
  if (regenerate) form.append('regenerate', '1');
  else { form.append('message', text); files.forEach(f => form.append('files', f)); }

  let userEl = null;
  if (regenerate) $('messages').lastElementChild?.classList.contains('bot') && $('messages').lastElementChild.remove();
  else userEl = addMessage('user', text || '(attachment)', {files: files.map(f => f.name)});
  const bot = addMessage('assistant', '', {pending: true});
  bot.scrollIntoView({block: 'end'});
  const sentMode = ai.mode;
  if (!regenerate) { q.value = ''; autosize(); ai.files = []; renderFiles(); }
  setBusy(true);
  ai.controller = new AbortController();

  let answer = '';
  let frame = 0;
  const paint = () => { frame = 0; setBotText(bot, answer, true); const box = $('messages'); if (box.scrollHeight - box.scrollTop - box.clientHeight < 160) box.scrollTop = box.scrollHeight; };
  try {
    const r = await fetch('/api/chat', {method: 'POST', headers: {'X-Study-Request': '1'}, body: form, signal: ai.controller.signal});
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) showLogin();
      throw new Error(d.error || `Request failed (${r.status}).`);
    }
    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = '', stats = null;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      buf += decoder.decode(value, {stream: true});
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.type === 'thinking' && !answer) bot.querySelector('.md').innerHTML = '<span class="typing"><i></i><i></i><i></i></span> <small class="muted">Thinking…</small>';
        if (ev.type === 'delta') { answer += ev.text; if (!frame) frame = requestAnimationFrame(paint); }
        if (ev.type === 'error') throw new Error(ev.error);
        if (ev.type === 'done') stats = ev.stats;
      }
    }
    cancelAnimationFrame(frame);
    setBotText(bot, answer, false);
    const model = $('ai-model').value;
    bot.querySelector('.msg-meta').textContent = [model, stats?.tokens && `${stats.tokens} tokens`, stats?.tokensPerSecond && `${stats.tokensPerSecond} tok/s`, stats?.seconds && `${stats.seconds}s`].filter(Boolean).join(' · ');
    bot.classList.add('last');
    award('first');
    if (sentMode === 'quiz') award('quiz');
    if (sentMode === 'flashcards') award('cards');
    if (sentMode !== 'chat') setMode('chat');
  } catch (e) {
    cancelAnimationFrame(frame);
    if (e.name === 'AbortError') {
      if (answer) { setBotText(bot, answer + '\n\n*— stopped —*', false); bot.querySelector('.msg-actions').remove(); }
      else bot.remove();
      // The server only saves complete answers, so the stopped exchange is not kept in history.
    } else {
      bot.remove();
      if (userEl && !answer) {
        userEl.remove();
        q.value = text; autosize();
        ai.files = files; renderFiles();
      }
      $('chat-error').textContent = e.message;
      if (/reach|offline|not installed/i.test(e.message)) loadStatus();
    }
  } finally {
    setBusy(false);
    ai.controller = null;
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
renderAll();
route();
