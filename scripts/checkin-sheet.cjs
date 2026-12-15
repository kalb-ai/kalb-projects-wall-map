#!/usr/bin/env node
/**
 * Builds the monthly lobby-map check-in sheet (a Word document) from
 * public/data/projects.json, for PMs to fill in.
 *
 *   NODE_PATH="$(npm root -g)" node scripts/checkin-sheet.cjs \
 *     --today 2026-12-14 \
 *     --since <git ref holding last month's data> \
 *     --out docs/lobby-map-checkin-2026-12.docx
 *
 * Needs the `docx` package, which is deliberately not a project
 * dependency (the site never uses it): `npm i -g docx` once.
 *
 * Which jobs are on the sheet: every job not stored as Complete, unless
 * its date passed before --cutoff (default 2026-09-01, when the map was
 * first built from the PM sheet). Stored Complete means a PM confirmed it.
 *
 * "Last month" compares each job with its record at --since: changed
 * means the PM answered, identical means they did not, missing means
 * the job was added since.
 *
 * --team yes leaves out every "no reply" mark and the last-month column,
 * for a sheet that goes to the whole team rather than to one person.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  WidthType, ShadingType, BorderStyle, AlignmentType, PageOrientation,
  Footer, PageNumber, VerticalAlign, LevelFormat,
} = require('docx');

// ---------- arguments ----------
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]]);
    return acc;
  }, [])
);
for (const k of ['today', 'since', 'out']) {
  if (!args[k]) { console.error(`missing --${k}`); process.exit(2); }
}
const TODAY = args.today;
const CUTOFF = args.cutoff || '2026-09-01';
const SOON_DAYS = 31;
const TEAM = args.team === 'yes';

const root = path.resolve(__dirname, '..');
const dataPath = path.join(root, 'public/data/projects.json');
const projects = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const teams = JSON.parse(fs.readFileSync(path.join(root, 'public/data/teams.json'), 'utf8'));
const baseline = JSON.parse(execFileSync('git', ['show', `${args.since}:public/data/projects.json`], { cwd: root }));
const baseById = new Map(baseline.map((p) => [p.id + '|' + p.name, p]));
const baseByIdOnly = new Map(baseline.map((p) => [p.id, p]));

// PM full names we have on record; everyone else shows as on the team list.
const PM_NAMES = { rj: 'RJ (Ricardo Jimenez)', rp: 'RP (Richard Paiva)' };
const pmName = (id) => {
  if (!id) return 'No PM on file';
  if (PM_NAMES[id]) return PM_NAMES[id];
  const t = teams.find((x) => x.id === id);
  return t ? t.name : id.toUpperCase();
};

const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const SOON = addDays(TODAY, SOON_DAYS);
const fmt = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${m}/${d}/${y}`; };
const monthName = (iso, off = 0) => {
  const d = new Date(iso + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + off, 1);
  return d.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};
const THIS_MONTH = monthName(TODAY);
const LAST_MONTH = monthName(TODAY, -1).split(' ')[0];

// ---------- rows ----------
const rows = [];
for (const p of projects) {
  if (p.status === 'Complete') continue;
  const date = p.estCompletionDate || null;
  if (date && date < CUTOFF) continue;
  const kind = !date ? 'nodate' : date < TODAY ? 'auto' : date <= SOON ? 'soon' : 'future';
  const before = baseById.get(p.id + '|' + p.name) || baseByIdOnly.get(p.id);
  const last = !before ? 'new' : JSON.stringify(before) === JSON.stringify(p) ? 'noreply' : 'updated';
  rows.push({ p, date, kind, last, pm: pmName(p.team) });
}
const kindOrder = { auto: 0, soon: 1, future: 2, nodate: 3 };
rows.sort((a, b) =>
  (a.pm === 'No PM on file') - (b.pm === 'No PM on file') ||
  a.pm.localeCompare(b.pm) ||
  kindOrder[a.kind] - kindOrder[b.kind] ||
  (a.date || '').localeCompare(b.date || '') ||
  a.p.number.localeCompare(b.p.number));

const count = (k) => rows.filter((r) => r.kind === k).length;
const noReplyGroups = [...new Set(rows.filter((r) => r.last === 'noreply').map((r) => r.pm))].map((pm) => {
  const mine = rows.filter((r) => r.pm === pm);
  const silent = mine.filter((r) => r.last === 'noreply');
  if (pm === 'No PM on file') return silent.map((r) => r.p.name).join(', ') + ' (no PM on file)';
  return silent.length === mine.length ? pm : `${pm} (${silent.length} of ${mine.length} jobs)`;
});

// ---------- styling ----------
const RED = 'C10016', INK = '1F1F1F', GREY = '6A6762', SAND = 'F3F0EA', PINK = 'FBE9EB', FONT = 'Arial';
const run = (text, o = {}) => new TextRun({ text, font: FONT, size: o.size || 16, ...o });
const thin = { style: BorderStyle.SINGLE, size: 4, color: 'BFBAB2' };
const borders = { top: thin, bottom: thin, left: thin, right: thin };
const cell = (children, w, o = {}) => new TableCell({
  width: { size: w, type: WidthType.DXA }, borders,
  margins: { top: 50, bottom: 50, left: 80, right: 80 },
  verticalAlign: VerticalAlign.CENTER, columnSpan: o.span,
  shading: o.fill ? { fill: o.fill, type: ShadingType.CLEAR, color: 'auto' } : undefined,
  children: Array.isArray(children) ? children : [children],
});
const P = (children, o = {}) => new Paragraph({ ...o, children: Array.isArray(children) ? children : [children] });
const headRow = (cols) => new TableRow({
  tableHeader: true, cantSplit: true,
  children: cols.map((c) => cell(P(run(c.h, { bold: true, color: 'FFFFFF', size: 15 })), c.w, { fill: INK })),
});

// Landscape Letter, 0.5" margins: 14400 DXA wide.
const COLS = [
  { h: 'Job #', w: 850 }, { h: 'Project / address', w: 2500 }, { h: 'City', w: 1300 },
  { h: 'Superintendent', w: 1500 }, { h: 'Map shows today', w: 1350 },
  { h: 'Est. completion on file', w: 1150 },
  ...(TEAM ? [] : [{ h: `${LAST_MONTH} check-in`, w: 1250 }]),
  { h: 'Actual status', w: 1350 }, { h: 'Revised completion', w: 1250 },
  { h: 'Notes', w: TEAM ? 3150 : 1900 },
];
const W = COLS.reduce((s, c) => s + c.w, 0);

const body = [];
let group = null;
for (const r of rows) {
  if (r.pm !== group) {
    group = r.pm;
    const mine = rows.filter((x) => x.pm === group);
    const silent = !TEAM && mine.every((x) => x.last === 'noreply');
    body.push(new TableRow({
      cantSplit: true,
      children: [cell(P([
        run(`PM: ${group}`, { bold: true, size: 19, color: INK }),
        run(`   ${mine.length} job${mine.length === 1 ? '' : 's'}`, { size: 16, color: GREY }),
        ...(silent ? [run(`   ·   no reply in ${LAST_MONTH}`, { size: 16, bold: true, color: RED })] : []),
      ], { keepNext: true }), W, { fill: SAND, span: COLS.length })],
    }));
  }
  const p = r.p;
  const fill = r.kind === 'auto' ? PINK : undefined;
  const shows = r.kind === 'auto'
    ? [run('Complete *', { bold: true, color: RED })]
    : [run(p.status)];
  const dateCell = r.date
    ? [run(fmt(r.date), { bold: r.kind === 'soon' })]
    : [run(p.estCompletion || 'None', { italics: true, color: RED })];
  const last = { updated: run('Updated'), new: run('New job'), noreply: run('No reply', { bold: true, color: RED }) }[r.last];
  const sup = p.superintendent ? run(p.superintendent) : run('Not on file', { italics: true, color: GREY });
  body.push(new TableRow({
    cantSplit: true,
    children: [
      cell(P(run(p.number, { bold: true })), COLS[0].w, { fill }),
      cell([P(run(p.name, { bold: true })), P(run(p.address || '', { size: 14, color: GREY }))], COLS[1].w, { fill }),
      cell(P(run(p.city || '')), COLS[2].w, { fill }),
      cell(P(sup), COLS[3].w, { fill }),
      cell(P(shows), COLS[4].w, { fill }),
      cell(P(dateCell), COLS[5].w, { fill }),
      ...(TEAM ? [] : [cell(P(last), COLS[6].w, { fill })]),
      ...COLS.slice(TEAM ? 6 : 7).map((c) => cell(P(run('')), c.w, { fill })),
    ],
  }));
}

const blankTable = (cols, n) => new Table({
  width: { size: cols.reduce((s, c) => s + c.w, 0), type: WidthType.DXA },
  columnWidths: cols.map((c) => c.w),
  rows: [headRow(cols), ...Array.from({ length: n }, () => new TableRow({
    height: { value: 460, rule: 'atLeast' },
    children: cols.map((c) => cell(P(run('')), c.w)),
  }))],
});

const bullet = (children, after = 40) => new Paragraph({ numbering: { reference: 'b', level: 0 }, spacing: { after }, children });

const doc = new Document({
  creator: 'Kalb Construction',
  title: `Lobby Map - Job Status Check-In, ${THIS_MONTH}`,
  styles: { default: { document: { run: { font: FONT, size: 20 } } } },
  numbering: { config: [{ reference: 'b', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 240 } } } }] }] },
  sections: [{
    properties: { page: { size: { width: 12240, height: 15840, orientation: PageOrientation.LANDSCAPE }, margin: { top: 720, bottom: 720, left: 720, right: 720 } } },
    footers: { default: new Footer({ children: [P([
      run(`Kalb Construction  ·  Lobby map check-in, ${THIS_MONTH}  ·  Page `, { size: 15, color: GREY }),
      new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 15, color: GREY }),
      run(' of ', { size: 15, color: GREY }),
      new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONT, size: 15, color: GREY }),
    ], { alignment: AlignmentType.RIGHT })] }) },
    children: [
      P(run('KALB CONSTRUCTION', { bold: true, size: 18, color: RED }), { spacing: { after: 40 } }),
      P(run('Lobby Map — Monthly Job Status Check-In', { bold: true, size: 36, color: INK }), { spacing: { after: 60 } }),
      P(run(`${THIS_MONTH}  ·  Prepared ${fmt(TODAY)}  ·  Last check-in: ${LAST_MONTH}`, { size: 18, color: GREY }),
        { spacing: { after: 200 }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: RED, space: 6 } } }),
      P([run('For each job, fill in the actual status and, if it has moved, the revised completion date. ', { size: 20 }),
        run('The lobby map marks a job Complete on its own once its completion date passes', { size: 20, bold: true }),
        run(', so a slipped date has to be updated or the job shows finished while crews are still on site.', { size: 20 })],
        { spacing: { after: 100 } }),
      P(run(`${rows.length} jobs to confirm:`, { bold: true, size: 20 }), { spacing: { after: 60 } }),
      bullet([run(`${count('auto')} show Complete only because their date passed. Shaded and marked *. Please confirm they are finished.`, { size: 20 })]),
      bullet([run(`${count('soon')} are due within the next month (date in bold). Please confirm the date still holds.`, { size: 20 })]),
      bullet([run(`${count('future')} have a later completion date to confirm.`, { size: 20 })]),
      bullet([run(`${count('nodate')} have no completion date on file.`, { size: 20 })], 120),
      ...(!TEAM && noReplyGroups.length ? [P([
        run(`No reply in ${LAST_MONTH}: `, { bold: true, color: RED, size: 20 }),
        run(noReplyGroups.join(', ') + '.', { size: 20 }),
      ], { spacing: { after: 160 } })] : []),
      new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: COLS.map((c) => c.w), rows: [headRow(COLS), ...body] }),
      P(run('* Shown as Complete on the map only because the estimated completion date passed.', { size: 15, italics: true, color: GREY }), { spacing: { before: 80 } }),
      P(run(`New jobs awarded since the last check-in`, { bold: true, size: 26, color: INK }), { pageBreakBefore: true, spacing: { after: 60 }, keepNext: true }),
      P(run('Jobs that are not on the map yet.', { size: 20 }), { spacing: { after: 120 }, keepNext: true }),
      blankTable([{ h: 'Job #', w: 1100 }, { h: 'Project name', w: 3000 }, { h: 'Address', w: 2900 }, { h: 'City', w: 1500 }, { h: 'PM', w: 1300 }, { h: 'Superintendent', w: 1800 }, { h: 'Status', w: 1500 }, { h: 'Est. completion', w: 1300 }], 8),
      P(run('Jobs cancelled or voided', { bold: true, size: 26, color: INK }), { spacing: { before: 360, after: 60 }, keepNext: true }),
      P(run('Jobs on the map that should come off it.', { size: 20 }), { spacing: { after: 120 }, keepNext: true }),
      blankTable([{ h: 'Job #', w: 1100 }, { h: 'Project name', w: 4000 }, { h: 'Cancelled / voided / other', w: 3000 }, { h: 'Notes', w: 6300 }], 3),
    ],
  }],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(path.resolve(args.out), buf);
  console.log(JSON.stringify({ out: args.out, rows: rows.length, auto: count('auto'), soon: count('soon'), future: count('future'), nodate: count('nodate'), noReply: noReplyGroups }));
});
