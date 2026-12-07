import { randomInt } from 'node:crypto'
import { onCall, HttpsError } from 'firebase-functions/v2/https'
import { getFirestore } from 'firebase-admin/firestore'
import { ALFABETO_CODIGO_SORTEO, LONGITUD_CODIGO_SORTEO } from './codigoSorteo.js'
import { asignacionesSorteo, validarBorradorSorteo } from './sorteoLiguillaDatos.js'

function verificarInicio(torneo) {
  if (Date.parse(torneo.inicio) <= Date.now()) {
    throw new HttpsError('failed-precondition', 'La ronda de inicio ya comenzó.')
  }
}

const SUPER_ADMIN = 'w6uc7cHowgM4Pmsya4bUHt1G3Pu2'

async function reservarCodigoSorteo(db, tx, sorteoId) {
  for (let intento = 0; intento < 5; intento++) {
    const sufijo = Array.from({ length: LONGITUD_CODIGO_SORTEO },
      () => ALFABETO_CODIGO_SORTEO[randomInt(ALFABETO_CODIGO_SORTEO.length)]).join('')
    const codigo = `LIG-${sufijo}`
    const ref = db.collection('codigosSorteoLiguilla').doc(codigo)
    const reservado = await tx.get(ref)
    if (reservado.exists) continue
    const quiniela = await tx.get(db.collection('quinielas').where('codigoAccesoLower', '==', codigo.toLowerCase()).limit(1))
    if (!quiniela.empty) continue
    tx.create(ref, { sorteoId })
    return codigo
  }
  throw new HttpsError('resource-exhausted', 'No se pudo reservar un código. Intenta de nuevo.')
}

export const gestionarSorteoLiguilla = onCall({ region: 'us-central1' }, async request => {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Inicia sesión en el panel de organizadores.')
  const { id, accion, revision, borrador, modo, asignaciones, equipoId } = request.data ?? {}
  if (typeof id !== 'string' || !/^[A-Za-z0-9]{20}$/.test(id) ||
    !['guardar', 'preparar', 'publicar', 'codigo', 'campeon', 'entregar'].includes(accion)) {
    throw new HttpsError('invalid-argument', 'La operación del sorteo no es válida.')
  }
  const db = getFirestore()
  const ref = db.collection('sorteosLiguilla').doc(id)

  try {
    return await db.runTransaction(async tx => {
      const snap = await tx.get(ref)
      const sorteo = snap.data()
      const fecha = new Date().toISOString()

      if (!sorteo) {
        if (!['guardar', 'preparar'].includes(accion) || revision !== 0) {
          throw new HttpsError('not-found', 'Este sorteo no existe.')
        }
        if (uid !== SUPER_ADMIN) {
          const admin = await tx.get(db.collection('admins').doc(uid))
          if (admin.data()?.activo !== true) {
            throw new HttpsError('permission-denied', 'Solo los organizadores activos pueden crear sorteos.')
          }
        }
        const preparar = accion === 'preparar'
        const datos = validarBorradorSorteo(borrador, preparar)
        if (preparar) verificarInicio(datos.torneo)
        tx.create(ref, { ...datos, ownerUid: uid, estado: preparar ? 'preparado' : 'borrador', revision: 1, creadoEn: fecha })
        return { id, revision: 1 }
      }

      if (sorteo.ownerUid !== uid) throw new HttpsError('permission-denied', 'Este sorteo pertenece a otro organizador.')
      if (revision === 0 && (accion === 'guardar' && sorteo.estado === 'borrador' ||
        accion === 'preparar' && sorteo.estado === 'preparado')) return { id, revision: sorteo.revision }
      if ((accion === 'publicar' || accion === 'codigo') && sorteo.estado === 'publicado') {
        if (sorteo.codigoAcceso) return { id, revision: sorteo.revision }
        const codigoAcceso = await reservarCodigoSorteo(db, tx, id)
        const revision = sorteo.revision + 1
        tx.update(ref, { codigoAcceso, revision })
        return { id, revision }
      }
      if (accion === 'entregar' && sorteo.premioEntregadoEn) return { id, revision: sorteo.revision }
      if (revision !== sorteo.revision) {
        throw new HttpsError('aborted', 'El sorteo cambió en otra sesión. Revisa su estado e inténtalo de nuevo.')
      }

      const siguienteRevision = revision + 1
      let cambios
      if (accion === 'guardar' && sorteo.estado === 'borrador') {
        cambios = validarBorradorSorteo(borrador)
      } else if (accion === 'preparar' && sorteo.estado === 'borrador') {
        const datos = validarBorradorSorteo(borrador, true)
        verificarInicio(datos.torneo)
        cambios = { ...datos, estado: 'preparado' }
      } else if (accion === 'publicar' && sorteo.estado === 'preparado') {
        verificarInicio(sorteo.torneo)
        const datos = validarBorradorSorteo(sorteo, true)
        const jugadores = asignacionesSorteo(datos.jugadores, datos.torneo.equipos, modo, asignaciones)
        const codigoAcceso = await reservarCodigoSorteo(db, tx, id)
        cambios = { estado: 'publicado', modo, jugadores, cerradoEn: fecha, codigoAcceso }
      } else if (accion === 'campeon' && sorteo.estado === 'publicado' && !sorteo.premioEntregadoEn &&
        sorteo.torneo.equipos.some(equipo => equipo.id === equipoId)) {
        if (Date.parse(sorteo.torneo.inicio) > Date.now()) {
          throw new HttpsError('failed-precondition', 'El torneo todavía no comienza.')
        }
        cambios = { campeonId: equipoId }
      } else if (accion === 'entregar' && sorteo.estado === 'publicado' && sorteo.campeonId) {
        cambios = { premioEntregadoEn: fecha }
      } else {
        throw new HttpsError('failed-precondition', 'Esta acción no está disponible en el estado actual del sorteo.')
      }

      tx.update(ref, { ...cambios, revision: siguienteRevision })
      return { id, revision: siguienteRevision }
    })
  } catch (error) {
    if (error.code === 'sorteo-datos-invalidos') throw new HttpsError('invalid-argument', error.message)
    throw error
  }
})
