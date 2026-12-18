// This file is part of Moodle - http://moodle.org/
//
// Moodle is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// Moodle is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with Moodle.  If not, see <http://www.gnu.org/licenses/>.

/**
 * Render ChemJax placeholders inline through one shared, isolated MathJax 2 engine.
 *
 * One hidden renderer iframe per page (engine mode, see RELATIONS.md) typesets every formula
 * and returns the serialised MathJax 2 output with the stylesheets it needs. The output is
 * sanitised and placed inline in the page: formulas flow with the text, follow the text
 * colour (dark mode), print, scale with the font, and MathJax loads once per page instead of
 * once per formula. Results are cached for the browser session, so revisiting a page shows
 * its formulas at once.
 *
 * @module     filter_chemjax/loader
 * @copyright  2017 Kenichi Miura (miura-k@tokyo-kasei.ac.jp)
 * @copyright  2026 Adam Jenkins <adam@wisecat.net>
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

import {eventTypes} from 'core_filters/events';
import {getStrings} from 'core/str';

const SELECTOR = 'span.filter-chemjax-formula:not([data-chemjax-done])';
// A cold-cache first load of MathJax 2 and the extensions from the CDN was measured at
// ~13-14 s; 25 s bounds a genuinely broken engine while leaving that headroom.
const RENDER_TIMEOUT_MS = 25000;
const CACHE_PREFIX = 'filter_chemjax:v2:';
const STYLE_KEY = CACHE_PREFIX + 'styles';
/** @type {Set<string>} MathJax 2 stylesheets already added to this page */
const addedStyles = new Set();

let config = null;
let engine = null;
let engineLoaded = false;
let nextId = 1;
let strings = null;
/** @type {Array<{id: string, tex: string}>} items waiting for the engine iframe to load */
const outbox = [];
/** @type {Map<string, {span: HTMLElement, tex: string, timer: number}>} */
const pending = new Map();

/**
 * Initialise the loader once per page.
 *
 * @param {Object} params
 * @param {string} params.mathjaxurl MathJax 2 base URL
 * @param {number} params.bondlen Default bond length
 */
export const init = (params) => {
    if (config !== null) {
        return;
    }
    config = params;
    window.addEventListener('message', onMessage);
    document.addEventListener(eventTypes.filterContentUpdated, () => enhance(document));
    getStrings([
        {key: 'a11ylabel', component: 'filter_chemjax'},
        {key: 'copysource', component: 'filter_chemjax'},
        {key: 'copied', component: 'filter_chemjax'},
        {key: 'rendererfailed', component: 'filter_chemjax'},
    ]).then((s) => {
        strings = {a11y: s[0], copy: s[1], copied: s[2], failed: s[3]};
        return enhance(document);
    }).catch(() => {
        strings = {a11y: '', copy: 'Copy', copied: 'Copied', failed: ''};
        enhance(document);
    });
};

/**
 * Decode the base64 UTF-8 payload of a placeholder.
 *
 * @param {string} b64
 * @returns {string}
 */
const decodeTex = (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
};

/**
 * Cache key for a formula at the current bond length.
 *
 * @param {string} tex
 * @returns {string}
 */
const cacheKey = (tex) => CACHE_PREFIX + config.bondlen + '|' + tex;

/**
 * Read a cached render.
 *
 * @param {string} tex
 * @returns {Array|null}
 */
const cacheGet = (tex) => {
    try {
        const hit = JSON.parse(window.sessionStorage.getItem(cacheKey(tex)) || 'null');
        return (hit && hit.tex === tex && Array.isArray(hit.parts)) ? hit.parts : null;
    } catch (e) {
        return null;
    }
};

/**
 * Store a render; storage being full or disabled is not an error.
 *
 * @param {string} tex
 * @param {Array} parts
 */
const cachePut = (tex, parts) => {
    try {
        window.sessionStorage.setItem(cacheKey(tex), JSON.stringify({tex, parts}));
    } catch (e) {
        // Ignore: the cache is an optimisation only.
    }
};

