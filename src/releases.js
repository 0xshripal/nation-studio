import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import axios from 'axios';
import { load } from 'cheerio';
import { Problem, validPackage } from './config.js';

// Published APKs are independent of the private Play provider. Only these fixed
// HTTPS hosts are used, and the browser downloads the original file directly.
const india = 'com.garena.game.ffi';
const garenaPage = 'https://ffdownload.freefireindiamobile.com/?lang=en';
const garenaFile = 'https://dl-tata.freefireind.in/live/package/FreeFireIndia.apk';
const fdroid = 'https://f-droid.org';
const options = {
  timeout: 6800,
  maxRedirects: 0,
  maxContentLength: 2 * 1024 * 1024,
  headers: { 'User-Agent': 'NationStudio/1.6 (Android release metadata)' },
};

// The package, SDK, anyDensity flag and build numbers come from the official
// APK manifest. The APK directory contains native libraries for both ARM ABIs.
// Use this snapshot only for this object, never for a replacement at the same URL.
const indiaBuild = {
  version: '1.134.1',
  versionCode: 2019121268,
  size: 567145201,
  minAndroid: 5,
  abis: ['arm64-v8a', 'armeabi-v7a'],
  url: garenaFile,
};
const indiaTag = '10c2b7cabdca972718b751910e58d875';
export function garenaRelease(head) {
  const base = { source: 'Garena', page: garenaPage, builds: [] };
  if (!head) return { ...base, builds: [indiaBuild], snapshot: '12 Dec 2026' };
  if (head.status !== 200) return { ...base, unavailable: true };
  const size = Number(head.headers['content-length']);
  const etag = String(head.headers.etag || '')
    .replace(/^W\//, '')
    .replaceAll('"', '')
    .toLowerCase();
  if (size !== indiaBuild.size || (etag && etag !== indiaTag)) return { ...base, changed: true };
  return { ...base, builds: [indiaBuild] };
}

export function fdroidReleases(id, html) {
  if (!validPackage(id)) throw new Problem(400, 'Invalid package ID.');
  const $ = load(html);
  const builds = [];
  $('li.package-version').each((_, node) => {
    const row = $(node);
    const title = row.find('.package-version-header').text().replace(/\s+/g, ' ').trim();
    const match = /^Version (.{1,64}?) \((\d{1,10})\)/.exec(title);
    if (!match || /\bbeta\b/i.test(title)) return;
    const versionCode = Number(match[2]);
    const file = row.find('.package-version-download a').first().attr('href');
    // Rebuild the entire URL from the exact requested package and version.
    const url = fdroid + '/repo/' + id + '_' + versionCode + '.apk';
    if (file !== url || !versionCode || builds.some((b) => b.versionCode === versionCode)) return;
    const req = row.find('.package-version-requirement').text();
    const min = /requires Android (\d{1,2}(?:\.\d{1,2})?)/i.exec(req);
    if (!min) return;
    const abis = row
      .find('.package-nativecode')
      .toArray()
      .map((n) => $(n).text().trim());
    const label = row
      .find('.package-version-download')
      .text()
      .match(/[\d,.]+\s*[KMG]i?B/i)?.[0];
    builds.push({
      version: match[1],
      versionCode,
      minAndroid: Number(min[1]),
      abis,
      url,
      sizeLabel: label || 'See F-Droid',
    });
  });
  return { source: 'F-Droid', page: fdroid + '/en/packages/' + id + '/', builds: builds.slice(0, 24) };
}

// The compact catalog keeps public previews fast on a sleeping free service.
// Loaded lazily. A manual refresh can still query the current package page.
let catalog;
export function indexedRelease(id) {
  if (!validPackage(id)) throw new Problem(400, 'Invalid package ID.');
  if (!catalog) {
    const gz = readFileSync(new URL('../data/fdroid.json.gz', import.meta.url));
    catalog = JSON.parse(gunzipSync(gz, { maxOutputLength: 8 * 1024 * 1024 }));
  }
  const rows = catalog.packages[id];
  if (!rows?.length) return { builds: [] };
  const versions = [
    null,
    1,
    1.1,
    1.5,
    1.6,
    2,
    2,
    2.1,
    2.2,
    2.3,
    2.3,
    3,
    3.1,
    3.2,
    4,
    4,
    4.1,
    4.2,
    4.3,
    4.4,
    4.4,
    5,
    5.1,
    6,
    7,
    7.1,
    8,
    8.1,
    9,
    10,
    11,
    12,
    '12L',
    13,
    14,
    15,
  ];
  return {
    source: 'F-Droid',
    page: fdroid + '/en/packages/' + id + '/',
    snapshot: new Date(catalog.timestamp).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }),
    builds: rows.map(([versionCode, version, size, minSdk, abis]) => ({
      version,
      versionCode,
      size,
      minSdk,
      minAndroid: versions[minSdk],
      abis,
      url: fdroid + '/repo/' + id + '_' + versionCode + '.apk',
    })),
  };
}
async function discover(id, refresh) {
  if (id === india) {
    try {
      const head = await axios.head(garenaFile, {
        ...options,
        timeout: 3500,
        validateStatus: () => true,
      });
      // Garena may serve the download only to Indian networks. Do not proxy it.
      if ([403, 451].includes(head.status) || head.status >= 500) return garenaRelease(null);
      return garenaRelease(head);
    } catch {
      return garenaRelease(null);
    }
  }
  const saved = indexedRelease(id);
  if (!refresh) return saved;
  try {
    const page = await axios.get(fdroid + '/en/packages/' + id + '/', {
      ...options,
      responseType: 'text',
    });
    const found = fdroidReleases(id, page.data);
    return found.builds.length ? found : saved;
  } catch (e) {
    if (e.response?.status === 404) return { builds: [] };
    return saved.builds.length ? saved : { builds: [], unavailable: true };
  }
}

export function makeReleaseLookup(fetchRelease = discover) {
  const cache = new Map(),
    active = new Map();
  return async (id, refresh = false) => {
    if (!validPackage(id)) throw new Problem(400, 'Invalid package ID.');
    const cached = cache.get(id);
    if (cached && cached.until > Date.now() && !refresh) return cached.data;
    if (active.has(id)) return active.get(id);
    if (active.size >= 8) throw new Problem(503, 'Release checks are busy. Retry in a moment.');
    const pending = Promise.resolve()
      .then(() => fetchRelease(id, refresh))
      .then((data) => {
        if (cache.size >= 180) cache.delete(cache.keys().next().value);
        cache.set(id, {
          data,
          until: Date.now() + (data.unavailable || data.snapshot ? 60_000 : 600_000),
        });
        return data;
      })
      .finally(() => active.delete(id));
    active.set(id, pending);
    return pending;
  };
}
