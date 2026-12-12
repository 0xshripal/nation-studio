import { matchingBuilds, safeApk, asPlan } from './published.js';
const el = (id) => document.getElementById(id);
const hidden = (id, flag = true) => {
  el(id).hidden = flag;
};
const write = (id, text = '') => {
  el(id).textContent = text;
};
function message(id, text = '', error = false) {
  write(id, text);
  el(id).classList.toggle('error', error);
}
const element = (tag, text) => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
const hosted = document.documentElement.hasAttribute('data-pages');
const loopback = 'http://127.0.0.1:3000';
const output = el('output-format');
const query = el('query');
const controls = ['device', 'arch', 'sdk', 'dpi'].map(el);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let options,
  server = '',
  session = '',
  connected = !hosted,
  locked = false,
  connecting = false;
let revision = 0,
  lookupTimer,
  controller,
  expiry,
  chosen,
  review,
  confirmation,
  variantSeq = 0,
  customSeq = 0;
const index = new Map();
const size = (bytes) => {
  const power = bytes >= 1024 ** 3 ? 3 : bytes >= 1024 ** 2 ? 2 : bytes >= 1024 ? 1 : 0;
  return (
    (bytes / 1024 ** power).toLocaleString(undefined, { maximumFractionDigits: 2 }) +
    ' ' +
    ['B', 'KiB', 'MiB', 'GiB'][power]
  );
};
const validPackage = (value) => /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(value);

async function request(base, path, body, { signal, token = '', timeout = 24000 } = {}) {
  const deadline = AbortSignal.timeout(timeout);
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    redirect: 'error',
    credentials: hosted ? 'omit' : 'same-origin',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    ...(body && { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const err = new Error(data?.error || 'Update the server to Nation Studio 1.4 and try again.');
    if (response.status === 401 && options?.cloud?.role) {
      write('cloud-error', 'Session ended. Refresh to sign in again.');
    }
    err.status = response.status;
    throw err;
  }
  return data;
}
const api = (path, body, opts) => request(server, path, body, { ...opts, token: session });
function problem(err) {
  if (err.name === 'TimeoutError') return 'The request timed out. Please retry.';
  if (err instanceof TypeError)
    return 'Could not reach Nation Studio. Check the server and your connection.';
  return err.message;
}
function noteConnection(label) {
  write('connection-state', label);
  el('connection').classList.toggle('connected', connected);
  hidden('disconnect', !connected);
  hidden('connect', connected);
  hidden('remote', connected);
}
async function connect(remote) {
  if (connecting || connected || locked) return;
  const input = el('code').value.trim();
  const match = /^NS1-([a-zA-Z0-9_-]{32})@([a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net)$/.exec(input);
  el('code').value = '';
  if (remote && !match) {
    message(
      'pair-state',
      'Use the Studio code printed by the host PC. Google credentials are not accepted.',
      true,
    );
    return;
  }
  connecting = true;
  for (const id of ['pair', 'remote', 'connect']) el(id).disabled = true;
  message('pair-state', 'Connecting…');
  try {
    const base = remote ? 'https://' + match[2] + ':8443' : loopback;
    const reply = remote
      ? await request(base, '/api/pair', { code: match[1] })
      : await request(base, '/api/companion');
    if (
      reply.service !== 'nation' ||
      reply.protocol !== 2 ||
      (remote && !/^[a-zA-Z0-9_-]{32}$/.test(reply.session))
    )
      throw new Error('Install Nation Studio 1.4 on the server PC first.');
    server = base;
    session = remote ? reply.session : '';
    connected = true;
    noteConnection(remote ? 'Other PC connected' : 'This PC connected');
    hidden('pair-box');
    el('setup').open = false;
    message('pair-state');
    if (query.value.trim()) search(true);
    else query.focus();
  } catch (err) {
    message('pair-state', problem(err), true);
    el('setup').open = true;
  } finally {
    connecting = false;
    for (const id of ['pair', 'remote', 'connect']) el(id).disabled = false;
  }
}
el('connect').onclick = () => connect(false);
el('remote').onclick = () => {
  const open = el('pair-box').hidden;
  hidden('pair-box', !open);
  el('remote').setAttribute('aria-expanded', String(open));
  if (open) el('code').focus();
};
el('pair').onclick = () => connect(true);
el('code').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    connect(true);
  }
};
el('disconnect').onclick = () => {
  if (locked) return;
  if (session) api('/api/disconnect', {}).catch(() => {});
  connected = false;
  server = '';
  session = '';
  index.clear();
  query.value = '';
  noteConnection('Choose a server');
  el('remote').setAttribute('aria-expanded', 'false');
  search();
};

