// SPDX-License-Identifier: GPL-2.0-or-later
export const HEIGHT = 30;
export const SLANT = 3; // how far the middle of a plate sits right of its bottom left corner

const TOP = 2;
const BOTTOM = 26;
const LINE = 28;

export const Color = {
    BAR: '#161616',
    ACCENT: '#ff8429',
    ICON: '#d4590b',
    ICON_FOCUSED: '#b14804',
    ICON_MINIMIZED: '#5e3216',
    PLATE: '#302e2c',
    PLATE_CLOSED: '#242322',
    PLATE_LIGHT: '#3d3a37',
    ACCENT_TRACK: '#c4601a',
    DARK: '#1a0c02',
    DIM: '#a09a93',
    TRACK: '#57524d',
    WHITE: '#ffffff',
};

function setColor(cr, hex, alpha = 1) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    cr.setSourceRGBA(r, g, b, alpha);
}

// points are [x, y, corner radius]
function fillPolygon(cr, points) {
    points.forEach(([x, y, radius = 0], i) => {
        const towards = ([px, py]) => {
            const length = Math.hypot(px - x, py - y);
            const k = Math.min(radius, length / 2) / length;
            return [x + (px - x) * k, y + (py - y) * k];
        };
        const [ax, ay] = towards(points.at(i - 1));
        const [bx, by] = towards(points[(i + 1) % points.length]);
        cr.lineTo(ax, ay);
        // a quadratic curve through the corner, written as a cubic one
        cr.curveTo(
            ax + (x - ax) * 2 / 3, ay + (y - ay) * 2 / 3,
            bx + (x - bx) * 2 / 3, by + (y - by) * 2 / 3,
            bx, by);
    });
    cr.closePath();
    cr.fill();
}

const slanted = (x, y) => x + (BOTTOM - y) / 4;

export function plate(cr, left, right, color, {roundLeft = false, roundRight = false, alpha = 1} = {}) {
    const l = roundLeft ? 3 : 0;
    const r = roundRight ? 3 : 0;
    setColor(cr, color, alpha);
    fillPolygon(cr, [
        [left, BOTTOM, l],
        [slanted(left, TOP), TOP, l],
        [slanted(right, TOP), TOP, r],
        [right, BOTTOM, r],
    ]);
}

/** Cut between two parts of a plate that have the same colour. */
export function seam(cr, x) {
    setColor(cr, Color.BAR);
    fillPolygon(cr, [
        [x, BOTTOM],
        [slanted(x, TOP), TOP],
        [slanted(x, TOP) + 1, TOP],
        [x + 1, BOTTOM],
    ]);
}

/** The focused window: a plate that grows out of the line with curved feet, or a straight cut. */
export function tab(cr, left, right, color, {footLeft = false, footRight = true, alpha = 1} = {}) {
    setColor(cr, color, alpha);
    fillPolygon(cr, [
        ...footLeft ? [[slanted(left, LINE) - 13, LINE]] : [],
        [slanted(left, LINE), LINE, footLeft ? 7 : 0],
        [slanted(left, TOP), TOP, footLeft ? 4 : 0],
        [slanted(right, TOP), TOP, footRight ? 4 : 0],
        [slanted(right, LINE), LINE, footRight ? 7 : 0],
        ...footRight ? [[slanted(right, LINE) + 13, LINE]] : [],
    ]);
}

/** Shadow of the name half of a tab on the icon half, left of `x`, or on the controls, right of it. */
export function tabShadow(cr, x, {onControls = false} = {}) {
    const bottom = onControls ? BOTTOM : LINE;
    [0.42, 0.18].forEach((alpha, i) => {
        const right = onControls ? x + i + 1 : x - i;
        setColor(cr, '#000000', alpha);
        fillPolygon(cr, [
            [slanted(right - 1, bottom), bottom],
            [slanted(right - 1, TOP), TOP],
            [slanted(right, TOP), TOP],
            [slanted(right, bottom), bottom],
        ]);
    });
}

export function line(cr, width) {
    setColor(cr, Color.ACCENT);
    cr.rectangle(0, LINE, width, HEIGHT - LINE);
    cr.fill();
}

/** Thin gauge at the foot of a plate. */
export function gauge(cr, x, width, share, color = Color.DIM, track = Color.TRACK) {
    setColor(cr, track);
    cr.rectangle(x, BOTTOM - 4, width, 2);
    cr.fill();
    setColor(cr, color);
    cr.rectangle(x, BOTTOM - 4, Math.round(width * share), 2);
    cr.fill();
}

