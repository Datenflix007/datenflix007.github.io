// Builds assets/data/knowledge-graph.json for the knowledge map on the start page.
//
// Sources: public repositories with GitHub Pages, the pages inside the collection
// repositories (tools, guides, digital-worksheets), src/Referenzen.html and the
// hand-written entries in assets/data/knowledge-curated.json.
//
// Run locally with: node scripts/build-knowledge-graph.mjs
import { readFile, writeFile } from 'node:fs/promises';

const OWNER = 'datenflix007';
const SITE = `https://${OWNER}.github.io/`;
const OUTPUT = new URL('../assets/data/knowledge-graph.json', import.meta.url);
const CURATED = new URL('../assets/data/knowledge-curated.json', import.meta.url);
const REFERENCES = new URL('../src/Referenzen.html', import.meta.url);
const COLLECTIONS = { tools: 'tools', guides: 'guides', 'digital-worksheets': 'worksheets' };
const CATEGORIES = ['tools', 'projects', 'guides', 'worksheets', 'references', 'automata', 'algodat'];
const TOPIC_PREFIX = 'karte-';

async function request(url, { api = false, optional = false } = {}) {
    const headers = { 'User-Agent': 'knowledge-graph-builder' };
    if (api && process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    for (let attempt = 1; ; attempt += 1) {
        const response = await fetch(url, { headers, signal: AbortSignal.timeout(30000) }).catch((error) => error);
        if (response.ok) return response;
        if (optional && response.status === 404) return null;
        // Connection problems and server errors are often gone a moment later.
        const temporary = response instanceof Error || response.status >= 500;
        if (!temporary || attempt === 3) throw new Error(`${response.status || response.cause?.code || response.message} for ${url}`);
        await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
}

const api = async (path) => (await request(`https://api.github.com/${path}`, { api: true })).json();
const rawUrl = (repo, branch, path) => `https://raw.githubusercontent.com/${OWNER}/${repo}/${branch}/${path.split('/').map(encodeURIComponent).join('/')}`;

async function mapLimit(items, limit, work) {
    const results = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const index = next;
            next += 1;
            results[index] = await work(items[index]);
        }
    }));
    return results;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß' };
