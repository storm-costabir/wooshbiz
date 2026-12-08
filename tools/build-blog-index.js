#!/usr/bin/env node
/* ==========================================================================
   build-blog-index — bake the post list into blog.html
   --------------------------------------------------------------------------
   blog.html draws its cards with a fetch to Supabase after the page loads.
   Anything that does not run that script (most AI crawlers, link previews,
   Google's first pass) saw only "Loading blogs…" and not one link to a post.

   This writes every built post as a plain <a class="blog-card"> inside
   #blogGrid, between sentinel comments, plus a Blog/ItemList JSON-LD block in
   the head. The live script still replaces the grid with its filterable,
   paginated version once the fetch lands; if the fetch fails, the baked list
   stays.

   Source of truth is the pre-rendered post pages themselves (their Article
   JSON-LD), not Supabase, so it runs offline and always matches what is
   actually deployed. Run it after `node tools/build-post.js`.

   Usage
       node tools/build-blog-index.js           rewrite blog.html
       node tools/build-blog-index.js --check   exit 1 if blog.html is stale

   No dependencies. Node stdlib only.
   ========================================================================== */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BLOG = path.join(ROOT, 'blog.html');
const SITE = 'https://wooshbiz.com';

const GRID_RE = /<!-- @blog-index -->[\s\S]*?<!-- @end:blog-index -->/;
const LD_RE = /<!-- @blog-index-ld -->[\s\S]*?<!-- @end:blog-index-ld -->/;

function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}
function initials(name) {
    const parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'WB';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
function formatDate(d) {
    const date = new Date(d);
    if (isNaN(date)) return '';
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function readTime(words) {
    return Math.max(1, Math.round((words || 0) / 200)) + ' min read';
}
/* Same Wix resize trick as blog.html's sized(); local images pass through
   as root-relative paths so the page does not depend on its own domain. */
function sized(url, w, h) {
    if (!url) return '';
    const m = url.match(/^(https:\/\/static\.wixstatic\.com\/media\/([^/]+))/);
    if (m) return `${m[1]}/v1/fill/w_${w},h_${h},al_c,q_80,enc_auto/${m[2]}`;
    return url.startsWith(SITE + '/') ? url.slice(SITE.length) : url;
}

function readPosts() {
    const posts = [];
    for (const dir of fs.readdirSync(ROOT, { withFileTypes: true })) {
        if (!dir.isDirectory() || dir.name.startsWith('.')) continue;
        const file = path.join(ROOT, dir.name, 'index.html');
        if (!fs.existsSync(file)) continue;
        const html = fs.readFileSync(file, 'utf8');
        const m = html.match(/<script type="application\/ld\+json" id="ldJson">([\s\S]*?)<\/script>/);
        if (!m) continue;
        let data;
        try { data = JSON.parse(m[1]); } catch { continue; }
        const art = (Array.isArray(data) ? data : [data]).find(x => x && x['@type'] === 'Article');
        if (!art || !art.headline) continue;
        /* Only real posts: the page must live at its own folder, not be a stub. */
        if (/http-equiv=["']refresh/i.test(html)) continue;
        posts.push({
            url: `/${dir.name}/`,
            title: art.headline,
            description: art.description || '',
            image: art.image || '',
            date: art.datePublished || '',
            category: art.articleSection || 'General',
            author: (art.author && art.author.name) || 'Team Woosh Biz',
            words: art.wordCount || 0
        });
    }
    return posts.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.url.localeCompare(b.url));
}

function cardHtml(p) {
    const media = p.image
        ? `<img src="${escapeHtml(sized(p.image, 630, 300))}" alt="${escapeHtml(p.title)}" loading="lazy">`
        : '<div class="blog-cover-ph"></div>';
    return `
            <a class="blog-card" href="${escapeHtml(p.url)}">
                <div class="card-media">${media}</div>
                <div class="blog-card-body">
                    <div class="blog-cat">${escapeHtml(p.category)}</div>
                    <h3 class="blog-card-title">${escapeHtml(p.title)}</h3>
                    <p class="blog-excerpt">${escapeHtml(p.description)}</p>
                </div>
                <div class="card-foot">
                    <div class="avatar">${escapeHtml(initials(p.author))}</div>
                    <div class="who">
                        <div class="blog-author">${escapeHtml(p.author)}</div>
                        <div class="blog-meta">${formatDate(p.date)}<span class="dot">&bull;</span>${readTime(p.words)}</div>
                    </div>
                </div>
            </a>`;
}

function gridBlock(posts) {
    return `<!-- @blog-index -->
            <!-- generated by tools/build-blog-index.js, do not hand-edit -->${posts.map(cardHtml).join('')}
            <!-- @end:blog-index -->`;
}

function ldBlock(posts) {
    const ld = {
        '@context': 'https://schema.org',
        '@type': 'Blog',
        '@id': `${SITE}/blog.html`,
        name: 'Woosh Biz Blog — Team Building Ideas & Insights',
        url: `${SITE}/blog.html`,
        publisher: { '@type': 'Organization', name: 'Woosh Biz', url: `${SITE}/` },
        blogPost: posts.map(p => ({
            '@type': 'BlogPosting',
            headline: p.title,
            url: SITE + p.url,
            datePublished: p.date || undefined,
            image: p.image ? (p.image.startsWith('http') ? p.image : SITE + p.image) : undefined,
            articleSection: p.category,
            author: { '@type': 'Person', name: p.author }
        }))
    };
    return `<!-- @blog-index-ld -->
    <script type="application/ld+json">${JSON.stringify(ld, null, 2).replace(/</g, '\\u003c')}</script>
    <!-- @end:blog-index-ld -->`;
}

function main() {
    const check = process.argv.includes('--check');
    const posts = readPosts();
    if (!posts.length) {
        console.error('build-blog-index: found no built posts.');
        process.exitCode = 2;
        return;
    }
    const current = fs.readFileSync(BLOG, 'utf8');
    if (!GRID_RE.test(current) || !LD_RE.test(current)) {
        console.error('build-blog-index: blog.html is missing its @blog-index or @blog-index-ld sentinels.');
        process.exitCode = 2;
        return;
    }
    const next = current.replace(GRID_RE, gridBlock(posts)).replace(LD_RE, ldBlock(posts));
    if (next === current) {
        console.log(`ok     blog.html post list (${posts.length} posts)`);
        return;
    }
    if (check) {
        console.log(`DRIFT  blog.html post list (${posts.length} posts) — run node tools/build-blog-index.js`);
        process.exitCode = 1;
        return;
    }
    fs.writeFileSync(BLOG, next);
    console.log(`built  blog.html post list (${posts.length} posts)`);
}

main();