/**
 * Create the single hidden engine iframe for this page.
 */
const ensureEngine = () => {
    if (engine) {
        return;
    }
    engine = document.createElement('iframe');
    engine.className = 'filter-chemjax-engine';
    engine.setAttribute('aria-hidden', 'true');
    engine.setAttribute('tabindex', '-1');
    engine.title = '';
    engine.src = M.cfg.wwwroot + '/filter/chemjax/renderer.html';
    engine.addEventListener('load', () => {
        engineLoaded = true;
        engine.contentWindow.postMessage({type: 'chemjax-config', ...config}, window.location.origin);
        flush();
    });
    document.body.appendChild(engine);
};

/**
 * Send queued items to the engine once it has loaded.
 */
const flush = () => {
    if (!engineLoaded || !outbox.length) {
        return;
    }
    engine.contentWindow.postMessage({type: 'chemjax-batch', items: outbox.splice(0)}, window.location.origin);
};

/**
 * Render every unprocessed placeholder under root.
 *
 * @param {HTMLElement|Document} root
 */
const enhance = (root) => {
    if (!strings) {
        return;
    }
    root.querySelectorAll(SELECTOR).forEach((span) => {
        span.dataset.chemjaxDone = '1';
        let tex;
        try {
            tex = decodeTex(span.dataset.chemjax || '');
        } catch (e) {
            return; // Corrupt payload: leave the fallback text.
        }
        if (!tex.includes('\\cjx')) {
            return;
        }
        const cached = cacheGet(tex);
        if (cached) {
            try {
                addStyles(JSON.parse(window.sessionStorage.getItem(STYLE_KEY) || '[]'));
            } catch (e) {
                // No cached styles: the formula still shows, just less exactly.
            }
            show(span, tex, cached);
            return;
        }
        const id = String(nextId++);
        span.classList.add('filter-chemjax-loading');
        pending.set(id, {span, tex, timer: setTimeout(() => fail(id), RENDER_TIMEOUT_MS)});
        outbox.push({id, tex});
    });
    if (outbox.length) {
        ensureEngine();
        flush();
    }
};

/**
 * Turn one serialised MathJax output element into a safe node.
 *
 * The markup comes from our own renderer, but the formula text is author content, so it is
 * parsed inertly and stripped of anything active before it enters the page.
 *
 * @param {string} markup
 * @returns {Element|null}
 */
const toSafeNode = (markup) => {
    const doc = new DOMParser().parseFromString('<body>' + markup + '</body>', 'text/html');
    const el = doc.body.firstElementChild;
    if (!el) {
        return null;
    }
    el.querySelectorAll('script, iframe, object, embed, foreignObject, style, link').forEach((n) => n.remove());
    el.querySelectorAll('a').forEach((n) => n.replaceWith(...n.childNodes));
    [el, ...el.querySelectorAll('*')].forEach((node) => {
        // Xy-pic hard-codes black labels and lines; let them follow the text colour (dark mode).
        if (node.style && /^(black|rgb\(0, 0, 0\))$/.test(node.style.color)) {
            node.style.removeProperty('color');
        }
        ['stroke', 'fill'].forEach((paint) => {
            if (node.getAttribute(paint) === 'black') {
                node.setAttribute(paint, 'currentColor');
            }
        });
        [...node.attributes].forEach((attr) => {
            const name = attr.name.toLowerCase();
            const isHref = name === 'href' || name === 'xlink:href' || name === 'src';
            if (name.startsWith('on') || (isHref && !attr.value.startsWith('#'))) {
                node.removeAttribute(attr.name);
            }
        });
    });
    return document.importNode(el, true);
};

/**
 * Add MathJax 2's stylesheets (scoped to .MathJax* classes and MathJax_* fonts) to the page.
 *
 * @param {string[]} sheets
 */
