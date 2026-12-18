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
 * The ChemJax drawing engine: \cjx notation in, an SVG structural formula out.
 *
 * ChemJax notation is Kenichi Miura's (2017-2018): the bond-and-angle language of the chemfig
 * LaTeX package, which his chemfig3.js turned into xy-pic drawing commands for MathJax 2 (it was
 * built on Martin Hensel's mhchem extension, and packaged for Moodle with Takayuki Matsuki).
 * chemfig3.js was an Apache-2.0 MathJax extension (copyright line kept below); this engine is a
 * new implementation of its notation rules, not a copy of its code.
 * This engine keeps every rule of that notation and its examples, and draws them directly as
 * SVG, with no MathJax at all:
 *
 *   atoms      CH_3, H2N, COOH, O^{-}, \phantom{X} (invisible), \vphantom{X} (empty point)
 *   bonds      - single, = double, ~ or # triple, < > wedge, <: >: hashed wedge
 *   options    -[angle, length, from-atom, to-atom]; angle n = n x 45 degrees, :a absolute,
 *              ::a relative to the previous bond; length 0 draws nothing (sets the direction)
 *   branches   ( ... ), rings close where a bond lands on an earlier empty atom
 *   new        *6(-=-=-=) ring shorthand, **6(------) with an aromatic circle, branches in a
 *              ring point outwards; stereo wedges; molecular formula of the drawing
 *
 * Coordinates are chemistry-style (y up) in bond lengths until render().
 *
 * @module      filter_chemjax/engine
 * @copyright   2011-2015 The MathJax Consortium
 * @copyright   2017 Kenichi Miura (miura-k@tokyo-kasei.ac.jp)
 * @copyright   2015-2017 Martin Hensel
 * @copyright   2026 Adam Jenkins <adam@wisecat.net>
 * @license     http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */

const SVGNS = 'http://www.w3.org/2000/svg';
const FONT = 'Helvetica, Arial, "Noto Sans", sans-serif';
const MERGE = 0.2;
const BONDCHARS = '-=~#<>';
// Limits that keep hostile or mistaken notation from freezing the page: the longest notation
// read, and the most atoms drawn (paclitaxel, a large drug, has about 60 besides hydrogen).
const MAX_SOURCE = 4000;
const MAX_ATOMS = 400;

const SYMBOLS = {
    oplus: '\u2295', ominus: '\u2296', bullet: '\u2022', cdot: '\u00b7', delta: '\u03b4',
    alpha: '\u03b1', beta: '\u03b2', gamma: '\u03b3', mu: '\u03bc', pi: '\u03c0', ldots: '\u2026',
    uparrow: '\u2191', downarrow: '\u2193', ominusl: '\u2296', circ: '\u00b0', pm: '\u00b1',
};

/**
 * A notation error, reported to the author with the position it was found at.
 */
export class NotationError extends Error {
    /**
     * @param {string} message
     * @param {number} pos
     */
    constructor(message, pos) {
        super(message + ' (at character ' + (pos + 1) + ')');
        this.pos = pos;
    }
}

// ---------------------------------------------------------------------------------------------
// Parser: notation -> tree of chain items.
// ---------------------------------------------------------------------------------------------

/**
 * Parse the inside of \cjx{...}.
 *
 * @param {string} src
 * @returns {Array} chain items
 */
export const parse = (src) => {
    if (src.length > MAX_SOURCE) {
        throw new NotationError('Notation too long to draw (more than ' + MAX_SOURCE + ' characters)', MAX_SOURCE);
    }
    let i = 0;
    const s = src;

    const skipws = () => {
        while (i < s.length && /\s/.test(s[i])) {
            i++;
        }
    };

    // A brace group starting at s[i] === '{'; returns its content.
    const group = () => {
        const start = i;
        let depth = 0;
        for (; i < s.length; i++) {
            if (s[i] === '{') {
                depth++;
            } else if (s[i] === '}') {
                depth--;
                if (depth === 0) {
                    i++;
                    return s.slice(start + 1, i - 1);
                }
            }
        }
        throw new NotationError('Missing }', start);
    };

    const options = () => {
        const start = i;
        const end = s.indexOf(']', i);
        if (end < 0) {
            throw new NotationError('Missing ]', start);
        }
        const parts = s.slice(i + 1, end).split(',').map((p) => p.trim());
        i = end + 1;
        const opts = {};
        const a = parts[0] || '';
        if (a !== '') {
            let m;
            if ((m = /^::\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))$/.exec(a))) {
                opts.rel = parseFloat(m[1]);
            } else if ((m = /^:\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))$/.exec(a))) {
                opts.abs = parseFloat(m[1]);
            } else if ((m = /^([-+]?(?:\d+(?:\.\d*)?|\.\d+))$/.exec(a))) {
                opts.abs = parseFloat(m[1]) * 45;
            } else {
                throw new NotationError('Unknown bond angle "' + a + '"', start);
            }
        }
        if (parts[1]) {
            opts.len = parseFloat(parts[1]);
            if (!isFinite(opts.len) || opts.len < 0 || opts.len > 20) {
                throw new NotationError('Bond length factor out of range', start);
            }
        }
        if (parts[2]) {
            opts.from = parseInt(parts[2], 10);
        }
        if (parts[3]) {
            opts.to = parseInt(parts[3], 10);
        }
        return opts;
    };

    const bond = () => {
        const start = i;
        let kind;
        const two = s.slice(i, i + 2);
        if (two === '<:' || two === '>:' || two === '<|' || two === '>|') {
            kind = ({'<|': '<', '>|': '>'})[two] || two;
            i += 2;
        } else {
            kind = s[i] === '#' ? '~' : s[i];
            i++;
        }
        skipws();
        const opts = s[i] === '[' ? options() : {};
        return {type: 'bond', kind, opts, pos: start};
    };

    const label = () => {
        const start = i;
        while (i < s.length && !/\s/.test(s[i]) && !BONDCHARS.includes(s[i]) && !'()[]*'.includes(s[i])) {
            if (s[i] === '\\') {
                i++;
                while (i < s.length && /[a-zA-Z]/.test(s[i])) {
                    i++;
                }
                if (i < s.length && /[,;! ]/.test(s[i]) && s[i - 1] === '\\') {
                    i++;
                }
                if (s[i] === '{') {
                    group();
                }
            } else if (s[i] === '_' || s[i] === '^') {
                i++;
                if (s[i] === '{') {
                    group();
                } else {
                    i++;
                }
            } else if (s[i] === '{') {
                group();
            } else {
                i++;
            }
        }
        return {type: 'atom', label: s.slice(start, i), pos: start};
    };

    const chain = (closer) => {
        const items = [];
        for (;;) {
            skipws();
            if (i >= s.length) {
                if (closer) {
                    throw new NotationError('Missing )', s.length - 1);
                }
                return items;
            }
            const c = s[i];
            if (c === ')') {
                if (!closer) {
                    throw new NotationError('Unexpected )', i);
                }
                i++;
                return items;
            }
            if (c === '(') {
                i++;
                items.push({type: 'branch', chain: chain(true)});
            } else if (c === '*') {
                const start = i;
                const m = /^(\*\*?)(\d+)\s*\(/.exec(s.slice(i));
                if (!m) {
                    throw new NotationError('A ring is written *6( ... )', start);
                }
                const n = parseInt(m[2], 10);
                if (n < 3 || n > 12) {
                    throw new NotationError('Rings have 3 to 12 atoms', start);
                }
                i += m[0].length;
                items.push({type: 'ring', n, aromatic: m[1] === '**', chain: chain(true), pos: start});
            } else if (BONDCHARS.includes(c)) {
                items.push(bond());
            } else if (c === '[') {
                throw new NotationError('Bond options must follow a bond', i);
            } else if (c === ']') {
                throw new NotationError('Unexpected ]', i);
            } else {
                const atom = label();
                // Every pass must move on: a character that neither a label nor anything above
                // takes would otherwise loop for ever.
                if (atom.label === '') {
                    throw new NotationError('Unexpected ' + c, i);
                }
                items.push(atom);
            }
        }
    };

    return chain(false);
};