// Keep search, preview, confirmation and file transfer separate. A search never
// submits a form. Revision numbers prevent slow replies from replacing a new choice.
function unconfirm() {
  confirmation = null;
  clearTimeout(expiry);
  for (const id of ['final', 'ready', 'transfer']) hidden(id);
  el('download').removeAttribute('href');
  hidden('public-download');
  el('public-download').removeAttribute('href');
  hidden('confirm', false);
  write('status');
}
function clearReview() {
  review = null;
  customSeq++;
  unconfirm();
  hidden('review');
  write('variant-status');
  for (const b of el('variants').children) b.setAttribute('aria-pressed', 'false');
  el('recheck').disabled = false;
}
function resetSelection() {
  revision++;
  variantSeq++;
  clearTimeout(lookupTimer);
  controller?.abort();
  chosen = null;
  publicRelease = null;
  clearReview();
  hidden('selection');
  hidden('matches');
  hidden('filters');
  el('matches').replaceChildren();
  el('variants').replaceChildren();
  write('search-status');
}
function storeLink(value) {
  let id = value;
  if (/^(https:\/\/)?play\.google\.com\//i.test(value)) {
    try {
      id =
        new URL(value.startsWith('https://') ? value : 'https://' + value).searchParams.get('id') || '';
    } catch {
      id = '';
    }
  }
  hidden('store-link', !value);
  el('store-link').href = validPackage(id)
    ? 'https://play.google.com/store/apps/details?id=' + encodeURIComponent(id)
    : 'https://play.google.com/store/search?c=apps&q=' + encodeURIComponent(value);
}
function suggest(items) {
  const box = el('matches');
  box.replaceChildren();
  for (const app of items.slice(0, 8)) {
    if (!validPackage(app.id)) continue;
    const li = element('li', ''),
      b = element('button', ''),
      label = element('span', '');
    b.type = 'button';
    if (app.icon) {
      const img = new Image(38, 38);
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onerror = () => img.remove();
      img.src = app.icon;
      b.append(img);
    }
    label.append(element('b', app.name), element('small', app.id));
    b.append(label);
    b.onclick = () => selectApp(app);
    li.append(b);
    box.append(li);
  }
  hidden('matches', !box.childElementCount);
}
function search(immediate = false) {
  if (locked || !options) return;
  resetSelection();
  const input = query.value.trim();
  storeLink(input);
  if (input.length < 2) {
    if (input) write('search-status', 'Type one more character to search.');
    return;
  }
  if (!connected) {
    message('search-status', 'Choose This PC or Other PC to get live suggestions.');
    return;
  }
  const rev = revision;
  const matches = [...index.values()].filter((a) =>
    (a.name + ' ' + a.id).toLowerCase().includes(input.toLowerCase()),
  );
  suggest(matches);
  message('search-status', 'Searching Google Play…');
  lookupTimer = setTimeout(
    async () => {
      const current = new AbortController();
      controller = current;
      try {
        const data = await api('/api/lookup', { query: input }, { signal: current.signal });
        if (rev !== revision) return;
        const rows = data.app ? [data.app] : data.choices || [];
        for (const item of rows) {
          if (index.size >= 120) index.delete(index.keys().next().value);
          index.set(item.id, item);
        }
        suggest(rows);
        message(
          'search-status',
          rows.length
            ? 'Select an app to check its variants.'
            : 'No matching apps. Try a package ID or Play Store link.',
        );
      } catch (err) {
        if (rev === revision) message('search-status', problem(err), true);
      }
    },
    immediate ? 0 : 240,
  );
}
query.addEventListener('input', (e) => {
  if (!e.isComposing) search();
});
query.addEventListener('compositionend', () => search());
query.onkeydown = (e) => {
  if (e.isComposing || locked) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    if (!chosen && el('matches').hidden) search(true);
    else if (!chosen) el('matches').querySelector('button')?.focus();
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    el('matches').querySelector('button')?.focus();
  }
  if (e.key === 'Escape') {
    resetSelection();
    query.value = '';
    storeLink('');
  }
};
el('matches').onkeydown = (e) => {
  const li = e.target.closest('li');
  if (!li) return;
  if (['ArrowDown', 'ArrowUp', 'Escape'].includes(e.key)) {
    e.preventDefault();
    if (e.key === 'ArrowDown') li.nextElementSibling?.firstElementChild.focus();
    else if (e.key === 'ArrowUp' && li.previousElementSibling)
      li.previousElementSibling.firstElementChild.focus();
    else query.focus();
  }
};
el('example').onclick = () => {
  query.value = el('example').textContent;
  query.focus();
  search(true);
};
el('change').onclick = () => {
  resetSelection();
  query.focus();
  query.select();
  search(true);
};