const addStyles = (sheets) => {
    (sheets || []).forEach((css) => {
        if (typeof css !== 'string' || addedStyles.has(css) || /<\/|javascript:|expression\(/i.test(css)) {
            return;
        }
        addedStyles.add(css);
        const st = document.createElement('style');
        st.dataset.filterChemjax = '1';
        st.textContent = css;
        document.head.appendChild(st);
    });
};

/**
 * Show a rendered formula after its placeholder.
 *
 * @param {HTMLElement} span the placeholder (keeps the source; hidden once rendered)
 * @param {string} tex the formula source
 * @param {Array<{display: boolean, html: string}>} parts
 */
const show = (span, tex, parts) => {
    const items = parts.map((p) => ({display: p.display, el: toSafeNode(p.html)})).filter((p) => p.el);
    if (!items.length) {
        return;
    }
    const display = items.some((p) => p.display);
    const out = document.createElement('span');
    out.className = 'filter-chemjax-output ' + (display ? 'filter-chemjax-display' : 'filter-chemjax-inline');
    out.setAttribute('role', 'img');
    out.setAttribute('aria-label', (strings.a11y ? strings.a11y + ' ' : '') + tex);
    out.tabIndex = 0;
    items.forEach((p) => {
        const line = document.createElement('span');
        line.className = 'filter-chemjax-line';
        line.appendChild(p.el);
        out.appendChild(line);
    });
    out.appendChild(toolbar(tex));
    span.classList.remove('filter-chemjax-loading');
    span.classList.add('filter-chemjax-rendered');
    span.after(out);
};

/**
 * The small hover/focus toolbar: copy the source notation.
 *
 * @param {string} tex
 * @returns {HTMLElement}
 */
const toolbar = (tex) => {
    const bar = document.createElement('span');
    bar.className = 'filter-chemjax-tools';
    const button = (label, icon, handler) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'filter-chemjax-tool';
        b.title = label;
        b.setAttribute('aria-label', label);
        const i = document.createElement('i');
        i.className = icon;
        i.setAttribute('aria-hidden', 'true');
        b.appendChild(i);
        b.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            handler(b);
        });
        return b;
    };
    bar.appendChild(button(strings.copy, 'icon fa fa-regular fa-copy fa-fw m-0', (b) => {
        navigator.clipboard?.writeText(tex).then(() => {
            b.title = strings.copied;
            b.classList.add('filter-chemjax-tool-done');
            setTimeout(() => {
                b.title = strings.copy;
                b.classList.remove('filter-chemjax-tool-done');
            }, 1500);
            return;
        }).catch(() => {
            // Clipboard refused (insecure origin or permission): nothing else to do.
        });
    }));
    return bar;
};

/**
 * Give up on a formula: the source text stays visible, flagged with a title.
 *
 * @param {string} id
 */
const fail = (id) => {
    const entry = pending.get(id);
    if (!entry) {
        return;
    }
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.span.classList.remove('filter-chemjax-loading');
    entry.span.classList.add('filter-chemjax-failed');
    if (strings.failed) {
        entry.span.title = strings.failed;
    }
};

/**
 * Handle results from the engine iframe.
 *
 * @param {MessageEvent} e
 */
const onMessage = (e) => {
    if (e.origin !== window.location.origin || !e.data || e.data.type !== 'chemjax-result') {
        return;
    }
    if (!engine || e.source !== engine.contentWindow) {
        return;
    }
    const entry = pending.get(String(e.data.id));
    if (!entry) {
        return;
    }
    if (e.data.error || !Array.isArray(e.data.parts) || !e.data.parts.length) {
        fail(String(e.data.id));
        return;
    }
    clearTimeout(entry.timer);
    pending.delete(String(e.data.id));
    addStyles(e.data.styles);
    cachePut(entry.tex, e.data.parts);
    try {
        window.sessionStorage.setItem(STYLE_KEY, JSON.stringify([...addedStyles]));
    } catch (err) {
        // Ignore: the cache is an optimisation only.
    }
    show(entry.span, entry.tex, e.data.parts);
};