// ---------------------------------------------------------------------------------------------
// Labels: "H_2N" -> sub-atoms [[H,sub 2],[N]], each a list of text runs.
// ---------------------------------------------------------------------------------------------

/**
 * Turn TeX-ish label text into plain text: \alpha -> α, {} removed, \text{x} -> x.
 *
 * @param {string} t
 * @returns {string}
 */
const plain = (t) => t.replace(/\\(text|mathrm|textrm|mathbf|ce)\s*\{([^{}]*)\}/g, '$2')
    .replace(/\\([a-zA-Z]+)/g, (m, name) => SYMBOLS[name] || name)
    .replace(/\\[,;! ]/g, ' ')
    .replace(/[{}]/g, '');

/**
 * Approximate advance width of a label character, in font sizes.
 *
 * @param {string} ch character
 * @returns {number}
 */
const charWidth = (ch) => {
    if (/[A-Z]/.test(ch)) {
        return 0.68;
    }
    if (/[0-9]/.test(ch)) {
        return 0.56;
    }
    return /[ilj]/.test(ch) ? 0.25 : 0.52;
};

/**
 * Split a label into sub-atoms (a new one at each capital letter or phantom).
 *
 * @param {string} text
 * @returns {Array<{runs: Array<{t: string, k: string}>, el: string, hidden: boolean}>}
 */
