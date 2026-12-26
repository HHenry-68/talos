// Timers and reminders. Saved in IndexedDB so a reload doesn't lose them.
import { all, put, remove } from '../storage/db.js';

let alarms = [];
let onFire = () => {};

export const activeAlarms = () => [...alarms].sort((a, b) => a.due - b.due);

export async function startAlarms(callback) {
  onFire = callback;
  alarms = await all('alarms');
  addEventListener('talos:data', async (event) => {
    if (event.detail === 'alarms' || event.detail === 'all') alarms = await all('alarms');
  });
  setInterval(check, 1000);
  check();
}

let checking = false;
async function check() {
  if (checking) return;
  const now = Date.now();
  const due = alarms.filter((a) => a.due <= now);
  if (!due.length) return;
  checking = true;
  try {
    for (const alarm of due) {
      await remove('alarms', alarm.id);
      onFire(alarm, now - alarm.due > 90_000);
    }
    alarms = await all('alarms');
  } finally { checking = false; }
}

export async function addAlarm(kind, label, due) {
  const alarm = { kind, label, due, created: Date.now() };
  alarm.id = await put('alarms', alarm);
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  return alarm;
}

export async function notify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const registration = await navigator.serviceWorker?.getRegistration();
  const options = { body, icon: 'assets/icons/icon-192.png', requireInteraction: true };
  if (registration) registration.showNotification(title, options);
  else new Notification(title, options);
}
