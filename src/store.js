import axios from 'axios';
import { load } from 'cheerio';
import { validPackage, Problem } from './config.js';

const origin = 'https://play.google.com';
const country = process.env.STORE_COUNTRY || 'IN';
const cache = new Map();

export function parseInput(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1200)
    throw new Problem(400, 'Enter an app name, package ID or Google Play URL.');
  const input = value.trim();
  if (validPackage(input) && input !== 'play.google.com') return { id: input };
  if (
    /^(?:[a-z][a-z\d+.\-]*:|\/\/|play\.google\.com(?:\/|$)|www\.)/i.test(input) ||
    /[\/\\]/.test(input)
  ) {
    let url;
    try {
      url = new URL(input.startsWith('play.google.com/') ? 'https://' + input : input);
    } catch {}
    const id = url?.searchParams.get('id');
    if (
      !url ||
      url.origin !== origin ||
      url.username ||
      url.password ||
      !/^\/store\/apps\/details(?:\/[^/]*)?$/.test(url.pathname) ||
      !validPackage(id)
    ) {
      throw new Problem(400, 'Use a Google Play app details URL containing a valid id parameter.');
    }
    return { id };
  }
  if (input.length > 100) throw new Problem(400, 'Keep the app name under 101 characters.');
  return { name: input };
}

function iconUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && /(^|\.)(googleusercontent\.com|ggpht\.com)$/.test(u.hostname))
      return u.href;
  } catch {}
  return null;
}

export function readListing(html, id) {
  const $ = load(html);
  let listing;
  for (const el of $('script[type="application/ld+json"]').toArray()) {
    try {
      const data = JSON.parse($(el).text());
      const nodes = Array.isArray(data) ? data : data['@graph'] || [data];
      listing = nodes.find((n) => [n?.['@type']].flat().includes('SoftwareApplication'));
      if (listing) break;
    } catch {
      /* Some pages include unrelated or invalid structured data. */
    }
  }
  const name = listing?.name || $('h1[itemprop="name"], h1').first().text().trim();
  const canonical =
    listing?.url ||
    $('link[rel="canonical"]').attr('href') ||
    $('meta[property="og:url"]').attr('content');
  let canonicalId;
  try {
    canonicalId = new URL(canonical, origin).searchParams.get('id');
  } catch {}
  if (!name || (!listing && canonicalId !== id) || (canonicalId && canonicalId !== id)) {
    throw new Problem(502, 'Google Play did not return a readable listing for this package.');
  }
  const author = Array.isArray(listing?.author) ? listing.author[0] : listing?.author;
  const developer =
    (typeof author === 'string' ? author : author?.name) ||
    $('a[href*="/store/apps/developer"], a[href*="/store/apps/dev?"]').first().text().trim() ||
    null;
  return {
    id,
    name,
    developer,
    icon: iconUrl(
      listing?.image?.url || listing?.image || $('meta[property="og:image"]').attr('content'),
    ),
  };
}

export function readSearch(html) {
  const $ = load(html);
  const found = new Map();
  $('a[href*="/store/apps/details"]').each((_, el) => {
    const link = $(el);
    let id;
    try {
      const u = new URL(link.attr('href'), origin);
      if (u.origin === origin) id = u.searchParams.get('id');
    } catch {}
    if (!validPackage(id) || found.has(id) || found.size >= 8) return;
    const label =
      link.attr('aria-label') ||
      link
        .find('span')
        .toArray()
        .map((x) => $(x).text().trim())
        .find(Boolean);
    const img = link.find('img').first();
    const icon = iconUrl(img.attr('src') || img.attr('data-src'));
    found.set(id, { id, name: label || id, ...(icon && { icon }) });
  });
  return [...found.values()];
}

async function cached(key, loadValue) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await loadValue();
  if (cache.size >= 250) cache.delete(cache.keys().next().value);
  cache.set(key, { until: Date.now() + 300_000, value });
  return value;
}

async function page(path, params) {
  // The origin and path are constant; user input is only a query parameter.
  try {
    const response = await axios.get(origin + path, {
      params: { ...params, hl: 'en', gl: country },
      adapter: 'fetch',
      fetchOptions: { redirect: 'error' },
      timeout: 18_000,
      maxContentLength: 8_000_000,
      responseType: 'text',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NationStudio/1.4)', 'Accept-Language': 'en' },
    });
    return response.data;
  } catch (err) {
    if (err.response?.status === 404)
      throw new Problem(404, 'App unavailable in this Play storefront. Check the package ID.');
    throw new Problem(502, 'Google Play could not supply the listing. Try again shortly.');
  }
}
export async function getApp(id) {
  if (!validPackage(id)) throw new Problem(400, 'Invalid Android package ID.');
  return cached('id:' + id, async () => readListing(await page('/store/apps/details', { id }), id));
}
export async function lookup(input) {
  const { id, name } = parseInput(input);
  if (id) return { app: await getApp(id) };
  const choices = await cached('name:' + name, async () =>
    readSearch(await page('/store/search', { q: name, c: 'apps' })),
  );
  return { choices };
}