// eslint-disable-next-line complexity -- one pass over the grammar or a bond's cases reads best as one function.
export const subatoms = (text) => {
    const out = [];
    let cur = null;
    const start = () => {
        cur = {runs: [], el: '', hidden: false};
        out.push(cur);
    };
    const add = (t, k) => {
        if (!cur) {
            start();
        }
        cur.runs.push({t, k});
    };
    let i = 0;
    const s = text;
    const grab = () => {
        if (s[i] === '{') {
            let depth = 0;
            const st = i;
            for (; i < s.length; i++) {
                if (s[i] === '{') {
                    depth++;
                } else if (s[i] === '}' && --depth === 0) {
                    i++;
                    return s.slice(st + 1, i - 1);
                }
            }
            return s.slice(st + 1);
        }
        if (s[i] === '\\') {
            const m = /^\\[a-zA-Z]+/.exec(s.slice(i));
            if (m) {
                i += m[0].length;
                return m[0];
            }
        }
        return s[i++] || '';
    };
    while (i < s.length) {
        const c = s[i];
        if (c === '\\') {
            const m = /^\\([a-zA-Z]+)/.exec(s.slice(i));
            if (!m) {
                i += 2;
                add(' ', 'n');
                continue;
            }
            i += m[0].length;
            const name = m[1];
            if (name === 'phantom' || name === 'hphantom' || name === 'vphantom') {
                const content = s[i] === '{' ? grab() : '';
                start();
                cur.hidden = true;
                cur.runs.push({t: name === 'vphantom' ? '' : plain(content), k: 'n'});
                cur = null;
            } else if (/^(text|mathrm|textrm|mathbf|ce)$/.test(name) && s[i] === '{') {
                add(plain(grab()), 'n');
            } else {
                add(SYMBOLS[name] || name, 'n');
            }
        } else if (c === '_' || c === '^') {
            i++;
            // Without braces a charge takes its digits and sign together: CH2^2+, SO4^2-.
            const bare = c === '^' && s[i] !== '{' ? /^\d*[+-]/.exec(s.slice(i)) : null;
            if (bare) {
                i += bare[0].length;
                add(bare[0], 'p');
            } else {
                add(plain(grab()), c === '_' ? 's' : 'p');
            }
        } else if (/[A-Z]/.test(c)) {
            if (!cur || cur.runs.length || cur.hidden) {
                start();
            }
            cur.el = c;
            i++;
            // Two-letter element (Cl, Br, Na) when one lowercase letter follows; "Ph", "Me" stay
            // labels with a one-letter "element" that the formula ignores unless it is real.
            if (/[a-z]/.test(s[i] || '') && !/[a-z]/.test(s[i + 1] || '')) {
                cur.el += s[i];
                add(c + s[i], 'n');
                i++;
            } else {
                add(c, 'n');
            }
        } else if (/\d/.test(c)) {
            let j = i;
            while (j < s.length && /\d/.test(s[j])) {
                j++;
            }
            const prev = cur && cur.runs.length ? cur.runs[cur.runs.length - 1] : null;
            add(s.slice(i, j), prev && prev.k === 'n' && /[A-Za-z)\]]$/.test(prev.t) ? 's' : 'n');
            i = j;
        } else if (c === '{' || c === '}') {
            i++;
        } else {
            add(c, 'n');
            i++;
        }
    }
    return out;
};

// ---------------------------------------------------------------------------------------------
// Text measurement.
// ---------------------------------------------------------------------------------------------

let ctx2d = null;
const widthCache = new Map();

/**
 * Width of a text run in units of the font size.
 *
 * @param {string} t
 * @returns {number}
 */
const measure = (t) => {
    if (widthCache.has(t)) {
        return widthCache.get(t);
    }
    let w = 0;
    if (ctx2d === null && typeof document !== 'undefined') {
        try {
            ctx2d = document.createElement('canvas').getContext('2d') || false;
            if (ctx2d) {
                ctx2d.font = '100px ' + FONT;
            }
        } catch (e) {
            ctx2d = false;
        }
    }
    if (ctx2d) {
        w = ctx2d.measureText(t).width / 100;
    } else {
        for (const ch of t) {
            w += charWidth(ch);
        }
    }
    widthCache.set(t, w);
    return w;
};

const SUBSCALE = 0.7;

/**
 * Lay out a sub-atom's runs; returns its width in font-size units and the run offsets.
 *
 * @param {Object} sa sub-atom
 * @returns {number}
 */
const subWidth = (sa) => {
    if (sa.w !== undefined) {
        return sa.w;
    }
    let w = 0;
    // Phantoms were spacing tricks for the old xy-pic layout; here they take no room.
    if (sa.hidden) {
        sa.runs.forEach((r) => {
            r.x = 0;
            r.w = 0;
        });
        sa.w = 0;
        return 0;
    }
    sa.runs.forEach((r) => {
        r.x = w;
        r.w = measure(r.t) * (r.k === 'n' ? 1 : SUBSCALE);
        w += r.w;
    });
    sa.w = w;
    return w;
};

// ---------------------------------------------------------------------------------------------
// Layout: chain items -> atoms and bonds with coordinates.
// ---------------------------------------------------------------------------------------------

/**
 * Lay a parsed notation out.
 *
 * @param {Array} items from parse()
 * @param {Object} [opt]
 * @param {number} [opt.fontratio] font size / bond length
 * @returns {{atoms: Array, bonds: Array, rings: Array}}
 */
