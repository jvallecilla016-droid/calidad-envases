'use strict';
const { resisted } = require('./quality');
const { bodyName, lidName } = require('./names');
const PDFDocument = require('pdfkit');

const COMPANY = () => process.env.COMPANY_NAME || 'MulPlast S.A.S.';
const LOGO = require('path').join(__dirname, '..', 'public', 'icons', 'mulplast-logo.png');

// Logo de la empresa a la izquierda del encabezado; devuelve la x donde empieza el texto.
function brand(doc, L) {
  try { doc.image(LOGO, L + 6, 46, { fit: [125, 44], valign: 'center' }); return L + 140; } catch (e) { return L + 10; }
}
const fmt = (v, d = 1) => (v === null || v === undefined ? '—' : Number(v).toFixed(d).replace(/\.0+$/, ''));

// Genera el certificado de liberación a partir de la foto (snapshot) guardada al liberar.
function certificatePdf(snap, stream, photos = []) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 40, bufferPages: true, info: { Title: `Certificado ${snap.number}` } });
  doc.pipe(stream);
  const L = 40;
  const W = doc.page.width - 80;
  const lot = snap.lot;

  // Encabezado
  doc.rect(L, 40, W, 60).stroke('#1f3b57');
  const tx = brand(doc, L);
  doc.fillColor('#1f3b57').font('Helvetica-Bold').fontSize(12).text(COMPANY(), tx, 49, { width: L + W - 170 - tx });
  doc.font('Helvetica-Bold').fontSize(11).text('CERTIFICADO DE LIBERACIÓN DE LOTE', tx, 69, { width: L + W - 170 - tx });
  doc.fontSize(9).font('Helvetica').fillColor('#333').text('Control de calidad de producto terminado', tx, 86);
  doc.rect(L + W - 160, 40, 160, 60).fill('#1f3b57');
  doc.fillColor('#fff').fontSize(9).text('CONSECUTIVO', L + W - 160, 52, { width: 160, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(16).text(snap.number, L + W - 160, 66, { width: 160, align: 'center' });
  doc.fillColor('#000');

  // Datos del lote
  let y = 115;
  const info = [
    ['Lote de producción', lot.lot_number],
    ['Orden de producción', lot.production_order || '—'],
    ['Ciclo de inyección', lot.injection_cycle ? `${String(lot.injection_cycle).replace('.', ',')} s` : '—'],
    ['ID operario', lot.operator_id || '—'],
    ['Cant. liberada', lot.released_qty != null ? `${Number(lot.released_qty).toLocaleString('es-CO')} unidades` : '—'],
    ['Producto', `${lot.product_name} (${lot.product_code})`],
    ['Tipo de molde', lot.molde],
    ['Fecha de producción', lot.production_date],
    ['Turno / Máquina', [lot.shift, lot.machine].filter(Boolean).join(' / ') || '—'],
    ['Cantidad del lote', lot.quantity ? `${lot.quantity} unidades` : '—'],
    ['Muestras evaluadas', String(snap.samples.length)],
    ['Fecha de liberación', lot.decided_at],
    ...pieceRows(lot),
  ];
  const colW = W / 2;
  info.forEach(([k, v], i) => {
    const x = L + (i % 2) * colW;
    const yy = y + Math.floor(i / 2) * 18;
    doc.font('Helvetica-Bold').fontSize(8.5).text(k + ':', x, yy, { width: 105 });
    doc.font('Helvetica').text(v || '—', x + 105, yy, { width: colW - 110 });
  });
  y += Math.ceil(info.length / 2) * 18 + 10;

  // Especificaciones
  y = sectionTitle(doc, '1. Cumplimiento de especificaciones (peso y dimensiones)', L, y, W);
  const cols = [
    ['Característica', 150, 'left'], ['Unid.', 32], ['Puntos', 40], ['LIC', 40], ['LCC', 40], ['LSC', 40],
    ['Mín', 40], ['Máx', 40], ['Prom.', 40], ['Resultado', W - 462],
  ];
  y = tableHeader(doc, cols, L, y);
  for (const s of snap.specSummary) {
    const pts = s.points ? s.points.split(',').length : 1;
    const row = [s.characteristic, s.unit, String(pts), fmt(s.lic), fmt(s.lcc), fmt(s.lsc), fmt(s.min, 2), fmt(s.max, 2), fmt(s.avg, 2), specResult(s.ok, s.outTol)];
    y = tableRow(doc, cols, row, L, y, { last: s.ok ? '#1d7a35' : '#b3261e' });
  }
  y += 6;
  doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#444')
    .text(`Cada diámetro se midió en los puntos A–D de cada muestra. ${snap.tolerated && snap.tolerated.length ? 'Las lecturas fuera de LIC–LSC se indican en la anotación y en el anexo.' : 'Todas las lecturas quedaron dentro de LIC–LSC.'}`, L, y, { width: W });
  doc.fillColor('#000');
  if (snap.tolerated && snap.tolerated.length) { y = doc.y + 4; y = dimAnnotation(doc, snap.tolerated, L, y, W) - 14; }
  y += 18;

  // Pruebas
  y = sectionTitle(doc, '2. Pruebas de liberación', L, y, W);
  const tcols = [['Prueba', 120, 'left'], ['Resultado', 60], ['Realizada por', 110, 'left'], ['Fecha', 85], ['Observaciones', W - 375, 'left']];
  y = tableHeader(doc, tcols, L, y);
  for (const t of snap.tests) {
    let obs = t.observations || '';
    const groups = t.detail ? t.detail.split(';') : [];
    let extra = '';
    if (groups.length > 1) extra = ` (${t.score}/${groups.length})`;
    else if (t.score != null && t.checks) extra = ` (${t.score}/${t.checks})`;
    if (t.items && t.detail) {
      const names = t.items.split(',');
      const found = [...new Set(groups.flatMap((g) => names.filter((_, i) => g.split(',')[i] === '0')))];
      extra = '';
      obs = (found.length ? `Defectos: ${found.join(', ')}` : 'Sin defectos') + (obs ? `. ${obs}` : '');
    } else if (groups.length > 1) {
      obs = `${groups.length} envases probados` + (obs ? `. ${obs}` : '');
    }
    y = tableRow(doc, tcols, [t.name, (t.result === 'pasa' ? 'APROBADO' : 'NO APROBADO') + extra, t.performed_by || '—', t.performed_at, obs], L, y,
      { color1: t.result === 'pasa' ? '#1d7a35' : '#b3261e' });
  }
  y += 6;
  y = annotations(doc, snap.tests, L, y, W);
  y += 8;

  // Dictamen
  const verdict = `El lote cumple con todas las especificaciones dimensionales, de peso y con las pruebas de liberación definidas${snap.tests.some((t) => t.result === 'pasa' && failedUnits(t).length) ? ', con la anotación indicada arriba' : ''}.`;
  doc.font('Helvetica').fontSize(8.5);
  const boxH = 27 + doc.heightOfString(verdict, { width: W - 20 });
  doc.rect(L, y, W, boxH).fill('#e8f3ea');
  doc.fillColor('#1d7a35').font('Helvetica-Bold').fontSize(12).text('DICTAMEN: LOTE APROBADO', L + 10, y + 6);
  doc.font('Helvetica').fontSize(8.5).fillColor('#222').text(verdict, L + 10, y + 21, { width: W - 20 });
  y += boxH + 10;
  if (lot.decision_notes) {
    doc.font('Helvetica-Bold').fontSize(8.5).text('Observaciones de liberación: ', L, y, { continued: true }).font('Helvetica').text(lot.decision_notes, { width: W });
    y = doc.y + 8;
  }

  // Firmas
  y += 30;
  if (y > doc.page.height - 120) { doc.addPage(); y = 80; }
  const sigW = (W - 40) / 3;
  const inspectors = [...new Set(snap.samples.map((s) => s.taken_by).filter(Boolean))].join(', ');
  [['Inspeccionó', inspectors || lot.created_by_name], ['Emitió', snap.issued_by || lot.decided_by_name], ['Jefe de calidad', '']]
    .forEach(([role, name], i) => {
      const x = L + i * (sigW + 20);
      doc.moveTo(x, y + 25).lineTo(x + sigW, y + 25).stroke('#555');
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#000').text(name || '—', x, y + 30, { width: sigW, align: 'center' });
      doc.font('Helvetica').fontSize(8).text(role, x, y + 42, { width: sigW, align: 'center' });
    });

  // Anexo: lecturas por punto
  doc.addPage();
  y = 40;
  y = sectionTitle(doc, `Anexo. Lecturas por muestra — Certificado ${snap.number} — Lote ${lot.lot_number}`, L, y, W);
  const pcols = [['Característica', 150, 'left'], ...'ABCD'.split('').map((p) => [p, (W - 150) / 4])];
  for (const sample of snap.samples) {
    if (y > doc.page.height - 150) { doc.addPage(); y = 40; }
    doc.font('Helvetica-Bold').fontSize(9).text(`Muestra ${sample.sample_no}  ·  ${sample.taken_by || ''}  ·  ${sample.taken_at}`, L, y);
    y += 14;
    y = tableHeader(doc, pcols, L, y);
    for (const spec of snap.specs) {
      if (spec.points) {
        const vals = spec.points.split(',').map((p) => sample.values[`${spec.id}|${p}`]);
        y = tableRow(doc, pcols, [`${spec.characteristic} (${spec.unit})`, ...vals.map((v) => (v ? fmt(v.value, 2) + (v.ok ? '' : ' (fuera)') : '—'))], L, y);
      } else {
        const v = sample.values[`${spec.id}|`];
        const single = [['', 150, 'left'], ['', W - 150, 'left']];
        y = tableRow(doc, single, [`${spec.characteristic} (${spec.unit})`, v ? fmt(v.value, 2) : '—'], L, y);
      }
    }
    y += 10;
  }

  // Anexo: detalle de pruebas por envase (impacto, filtración, inspección visual)
  const detailed = snap.tests.filter((t) => t.detail && (t.checks || t.detail.includes(';')));
  if (detailed.length) {
    if (y > doc.page.height - 150) { doc.addPage(); y = 40; } else y += 6;
    y = sectionTitle(doc, `Anexo. Pruebas de liberación por envase — Lote ${lot.lot_number}`, L, y, W);
    for (const t of detailed) {
      if (y > doc.page.height - 120) { doc.addPage(); y = 40; }
      const groups = t.detail.split(';').map((g) => g.split(','));
      const names = t.items ? t.items.split(',') : null;
      const n = t.checks || 0;
      const rule = names ? 'Se aprueba si no tiene ningún defecto'
        : n ? `Cada envase se aprueba si resiste mínimo ${t.min_ok || n} caídas` : 'Resultado por envase';
      doc.font('Helvetica-Bold').fontSize(9).text(`${t.name}  ·  ${rule}  ·  ${t.performed_by || ''}  ·  ${t.performed_at || ''}`, L, y, { width: W });
      y = doc.y + 4;
      const first = 60;
      const last = 80;
      if (n && !names) {
        // Checklist de impactos: una casilla por golpe (✓ resistió, ✗ falló) y el total resistido.
        const tot = 70;
        const mid = (W - first - tot - last) / n;
        const cols = [['Envase', first], ...[...Array(n)].map((_, i) => [`Impacto ${i + 1}`, mid]), ['Resistió', tot], ['Resultado', last]];
        y = tableHeader(doc, cols, L, y);
        groups.forEach((g, ui) => {
          const si = resisted(g);
          const ok = si >= (t.min_ok || n);
          y = tableRow(doc, cols, [String(ui + 1), ...g.map(() => ''), `${si} de ${n}`, ok ? 'APROBADO' : 'NO APROBADO'], L, y, { last: ok ? '#1d7a35' : '#b3261e' });
          const rowTop = y - 13;
          // Después de la primera caída que falla, las siguientes quedan como falladas (X).
          g.forEach((v, i) => checkbox(doc, L + first + i * mid + mid / 2 - 5, rowTop + 1.5, i < si));
        });
      } else if (names && n > 6) {
        // Muchos defectos (ej.: inspección visual): un defecto por fila y una columna por envase.
        const dw = 170;
        const uw = (W - dw) / groups.length;
        const cols = [['Defecto', dw, 'left'], ...groups.map((_, ui) => [`Envase ${ui + 1}`, uw])];
        y = tableHeader(doc, cols, L, y);
        names.forEach((nm, i) => {
          y = tableRow(doc, cols, [nm, ...groups.map((g) => (g[i] === '1' ? 'No tiene' : 'Sí tiene'))], L, y);
        });
        const oks = groups.map((g) => g.every((v) => v === '1'));
        y = tableRow(doc, cols, ['Resultado', ...oks.map((ok) => (ok ? 'APROBADO' : 'NO APROBADO'))], L, y);
        // Colorea el resultado de cada envase.
        oks.forEach((ok, ui) => {
          const x = L + dw + ui * uw;
          doc.rect(x + 0.5, y - 12.5, uw - 1, 12).fill('#fff');
          doc.fillColor(ok ? '#1d7a35' : '#b3261e').font('Helvetica-Bold').fontSize(7.5).text(ok ? 'APROBADO' : 'NO APROBADO', x + 3, y - 10, { width: uw - 6, align: 'center' });
        });
        doc.fillColor('#000');
      } else {
        const mid = n ? (W - first - last) / n : 0;
        const cols = [['Envase', first], ...[...Array(n)].map((_, i) => [names[i] || `Defecto ${i + 1}`, mid]), ['Resultado', n ? last : W - first]];
        y = tableHeader(doc, cols, L, y);
        groups.forEach((g, ui) => {
          const ok = n ? g.every((v) => v === '1') : g[0] === '1';
          const cells = n ? g.map((v) => (v === '1' ? 'No' : 'Sí')) : [];
          y = tableRow(doc, cols, [String(ui + 1), ...cells, ok ? 'APROBADO' : 'NO APROBADO'], L, y, { last: ok ? '#1d7a35' : '#b3261e' });
        });
      }
      y += 10;
    }
  }

  // Evidencia fotográfica del lote, en página aparte.
  if (photos.length) {
    doc.addPage();
    y = sectionTitle(doc, `Evidencia fotográfica (${photos.length})`, L, 40, W);
    photoGrid(doc, photos, L, y, W);
  }

  // Pie de página
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7).fillColor('#777').text(
      `${snap.number} · Emitido por ${snap.issued_by} · Página ${i + 1} de ${range.count}`,
      L, doc.page.height - 30, { width: W, align: 'center', lineBreak: false });
  }
  doc.end();
}

