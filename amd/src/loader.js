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
 * Draw every ChemJax placeholder on the page with the ChemJax engine.
 *
 * The filter leaves <span class="filter-chemjax-formula" data-chemjax="base64 source">source</span>.
 * Each becomes an SVG drawing (or several, one per \\-separated line) that sketches itself in when
 * it scrolls into view, with buttons to enlarge it, copy its notation and download it as SVG.
 * Other TeX in the same segment (an arrow, a plus sign, \ce{...}) is handed to the site's own
 * MathJax filter. Notation that cannot be drawn stays visible as source.
 *
 * @module      filter_chemjax/loader
 * @copyright   2017 Kenichi Miura (miura-k@tokyo-kasei.ac.jp)
 * @copyright   2026 Adam Jenkins <adam@wisecat.net>
 * @license     http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

import {eventTypes, notifyFilterContentUpdated} from 'core_filters/events';
import {getStrings} from 'core/str';
import {draw, segment} from 'filter_chemjax/engine';

const SELECTOR = '.filter-chemjax-formula[data-chemjax]:not(.filter-chemjax-rendered):not(.filter-chemjax-failed)';

let config = {bondlen: 20};
let strings = null;
let observer = null;
let initialised = false;

/**
 * Decode the base64 (UTF-8) source the filter put in data-chemjax.
 *
 * @param {string} b64
 * @returns {string}
 */
const decode = (b64) => {
    const bin = window.atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
};

/**
 * Bond length in em for the drawing (the bondlen setting, 20 = default size).
 *
 * @param {boolean} display
 * @returns {number}
 */
const bondem = (display) => (display ? 2.1 : 1.6) * (Number(config.bondlen) || 20) / 20;

/**
 * Start the draw-on animation when a drawing scrolls into view (only when the admin setting is on).
 *
 * @param {SVGSVGElement} svg
 */
const play = (svg) => {
    if (!('IntersectionObserver' in window)) {
        svg.classList.add('filter-chemjax-play');
        return;
    }
    if (!observer) {
        observer = new IntersectionObserver((entries) => {
            entries.forEach((entry) => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('filter-chemjax-play');
                    observer.unobserve(entry.target);
                }
            });
        }, {threshold: 0.2});
    }
    observer.observe(svg);
};

/**
 * A standalone SVG file of a drawing, in the colour it is shown in.
 *
 * @param {SVGSVGElement} svg
 * @returns {string}
 */
const svgFile = (svg) => {
    const copy = svg.cloneNode(true);
    copy.classList.remove('filter-chemjax-animate', 'filter-chemjax-play');
    copy.removeAttribute('style');
    copy.removeAttribute('aria-hidden');
    copy.querySelectorAll('[style]').forEach((n) => n.removeAttribute('style'));
    copy.setAttribute('color', window.getComputedStyle(svg).color || '#000');
    const vb = copy.getAttribute('viewBox').split(' ').map(Number);
    copy.setAttribute('width', Math.round(vb[2] * 2));
    copy.setAttribute('height', Math.round(vb[3] * 2));
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(copy);
};

/**
 * A small icon button for the toolbar.
 *
 * @param {string} icon Font Awesome classes
 * @param {string} label
 * @param {Function} action
 * @returns {HTMLButtonElement}
 */
const toolButton = (icon, label, action) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'filter-chemjax-tool btn btn-link btn-sm p-0';
    b.title = label;
    b.setAttribute('aria-label', label);
    const i = document.createElement('i');
    i.className = 'icon fa ' + icon + ' fa-fw m-0';
    i.setAttribute('aria-hidden', 'true');
    b.appendChild(i);
    b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        action(b);
    });
    return b;
};

/**
 * A molecular formula with its numbers as subscripts.
 *
 * @param {string} formula e.g. C8H10N4O2
 * @returns {DocumentFragment}
 */
const formulaNode = (formula) => {
    const frag = document.createDocumentFragment();
    formula.split(/(\d+)/).filter((p) => p !== '').forEach((part) => {
        if (/^\d+$/.test(part)) {
            const sub = document.createElement('sub');
            sub.textContent = part;
            frag.appendChild(sub);
        } else {
            frag.appendChild(document.createTextNode(part));
        }
    });
    return frag;
};

/**
 * Show one drawing large, drawn again from the start, with its formula and notation.
 *
 * @param {string} notation
 * @param {string} source
 * @param {string} formula
 */
const enlarge = (notation, source, formula) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'filter-chemjax-zoom';
    dlg.setAttribute('aria-label', strings.a11ylabel + ' ' + (formula || source));
    const close = toolButton('fa-xmark', strings.close, () => dlg.close());
    close.classList.add('filter-chemjax-zoom-close');
    const stage = document.createElement('div');
    stage.className = 'filter-chemjax-zoom-stage';
    const {svg} = draw(notation, {animate: true, bondem: 4});
    stage.appendChild(svg);
    const info = document.createElement('div');
    info.className = 'filter-chemjax-zoom-info';
    if (formula) {
        const f = document.createElement('div');
        f.className = 'filter-chemjax-zoom-formula';
        f.appendChild(formulaNode(formula));
        info.appendChild(f);
    }
    const code = document.createElement('code');
    code.textContent = source;
    info.appendChild(code);
    dlg.append(close, stage, info);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.addEventListener('click', (e) => {
        if (e.target === dlg) {
            dlg.close();
        }
    });
    document.body.appendChild(dlg);
    dlg.showModal();
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => svg.classList.add('filter-chemjax-play')));
};