export const layout = (items, opt = {}) => {
    const fr = opt.fontratio || 0.45;
    const atoms = [];
    const bonds = [];
    const rings = [];

    const isVisible = (subs) => subs.some((sa) => !sa.hidden && sa.runs.some((r) => r.t.trim() !== ''));

    const newAtom = (x, y, text) => {
        if (atoms.length >= MAX_ATOMS) {
            throw new NotationError('Too many atoms to draw (more than ' + MAX_ATOMS + ')', 0);
        }
        const a = {id: atoms.length, x, y, text: '', subs: [], anchor: 0};
        atoms.push(a);
        setLabel(a, text || '');
        return a;
    };

    // Which sub-atom bonds attach to by default: the first one that is a real atom other than
    // hydrogen (C in CH_3, N in H2N, O in HO), else the first visible one.
    const mainIndex = (a) => {
        let k = a.subs.findIndex((sa) => sa.el && sa.el !== 'H' && !sa.hidden);
        if (k < 0) {
            k = a.subs.findIndex((sa) => !sa.hidden && sa.runs.some((r) => r.t !== ''));
        }
        return Math.max(0, k);
    };

    /**
     * Give an atom its label (and recompute its sub-atoms and bonding sub-atom).
     *
     * @param {Object} a atom
     * @param {string} text label notation
     */
    function setLabel(a, text) {
        a.text = text;
        a.subs = subatoms(text);
        a.visible = isVisible(a.subs);
        a.anchor = mainIndex(a);
    }

    // Horizontal centre of sub-atom k relative to the anchor sub-atom, in bond lengths.
    const subOffset = (a, k) => {
        if (!a.subs.length || k === a.anchor) {
            return 0;
        }
        const centre = (j) => {
            let x = 0;
            for (let q = 0; q < j; q++) {
                x += subWidth(a.subs[q]);
            }
            return x + subWidth(a.subs[j]) / 2;
        };
        const kk = Math.min(Math.max(k, 0), a.subs.length - 1);
        return (centre(kk) - centre(a.anchor)) * fr;
    };

    // How far a label reaches beyond its bonding sub-atom k, to the left and right (bond lengths).
    const reach = (a, k) => {
        if (!a.subs.length) {
            return {l: 0, r: 0};
        }
        const kk = Math.min(Math.max(k, 0), a.subs.length - 1);
        const w = a.subs.map((sa) => subWidth(sa) * fr);
        return {
            l: w.slice(0, kk).reduce((x, y) => x + y, 0),
            r: w.slice(kk + 1).reduce((x, y) => x + y, 0),
        };
    };

    const findNear = (x, y) => atoms.find((a) => Math.hypot(a.x - x, a.y - y) < MERGE);

    const addBond = (from, to, kind, fromSub, toSub) => {
        if (from === to) {
            return;
        }
        const dup = bonds.find((b) => (b.a === from && b.b === to) || (b.a === to && b.b === from));
        if (dup) {
            return;
        }
        bonds.push({a: from, b: to, kind, fromSub, toSub});
    };

    /**
     * Walk one chain.
     *
     * @param {Array} chainItems
     * @param {Object|null} start atom the chain hangs from (null at the very start)
     * @param {number} angle direction of the bond that led to start
     * @param {number|null} firstDefault default angle of the first bond (ring branches)
     */
    // eslint-disable-next-line complexity -- one pass over the grammar or a bond's cases reads best as one function.
    const walk = (chainItems, start, angle, firstDefault) => {
        let cur = start;
        let last = angle;
        let pending = null;
        let first = true;

        // eslint-disable-next-line complexity -- one pass over the grammar or a bond's cases reads best as one function.
        const settle = (text) => {
            if (!pending) {
                return;
            }
            const p = pending;
            pending = null;
            const vis = isVisible(subatoms(text || ''));
            let x = p.sx + p.dx;
            const y = p.sy + p.dy;
            let target = p.len === 0 ? p.from : findNear(x, y);
            // A (nearly) horizontal bond between condensed labels ("CH_3 -CH_2 -OH") runs from
            // the end of one label to the start of the next, as in Miura's drawings: push the
            // new atom along by the parts of both labels that stand in the bond's way. Ring
            // closures (an atom already at the plain position) are not moved.
            if (!target && p.len !== 0 && Math.abs(p.dy) < 0.26 * p.len) {
                const right = p.dx > 0;
                const rf = reach(p.from, p.fromSub === null ? p.from.anchor : p.fromSub);
                const probe = {subs: subatoms(text || '')};
                probe.anchor = mainIndex(probe);
                const ra = reach(probe, p.opts.to ? p.opts.to - 1 : probe.anchor);
                const extra = (right ? rf.r + ra.l : rf.l + ra.r);
                if (extra > 0) {
                    x += right ? extra : -extra;
                    target = findNear(x, y);
                }
            }
            // Land on an earlier atom (ring closure) when either end is an empty point, or
            // both carry the same label.
            if (target && target !== p.from && target.visible && vis && target.text !== text) {
                target = null;
            }
            if (target) {
                if (!target.visible && vis) {
                    setLabel(target, text);
                }
            } else {
                target = newAtom(x, y, text);
                if (p.opts.to) {
                    target.anchor = Math.min(p.opts.to - 1, Math.max(0, target.subs.length - 1));
                }
            }
            if (p.len !== 0) {
                addBond(p.from, target, p.kind, p.fromSub, p.opts.to ? p.opts.to - 1 : null);
            }
            cur = target;
        };

        for (const it of chainItems) {
            if (it.type === 'atom') {
                if (pending) {
                    settle(it.label);
                } else if (!cur) {
                    cur = newAtom(0, 0, it.label);
                } else if (!cur.visible && cur.text === '') {
                    setLabel(cur, it.label);
                } else {
                    // Two labels in a row ("CH_3 OH"): the second continues the first.
                    setLabel(cur, cur.text + it.label);
                }
                first = false;
                continue;
            }
            settle('');
            if (!cur) {
                cur = newAtom(0, 0, '');
            }
            if (it.type === 'bond') {
                let a;
                if (it.opts.rel !== undefined) {
                    a = last + it.opts.rel;
                } else if (it.opts.abs !== undefined) {
                    a = it.opts.abs;
                } else if (first && firstDefault !== null && firstDefault !== undefined) {
                    a = firstDefault;
                } else {
                    a = 0;
                }
                const len = it.opts.len === undefined ? 1 : it.opts.len;
                const fromSub = it.opts.from ? it.opts.from - 1 : null;
                const sx = cur.x + (fromSub === null ? 0 : subOffset(cur, fromSub));
                const rad = a * Math.PI / 180;
                pending = {from: cur, kind: it.kind, opts: it.opts, len, fromSub, sx, sy: cur.y,
                    dx: Math.cos(rad) * len, dy: Math.sin(rad) * len};
                last = a;
            } else if (it.type === 'branch') {
                walk(it.chain, cur, last, null);
            } else if (it.type === 'ring') {
                ring(it, cur, last, first && start === null && bonds.length === 0);
            }
            first = false;
        }
        settle('');
        return cur;
    };

    const ring = (it, at, incoming, atStart) => {
        const n = it.n;
        const step = 360 / n;
        const firstEdge = atStart ? -180 / n : incoming - (90 - 180 / n);
        const verts = [at];
        let edge = 0;
        let cur = at;
        let pendingKind = null;
        const branchesAt = [];
        // Ring centre: from the first vertex, perpendicular-left of the first edge.
        const fe = firstEdge * Math.PI / 180;
        const apothem = 1 / (2 * Math.tan(Math.PI / n));
        const cx = at.x + Math.cos(fe) / 2 - Math.sin(fe) * apothem;
        const cy = at.y + Math.sin(fe) / 2 + Math.cos(fe) * apothem;
        const outward = (v) => Math.atan2(v.y - cy, v.x - cx) * 180 / Math.PI;

        const close = (text) => {
            if (pendingKind === null) {
                return;
            }
            const ang = (firstEdge + edge * step) * Math.PI / 180;
            const x = cur.x + Math.cos(ang);
            const y = cur.y + Math.sin(ang);
            let target = edge === n - 1 ? at : findNear(x, y);
            if (target && target.visible && text && target !== at) {
                target = null;
            }
            if (!target) {
                target = newAtom(x, y, text);
            } else if (text && !target.visible) {
                setLabel(target, text);
            }
            addBond(cur, target, pendingKind, null, null);
            cur = target;
            verts.push(target);
            edge++;
            pendingKind = null;
        };

        for (const sub of it.chain) {
            if (sub.type === 'bond') {
                close('');
                if (edge >= n) {
                    throw new NotationError('Too many bonds in a ring of ' + n, sub.pos);
                }
                pendingKind = sub.kind;
            } else if (sub.type === 'atom') {
                if (pendingKind !== null) {
                    close(sub.label);
                } else {
                    setLabel(cur, cur.visible ? cur.text + sub.label : sub.label);
                }
            } else if (sub.type === 'branch') {
                close('');
                branchesAt.push({v: cur, chain: sub.chain});
            } else if (sub.type === 'ring') {
                close('');
                ring(sub, cur, outward(cur), false);
            }
        }
        close('');
        branchesAt.forEach((b) => walk(b.chain, b.v, outward(b.v), outward(b.v)));
        rings.push({cx, cy, n, aromatic: it.aromatic, apothem, verts});
    };

    walk(items, null, 0, null);
    if (!atoms.length) {
        newAtom(0, 0, '');
    }
    return {atoms, bonds, rings, fontratio: fr};
};