function identity(app) {
  write('result-title', app.name);
  write('developer', app.developer || '');
  write('result-id', app.id);
  const icon = el('icon'),
    fallback = document.querySelector('.app-fallback');
  icon.hidden = true;
  fallback.hidden = false;
  icon.onload = () => {
    icon.hidden = false;
    fallback.hidden = true;
  };
  icon.onerror = () => {
    icon.hidden = true;
    fallback.hidden = false;
  };
  if (app.icon) icon.src = app.icon;
  else icon.removeAttribute('src');
}
function selectApp(app) {
  if (locked || !connected) return;
  resetSelection();
  chosen = app;
  query.value = app.name;
  storeLink(app.id);
  identity(app);
  hidden('selection', false);
  const rev = revision;
  if (!app.developer)
    api('/api/lookup', { query: app.id })
      .then((data) => {
        if (revision === rev && data.app?.id === app.id) {
          chosen = data.app;
          identity(chosen);
        }
      })
      .catch(() => {});
  offerVariants();
}
let publicRelease = null;
const releasePicker = el('public-version');
const fileSize = (file) => file.sizeLabel || size(file.size);
function setSource(title, note, href, label) {
  hidden('release-source', false);
  write('source-name', title);
  write('cloud-gate', note);
  const a = el('source-page');
  a.hidden = !href;
  a.removeAttribute('href');
  if (href) {
    a.href = href;
    a.textContent = label;
  }
}

