import { describe, expect, it } from 'vitest'
import { asignacionesSorteo, validarBorradorSorteo } from './sorteoLiguillaDatos.js'

const equipos = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), nombre: `Equipo ${i + 1}` }))
const jugadores = Array.from({ length: 8 }, (_, i) => ({ nombre: `Jugador ${i + 1}`, pagado: true }))
const borrador = {
  nombre: 'Sorteo de prueba',
  cuotaCentavos: 12550,
  torneo: { ligaId: 'mex.1', fase: 'Apertura', edicion: 2027, inicio: '2027-11-25T01:00:00Z', equipos },
  jugadores,
}

describe('Sorteo de Liguilla', () => {
  it('admite una cuota configurable con centavos y exige confirmar los ocho pagos al cerrar la lista', () => {
    expect(validarBorradorSorteo(borrador, true).cuotaCentavos).toBe(12550)
    const incompleto = { ...borrador, jugadores: [...jugadores.slice(0, 7), { ...jugadores[7], pagado: false }] }
    expect(validarBorradorSorteo(incompleto).jugadores[7].pagado).toBe(false)
    expect(() => validarBorradorSorteo(incompleto, true)).toThrow(/cuota confirmada/)
  })

  it('registra el sorteo con papelitos en el orden capturado y rechaza equipos repetidos o ajenos', () => {
    const ids = equipos.map(equipo => equipo.id).reverse()
    const resultado = asignacionesSorteo(jugadores, equipos, 'papelitos', ids)
    expect(resultado.map(jugador => jugador.equipoId)).toEqual(ids)
    expect(resultado[0]).toEqual({ nombre: jugadores[0].nombre, equipoId: ids[0] })
    expect(() => asignacionesSorteo(jugadores, equipos, 'papelitos', [...ids.slice(0, 7), ids[0]])).toThrow()
    expect(() => asignacionesSorteo(jugadores, equipos, 'papelitos', [...ids.slice(0, 7), '99'])).toThrow()
  })

  it('usa un sorteo de servidor para repartir cada equipo una vez', () => {
    const limites = []
    const resultado = asignacionesSorteo(jugadores, equipos, 'automatico', null, limite => {
      limites.push(limite)
      return 0
    })
    expect(limites).toEqual([8, 7, 6, 5, 4, 3, 2])
    expect(resultado.map(jugador => jugador.equipoId)).toEqual(['2', '3', '4', '5', '6', '7', '8', '1'])
  })

  it.each([4, 2])('valida %s cupos en ambos métodos de sorteo', ronda => {
    const inscritos = jugadores.slice(0, ronda)
    const clubes = equipos.slice(0, ronda)
    const datos = { ...borrador, ronda, torneo: { ...borrador.torneo, ronda, equipos: clubes }, jugadores: inscritos }
    expect(validarBorradorSorteo(datos, true)).toMatchObject({ ronda })
    expect(() => validarBorradorSorteo({ ...datos, torneo: borrador.torneo }, true)).toThrow(/ronda seleccionada/)
    const ids = clubes.map(equipo => equipo.id)
    expect(asignacionesSorteo(inscritos, clubes, 'papelitos', ids)).toHaveLength(ronda)
    const automatico = asignacionesSorteo(inscritos, clubes, 'automatico', null, () => 0)
    expect(new Set(automatico.map(jugador => jugador.equipoId))).toEqual(new Set(ids))
  })

})