// ---------------------------------------------------------------------------------------------
// Chemistry of the drawing: molecular formula (implicit hydrogens on drawn carbons).
// ---------------------------------------------------------------------------------------------

/**
 * Molecular formula in Hill order, e.g. "C8H10N4O2"; '' if the drawing has no atoms.
 *
 * @param {{atoms: Array, bonds: Array, rings: Array}} mol
 * @returns {string}
 */
export const formula = (mol) => {
    const count = {};
    const add = (el, n) => {
        count[el] = (count[el] || 0) + n;
    };
    const order = {'-': 1, '=': 2, '~': 3, '<': 1, '>': 1, '<:': 1, '>:': 1};
    const aromatic = new Set();
    mol.rings.filter((r) => r.aromatic).forEach((r) => r.verts.forEach((v) => aromatic.add(v)));
    mol.atoms.forEach((a) => {
        if (!a.visible) {
            // A bare vertex is a carbon when bonds meet there.
            const deg = mol.bonds.filter((b) => b.a === a || b.b === a);
            if (!deg.length) {
                return;
            }
            let v = deg.reduce((sum, b) => sum + (order[b.kind] || 1), 0);
            if (aromatic.has(a) && deg.every((b) => order[b.kind] === 1)) {
                v += 1;
            }
            add('C', 1);
            add('H', Math.max(0, 4 - v));
            return;
        }
        a.subs.forEach((sa) => {
            if (!sa.el || sa.hidden) {
                return;
            }
            let n = 1;
            sa.runs.forEach((r) => {
                if (r.k === 's' && /^\d+$/.test(r.t)) {
                    n = parseInt(r.t, 10);
                }
            });
            add(sa.el, n);
        });
    });
    const keys = Object.keys(count);
    if (!keys.length) {
        return '';
    }
    const hill = [];
    if (count.C) {
        hill.push('C', 'H');
    }
    keys.filter((k) => !hill.includes(k)).sort().forEach((k) => hill.push(k));
    return hill.filter((k) => count[k]).map((k) => k + (count[k] > 1 ? count[k] : '')).join('');
};

