// Local tools Grok can call. Arguments come from a model, so every handler validates them.
import { all, put, set } from '../storage/db.js';
import { aboutMe, setAboutMe, ABOUT_LIMIT } from '../storage/memory.js';
import { settings } from '../storage/settings.js';
import { addAlarm, activeAlarms } from './alarms.js';

const str = (description) => ({ type: 'string', description });
const tool = (name, description, properties = {}, required = []) => ({
  type: 'function', name, description,
  parameters: { type: 'object', properties, required, additionalProperties: false },
});

export const toolSchemas = [
  tool('add_task', "Add a task to the user's list.", { title: str('What to do'), due: str('Optional due date, YYYY-MM-DD') }, ['title']),
  tool('list_tasks', "List the user's tasks.", { include_completed: { type: 'boolean' } }),
  tool('complete_task', 'Mark a task done, by id or by words from its title.', { id: { type: 'integer' }, title: str('Words from the title') }),
  tool('add_note', 'Save a note.', { text: str('The note') }, ['text']),
  tool('search_notes', 'Search saved notes. An empty query lists the most recent.', { query: str('Words to look for') }),
  tool('set_timer', 'Start a countdown timer.', { minutes: { type: 'number', description: 'Length in minutes; fractions allowed' }, label: str('Short name') }, ['minutes']),
  tool('set_reminder', 'Remind the user at a date and time.', { text: str('What to remind them of'), at: str("Local date and time in the user's timezone, YYYY-MM-DDTHH:MM") }, ['text', 'at']),
  tool('get_datetime', 'Get the current date, time and timezone.'),
  tool('daily_briefing', 'Get tasks, reminders and topics for a daily briefing. Afterwards search each topic for current news, then deliver one short spoken briefing.', { topics: { type: 'array', items: { type: 'string' }, description: 'Topics the user asked for; omit to use their saved ones' } }),
  tool('update_about_me', 'Remember a lasting fact or preference the user has stated about themselves. Only when they ask you to remember it or clearly state a preference.', { fact: str('One short sentence') }, ['fact']),
];

const text = (value, name, max = 1000) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required`);
  return value.trim().slice(0, max);
};
const nice = (ms) => new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const alarmList = () => activeAlarms().map((a) => ({ kind: a.kind, label: a.label, due: nice(a.due) }));

const handlers = {
  async add_task({ title, due }) {
    const task = { title: text(title, 'title', 200), due: /^\d{4}-\d{2}-\d{2}$/.test(due ?? '') ? due : null, done: false, created: Date.now() };
    return { added: { id: await put('tasks', task), ...task } };
  },
  async list_tasks({ include_completed }) {
    const tasks = await all('tasks');
    return { tasks: tasks.filter((t) => include_completed || !t.done).map(({ id, title, due, done }) => ({ id, title, due, done })) };
  },
  async complete_task({ id, title }) {
    const open = (await all('tasks')).filter((t) => !t.done);
    const words = (title ?? '').toLowerCase().trim();
    const matches = id != null ? open.filter((t) => t.id === Number(id)) : words ? open.filter((t) => t.title.toLowerCase().includes(words)) : [];
    if (matches.length !== 1) {
      return { error: matches.length ? 'Several tasks match; ask which one' : 'No open task matches', open_tasks: open.map((t) => ({ id: t.id, title: t.title })) };
    }
    await put('tasks', { ...matches[0], done: true, completed: Date.now() });
    return { completed: matches[0].title };
  },
  async add_note({ text: body }) {
    const note = { text: text(body, 'text', 5000), created: Date.now() };
    return { saved: true, id: await put('notes', note) };
  },
  async search_notes({ query }) {
    const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const score = (note) => words.filter((w) => note.text.toLowerCase().includes(w)).length;
    const found = (await all('notes')).map((note) => ({ note, score: score(note) }))
      .filter((n) => !words.length || n.score)
      .sort((a, b) => b.score - a.score || b.note.created - a.note.created).slice(0, 10);
    return { notes: found.map(({ note }) => ({ text: note.text, saved: nice(note.created) })) };
  },
  async set_timer({ minutes, label }) {
    const length = Number(minutes);
    if (!(length > 0 && length <= 1440)) throw new Error('minutes must be between 0 and 1440');
    const alarm = await addAlarm('timer', (label ?? '').trim().slice(0, 80) || `${+length.toFixed(2)} minute timer`, Date.now() + length * 60_000);
    return { started: alarm.label, ends: nice(alarm.due) };
  },
  async set_reminder({ text: what, at }) {
    const due = new Date(text(at, 'at')).getTime();
    if (!Number.isFinite(due)) throw new Error('at must look like 2026-01-31T17:00');
    if (due <= Date.now()) throw new Error(`that time has passed; it is now ${nice(Date.now())}`);
    const alarm = await addAlarm('reminder', text(what, 'text', 200), due);
    return { set: alarm.label, for: nice(due) };
  },
  async get_datetime() {
    return { now: new Date().toString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  },
  async daily_briefing({ topics }) {
    const saved = settings().topics.split(',').map((t) => t.trim()).filter(Boolean);
    const { tasks } = await handlers.list_tasks({});
    await set('lastBriefing', Date.now());
    return { now: new Date().toString(), tasks, reminders: alarmList(), topics: Array.isArray(topics) && topics.length ? topics.slice(0, 6) : saved };
  },
  async update_about_me({ fact }) {
    const line = text(fact, 'fact', 300);
    const about = await aboutMe();
    if (about.includes(line)) return { remembered: line };
    const next = `${about}\n${line}`.trim();
    if (next.length > ABOUT_LIMIT) return { error: 'Nothing was saved: the "About me" note is full. Tell the user to tap the Memory panel and shorten it.' };
    await setAboutMe(next);
    return { remembered: line };
  },
};

export async function runTool(name, json) {
  if (!Object.hasOwn(handlers, name)) return { error: `Unknown tool ${name}` };
  try {
    const args = json ? JSON.parse(json) : {};
    return await handlers[name](args && typeof args === 'object' ? args : {});
  } catch (error) {
    return { error: error.message };
  }
}