export const BAR = 3; // width of one bar of a graph, with the gap after it

/**
 * One bar per value, from `base` up, or down when `height` is negative. `full`
 * is the value of a bar with the whole height, unless a value is larger.
 */
export function graph(cr, x, base, height, values, full, color, lastColor = color) {
    const scale = Math.abs(height) / Math.max(full, ...values);
    values.forEach((value, i) => {
        const length = Math.max(1, Math.round(value * scale));
        setColor(cr, i === values.length - 1 ? lastColor : color);
        cr.rectangle(x + i * BAR, height < 0 ? base : base - length, BAR - 1, length);
        cr.fill();
    });
}

/** One column per core. Busy ones are orange. */
export function cores(cr, height, step, loads) {
    loads.forEach((load, i) => {
        const length = Math.round(height * load);
        setColor(cr, Color.PLATE);
        cr.rectangle(i * step, 0, step - 2, height);
        cr.fill();
        setColor(cr, load > 0.6 ? Color.ACCENT : Color.DIM);
        cr.rectangle(i * step, height - length, step - 2, length);
        cr.fill();
    });
}

export function meter(cr, width, height, share, color = Color.ACCENT) {
    setColor(cr, Color.PLATE);
    cr.rectangle(0, 0, width, height);
    cr.fill();
    setColor(cr, color);
    cr.rectangle(0, 0, Math.round(width * share), height);
    cr.fill();
}

/**
 * Use over time next to an even pace. Points are [share of the time, share
 * used], and `full` is the share of the time at which nothing is left, or null.
 */
export function pace(cr, width, height, points, full) {
    const lineTo = ([x, y]) => cr.lineTo(x * width, (1 - y) * height);
    const last = points.at(-1);

    setColor(cr, Color.PLATE);
    cr.rectangle(0, 0, width, height);
    cr.fill();

    setColor(cr, Color.DIM);
    cr.setLineWidth(1);
    cr.setDash([3, 3], 0);
    [[0, 0], [1, 1]].forEach(lineTo);
    cr.stroke();
    cr.setDash([], 0);

    setColor(cr, Color.ACCENT, 0.25);
    [[points[0][0], 0], ...points, [last[0], 0]].forEach(lineTo);
    cr.fill();

    setColor(cr, Color.ACCENT);
    cr.setLineWidth(2);
    points.forEach(lineTo);
    cr.stroke();
    if (full !== null) {
        cr.setDash([2, 3], 0);
        [last, [full, 1]].forEach(lineTo);
        cr.stroke();
        cr.setDash([], 0);
    }

    setColor(cr, Color.WHITE);
    cr.arc(last[0] * width, (1 - last[1]) * height, 3, 0, 2 * Math.PI);
    cr.fill();
}

/** Arrow around the middle of the plates. */
export function arrow(cr, x, down, color) {
    const middle = (TOP + BOTTOM) / 2;
    const y = offset => middle + (down ? offset : -offset);
    setColor(cr, color);
    cr.setLineWidth(1.6);
    cr.moveTo(x, y(-5));
    cr.lineTo(x, y(4.5));
    cr.moveTo(x - 3.2, y(1.1));
    cr.lineTo(x, y(4.5));
    cr.lineTo(x + 3.2, y(1.1));
    cr.stroke();
}

export function plus(cr, x) {
    const y = (TOP + BOTTOM) / 2;
    setColor(cr, Color.ACCENT);
    cr.rectangle(x - 6, y - 1, 12, 2);
    cr.rectangle(x - 1, y - 6, 2, 12);
    cr.fill();
}

/** Nine dots, like the button for all apps in the dash. */
export function dots(cr, x) {
    const y = (TOP + BOTTOM) / 2;
    setColor(cr, Color.ACCENT);
    for (const dx of [-5, 0, 5]) {
        for (const dy of [-5, 0, 5])
            cr.rectangle(x + dx - 1.5, y + dy - 1.5, 3, 3);
    }
    cr.fill();
}

/** Background of a graph in a popup. */
export function ground(cr, width, height) {
    setColor(cr, Color.PLATE);
    cr.rectangle(0, 0, width, height);
    cr.fill();
}

export function dot(cr, x) {
    setColor(cr, Color.ACCENT);
    cr.arc(x, (TOP + BOTTOM) / 2, 2.5, 0, 2 * Math.PI);
    cr.fill();
}