/**
 * Replace one placeholder with its drawing.
 *
 * @param {HTMLElement} placeholder
 */
const renderOne = (placeholder) => {
    let source;
    try {
        source = decode(placeholder.dataset.chemjax);
    } catch (e) {
        placeholder.classList.add('filter-chemjax-failed');
        return;
    }
    const seg = segment(source);
    const out = document.createElement('span');
    out.className = 'filter-chemjax-output ' + (seg.display ? 'filter-chemjax-display' : 'filter-chemjax-inline');
    // The image role sits on the drawing alone: children of an image are hidden from screen
    // readers, and the toolbar beside it must stay reachable.
    const figure = document.createElement('span');
    figure.className = 'filter-chemjax-figure';
    out.appendChild(figure);
    const formulas = [];
    const svgs = [];
    let first = null;
    let hasTex = false;
    try {
        seg.lines.forEach((pieces) => {
            const line = document.createElement('span');
            line.className = 'filter-chemjax-line';
            pieces.forEach((piece) => {
                if (piece.cjx !== undefined) {
                    const r = draw(piece.cjx, {animate: Boolean(config.animate), bondem: bondem(seg.display)});
                    r.svg.setAttribute('aria-hidden', 'true');
                    line.appendChild(r.svg);
                    svgs.push(r.svg);
                    if (r.formula) {
                        formulas.push(r.formula);
                    }
                    first = first || {notation: piece.cjx, formula: r.formula};
                } else {
                    hasTex = true;
                    const tex = document.createElement('span');
                    tex.className = 'filter_mathjaxloader_equation filter-chemjax-tex';
                    tex.textContent = '\\(' + piece.tex + '\\)';
                    line.appendChild(tex);
                }
            });
            figure.appendChild(line);
        });
    } catch (e) {
        placeholder.classList.add('filter-chemjax-failed');
        placeholder.title = strings.notationerror + ' ' + e.message;
        return;
    }
    if (!first) {
        placeholder.classList.add('filter-chemjax-failed');
        return;
    }
    // Screen readers get the molecular formula and the notation, not the lines.
    const label = strings.a11ylabel + ' ' + (formulas.length ? formulas.join(', ') + '. ' : '') + source;
    figure.setAttribute('role', hasTex ? 'group' : 'img');
    figure.setAttribute('aria-label', label);
    figure.tabIndex = 0;

    const tools = document.createElement('span');
    tools.className = 'filter-chemjax-tools';
    tools.appendChild(toolButton('fa-magnifying-glass-plus', strings.enlarge,
        () => enlarge(first.notation, source, first.formula)));
    tools.appendChild(toolButton('fa-regular fa-copy', strings.copysource, (b) => {
        if (navigator.clipboard) {
            navigator.clipboard.writeText(source).then(() => {
                b.title = strings.copied;
                b.classList.add('filter-chemjax-done');
                window.setTimeout(() => {
                    b.title = strings.copysource;
                    b.classList.remove('filter-chemjax-done');
                }, 1500);
                return null;
            }).catch(() => null);
        }
    }));
    tools.appendChild(toolButton('fa-download', strings.downloadsvg, () => {
        const blob = new Blob([svgFile(svgs[0])], {type: 'image/svg+xml'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = (first.formula || 'chemjax') + '.svg';
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }));
    out.appendChild(tools);
    out.addEventListener('dblclick', () => enlarge(first.notation, source, first.formula));
    figure.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target === figure) {
            enlarge(first.notation, source, first.formula);
        }
    });

    placeholder.classList.add('filter-chemjax-rendered');
    placeholder.after(out);
    if (config.animate) {
        svgs.forEach(play);
    }
    if (hasTex) {
        notifyFilterContentUpdated([out]);
    }
};

/**
 * Draw every placeholder inside the given nodes.
 *
 * @param {Array<Element>} nodes
 */
const renderWithin = (nodes) => {
    nodes.forEach((node) => {
        if (!node || !node.querySelectorAll) {
            return;
        }
        const found = node.matches && node.matches(SELECTOR) ? [node] : [];
        found.concat(Array.from(node.querySelectorAll(SELECTOR))).forEach(renderOne);
    });
};

/**
 * Entry point (filter setup()).
 *
 * @param {Object} params {bondlen}
 */
export const init = (params) => {
    if (initialised) {
        return;
    }
    initialised = true;
    config = Object.assign(config, params || {});
    getStrings([
        {key: 'a11ylabel', component: 'filter_chemjax'},
        {key: 'copysource', component: 'filter_chemjax'},
        {key: 'copied', component: 'filter_chemjax'},
        {key: 'downloadsvg', component: 'filter_chemjax'},
        {key: 'enlarge', component: 'filter_chemjax'},
        {key: 'close', component: 'filter_chemjax'},
        {key: 'notationerror', component: 'filter_chemjax'},
    ]).then(([a11ylabel, copysource, copied, downloadsvg, enlargestr, close, notationerror]) => {
        strings = {a11ylabel, copysource, copied, downloadsvg, enlarge: enlargestr, close, notationerror};
        renderWithin([document.body]);
        document.addEventListener(eventTypes.filterContentUpdated, (e) => {
            renderWithin(e.detail.nodes || []);
        });
        return null;
    }).catch(() => null);
};
