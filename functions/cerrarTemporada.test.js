import { beforeEach, describe, expect, it, vi } from 'vitest'

const datos = vi.hoisted(() => ({ temporada: null, quinielas: [], escrituras: 0 }))
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => 'timestamp' },
  getFirestore: () => ({
    collection: nombre => ({ doc: id => ({ nombre, id }), where: () => ({ nombre }) }),
    runTransaction: callback => callback({
      get: async ref => {
        if (ref.nombre === 'temporadas') return { data: () => datos.temporada }
        if (ref.nombre === 'predicciones') return {
          docs: [{ id: 'predicción', data: () => ({ nombre: 'Jugador', picks: { 0: 'home' } }) }],
        }
        return {
          empty: datos.quinielas.length === 0,
          size: datos.quinielas.length,
          docs: datos.quinielas.map((q, id) => ({ id: String(id), get: campo => q[campo], data: () => q })),
        }
      },
      update: (_, cambios) => {
        datos.temporada = { ...datos.temporada, ...cambios }
        datos.escrituras++
      },
    }),
  }),
}))
vi.mock('firebase-functions/v2/https', () => ({
  onCall: (_, handler) => handler,
  HttpsError: class extends Error {
    constructor(code, mensaje) { super(mensaje); this.code = code }
  },
}))
vi.mock('firebase-functions/v2/firestore', () => ({
  onDocumentUpdated: (_, handler) => handler,
  onDocumentDeleted: (_, handler) => handler,
}))

import { cerrarTemporada } from './temporadas.js'

const cerrar = (uid = 'dueño') => cerrarTemporada({ auth: { uid }, data: { temporadaId: 'clausura' } })

describe('cierre de la temporada', () => {
  beforeEach(() => {
    datos.temporada = { ownerUid: 'dueño' }
    datos.quinielas = []
    datos.escrituras = 0
  })

  it('requiere al dueño y todas las jornadas finalizadas', async () => {
    await expect(cerrar('tercero')).rejects.toMatchObject({ code: 'permission-denied' })
    await expect(cerrar()).rejects.toMatchObject({ code: 'failed-precondition' })
    datos.quinielas = [{ finalizada: false }]
    await expect(cerrar()).rejects.toMatchObject({ code: 'failed-precondition' })
    expect(datos.escrituras).toBe(0)
  })

  it('recalcula y congela el premio en la misma operación, incluso al reintentar', async () => {
    datos.quinielas = [{
      temporadaId: 'clausura', finalizada: true, cuota: 50, porcentajeTemporada: 20,
      partidos: [{}], resultados: { 0: { local: 2, visitante: 0 } },
    }]
    const resultado = await cerrar()
    expect(datos.temporada).toMatchObject({
      cerradaEn: resultado.cerradaEn, fondoTemporada: 10, premiosFinales: [10],
    })
    datos.quinielas[0].cuota = 100
    await expect(cerrar()).resolves.toEqual(resultado)
    expect(datos.escrituras).toBe(1)
    expect(datos.temporada.premiosFinales).toEqual([10])
  })
})
