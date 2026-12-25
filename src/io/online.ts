// Things that need internet: weather, place search, race track outlines.
import type { LatLon, Weather } from '../core/types';
import { distM } from '../core/geo';
import { makeWeather } from '../core/weather';

async function get(url: string, init?: RequestInit, ms = 20000): Promise<any> {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { ...init, signal: c.signal });
    if (!r.ok) throw new Error(`The server answered ${r.status}`);
    return await r.json();
  } catch (e: any) {
    if (c.signal.aborted || /network|fetch/i.test(String(e?.message))) throw new Error('No internet. The board\'s Wi-Fi has none: do this before connecting, or turn on mobile data.');
    throw e;
  } finally { clearTimeout(t); }
}

export async function fetchWeather(lat: number, lon: number): Promise<Weather> {
  const j = await get(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&current=temperature_2m,relative_humidity_2m,surface_pressure`);
  const c = j?.current;
  if (![c?.temperature_2m, c?.relative_humidity_2m, c?.surface_pressure].every(Number.isFinite)) throw new Error('No weather for this place');
  return makeWeather(c.temperature_2m, c.relative_humidity_2m, c.surface_pressure, 'Open-Meteo');
}

export interface Place { name: string; detail: string; lat: number; lon: number }
/** Many tracks share a name with a village, so "raceway" is tried too, and race tracks come first. */
export async function searchPlaces(q: string): Promise<Place[]> {
  const ask = (x: string): Promise<any[]> => get(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&q=${encodeURIComponent(x)}`, { headers: { 'User-Agent': 'apex-timer/1.0' } });
  const first = await ask(q);
  let more: any[] = [];
  if (!/raceway|circuit|speedway|dragway|dragstrip/i.test(q)) {
    await new Promise((r) => setTimeout(r, 1100));               // the service allows one question a second
    try { more = await ask(q + ' raceway'); } catch {}
  }
  const rank = (p: any) => (p.type === 'raceway' || /raceway|speedway|circuit|motorsport|race ?track|drag ?(strip|way)/i.test(p.display_name) ? 0 : 2) + (['sports_centre', 'stadium', 'raceway', 'track'].includes(p.type) ? 0 : 1);
  const out: Place[] = [];
  for (const p of [...more, ...first].sort((a, b) => rank(a) - rank(b))) {
    const x = { name: p.name || String(p.display_name).split(',')[0], detail: p.display_name, lat: Number(p.lat), lon: Number(p.lon) };
    if (!out.some((o) => o.name === x.name && distM([o.lat, o.lon], [x.lat, x.lon]) < 3000)) out.push(x);     // one entry per track, not one per bend
  }
  return out.slice(0, 10);
}

/** Race track centre lines near a point, from OpenStreetMap, nearest first. */
export async function trackOutlines(lat: number, lon: number, radiusM = 4000): Promise<{ name: string; pts: LatLon[] }[]> {
  const q = `[out:json][timeout:20];way["highway"="raceway"](around:${radiusM},${lat.toFixed(5)},${lon.toFixed(5)});out geom 60;`;
  const ask = (host: string) => get(`https://${host}/api/interpreter`, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'apex-timer/1.0' } }, 25000);
  // often busy for a moment
  const again = (host: string) => async () => { await new Promise((r) => setTimeout(r, 1500)); return ask(host); };
  const j = await ask('overpass-api.de').catch(again('overpass-api.de')).catch(again('overpass.private.coffee'));
  const near = (p: LatLon[]) => Math.min(...p.map((x) => distM([lat, lon], x)));
  return ((j?.elements ?? []) as any[]).filter((e) => e.geometry?.length > 1)
    .map((e) => ({ name: String(e.tags?.name ?? ''), pts: e.geometry.map((g: any) => [g.lat, g.lon] as LatLon) }))
    .sort((a, b) => near(a.pts) - near(b.pts));
}