const STATUS = { en_proceso: 'En proceso', en_revision: 'En revisión', liberado: 'Lote aprobado', rechazado: 'Lote no aprobado' };

// Informe del lote en cualquier estado, con hallazgos y evidencia fotográfica.
// Si el lote se rechazó, sale como «Informe de lote rechazado» con el motivo.
function lotReportPdf(ev, photos, stream) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 40, bufferPages: true, info: { Title: `Informe del lote ${ev.lot.lot_number}` } });
  doc.pipe(stream);
  const L = 40;
  const W = doc.page.width - 80;
  const lot = ev.lot;
  const RED = '#b3261e';
  const rejected = lot.status === 'rechazado';
  const tone = rejected ? RED : '#1f3b57';

  doc.rect(L, 40, W, 60).stroke(tone);
  const tx = brand(doc, L);
  doc.fillColor('#1f3b57').font('Helvetica-Bold').fontSize(12).text(COMPANY(), tx, 49, { width: L + W - 170 - tx });
  doc.fillColor(tone).font('Helvetica-Bold').fontSize(11).text(rejected ? 'INFORME DE LOTE NO APROBADO' : 'INFORME DE LOTE', tx, 69, { width: L + W - 170 - tx });
  doc.fontSize(9).font('Helvetica').fillColor('#333').text('Control de calidad de producto terminado', tx, 86);
  doc.rect(L + W - 160, 40, 160, 60).fill(tone);
  doc.fillColor('#fff').fontSize(9).text('LOTE', L + W - 160, 52, { width: 160, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(14).text(lot.lot_number, L + W - 160, 66, { width: 160, align: 'center' });
  doc.fillColor('#000');

  let y = 115;
  const info = [
    ['Orden de producción', lot.production_order || '—'],
    ['Ciclo de inyección', lot.injection_cycle ? `${String(lot.injection_cycle).replace('.', ',')} s` : '—'],
    ['ID operario', lot.operator_id || '—'],
    ['Cant. liberada', lot.released_qty != null ? `${Number(lot.released_qty).toLocaleString('es-CO')} unidades` : '—'],
    ['Producto', `${lot.product_name} (${lot.product_code})`],
    ['Tipo de molde', lot.molde],
    ['Fecha de producción', lot.production_date],
    ['Turno / Máquina', [lot.shift, lot.machine].filter(Boolean).join(' / ') || '—'],
    ['Cantidad del lote', lot.quantity ? `${lot.quantity} unidades` : '—'],
    ['Muestras evaluadas', String(ev.samples.length)],
    ...pieceRows(lot),
    ['Estado', STATUS[lot.status] + (lot.certificate_number ? ` (${lot.certificate_number})` : '')],
    ['Fecha del informe', new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })],
    ...(lot.decided_at ? [[rejected ? 'No aprobó' : 'Aprobó', lot.decided_by_name], ['Fecha de decisión', lot.decided_at]] : []),
  ];
  const colW = W / 2;
  info.forEach(([k, v], i) => {
    const x = L + (i % 2) * colW;
    const yy = y + Math.floor(i / 2) * 18;
    doc.font('Helvetica-Bold').fontSize(8.5).text(k + ':', x, yy, { width: 105 });
    doc.font('Helvetica').text(v || '—', x + 105, yy, { width: colW - 110 });
  });
  y += Math.ceil(info.length / 2) * 18 + 10;

  y = sectionTitle(doc, rejected ? '1. Motivo por el que no se aprueba' : '1. Observaciones', L, y, W);
  doc.font('Helvetica').fontSize(9).text((rejected ? lot.decision_notes : [lot.notes, lot.decision_notes].filter(Boolean).join(' · ')) || '—', L + 4, y, { width: W - 8 });
  y = doc.y + 10;

  y = sectionTitle(doc, '2. Hallazgos registrados', L, y, W);
  const found = ev.problems.length ? ev.problems : [ev.conforme ? 'Sin hallazgos: todas las mediciones y pruebas cumplen.' : 'Sin hallazgos automáticos: ver evidencia fotográfica.'];
  doc.font('Helvetica').fontSize(8.5);
  for (const p of found) {
    if (y > doc.page.height - 60) { doc.addPage(); y = 40; }
    doc.text('• ' + p, L + 4, y, { width: W - 8 });
    y = doc.y + 2;
  }
  y += 4;
  y = dimAnnotation(doc, ev.tolerated, L, y, W) + 4;

  if (y > doc.page.height - 120) { doc.addPage(); y = 40; }
  y = sectionTitle(doc, '3. Especificaciones (peso y dimensiones)', L, y, W);
  const cols = [['Característica', 170, 'left'], ['Unid.', 40], ['LIC', 50], ['LSC', 50], ['Mín', 50], ['Máx', 50], ['Fuera', 40], ['Resultado', W - 450]];
  y = tableHeader(doc, cols, L, y);
  for (const x of ev.specSummary) {
    const s = x.spec;
    const res = x.n ? specResult(x.ok, x.outTol) : 'SIN DATOS';
    y = tableRow(doc, cols, [s.characteristic, s.unit, fmt(s.lic), fmt(s.lsc), fmt(x.min, 2), fmt(x.max, 2), String(x.out), res], L, y, { last: x.ok ? '#1d7a35' : RED });
  }
  y += 10;

  if (y > doc.page.height - 100) { doc.addPage(); y = 40; }
  y = sectionTitle(doc, '4. Pruebas', L, y, W);
  const tcols = [['Prueba', 200, 'left'], ['Realizada por', 160, 'left'], ['Resultado', W - 360]];
  y = tableHeader(doc, tcols, L, y);
  for (const t of ev.tests) {
    const r = t.result;
    const res = !r ? 'PENDIENTE' : r.result === 'pasa' ? 'APROBADO' : 'NO APROBADO';
    y = tableRow(doc, tcols, [t.type.name, r ? r.performed_by_name || '—' : '—', res], L, y, { last: r && r.result === 'pasa' ? '#1d7a35' : RED });
  }
  y += 6;
  y = annotations(doc, ev.tests.filter((t) => t.result).map((t) => ({
    name: t.type.name, result: t.result.result, detail: t.result.detail, checks: t.result.test_checks || 0,
    items: t.result.test_items || null, min_ok: t.result.test_min_ok, max_fail: t.result.test_max_fail || 0,
  })), L, y, W);
  y += 4;

  // Evidencia fotográfica: 2 por fila.
  if (y > doc.page.height - (photos.length ? 280 : 120)) { doc.addPage(); y = 40; }
  y = sectionTitle(doc, `5. Evidencia fotográfica (${photos.length})`, L, y, W);
  if (!photos.length) {
    doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#444').text('No se adjuntaron fotos.', L + 4, y);
    doc.fillColor('#000');
  }
  if (photos.length) y = photoGrid(doc, photos, L, y, W);
  else y += 16;

  // Firmas
  if (y > doc.page.height - 110) { doc.addPage(); y = 40; }
  y = Math.max(y + 20, doc.y + 30);
  const sw = (W - 40) / 2;
  [[rejected ? 'No aprobó (calidad)' : 'Elaboró (calidad)', rejected ? lot.decided_by_name : ''], ['Recibe (producción)', '']].forEach(([k, v], i) => {
    const x = L + i * (sw + 40);
    doc.moveTo(x, y + 30).lineTo(x + sw, y + 30).stroke('#555');
    doc.font('Helvetica-Bold').fontSize(8.5).text(k, x, y + 34, { width: sw, align: 'center' });
    doc.font('Helvetica').fontSize(8).text(v || ' ', x, y + 46, { width: sw, align: 'center' });
  });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7.5).fillColor('#666').text(
      `${rejected ? 'Informe de lote no aprobado' : 'Informe del lote'} · Lote ${lot.lot_number} · Página ${i + 1} de ${range.count}`,
      L, doc.page.height - 30, { width: W, align: 'center', lineBreak: false });
  }
  doc.end();
}

