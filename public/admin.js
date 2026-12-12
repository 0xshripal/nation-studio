import { send } from './cloud-ui.js';
const el = (id) => document.getElementById(id);
const put = (id, text) => {
  el(id).textContent = text;
};
const clear = () => {
  el('issued').hidden = true;
  el('invite').value = '';
};
let expiry;
function run(fn) {
  return async (event) => {
    event?.preventDefault();
    put('error', '');
    put('notice', '');
    try {
      await fn();
    } catch (err) {
      put('error', err.message);
      if (err.message === 'Administrator access required.') {
        clear();
        el('panel').hidden = true;
        el('login').hidden = false;
      }
    }
  };
}
async function status() {
  const state = await send('admin/status');
  put('google-state', state.google ? 'Configured' : 'Setup required');
  for (const role of ['public', 'team']) {
    const data = state[role];
    put(
      role + '-state',
      data.packages
        ? data.packages + ' apps · ' + (data.filesPresent ? 'files present' : 'setup required')
        : 'Off',
    );
  }
  put('sessions', state.sessions);
  put('count', state.codes);
  el('panel').hidden = false;
  el('login').hidden = true;
}
el('key-login').onsubmit = run(async () => {
  const key = el('admin-key').value;
  el('admin-key').value = '';
  await send('auth/admin', { key });
  await status();
});
for (const role of ['public', 'team']) {
  el(role).onclick = run(async () => {
    clear();
    const data = await send('admin/codes', { role });
    put(
      'recipient',
      (role === 'public' ? 'Public' : 'Team') +
        ' code · expires ' +
        new Date(data.expires).toLocaleTimeString(),
    );
    el('invite').value = data.code;
    el('issued').hidden = false;
    clearTimeout(expiry);
    expiry = setTimeout(clear, 600000);
    await status();
  });
}
el('copy').onclick = run(async () => {
  el('invite').select();
  await navigator.clipboard.writeText(el('invite').value);
  put('notice', 'Code copied. Share it privately.');
});
el('revoke').onclick = run(async () => {
  if (!confirm('Sign out every public and team session and invalidate all unused codes?')) return;
  await send('admin/revoke', {});
  clear();
  await status();
  put('notice', 'Member sessions and unused codes cleared.');
});
el('logout').onclick = run(async () => {
  await send('auth/logout', {});
  clear();
  location.replace('/');
});
window.addEventListener('pagehide', clear);
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
await run(async () => {
  const s = await send('session');
  if (s.role === 'admin') await status();
  else {
    el('login').hidden = false;
    el('admin-google').hidden = !s.google;
  }
})();
