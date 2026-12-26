// Tasks, notes and memory, editable by hand.
import { all, put, remove, wipe } from '../storage/db.js';
import { aboutMe, setAboutMe, ABOUT_LIMIT } from '../storage/memory.js';
import { clearSettings } from '../storage/settings.js';
import { activeAlarms } from '../tools/alarms.js';
import { following, unfollow } from '../tools/live.js';
import { countdown } from './panels.js';

const dialog = document.getElementById('drawer');
const body = document.getElementById('drawer-body');
let tab = 'tasks';
let onForget = () => {};

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const button = (label, onclick, className = '') => make('button', { type: 'button', textContent: label, onclick, className });

function adder(placeholder, save) {
  const input = make('input', { type: 'text', placeholder, maxLength: 5000 });
  input.setAttribute('aria-label', placeholder);
  const form = make('form', { className: 'add' }, input, make('button', { type: 'submit', textContent: 'Add' }));
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (input.value.trim()) await save(input.value.trim());
  };
  return form;
}

const views = {
  async tasks() {
    const tasks = (await all('tasks')).sort((a, b) => a.done - b.done || a.id - b.id);
    const list = make('ul', { className: 'items' });
    const game = following();
    if (game) list.append(make('li', {}, make('span', { textContent: `Following: ${game.label} (${game.detail})` }), button('Stop', async () => { await unfollow(); render(); })));
    for (const alarm of activeAlarms()) {
      list.append(make('li', {}, make('span', { textContent: `${alarm.label} (${countdown(alarm.due - Date.now())} left)` }), button('Cancel', () => remove('alarms', alarm.id))));
    }
    for (const task of tasks) {
      const box = make('input', { type: 'checkbox', checked: task.done, onchange: () => put('tasks', { ...task, done: box.checked }) });
      box.setAttribute('aria-label', `Done: ${task.title}`);
      list.append(make('li', {}, box, make('span', { className: task.done ? 'done' : '', textContent: task.title + (task.due ? ` (due ${task.due})` : '') }), button('Delete', () => remove('tasks', task.id))));
    }
    return [adder('Add a task', (title) => put('tasks', { title, due: null, done: false, created: Date.now() })), list];
  },
  async notes() {
    const list = make('ul', { className: 'items' });
    for (const note of (await all('notes')).reverse()) {
      list.append(make('li', {}, make('span', { textContent: note.text }), button('Delete', () => remove('notes', note.id))));
    }
    return [adder('Add a note', (text) => put('notes', { text, created: Date.now() })), list];
  },
  async memory() {
    const area = make('textarea', { value: await aboutMe(), maxLength: ABOUT_LIMIT, placeholder: 'I follow the Bengals. Keep explanations short.' });
    const saved = make('output');
    const used = make('span');
    const count = () => { used.textContent = `${area.value.length.toLocaleString('en-US')} of ${ABOUT_LIMIT.toLocaleString('en-US')} characters`; };
    area.oninput = () => { count(); saved.textContent = ''; };
    count();
    const forget = button('Forget everything', async () => {
      if (!confirm('Erase all conversation, notes, tasks, timers and memory on this device?')) return;
      const keys = confirm('Remove your saved API keys and settings too? Cancel keeps them.');
      await unfollow();
      await wipe();
      if (keys) clearSettings();
      onForget();
      dialog.close();
    }, 'danger');
    return [
      make('label', {}, 'About me: Talos reads this before every reply', area),
      make('div', { className: 'bar' }, button('Save', async () => { await setAboutMe(area.value.trim()); saved.textContent = 'Saved.'; }), used, saved, forget),
    ];
  },
};

async function render() {
  for (const node of dialog.querySelectorAll('[data-tab]')) node.setAttribute('aria-selected', node.dataset.tab === tab);
  body.replaceChildren(...(await views[tab]()));
}

export function openDrawer(name) {
  tab = name;
  render();
  if (!dialog.open) dialog.showModal();
}

export function initDrawer(forgetCallback) {
  onForget = forgetCallback;
  document.getElementById('drawer-close').onclick = () => dialog.close();
  for (const node of dialog.querySelectorAll('[data-tab]')) node.onclick = () => openDrawer(node.dataset.tab);
  addEventListener('talos:data', (event) => {
    // The memory tab holds unsaved typing, so only lists redraw themselves.
    if (dialog.open && tab !== 'memory' && event.detail !== 'kv') render();
  });
}