// ---------------------------------------------------------------------------------------------
// Rendering: SVG.
// ---------------------------------------------------------------------------------------------

/**
 * Find the smallest ring (as a centre point) a bond belongs to, or null.
 *
 * @param {Object} mol
 * @param {Object} bond
 * @returns {{x: number, y: number}|null}
 */
const ringCentre = (mol, bond) => {
    const adj = new Map();
    mol.bonds.forEach((b) => {
        if (b === bond) {
            return;
        }
        [[b.a, b.b], [b.b, b.a]].forEach(([p, q]) => {
            if (!adj.has(p)) {
                adj.set(p, []);
            }
            adj.get(p).push(q);
        });
    });
    const prev = new Map([[bond.a, null]]);
    const queue = [bond.a];
    while (queue.length) {
        const v = queue.shift();
        if (v === bond.b) {
            const path = [];
            for (let p = v; p; p = prev.get(p)) {
                path.push(p);
            }
            if (path.length > 9) {
                return null;
            }
            return {
                x: path.reduce((s, p) => s + p.x, 0) / path.length,
                y: path.reduce((s, p) => s + p.y, 0) / path.length,
            };
        }
        (adj.get(v) || []).forEach((w) => {
            if (!prev.has(w)) {
                prev.set(w, v);
                queue.push(w);
            }
        });
    }
    return null;
};

/**
 * Draw a laid-out molecule as an SVG element.
 *
 * @param {Object} mol from layout()
 * @param {Object} [opt]
 * @param {number} [opt.bondem] bond length in em (default 1.75)
 * @param {boolean} [opt.animate] add the draw-on animation classes and delays
 * @param {Document} [opt.document]
 * @returns {SVGSVGElement}
 */
