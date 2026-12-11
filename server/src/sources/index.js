import { MangaPillSource } from './mangapill.js';
import { MangaDexSource } from './mangadex.js';
import { AsuraScansSource } from './asurascans.js';
import { MangaHereSource } from './mangahere.js';
import { OmoiSource } from './omoi.js';
import { XComicSource } from './xcomic.js';

const sources = new Map();

function register(source) {
  sources.set(source.id, source);
}

register(new MangaPillSource());
register(new MangaDexSource());
register(new AsuraScansSource());
register(new MangaHereSource());
register(new XComicSource());

const omoi = new OmoiSource();
if (omoi.isConfigured()) {
  register(omoi);
  console.log('[omoi] Source enabled — Omoi account configured');
} else {
  console.log('[omoi] Source disabled — set OMOI_EMAIL + OMOI_PASSWORD (or OMOI_TOKEN) to enable');
}

export function getSource(id) {
  return sources.get(id);
}

export function getAllSources() {
  return Array.from(sources.values()).map(s => ({
    id: s.id,
    name: s.name,
    icon: s.icon,
    nsfw: s.nsfw || false,
  }));
}