// Resolve public sources per app. A profile is a filter, not a separate APK.
async function offerVariants(refresh = false) {
  if (!chosen || locked) return;
  const id = chosen.id,
    seq = ++variantSeq;
  publicRelease = null;
  clearReview();
  el('variants').replaceChildren();
  hidden('filters');
  hidden('release-row');
  hidden('release-source');
  hidden('variant-choice', false);
  hidden('custom', false);
  hidden('recheck', false);
  el('refresh').disabled = true;
  el('custom').disabled = true;
  write('variant-help', 'Checking available releases…');
  if (options.cloud) {
    let data;
    try {
      data = await api('/api/releases', { id, refresh });
    } catch (err) {
      data = { builds: [], unavailable: true };
    }
    if (seq !== variantSeq || chosen?.id !== id) return;
    if (!data.play) {
      const builds = (data.builds || []).filter((b) => safeApk(b, id));
      publicRelease = { ...data, builds };
      el('refresh').disabled = false;
      hidden('custom');
      hidden('recheck');
      hidden('filters', false);
      setControls(preset(options.profiles[0]));
      if (!builds.length) {
        const message = data.changed
          ? 'Garena has replaced this release. Check the current APK on the publisher’s page.'
          : data.unavailable
            ? 'The release source could not be reached. Refresh to retry or open Google Play.'
            : 'No standalone APK was found for this package. Google Play checks availability for your registered device.';
        setSource(
          data.changed ? 'New publisher release' : 'Google Play listing',
          message,
          data.source === 'Garena' ? data.page : el('store-link').href,
          data.source === 'Garena' ? 'Visit Garena ↗' : 'Open Google Play ↗',
        );
        write('variant-help', 'Device settings are available. No matching APK has been verified.');
      } else {
        const garena = data.source === 'Garena';
        const text = garena
          ? 'One APK includes both ARM versions and supports all screen densities. Garena may require an Indian connection.'
          : 'These are F-Droid builds. Signing keys can differ from Google Play. The version list follows the selected CPU and Android release.';
        setSource(
          data.source + ' · Standalone APK',
          text + (data.snapshot ? ' Last checked ' + data.snapshot + '.' : ''),
          data.page,
          'Source ↗',
        );
        write(
          'variant-help',
          'Select a profile or change the settings below. Only compatible APKs are listed.',
        );
      }
      publicSettings();
      return;
    }
    setSource('Google Play · Studio provider', 'Select a device to review its release.');
  }
  write('variant-help', 'The latest release offered for each profile. Select one to review it.');
  el('custom').disabled = false;
  await compare(refresh);
}
function publicSettings(keepVersion = false) {
  clearReview();
  const v = current();
  const { builds, source } = publicRelease;
  const matches = matchingBuilds(builds, v, options.systems);
  const buttons = el('variants');
  buttons.replaceChildren();
  if (builds.length)
    for (const p of options.profiles) {
      const b = element('button', '');
      b.type = 'button';
      b.className = 'variant';
      const presetBuilds = matchingBuilds(builds, preset(p), options.systems);
      const data = presetBuilds[0];
      b.setAttribute(
        'aria-pressed',
        String(v.device === p.id && v.arch === p.arch && v.sdk === p.sdk && v.dpi === 'auto'),
      );
      const top = element('span', '');
      top.className = 'variant-head';
      const stat = element('span', data ? data.version + ' · ' + fileSize(data) : 'No matching APK');
      stat.className = 'stat';
      top.append(element('b', p.name), stat);
      b.append(top, element('small', details(preset(p))));
      b.disabled = !data;
      if (data)
        b.onclick = () => {
          setControls(preset(p));
          publicSettings();
        };
      buttons.append(b);
    }
  write(
    'density-note',
    builds.length
      ? 'DPI does not change these standalone files.'
      : 'Changing settings does not add an unpublished build.',
  );
  hidden('release-row', !matches.length);
  const prev = releasePicker.value;
  releasePicker.replaceChildren(
    ...matches.map(
      (build) =>
        new Option(
          build.version +
            ' · ' +
            (build.abis.join(' / ') || 'CPU unspecified') +
            ' · ' +
            fileSize(build),
          build.versionCode,
        ),
    ),
  );
  if (keepVersion && matches.some((b) => String(b.versionCode) === prev)) releasePicker.value = prev;
  const match = matches.find((b) => String(b.versionCode) === releasePicker.value);
  if (!match) {
    if (builds.length)
      message(
        'variant-status',
        'No APK matches this architecture and Android version. Choose a listed profile.',
        true,
      );
    return;
  }
  showPlan(v, asPlan(match, source), buttons.querySelector('[aria-pressed=true]'));
}
releasePicker.onchange = () => {
  if (publicRelease) publicSettings(true);
};

const preset = (p) => ({ device: p.id, arch: p.arch, sdk: p.sdk, dpi: 'auto' });
const deviceName = (v) => options.profiles.find((p) => p.id === v.device).name;
const details = (v) =>
  v.arch +
  ' · Android ' +
  options.systems[v.sdk] +
  ' · ' +
  (v.dpi === 'auto'
    ? options.profiles.find((p) => p.id === v.device).dpi + ' dpi'
    : v.dpi === 'nodpi'
      ? 'nodpi'
      : v.dpi + ' dpi');