export const render = (mol, opt = {}) => {
    const doc = opt.document || document;
    const U = 40; // User units per bond length.
    const F = U * mol.fontratio; // Font size.
    const sw = F * 0.07;
    const el = (name, attrs) => {
        const e = doc.createElementNS(SVGNS, name);
        Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k]));
        return e;
    };
    const toX = (x) => x * U;
    const toY = (y) => -y * U;

    // Label boxes (svg units) of each sub-atom, for placing text and clipping bonds.
    const boxes = new Map();
    mol.atoms.forEach((a) => {
        if (!a.subs.length) {
            return;
        }
        const widths = a.subs.map((sa) => subWidth(sa) * F);
        let left = toX(a.x) - widths.slice(0, a.anchor).reduce((s, w) => s + w, 0) - widths[a.anchor] / 2;
        a.subs.forEach((sa, k) => {
            boxes.set(sa, {x: left, w: widths[k], cx: left + widths[k] / 2, cy: toY(a.y)});
            left += widths[k];
        });
    });

    const endpoint = (a, k) => {
        const kk = k === null || k === undefined ? a.anchor : Math.min(Math.max(k, 0), a.subs.length - 1);
        const sa = a.subs[kk];
        if (!sa) {
            return {x: toX(a.x), y: toY(a.y), box: null};
        }
        const b = boxes.get(sa);
        const vis = a.visible && !sa.hidden && sa.runs.some((r) => r.t.trim() !== '');
        if (!vis) {
            return {x: b.cx, y: b.cy, box: null};
        }
        // The whole visible label, for bonds that leave it sideways.
        const shown = a.subs.filter((q) => !q.hidden).map((q) => boxes.get(q));
        const left = Math.min(...shown.map((q) => q.x));
        const right = Math.max(...shown.map((q) => q.x + q.w));
        const pad = F * 0.1;
        return {x: b.cx, y: b.cy, box: {hw: b.w / 2 + pad, hh: F * 0.42, l: b.cx - left + pad, r: right - b.cx + pad}};
    };

    // Shorten p->q so it starts at the edge of p's label box.
    const clip = (p, q) => {
        if (!p.box) {
            return {x: p.x, y: p.y};
        }
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        // Sideways bonds clear the whole label; steep ones only the bonding letter.
        const side = Math.abs(dy) < Math.abs(dx) * 0.75;
        let hw = p.box.hw;
        if (side) {
            hw = dx > 0 ? p.box.r : p.box.l;
        }
        const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? p.box.hh / Math.abs(dy) : Infinity);
        if (t >= 1) {
            return {x: q.x, y: q.y};
        }
        return {x: p.x + dx * t, y: p.y + dy * t};
    };

    const svg = el('svg', {xmlns: SVGNS, 'class': 'filter-chemjax-svg', focusable: 'false'});
    const gb = el('g', {'class': 'filter-chemjax-bonds', stroke: 'currentColor', 'stroke-width': sw.toFixed(2),
        'stroke-linecap': 'round', fill: 'none'});
    const gl = el('g', {'class': 'filter-chemjax-labels', fill: 'currentColor', stroke: 'none',
        'font-family': FONT, 'font-size': F.toFixed(2)});
    svg.appendChild(gb);
    svg.appendChild(gl);

    // Draw-on order: breadth-first from the first atom.
    const rank = new Map();
    {
        const adj = new Map(mol.atoms.map((a) => [a, []]));
        mol.bonds.forEach((b) => {
            adj.get(b.a).push(b.b);
            adj.get(b.b).push(b.a);
        });
        const seen = new Set();
        mol.atoms.forEach((root) => {
            if (seen.has(root)) {
                return;
            }
            const queue = [[root, 0]];
            seen.add(root);
            while (queue.length) {
                const [v, d] = queue.shift();
                rank.set(v, d);
                adj.get(v).forEach((w) => {
                    if (!seen.has(w)) {
                        seen.add(w);
                        queue.push([w, d + 1]);
                    }
                });
            }
        });
    }
    const maxRank = Math.max(1, ...rank.values());
    const STEP = Math.min(0.09, 1.4 / maxRank);
    const delay = (r) => (r * STEP).toFixed(3) + 's';

    const line = (p, q, r, extra) => {
        const l = el('line', Object.assign({x1: p.x.toFixed(2), y1: p.y.toFixed(2), x2: q.x.toFixed(2), y2: q.y.toFixed(2),
            pathLength: '1'}, extra || {}));
        if (opt.animate) {
            l.setAttribute('style', 'animation-delay:' + delay(r));
        }
        gb.appendChild(l);
        return l;
    };

    let minx = Infinity;
    let miny = Infinity;
    let maxx = -Infinity;
    let maxy = -Infinity;
    const grow = (x, y) => {
        minx = Math.min(minx, x);
        maxx = Math.max(maxx, x);
        miny = Math.min(miny, y);
        maxy = Math.max(maxy, y);
    };

    // eslint-disable-next-line complexity -- one pass over the grammar or a bond's cases reads best as one function.
    mol.bonds.forEach((b) => {
        const P = endpoint(b.a, b.fromSub);
        const Q = endpoint(b.b, b.toSub);
        const p = clip(P, Q);
        const q = clip(Q, P);
        grow(p.x, p.y);
        grow(q.x, q.y);
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const r = Math.min(rank.get(b.a) || 0, rank.get(b.b) || 0);
        const gap = U * 0.17;
        const off = (pt, d) => ({x: pt.x + nx * d, y: pt.y + ny * d});
        if (b.kind === '=') {
            const centre = (!b.a.visible || !b.b.visible) ? ringCentre(mol, b) : null;
            if (centre) {
                // Ring double bond: full line on the ring, shorter line inside it.
                const cxs = toX(centre.x);
                const cys = toY(centre.y);
                const side = ((cxs - p.x) * nx + (cys - p.y) * ny) > 0 ? 1 : -1;
                const sh = 0.14;
                const p2 = {x: p.x + dx * (P.box ? 0 : sh), y: p.y + dy * (P.box ? 0 : sh)};
                const q2 = {x: q.x - dx * (Q.box ? 0 : sh), y: q.y - dy * (Q.box ? 0 : sh)};
                line(p, q, r);
                line(off(p2, side * gap), off(q2, side * gap), r);
            } else {
                line(off(p, gap / 2), off(q, gap / 2), r);
                line(off(p, -gap / 2), off(q, -gap / 2), r);
            }
        } else if (b.kind === '~') {
            line(p, q, r);
            line(off(p, gap), off(q, gap), r);
            line(off(p, -gap), off(q, -gap), r);
        } else if (b.kind === '<' || b.kind === '>' || b.kind === '<:' || b.kind === '>:') {
            const narrow = b.kind[0] === '<' ? p : q;
            const wide = b.kind[0] === '<' ? q : p;
            const w = U * 0.09;
            if (b.kind.length === 1) {
                const poly = el('polygon', {
                    points: [narrow, off(wide, w), off(wide, -w)].map((pt) => pt.x.toFixed(2) + ',' + pt.y.toFixed(2)).join(' '),
                    fill: 'currentColor', stroke: 'currentColor', 'stroke-width': (sw * 0.5).toFixed(2),
                    'stroke-linejoin': 'round', 'class': 'filter-chemjax-wedge'});
                if (opt.animate) {
                    poly.setAttribute('style', 'animation-delay:' + delay(r));
                }
                gb.appendChild(poly);
            } else {
                const n = Math.max(4, Math.round(len / (U * 0.11)));
                for (let k = 1; k <= n; k++) {
                    const t = k / n;
                    const c = {x: narrow.x + (wide.x - narrow.x) * t, y: narrow.y + (wide.y - narrow.y) * t};
                    line(off(c, w * t), off(c, -w * t), r);
                }
            }
        } else {
            line(p, q, r);
        }
    });

    // Labels.
    mol.atoms.forEach((a) => {
        if (!a.visible) {
            if (!a.subs.length || mol.bonds.some((b) => b.a === a || b.b === a)) {
                grow(toX(a.x), toY(a.y));
            }
            return;
        }
        const g = el('g', {'class': 'filter-chemjax-atom'});
        if (opt.animate) {
            g.setAttribute('style', 'animation-delay:' + delay(rank.get(a) || 0));
        }
        a.subs.forEach((sa) => {
            if (sa.hidden) {
                return;
            }
            const b = boxes.get(sa);
            const base = b.cy + F * 0.36;
            sa.runs.forEach((run) => {
                if (run.t === '') {
                    return;
                }
                const t = el('text', {
                    x: (b.x + run.x * F).toFixed(2),
                    y: (base + F * (({s: 0.28, p: -0.45})[run.k] || 0)).toFixed(2),
                });
                if (run.k !== 'n') {
                    t.setAttribute('font-size', (F * SUBSCALE).toFixed(2));
                }
                t.textContent = run.t;
                g.appendChild(t);
            });
            grow(b.x, b.cy - F * 0.75);
            grow(b.x + b.w, b.cy + F * 0.75);
        });
        gl.appendChild(g);
    });

    mol.rings.filter((rg) => rg.aromatic).forEach((rg) => {
        const c = el('circle', {cx: toX(rg.cx).toFixed(2), cy: toY(rg.cy).toFixed(2),
            r: (rg.apothem * U * 0.62).toFixed(2), pathLength: '1'});
        if (opt.animate) {
            c.setAttribute('style', 'animation-delay:' + delay(Math.max(...rg.verts.map((v) => rank.get(v) || 0))));
        }
        gb.appendChild(c);
    });

    if (!isFinite(minx)) {
        minx = miny = -F;
        maxx = maxy = F;
    }
    const pad = sw * 2 + 1;
    const vb = [minx - pad, miny - pad, maxx - minx + 2 * pad, maxy - miny + 2 * pad];
    svg.setAttribute('viewBox', vb.map((v) => v.toFixed(2)).join(' '));
    const em = (opt.bondem || 1.75) / U;
    svg.setAttribute('width', (vb[2] * em).toFixed(3) + 'em');
    svg.setAttribute('height', (vb[3] * em).toFixed(3) + 'em');
    if (opt.animate) {
        svg.classList.add('filter-chemjax-animate');
        svg.style.setProperty('--filter-chemjax-total', ((maxRank + 1) * STEP + 0.5).toFixed(2) + 's');
    }
    return svg;
};

