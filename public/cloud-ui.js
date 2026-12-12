const byId = (id) => document.getElementById(id);
export async function send(path, data) {
  const r = await fetch('/api/' + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    ...(data && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  });
  const result = await r.json();
  if (!r.ok) throw new Error(result.error || 'Studio is unavailable. Try again.');
  return result;
}
export function cloudBar(initial, onChange, selected) {
  const form = byId('studio-code'),
    field = byId('access-code'),
    msg = byId('cloud-error');
  let timer;
  byId('cloud-panel').hidden = false;
  function render(state) {
    clearTimeout(timer);
    const active = Boolean(state.role);
    byId('cloud-role').textContent = active
      ? { admin: 'Admin', public: 'Public', team: 'Team' }[state.role] + ' session'
      : 'Nation Cloud';
    byId('cloud-note').textContent = active
      ? state.catalog
        ? 'Signed in until ' + new Date(state.expires).toLocaleTimeString() + '.'
        : 'Search is available. Your download catalog is empty.'
      : 'Search freely. Sign in to check your available variants.';
    byId('sign-in').hidden = active;
    byId('member').hidden = !active;
    byId('studio-admin').hidden = state.role !== 'admin';
    byId('cloud-meta').hidden = !state.subject;
    byId('account-id').textContent = state.subject || '';
    byId('google-link').hidden = !state.google;
    byId('google-wait').hidden = !!state.google;
    form.hidden = true;
    field.value = '';
    byId('use-code').setAttribute('aria-expanded', 'false');
    if (active)
      timer = setTimeout(() => location.reload(), Math.max(1000, state.expires - Date.now() + 1000));
  }
  render(initial);
  byId('google-link').onclick = () => {
    try {
      const id = selected();
      if (id) sessionStorage.setItem('studio-return-app', id);
      else sessionStorage.removeItem('studio-return-app');
    } catch {}
  };
  byId('use-code').onclick = () => {
    form.hidden = !form.hidden;
    byId('use-code').setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) field.focus();
    msg.textContent = '';
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const code = field.value.trim();
    field.value = '';
    if (!/^NS2-[A-Za-z0-9_-]{43}$/.test(code)) {
      msg.textContent = 'Only NS2 Studio codes work here. Keep Google tokens private.';
      return;
    }
    byId('enter-code').disabled = true;
    try {
      const session = await send('auth/code', { code });
      msg.textContent = '';
      render(session);
      onChange(session);
    } catch (err) {
      msg.textContent = err.message;
    } finally {
      byId('enter-code').disabled = false;
    }
  };
  byId('logout').onclick = async () => {
    try {
      await send('auth/logout', {});
      location.replace('/');
    } catch (err) {
      msg.textContent = err.message;
    }
  };
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });
}