// Anotación: envases que no cumplieron dentro de lo permitido (por ejemplo, 1 de 5 en impacto).
function annotations(doc, tests, L, y, W) {
  for (const t of tests) {
    const bad = failedUnits(t);
    if (t.result !== 'pasa' || !bad.length) continue;
    const n = t.detail.split(';').length;
    const why = bad.map((b) => (t.checks && !t.items ? `envase ${b.unit} resistió ${b.res} de ${t.checks} caídas` : `envase ${b.unit}`)).join('; ');
    const k = t.max_fail || bad.length;
    const txt = `ANOTACIÓN · ${t.name}: no cumplió ${bad.length} de ${n} envases (${why}). La prueba se aprueba porque se admite${k > 1 ? 'n' : ''} hasta ${k} envase${k > 1 ? 's' : ''} no conforme${k > 1 ? 's' : ''} de ${n}.`;
    doc.font('Helvetica-Bold').fontSize(8);
    const h = doc.heightOfString(txt, { width: W - 16 }) + 10;
    if (y + h > doc.page.height - 45) { doc.addPage(); y = 40; }
    doc.rect(L, y, W, h).fillAndStroke('#fff4e0', '#d9a74a');
    doc.fillColor('#8a5a00').text(txt, L + 8, y + 5, { width: W - 16 });
    doc.fillColor('#000');
    y += h + 4;
  }
  return y;
}