/**
 * Notation -> SVG in one step. Throws NotationError on bad notation.
 *
 * @param {string} notation the inside of \cjx{...}
 * @param {Object} [opt] render options
 * @returns {{svg: SVGSVGElement, formula: string}}
 */
export const draw = (notation, opt = {}) => {
    const mol = layout(parse(notation), opt);
    return {svg: render(mol, opt), formula: formula(mol), mol};
};

/**
 * Split a ChemJax source segment ("$$\cjx{..} \\ \cjx{..}$$", "\(\cjx{..} + x\)", "\cjx{..}")
 * into lines of pieces: {cjx: notation} or {tex: other TeX}.
 *
 * @param {string} source
 * @returns {{display: boolean, lines: Array<Array<{cjx?: string, tex?: string}>>}}
 */
export const segment = (source) => {
    let s = source.trim();
    let display = true;
    let m;
    if ((m = /^\$\$([\s\S]*)\$\$$/.exec(s)) || (m = /^\\\[([\s\S]*)\\\]$/.exec(s))) {
        s = m[1];
    } else if ((m = /^\\\(([\s\S]*)\\\)$/.exec(s))) {
        s = m[1];
        display = false;
    }
    const lines = [[]];
    let i = 0;
    let text = '';
    const flush = () => {
        if (text.trim() !== '') {
            lines[lines.length - 1].push({tex: text.trim()});
        }
        text = '';
    };
    while (i < s.length) {
        if (s.startsWith('\\cjx', i) && /^\\cjx\s*\{/.test(s.slice(i))) {
            flush();
            i = s.indexOf('{', i);
            let depth = 0;
            const st = i;
            for (; i < s.length; i++) {
                if (s[i] === '{') {
                    depth++;
                } else if (s[i] === '}' && --depth === 0) {
                    break;
                }
            }
            lines[lines.length - 1].push({cjx: s.slice(st + 1, i)});
            i++;
        } else if (s.startsWith('\\\\', i)) {
            flush();
            lines.push([]);
            i += 2;
        } else {
            text += s[i];
            i++;
        }
    }
    flush();
    return {display, lines: lines.filter((l) => l.length)};
};