const decode = (value) => value
    .replace(/&#(x?)([0-9a-f]+);/gi, (_, hex, code) => String.fromCodePoint(parseInt(code, hex ? 16 : 10)))
    .replace(/&(\w+);/g, (match, name) => ENTITIES[name] ?? match);
const plain = (html) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function shorten(text, limit = 220) {
    if (text.length <= limit) return text;
    const cut = text.slice(0, limit);
    return `${cut.slice(0, cut.lastIndexOf(' '))} …`;
}

// The same page can be linked with or without index.html and in different encodings.
function pageKey(url) {
    const parsed = new URL(url, SITE);
    const path = decodeURIComponent(parsed.pathname).replace(/index\.html$/, '').replace(/\/$/, '');
    return `${parsed.host}${path}${decodeURIComponent(parsed.hash)}`.toLowerCase();
}

function readPage(html) {
    const title = plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '')
        .split(/ [|·] /)[0]
        .replace(/ [-–—] (Felix Staacke|Informatikgeschichte|Onlinekurs)$/, '');
    const meta = [...html.matchAll(/<meta\b[^>]*>/gi)].map((match) => match[0]).find((tag) => /name=["']description["']/i.test(tag));
    const description = decode(meta?.match(/content=(["'])([\s\S]*?)\1/i)?.[2] || '').replace(/\s+/g, ' ').trim();
    const redirect = /http-equiv=["']?refresh/i.test(html) || /^Weiterleitung\b/.test(title);
    return { title, description, redirect };
}

// First real paragraph of a README, without Markdown and images.
function readmeIntro(markdown) {
    const paragraph = markdown.replace(/<[^>]+>/g, '').split(/\r?\n\s*\r?\n/)
        .map((block) => block.trim())
        .find((block) => block.length > 40 && !/^(#|!\[|```|[-*|>]|\d+\.)/.test(block));
    return (paragraph || '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
}

// A topic such as "karte-tools" on GitHub decides; otherwise the description does.
function repositoryCategory(topics, text) {
    const chosen = CATEGORIES.find((category) => topics.includes(TOPIC_PREFIX + category));
    if (chosen) return chosen;
    if (/arbeitsbl[aä]tt|worksheet/i.test(text)) return 'worksheets';
    if (/\b(guide|anleitung|tutorial)/i.test(text)) return 'guides';
    if (/werkzeug|\btools?\b/i.test(text)) return 'tools';
    return 'projects';
}

async function repositoryNodes(repositories) {
    const candidates = repositories.filter((repo) => {
        const topics = repo.topics || [];
        if (repo.private || repo.fork || repo.archived || topics.includes(`${TOPIC_PREFIX}aus`)) return false;
        if (repo.name in COLLECTIONS || repo.name.toLowerCase() === `${OWNER}.github.io`) return false;
        return repo.has_pages || topics.some((topic) => topic.startsWith(TOPIC_PREFIX));
    });
    const nodes = await mapLimit(candidates, 6, async (repo) => {
        const readmePromise = request(rawUrl(repo.name, repo.default_branch, 'README.md'), { optional: true }).then((response) => response?.text() ?? '');
        let path = repo.html_url;
        let page = { title: '', description: '' };
        if (repo.has_pages) {
            const url = `${SITE}${repo.name}/`;
            const response = await request(url, { optional: true });
            if (response) {
                path = url;
                page = readPage(await response.text());
            } else {
                console.warn(`${repo.name}: no published page yet, linking to the repository`);
            }
        }
        const intro = readmeIntro(await readmePromise);
        const topics = repo.topics || [];
        return {
            path,
            title: page.title || repo.name.replace(/[-_]+/g, ' '),
            category: repositoryCategory(topics, `${repo.name} ${repo.description || ''} ${page.description} ${intro}`),
            summary: shorten(page.description || repo.description || intro),
            tags: topics.filter((topic) => !topic.startsWith(TOPIC_PREFIX))
        };
    });
    return nodes;
}

async function collectionNodes(repositories, hidden) {
    const perCollection = await Promise.all(Object.entries(COLLECTIONS).map(async ([name, category]) => {
        const branch = repositories.find((repo) => repo.name === name)?.default_branch;
        if (!branch) throw new Error(`Repository ${name} not found`);
        const tree = await api(`repos/${OWNER}/${name}/git/trees/${branch}?recursive=1`);
        if (tree.truncated) throw new Error(`File list of ${name} is incomplete`);
        const files = tree.tree.filter((file) => file.type === 'blob' && /\.html$/i.test(file.path) && file.path !== 'index.html');
        return mapLimit(files, 8, async (file) => {
            const path = `${SITE}${name}/${file.path.split('/').map(encodeURIComponent).join('/').replace(/index\.html$/, '')}`;
            if (hidden.has(pageKey(path))) return null;
            const page = readPage(await (await request(rawUrl(name, branch, file.path))).text());
            if (page.redirect || !page.title) return null;
            return { path, title: page.title, category, summary: shorten(page.description), tags: [] };
        });
    }));
    return perCollection.flat().filter(Boolean);
}

// Publications, talks and teaching concepts are the entries with an id in these sections.
function referenceNodes(html) {
    const sections = html.split(/<section\b/).filter((section) => /<h2>(Publikationen|Publizierte Studienleistungen[^<]*|Konferenzbeiträge|Lehrkonzepte)<\/h2>/.test(section));
    return sections.flatMap((section) => [...section.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<li id="([^"]+)"[^>]*>([\s\S]*?)<\/li>/g)].map(([, id, body]) => {
        const text = plain(body.replace(/<small[\s\S]*?<\/small>/g, '')).replace(/^\(nicht peer reviewed\) /, '');
        const title = text.match(/^Staacke, Felix: (.+?[?!]|.+?)(?:\. | – |, in: |(?<=[?!]) )/)?.[1]
            || text.match(/^.+? \(\d{4}\) (.+?)\. /)?.[1]
            || text.replace(/ \(\d{4}\).*$/, '');
        return { path: `src/Referenzen.html#${id}`, title, category: 'references', summary: shorten(text), tags: [] };
    }));
}

const curated = JSON.parse(await readFile(CURATED, 'utf8'));
const hidden = new Set(curated.hidden.map(pageKey));
const curatedKeys = curated.entries.map((entry) => pageKey(entry.path));
const repeated = curated.entries.filter((entry, index) => curatedKeys.indexOf(curatedKeys[index]) !== index);
if (repeated.length) throw new Error(`Address used twice in knowledge-curated.json: ${repeated.map((entry) => entry.title).join(', ')}`);
const repositories = [];
for (let page = 1; repositories.length === (page - 1) * 100; page += 1) {
    repositories.push(...await api(`users/${OWNER}/repos?per_page=100&sort=created&page=${page}`));
}
const [projects, pages, referencesHtml] = await Promise.all([
    repositoryNodes(repositories),
    collectionNodes(repositories, hidden),
    readFile(REFERENCES, 'utf8')
]);

// Hand-written values win over generated ones for the same page.
const nodes = new Map();
[...projects, ...pages, ...referenceNodes(referencesHtml)].forEach((node) => {
    const key = pageKey(node.path);
    if (!hidden.has(key)) nodes.set(key, node);
});
curated.entries.forEach((entry) => {
    const key = pageKey(entry.path);
    nodes.set(key, { tags: [], summary: '', ...nodes.get(key), ...entry });
});

const result = [...nodes.values()].map((node) => {
    if (!node.title || !CATEGORIES.includes(node.category)) throw new Error(`Incomplete entry: ${JSON.stringify(node)}`);
    const id = pageKey(node.path).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return { id, path: node.path, title: node.title, category: node.category, summary: node.summary, ...(node.tags.length ? { tags: node.tags } : {}) };
}).sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category)
    || a.title.localeCompare(b.title, 'de', { numeric: true }) || a.path.localeCompare(b.path));

const previous = JSON.parse(await readFile(OUTPUT, 'utf8').catch(() => '{}'));
if (previous.schemaVersion === 2 && result.length < previous.nodes.length * 0.7) {
    throw new Error(`Only ${result.length} instead of ${previous.nodes.length} entries; keeping the existing file`);
}
if (previous.schemaVersion === 2 && JSON.stringify(previous.nodes) === JSON.stringify(result)) {
    console.log(`No changes (${result.length} entries)`);
} else {
    const before = new Set((previous.nodes || []).map((node) => node.id));
    const updated = new Date().toISOString().slice(0, 10);
    await writeFile(OUTPUT, `${JSON.stringify({ schemaVersion: 2, updated, nodes: result }, null, 2)}\n`);
    console.log(`Wrote ${result.length} entries`);
    result.filter((node) => !before.has(node.id)).forEach((node) => console.log(`+ [${node.category}] ${node.title}`));
}