// Diámetros fuera de límite que se admiten (hasta 2 por muestra): quedan anotados.
function dimAnnotation(doc, list, L, y, W) {
  if (!list || !list.length) return y;
  const txt = `ANOTACIÓN · Diámetros fuera de límite (se admiten hasta 2 lecturas por muestra; la verificación final es el ensamble de tapa): ${list.join('; ')}.`;
  doc.font('Helvetica-Bold').fontSize(8);
  const h = doc.heightOfString(txt, { width: W - 16 }) + 10;
  if (y + h > doc.page.height - 45) { doc.addPage(); y = 40; }
  doc.rect(L, y, W, h).fillAndStroke('#fff4e0', '#d9a74a');
  doc.fillColor('#8a5a00').text(txt, L + 8, y + 5, { width: W - 16 });
  doc.fillColor('#000');
  return y + h + 4;
}

const specResult = (ok, outTol) => (ok ? (outTol ? 'CONFORME (anotado)' : 'CONFORME') : 'NO CONFORME');

// Envases que no cumplieron en una prueba por envase: [{ unit, res }].
function failedUnits(t) {
  if (!t.detail || !t.detail.includes(';')) return [];
  return t.detail.split(';').map((g, i) => {
    const v = g.split(',');
    const res = t.checks && !t.items ? resisted(v) : null;
    const ok = t.checks ? (t.items ? v.every((x) => x === '1') : res >= (t.min_ok || t.checks)) : v[0] === '1';
    return ok ? null : { unit: i + 1, res };
  }).filter(Boolean);
}

