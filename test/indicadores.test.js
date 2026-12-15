'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { tx } = require('../src/db');
const { testDb } = require('./helpers');
const { calcular, csvLotes, semanaDe, normalizaFiltros } = require('../src/indicadores');

// Crea un lote con una muestra; `fuera` = lista de [característica, punto, valor] que se salen.
async function lote(db, { num, code, fecha, estado, fuera = [], impacto = 'pasa', filtracion = 'pasa' }) {
  return tx(db, async (db) => {
    const prod = await db.prepare('SELECT id FROM products WHERE code = ?').get(code);
    const lotId = (await db.prepare('INSERT INTO lots (lot_number, product_id, production_date, status) VALUES (?,?,?,?)').run(num, prod.id, fecha, estado)).lastInsertRowid;
    const sid = (await db.prepare('INSERT INTO samples (lot_id, sample_no) VALUES (?, 1)').run(lotId)).lastInsertRowid;
    for (const s of await db.prepare('SELECT * FROM specs WHERE product_id = ?').all(prod.id)) {
      for (const pt of s.points ? s.points.split(',') : ['']) {
        const bad = fuera.find(([c, p]) => c === s.characteristic && p === pt);
        await db.prepare('INSERT INTO measurements (sample_id, spec_id, point, value, lic, lsc) VALUES (?,?,?,?,?,?)').run(sid, s.id, pt, bad ? bad[2] : s.lcc, s.lic, s.lsc);
      }
    }
    const types = await db.prepare('SELECT id, code FROM test_types').all();
    for (const t of types) await db.prepare('INSERT INTO test_results (lot_id, test_type_id, result) VALUES (?,?,?)').run(lotId, t.id, t.code === 'IMPACTO' ? impacto : filtracion);
    return lotId;
  });
}

test('indicadores con lotes reales de la base de datos', async () => {
  const db = await testDb();
  await lote(db, { num: 'A1', code: 'REF01-CF', fecha: '2026-11-02', estado: 'liberado' });
  await lote(db, { num: 'A2', code: 'REF01-CF', fecha: '2026-11-03', estado: 'rechazado', fuera: [['Diámetro interno cuñete', 'C', 299.2], ['Diámetro externo tapa', 'C', 299]] });
  await lote(db, { num: 'A3', code: 'REF01-CC', fecha: '2026-11-10', estado: 'rechazado', filtracion: 'no_pasa' });
  await lote(db, { num: 'A4', code: 'REF04-CF', fecha: '2026-11-11', estado: 'en_proceso', fuera: [['Peso galón', '', 200]] });

  const ind = await calcular(db, {});
  assert.deepStrictEqual(
    { lotes: ind.resumen.lotes, lib: ind.resumen.liberados, rec: ind.resumen.rechazados, proc: ind.resumen.en_proceso, pct: ind.resumen.cumplimiento, fuera: ind.resumen.lecturas_fuera },
    { lotes: 4, lib: 1, rec: 2, proc: 1, pct: 33.3, fuera: 3 });
  assert.strictEqual(ind.porPunto.find((p) => p.punto === 'C').fuera, 2);
  assert.strictEqual(ind.porPunto.reduce((a, p) => a + p.fuera, 0), 2, 'el peso no cuenta como punto A–D');
  assert.deepStrictEqual(ind.porSemana.map((s) => [s.semana, s.total]), [['2026-11-02', 2], ['2026-11-09', 2]]);
  const ref01 = ind.porProducto.find((p) => p.codigo === 'REF01-CF');
  assert.deepStrictEqual([ref01.liberados, ref01.rechazados, ref01.cumplimiento], [1, 1, 50]);
  const fil = ind.pruebas.find((t) => t.prueba === 'Prueba de filtración');
  assert.deepStrictEqual([fil.pasa, fil.no_pasa, fil.aprobacion], [3, 1, 75]);
  const ext = ind.fuera.find((r) => r.characteristic === 'Diámetro externo tapa');
  assert.strictEqual(ext.desviacion, -1);

  // Filtros
  assert.strictEqual((await calcular(db, { molde: 'Colada caliente' })).resumen.lotes, 1);
  assert.strictEqual((await calcular(db, { desde: '2026-11-10' })).resumen.lotes, 2);
  assert.strictEqual((await calcular(db, { hasta: '2026-11-02' })).resumen.lotes, 1);
  assert.strictEqual((await calcular(db, { estado: 'rechazado' })).resumen.lotes, 2);
  // En revisión cuenta en el cumplimiento como producto retenido
  await lote(db, { num: 'A5', code: 'REF01-CF', fecha: '2026-11-12', estado: 'en_revision' });
  const conRev = await calcular(db, {});
  assert.strictEqual(conRev.resumen.en_revision, 1);
  assert.strictEqual(conRev.resumen.cumplimiento, 25);
  assert.deepStrictEqual((({ liberados, rechazados, en_revision, cumplimiento }) => ({ liberados, rechazados, en_revision, cumplimiento }))(conRev.porProducto.find((x) => x.codigo === 'REF01-CF')), { liberados: 1, rechazados: 1, en_revision: 1, cumplimiento: 33.3 });
  assert.match(require('../src/indicadores').csvLotes(conRev.lotes), /;En revisión;/);
  await db.exec("DELETE FROM test_results WHERE lot_id IN (SELECT id FROM lots WHERE lot_number = 'A5')");
  await db.exec("DELETE FROM measurements WHERE sample_id IN (SELECT s.id FROM samples s JOIN lots l ON l.id = s.lot_id WHERE l.lot_number = 'A5')");
  await db.exec("DELETE FROM samples WHERE lot_id IN (SELECT id FROM lots WHERE lot_number = 'A5')");
  await db.exec("DELETE FROM lots WHERE lot_number = 'A5'");
  // Orden de producción: con parte del número basta
  await db.exec("UPDATE lots SET production_order = 'OP-7781' WHERE lot_number IN ('A1', 'A2')");
  await db.exec("UPDATE lots SET production_order = 'OP-7790' WHERE lot_number = 'A3'");
  assert.strictEqual((await calcular(db, { op: ' op-7781 ' })).resumen.lotes, 2);
  assert.strictEqual((await calcular(db, { op: '7790' })).resumen.lotes, 1);
  assert.strictEqual((await calcular(db, { op: 'OP-9999' })).resumen.lotes, 0);
  const prod = (await db.prepare("SELECT id FROM products WHERE code = 'REF04-CF'").get()).id;
  assert.strictEqual((await calcular(db, { producto: String(prod) })).resumen.lecturas_fuera, 1);
  assert.deepStrictEqual(normalizaFiltros({ producto: '1; DROP', molde: 'x', desde: 'ayer' }), { producto: null, molde: '', desde: '', hasta: '', op: '', estado: '' });

  const csv = csvLotes(ind.lotes);
  assert.ok(csv.startsWith('﻿lote;orden_produccion;fecha_produccion'));
  assert.strictEqual(csv.trim().split('\r\n').length, 5);
  assert.strictEqual(semanaDe('2026-11-08'), '2026-11-02');
});

test('indicadores sin lotes', async () => {
  const ind = await calcular(await testDb(), {});
  assert.strictEqual(ind.resumen.lotes, 0);
  assert.strictEqual(ind.resumen.cumplimiento, null);
});