function setControls(v) {
  el('device').value = v.device;
  el('arch').value = v.arch;
  el('sdk').value = String(v.sdk);
  el('dpi').value = v.dpi;
  write('density-note', 'Auto uses the profile density. A custom check only looks up the release.');
}
function current() {
  return {
    device: el('device').value,
    arch: el('arch').value,
    sdk: Number(el('sdk').value),
    dpi: el('dpi').value,
  };
}
async function preview(v, refresh) {
  return api('/api/preview', { id: chosen.id, ...v, refresh }, { timeout: 65000 });
}
function changed(id, v, versionCode) {
  const key = 'studio.last.' + id + '.' + [v.device, v.arch, v.sdk, v.dpi].join('.');
  try {
    const prior = Number(sessionStorage.getItem(key));
    sessionStorage.setItem(key, String(versionCode));
    return prior > 0 && versionCode > prior;
  } catch {
    return false;
  }
}
async function compare(refresh = false) {
  if (!chosen || locked) return;
  clearReview();
  hidden('filters');
  el('variants').replaceChildren();
  const seq = ++variantSeq;
  el('refresh').disabled = true;
  await Promise.all(
    options.profiles.map(async (p) => {
      const v = preset(p);
      const b = element('button', '');
      b.className = 'variant';
      b.type = 'button';
      b.disabled = true;
      b.setAttribute('aria-pressed', 'false');
      const head = element('span', '');
      head.className = 'variant-head';
      const stat = element('span', 'Checking…');
      stat.className = 'stat';
      head.append(element('b', p.name), stat);
      b.append(head, element('small', details(v)));
      el('variants').append(b);
      try {
        const plan = await preview(v, refresh);
        if (seq !== variantSeq) return;
        const isNew = changed(chosen.id, v, plan.versionCode);
        stat.textContent = (isNew ? 'New · ' : '') + plan.version + ' · ' + size(plan.size);
        b.append(
          element(
            'small',
            'Build ' + plan.versionCode + ' · ' + plan.formats.map((x) => x.toUpperCase()).join(' / '),
          ),
        );
        b.disabled = locked;
        b.dataset.available = 'yes';
        b.onclick = () => {
          if (locked) return;
          setControls(v);
          hidden('filters', false);
          showPlan(v, plan, b);
        };
      } catch (err) {
        if (seq !== variantSeq) return;
        b.classList.add('failed');
        stat.textContent = problem(err);
      }
    }),
  );
  if (seq === variantSeq) el('refresh').disabled = locked;
}
el('refresh').onclick = () => offerVariants(true);
el('custom').onclick = () => {
  if (locked) return;
  hidden('filters', false);
  if (!review) setControls(preset(options.profiles[0]));
  el('device').focus();
};
for (const select of controls)
  select.onchange = () => {
    if (select.id === 'device') setControls(preset(options.profiles.find((p) => p.id === select.value)));
    if (publicRelease) {
      publicSettings();
      return;
    }
    clearReview();
    message('variant-status', 'Settings changed. Check this variant to see the updated files.');
  };