// Color y material: por pieza en lotes nuevos; los lotes anteriores quedan como se registraron.
function pieceRows(lot) {
  if (!lot.lid_color && !lot.lid_material) return [['Color', lot.color], ['Material', lot.material]];
  return [[bodyName(lot.product_name, lot.referencia), [lot.color, lot.material].filter(Boolean).join(', ')], [lidName(lot.referencia), [lot.lid_color, lot.lid_material].filter(Boolean).join(', ')]];
}

// Fotos en cuadrícula de 2 columnas; devuelve la altura donde termina.
function photoGrid(doc, photos, L, y, W) {
  const gap = 12;
  const pw = (W - gap) / 2;
  const ph = 190;
  // La observación de cada foto puede ser larga: la fila crece según el texto más largo de las dos fotos.
  const capH = (p, i) => {
    doc.font('Helvetica-Bold').fontSize(8);
    const h1 = doc.heightOfString(`Foto ${i + 1}${p.caption ? ': ' + p.caption : ''}`, { width: pw });
    doc.font('Helvetica').fontSize(7.5);
    return h1 + 1 + doc.heightOfString(`${p.taken_by_name || '—'} · ${p.created_at}`, { width: pw });
  };
  for (let i = 0; i < photos.length; i += 2) {
    const pair = photos.slice(i, i + 2);
    const rowH = ph + 3 + Math.max(...pair.map((p, k) => capH(p, i + k))) + 12;
    if (y + rowH > doc.page.height - 45) { doc.addPage(); y = 40; }
    pair.forEach((p, k) => {
      const x = L + k * (pw + gap);
      doc.rect(x, y, pw, ph).stroke('#c8ced4');
      try {
        doc.image(Buffer.from(p.data, 'base64'), x + 4, y + 4, { fit: [pw - 8, ph - 8], align: 'center', valign: 'center' });
      } catch (e) {
        doc.font('Helvetica-Oblique').fontSize(8).text('Imagen no disponible', x, y + ph / 2, { width: pw, align: 'center' });
      }
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#000').text(`Foto ${i + k + 1}${p.caption ? ': ' + p.caption : ''}`, x, y + ph + 3, { width: pw });
      doc.font('Helvetica').fontSize(7.5).fillColor('#444').text(`${p.taken_by_name || '—'} · ${p.created_at}`, x, doc.y + 1, { width: pw });
      doc.fillColor('#000');
    });
    y += rowH;
  }
  return y;
}

