import * as cheerio from 'cheerio';
import cache from '../lib/cache.js';

const BASE = 'https://xcomic.me';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchHTML(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return res.text();
}

function parseSearchCards(html) {
  const $ = cheerio.load(html);
  const manga = [];
  const seen = new Set();

  $('a[href^="/title/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const match = href.match(/^\/title\/([^/]+)/);
    if (!match) return;

    const id = match[1];
    if (seen.has(id)) return;

    const img = $(el).find('img');
    if (!img.length) return;
    seen.add(id);

    const coverSrc = img.attr('src') || '';
    const cover = coverSrc.startsWith('http') ? coverSrc : `${BASE}${coverSrc}`;

    manga.push({
      id,
      title: (img.attr('alt') || '').trim(),
      cover,
    });
  });

  return manga;
}

export class XComicSource {
  id = 'xcomic';
  name = 'xComic';
  icon = '📖';

  async search(query, page = 1) {
    const url = `${BASE}/search?word=${encodeURIComponent(query)}&page=${page}`;
    const html = await fetchHTML(url);
    const manga = parseSearchCards(html);
    return { manga, hasMore: manga.length >= 20, total: null };
  }

  async getPopular(page = 1) {
    const cacheKey = `xc:popular:${page}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const html = await fetchHTML(`${BASE}/search?word=&sort=views.d&page=${page}`);
    const result = { manga: parseSearchCards(html), hasMore: true, total: null };
    cache.set(cacheKey, result);
    return result;
  }

  async getLatest(page = 1) {
    const cacheKey = `xc:latest:${page}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const html = await fetchHTML(`${BASE}/search?word=&sort=update.d&page=${page}`);
    const result = { manga: parseSearchCards(html), hasMore: true, total: null };
    cache.set(cacheKey, result);
    return result;
  }

  async getMangaDetails(mangaId) {
    const cacheKey = `xc:manga:${mangaId}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const html = await fetchHTML(`${BASE}/title/${mangaId}`);
    const $ = cheerio.load(html);

    const coverImg = $('img[src*="/_f/"]').first();
    const coverSrc = coverImg.attr('src') || '';
    const cover = coverSrc.startsWith('http') ? coverSrc : `${BASE}${coverSrc}`;

    const authors = [];
    const authorSection = $('span:contains("Authors:")').parent();
    authorSection.find('a').each((_, el) => {
      const name = $(el).text().trim();
      if (name) authors.push(name);
    });

    const statusText = $('span:contains("Completed"), span:contains("Ongoing"), span:contains("Hiatus")')
      .first().text().trim().toLowerCase();

    const genres = [];
    $('a[href*="genres="]').each((_, el) => {
      const g = $(el).text().trim();
      if (g) genres.push(g);
    });

    const result = {
      id: mangaId,
      title: coverImg.attr('alt') || $('h3').first().text().trim() || 'Untitled',
      description: '',
      author: [...new Set(authors)].join(', '),
      status: statusText || 'unknown',
      cover,
      tags: genres,
    };

    cache.set(cacheKey, result);
    return result;
  }

  async getChapterList(mangaId) {
    const cacheKey = `xc:chapters:${mangaId}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const html = await fetchHTML(`${BASE}/title/${mangaId}`);
    const $ = cheerio.load(html);

    // Find source links — each source has chapters
    const sourceIds = [];
    $('a[href^="/source/"]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const m = href.match(/\/source\/([^/]+)/);
      if (m && !sourceIds.includes(m[1])) sourceIds.push(m[1]);
    });

    const chapters = [];
    const seen = new Set();

    for (const sourceId of sourceIds) {
      try {
        const sourceHtml = await fetchHTML(`${BASE}/source/${sourceId}`);
        const $s = cheerio.load(sourceHtml);

        $s('a[href^="/chapter/"]').each((_, el) => {
          const href = $s(el).attr('href') || '';
          const chId = href.replace('/chapter/', '');
          const text = $s(el).text().trim();

          let chNum = text.match(/Chapter\s+([\d.]+)/i)?.[1]
            || text.match(/^([\d.]+)/)?.[1] || '';
          if (chNum && /part\s*1/i.test(text)) chNum = String(parseFloat(chNum) - 0.5);

          const key = chNum || chId;
          if (seen.has(key)) return;
          seen.add(key);

          chapters.push({
            id: chId,
            chapter: chNum,
            title: text,
            volume: null,
            language: 'en',
            scanlator: $s('span:contains("Official"), span:contains("Paperdolls")').first().text().trim() || 'xComic',
            pages: null,
            publishedAt: null,
          });
        });

        if (chapters.length > 0) break;
      } catch {
        continue;
      }
    }

    chapters.sort((a, b) => {
      const na = parseFloat(a.chapter) || 0;
      const nb = parseFloat(b.chapter) || 0;
      return na - nb;
    });

    const result = { chapters, externalCount: 0, hasMore: false, total: chapters.length };
    cache.set(cacheKey, result);
    return result;
  }

  async getPageUrls(chapterId) {
    const cacheKey = `xc:pages:${chapterId}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const html = await fetchHTML(`${BASE}/chapter/${chapterId}`);
    const $ = cheerio.load(html);

    const pages = [];
    const seen = new Set();

    // Chapter images are on img00.org/img01.org/img02.org CDN
    const imgPattern = /https?:\/\/[^"' <>]+img0[0-9]\.org\/[^"' <>]+/g;
    const matches = html.match(imgPattern) || [];

    for (const url of matches) {
      if (!seen.has(url)) {
        seen.add(url);
        pages.push({
          index: pages.length,
          url,
          headers: { Referer: `${BASE}/` },
        });
      }
    }

    cache.set(cacheKey, pages);
    return pages;
  }
}