el('recheck').onclick = async () => {
  if (locked || !chosen) return;
  clearReview();
  const seq = customSeq,
    v = current();
  el('recheck').disabled = true;
  message('variant-status', 'Checking this configuration…');
  try {
    const plan = await preview(v, true);
    if (seq === customSeq) showPlan(v, plan);
  } catch (err) {
    if (seq === customSeq) message('variant-status', problem(err), true);
  } finally {
    if (seq === customSeq) el('recheck').disabled = false;
  }
};
function showPlan(v, plan, button) {
  clearReview();
  if (plan.expires <= Date.now()) {
    message('variant-status', 'Preview expired. Check this variant again.', true);
    return;
  }
  button?.setAttribute('aria-pressed', 'true');
  review = { v, plan };
  hidden('review', false);
  write('version', plan.version + ' (' + plan.versionCode + ')');
  write('size', fileSize(plan));
  write(
    'summary-model',
    plan.direct
      ? plan.source +
          ' · ' +
          (plan.abis.join(' / ') || 'CPU unspecified') +
          ' · Android ' +
          plan.minAndroid +
          '+'
      : deviceName(v) + ' · ' + details(v),
  );
  write('file-count', plan.parts + (plan.parts === 1 ? ' file' : ' files') + ' in this release');
  el('files').replaceChildren(
    ...plan.files.map((f) => {
      const li = element('li', '');
      li.append(element('span', f.name), element('span', fileSize(f)));
      return li;
    }),
  );
  output.replaceChildren(
    ...options.formats.map((item) => {
      const allowed = item.id === 'auto' || plan.formats.includes(item.id);
      const label =
        item.id === 'auto'
          ? 'Auto (.' + plan.auto + ')'
          : item.label + (allowed ? '' : ' · unavailable');
      return new Option(label, item.id);
    }),
  );
  for (const o of output.options) o.disabled = o.value !== 'auto' && !plan.formats.includes(o.value);
  try {
    const saved = localStorage.getItem('nation.output-format');
    if (plan.formats.includes(saved)) output.value = saved;
  } catch {}
  updateFormat();
  if (!plan.direct) el('review').scrollIntoView({ block: 'nearest' });
}
const selectedExt = () => (output.value === 'auto' ? review.plan.auto : output.value);
function updateFormat() {
  unconfirm();
  write('format', selectedExt().toUpperCase());
  write(
    'format-hint',
    review.plan.direct
      ? 'Original APK from ' + review.plan.source + '. Other formats are unavailable for this release.'
      : options.formats.find((f) => f.id === selectedExt()).hint,
  );
}
output.onchange = () => {
  try {
    localStorage.setItem('nation.output-format', output.value);
  } catch {}
  updateFormat();
};
el('confirm').onclick = () => {
  if (locked || !review || !chosen) return;
  if (review.plan.expires <= Date.now()) {
    clearReview();
    message('variant-status', 'Preview expired. Check this variant again.', true);
    return;
  }
  const ext = selectedExt();
  confirmation = {
    id: chosen.id,
    ...review.v,
    format: ext,
    ticket: review.plan.ticket,
    confirmed: true,
  };
  hidden('confirm');
  hidden('final', false);
  hidden('generate', review.plan.direct === true);
  write(
    'confirmed',
    chosen.name + ' · ' + review.plan.version + ' · ' + review.v.arch + ' · ' + fileSize(review.plan),
  );
  if (review.plan.direct) {
    if (!safeApk(review.plan, chosen.id)) return clearReview();
    const button = el('public-download');
    button.href = review.plan.url;
    button.hidden = false;
    button.textContent = 'Download APK from ' + review.plan.source + ' ↓';
    expiry = setTimeout(
      () => {
        clearReview();
        message('variant-status', 'Confirmation expired. Refresh to check the release again.');
      },
      Math.max(0, review.plan.expires - Date.now()),
    );
  } else write('generate', 'Download ' + ext.toUpperCase() + ' ↓');
  el('final').scrollIntoView({ block: 'nearest' });
};
function busy(flag) {
  locked = flag;
  query.readOnly = flag;
  output.disabled = flag;
  el('filters').disabled = flag;
  for (const id of ['example', 'refresh', 'custom', 'change', 'confirm', 'generate', 'disconnect'])
    el(id).disabled = flag;
  for (const btn of document.querySelectorAll('.variant[data-available]')) btn.disabled = flag;
  if (!flag) hidden('transfer');
}
async function waitForFile(job) {
  const until = Date.now() + job.jobTimeoutMs + 60000;
  let failures = 0;
  while (Date.now() < until) {
    await delay(1600);
    let d;
    try {
      d = await api('/api/jobs/' + job.token);
      failures = 0;
    } catch (err) {
      if (err.status || ++failures > 3) throw err;
      message('status', 'Reconnecting…');
      continue;
    }
    if (d.state === 'ready') return d;
    message('status', d.message);
    hidden('transfer', !d.progress);
    if (d.progress) {
      const { received, total } = d.progress;
      el('progress').max = total;
      el('progress').value = received;
      write(
        'amount',
        size(received) + ' / ' + size(total) + ' · ' + Math.floor((received * 100) / total) + '%',
      );
    }
  }
  throw new Error('Preparation timed out. Check the release again.');
}
// Only this explicitly clicked button can start a transfer. No search or
// selection handler submits a job, even when the user presses Enter.
el('generate').onclick = async () => {
  if (!confirmation || locked || review?.plan.direct) return;
  if (review.plan.expires <= Date.now()) {
    clearReview();
    message('variant-status', 'Preview expired. Check this variant again.', true);
    return;
  }
  busy(true);
  message('status', 'Preparing your selected files…');
  try {
    const job = await api('/api/jobs', confirmation);
    const data = await waitForFile(job);
    if (
      data.download !== '/files/' + job.token ||
      !/^[a-f0-9]{48}$/.test(job.token) ||
      data.ext !== confirmation.format ||
      data.versionCode !== review.plan.versionCode
    )
      throw new Error('File details have changed. Please check the release again.');
    hidden('generate');
    hidden('ready', false);
    const link = el('download');
    link.href = server + data.download;
    link.download = data.filename;
    link.textContent = 'Save .' + data.ext + ' again · ' + size(data.size);
    write('expires', 'Link expires at ' + new Date(data.expires).toLocaleTimeString() + '.');
    message('status', 'File ready. If your browser asks, allow this download or use the save link.');
    link.click();
    expiry = setTimeout(
      () => {
        clearReview();
        message('variant-status', 'This link expired. Check the release again.');
      },
      Math.max(0, data.expires - Date.now()),
    );
  } catch (err) {
    if ([409, 410, 422].includes(err.status)) {
      clearReview();
      message('variant-status', problem(err), true);
    } else message('status', problem(err), true);
  } finally {
    busy(false);
  }
};
try {
  hidden('connection', !hosted);
  if (hosted) noteConnection('Choose a server');
  options = hosted ? await (await fetch('./options.json?v=1.4')).json() : await api('/api/options');
  if (options.cloud) {
    hidden('admin-link', false);
    const { cloudBar } = await import('./cloud-ui.js?v=1.6');
    cloudBar(
      options.cloud,
      (session) => {
        options.cloud = session;
        if (chosen) offerVariants();
      },
      () => chosen?.id,
    );
    try {
      const id = sessionStorage.getItem('studio-return-app');
      sessionStorage.removeItem('studio-return-app');
      if (options.cloud.role && id && validPackage(id)) query.value = id;
    } catch {}
  }
  el('device').replaceChildren(...options.profiles.map((p) => new Option(p.name, p.id)));
  el('arch').replaceChildren(...options.architectures.map((a) => new Option(a, a)));
  el('sdk').replaceChildren(
    ...Object.entries(options.systems)
      .reverse()
      .map(([id, name]) => new Option('Android ' + name, id)),
  );
  el('dpi').replaceChildren(
    ...options.densities.map(
      (d) => new Option(d === 'auto' ? 'Auto' : d === 'nodpi' ? 'nodpi' : d + ' dpi', d),
    ),
  );
  setControls(preset(options.profiles[0]));
  const directId = new URLSearchParams(location.search).get('id');
  if (options.cloud && directId && validPackage(directId) && directId.length <= 200) {
    query.value = directId;
    const seq = revision;
    try {
      const result = await api('/api/lookup', { query: directId });
      if (seq === revision && result.app?.id === directId) selectApp(result.app);
    } catch {
      if (seq === revision && directId === 'com.garena.game.ffi')
        selectApp({ name: 'Free Fire India', id: directId, developer: 'Garena International III' });
      else if (seq === revision) search(true);
    }
  } else if (query.value.trim()) search(true);
} catch {
  message('status', 'Could not load device settings. Refresh the page.', true);
}