// Casilla de 10 pt: con chulo verde si resistió, con X roja si falló.
function checkbox(doc, x, y, ok) {
  doc.save().lineWidth(0.8).rect(x, y, 10, 10).stroke('#555');
  if (ok) doc.lineWidth(1.6).moveTo(x + 2, y + 5.2).lineTo(x + 4.3, y + 7.8).lineTo(x + 8.4, y + 2.2).stroke('#1d7a35');
  else doc.lineWidth(1.4).moveTo(x + 2.3, y + 2.3).lineTo(x + 7.7, y + 7.7).moveTo(x + 7.7, y + 2.3).lineTo(x + 2.3, y + 7.7).stroke('#b3261e');
  doc.restore();
}

function sectionTitle(doc, text, x, y, w) {
  doc.rect(x, y, w, 16).fill('#dfe7ef');
  doc.fillColor('#1f3b57').font('Helvetica-Bold').fontSize(9).text(text, x + 6, y + 4, { width: w - 12 });
  doc.fillColor('#000');
  return y + 20;
}

function tableHeader(doc, cols, x, y) {
  // Los títulos largos (ej.: «Se deforma o agrieta al tapar») bajan de línea y la fila crece para que no se monten.
  doc.font('Helvetica-Bold').fontSize(7.5);
  const hs = cols.map(([label, w]) => doc.heightOfString(String(label), { width: w - 6 }));
  const h = Math.max(14, ...hs.map((hh) => hh + 6));
  if (y + h + 13 > doc.page.height - 45) { doc.addPage(); y = 40; }
  let cx = x;
  cols.forEach(([label, w, align], i) => {
    doc.rect(cx, y, w, h).fillAndStroke('#f2f4f6', '#c8ced4');
    doc.fillColor('#000').text(String(label), cx + 3, y + (h - hs[i]) / 2, { width: w - 6, align: align || 'center' });
    cx += w;
  });
  return y + h;
}

function tableRow(doc, cols, values, x, y, opts = {}) {
  doc.font('Helvetica').fontSize(7.5);
  const heights = cols.map(([, w], i) => doc.heightOfString(String(values[i] ?? ''), { width: w - 6 }));
  const h = Math.max(13, ...heights.map((hh) => hh + 5));
  if (y + h > doc.page.height - 45) { doc.addPage(); y = 40; }
  let cx = x;
  cols.forEach(([, w, align], i) => {
    doc.rect(cx, y, w, h).stroke('#c8ced4');
    let color = '#000';
    if (i === cols.length - 1 && opts.last) color = opts.last;
    if (i === 1 && opts.color1) color = opts.color1;
    doc.fillColor(color).font(color !== '#000' ? 'Helvetica-Bold' : 'Helvetica')
      .text(String(values[i] ?? ''), cx + 3, y + 3, { width: w - 6, align: align || 'center' });
    cx += w;
  });
  doc.fillColor('#000');
  return y + h;
}

module.exports = { certificatePdf, lotReportPdf };
