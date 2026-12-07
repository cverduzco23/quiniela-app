import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({ sorteo: null, codigos: new Map() }))
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: nombre => ({
      doc: id => ({ nombre, id }),
      where: () => ({ limit: () => ({ nombre }) }),
    }),
    runTransaction: callback => callback({
      get: async ref => {
        if (ref.nombre === 'quinielas') return { empty: true }
        if (ref.nombre === 'codigosSorteoLiguilla') return { exists: store.codigos.has(ref.id) }
        return { data: () => ref.nombre === 'admins' ? { activo: true } : store.sorteo }
      },
      create: (ref, datos) => {
        if (ref.nombre === 'codigosSorteoLiguilla') store.codigos.set(ref.id, datos)
        else store.sorteo = datos
      },
      update: (_, cambios) => { store.sorteo = { ...store.sorteo, ...cambios } },
    }),
  }),
}))
vi.mock('firebase-functions/v2/https', () => ({
  onCall: (_, handler) => handler,
  HttpsError: class extends Error {
    constructor(code, mensaje) { super(mensaje); this.code = code }
  },
}))

import { gestionarSorteoLiguilla } from './sorteoLiguilla.js'

const id = '12345678901234567890'
const equipos = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), nombre: `Equipo ${i + 1}` }))
const jugadores = Array.from({ length: 8 }, (_, i) => ({ nombre: `Jugador ${i + 1}`, pagado: true }))
const borrador = {
  nombre: 'Prueba', cuotaCentavos: 6000,
  torneo: {
    ligaId: 'mex.1', fase: 'Cuartos', edicion: 2027,
    inicio: new Date(Date.now() + 86400_000).toISOString(), equipos,
  },
  jugadores,
}
const ejecutar = (data, uid = 'organizador') => gestionarSorteoLiguilla({ auth: { uid }, data: { id, ...data } })

describe('publicación del Sorteo de Liguilla', () => {
  beforeEach(() => { store.sorteo = null; store.codigos.clear() })

  it('bloquea la lista antes de sortear y devuelve la misma asignación al repetir el cierre', async () => {
    await ejecutar({ accion: 'preparar', revision: 0, borrador })
    expect(store.sorteo.estado).toBe('preparado')
    expect(store.codigos.size).toBe(0)
    await expect(ejecutar({ accion: 'guardar', revision: 1, borrador })).rejects.toMatchObject({ code: 'failed-precondition' })

    await ejecutar({ accion: 'publicar', revision: 1, modo: 'automatico' })
    const publicado = structuredClone(store.sorteo)
    expect(publicado.estado).toBe('publicado')
    expect(publicado.codigoAcceso).toMatch(/^LIG-[A-HJ-NP-Z2-9]{6}$/)
    expect(store.codigos.get(publicado.codigoAcceso)).toEqual({ sorteoId: id })
    expect(new Set(publicado.jugadores.map(jugador => jugador.equipoId)).size).toBe(8)
    await ejecutar({ accion: 'publicar', revision: 1, modo: 'papelitos', asignaciones: equipos.map(equipo => equipo.id) })
    expect(store.sorteo).toEqual(publicado)
    expect(store.codigos.size).toBe(1)
    await expect(ejecutar({ accion: 'guardar', revision: 2, borrador })).rejects.toMatchObject({ code: 'failed-precondition' })
  })

  it('rechaza a otro usuario y publicar después del primer partido', async () => {
    await ejecutar({ accion: 'preparar', revision: 0, borrador })
    await expect(ejecutar({ accion: 'publicar', revision: 1, modo: 'automatico' }, 'otro'))
      .rejects.toMatchObject({ code: 'permission-denied' })
    store.sorteo.torneo = { ...store.sorteo.torneo, inicio: new Date(Date.now() - 1000).toISOString() }
    await expect(ejecutar({ accion: 'publicar', revision: 1, modo: 'automatico' }))
      .rejects.toMatchObject({ code: 'failed-precondition' })
  })

  it('da un código a un sorteo publicado antes del cambio sin alterar los equipos asignados', async () => {
    const asignados = jugadores.map((jugador, i) => ({ nombre: jugador.nombre, equipoId: equipos[i].id }))
    store.sorteo = { ...borrador, ownerUid: 'organizador', jugadores: asignados, estado: 'publicado', revision: 2 }
    await ejecutar({ accion: 'codigo', revision: 2 })
    expect(store.sorteo.jugadores).toEqual(asignados)
    expect(store.codigos.get(store.sorteo.codigoAcceso)).toEqual({ sorteoId: id })
  })

})
