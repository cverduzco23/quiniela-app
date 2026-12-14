import { describe, it, expect } from 'vitest'
import { normalizarMarcador, marcadorFinalSummary, decidirReconciliacion, indicesParaReconciliar, cambiosResultados } from './reconciliacion.js'
const anterior = { local: '1', visitante: '1', resultado: 'draw', fuente: 'espn' }
const oficial = { local: '0', visitante: '1', resultado: 'away' }
const ahora = Date.parse('2026-10-26T20:00:00Z')
const pendiente = { espnId: '401876925', anterior, propuesto: oficial, primeraVez: '2026-10-26T19:30:00Z' }
describe('reconciliación de finales', () => {
  it('MXJ14: requiere dos observaciones separadas para corregir 1–1 a 0–1', () => {
    expect(decidirReconciliacion(anterior, oficial, null, ahora)).toBe('confirmar')
    expect(decidirReconciliacion(anterior, oficial, pendiente, ahora)).toBe('corregir')
    expect(decidirReconciliacion(anterior, oficial, { ...pendiente, primeraVez: new Date(ahora).toISOString() }, ahora)).toBe('confirmar')
  })
  it('reinicia la confirmación si cambia ESPN o el resultado guardado', () => {
    expect(decidirReconciliacion(anterior, { local: '0', visitante: '2' }, pendiente, ahora)).toBe('confirmar')
    expect(decidirReconciliacion({ ...anterior, local: '2' }, oficial, pendiente, ahora)).toBe('confirmar')
  })
  it('no sobreescribe ajustes manuales ni resultados de origen desconocido', () => {
    expect(decidirReconciliacion({ ...anterior, fuente: 'manual' }, oficial, pendiente, ahora)).toBe('ignorar')
    expect(decidirReconciliacion({ ...anterior, fuente: undefined }, oficial, pendiente, ahora)).toBe('revisar')
  })
  it('ignora respuestas incompletas, suspensiones y otro ID', () => {
    const d = { header: { id: '1', competitions: [{ status: { type: { state: 'post', completed: true, name: 'STATUS_FULL_TIME' } }, competitors: [{ homeAway: 'home', score: '0' }, { homeAway: 'away', score: '1' }] }] } }
    expect(marcadorFinalSummary(d, '1')).toEqual(oficial)
    expect(marcadorFinalSummary(d, '2')).toBeNull()
    d.header.competitions[0].status.type.completed = false
    expect(marcadorFinalSummary(d, '1')).toBeNull()
    for (const v of [null, '', 'abc', -1, 1.5]) expect(normalizarMarcador({ local: v, visitante: 1 })).toBeNull()
  })
  it('revisa quinielas finalizadas, pero no resultados manuales ni partidos antiguos', () => {
    const p = { espnId: '1', ligaId: 'mex.1', hora: '2026-10-25T01:00:00Z' }
    const q = { finalizada: true, partidos: [p, p, { ...p, hora: '2026-10-01' }], resultados: { 0: anterior, 1: { ...anterior, fuente: 'manual' }, 2: anterior } }
    expect(indicesParaReconciliar(q, ahora)).toEqual([0])
  })
  it('final Liga MX: corrige el 1-0 de los 90 minutos al 2-1 tras prórroga, sin sumar el 4-5 de penales', () => {
    const d = { header: { id: '401938872', competitions: [{
      status: { type: { state: 'post', completed: true, name: 'STATUS_FINAL_PEN' } },
      competitors: [
        { homeAway: 'home', score: '2', shootoutScore: 4, linescores: [{ displayValue: '0' }, { displayValue: '1' }, { displayValue: '0' }, { displayValue: '1' }, { displayValue: '4' }] },
        { homeAway: 'away', score: '1', shootoutScore: 5, linescores: [{ displayValue: '0' }, { displayValue: '0' }, { displayValue: '0' }, { displayValue: '1' }, { displayValue: '5' }] },
      ],
    }] } }
    const final = marcadorFinalSummary(d, '401938872')
    expect(final).toEqual({ local: '2', visitante: '1', resultado: 'home' })
    const guardado = { local: '1', visitante: '0', resultado: 'home', fuente: 'espn' }
    expect(decidirReconciliacion(guardado, final, null, ahora)).toBe('confirmar')
    expect(decidirReconciliacion(guardado, final, {
      espnId: '401938872', anterior: guardado, propuesto: final, primeraVez: new Date(ahora - 120000).toISOString(),
    }, ahora)).toBe('corregir')
    d.header.competitions[0].status.type.name = 'STATUS_FINAL_AET'
    expect(marcadorFinalSummary(d, '401938872')).toEqual(final)
  })
  it('no toma el final de los 90 minutos o de la prórroga como final mientras el juego continúa', () => {
    for (const name of ['STATUS_END_OF_REGULATION', 'STATUS_END_OF_EXTRATIME', 'STATUS_SHOOTOUT', 'STATUS_FINAL_ABANDONED', 'STATUS_SUSPENDED']) {
      const d = { header: { id: '1', competitions: [{
        status: { type: { state: 'post', completed: true, name } },
        competitors: [{ homeAway: 'home', score: '1' }, { homeAway: 'away', score: '0' }],
      }] } }
      expect(marcadorFinalSummary(d, '1')).toBeNull()
    }
  })
  it('audita altas, correcciones y borrados, pero no cambios solo de metadatos', () => {
    expect(cambiosResultados({ 0: anterior }, { 0: { ...anterior, verificadoEn: 'hoy' } })).toEqual([])
    expect(cambiosResultados({ 0: anterior }, { 0: oficial })).toEqual([{ indice: '0', anterior, nuevo: oficial }])
    expect(cambiosResultados({}, { 0: oficial })[0].anterior).toBeNull()
    expect(cambiosResultados({ 0: oficial }, {})[0].nuevo).toBeNull()
  })
})
