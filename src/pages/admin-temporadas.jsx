import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { onAuthStateChanged } from 'firebase/auth'
import { collection, doc, onSnapshot, query, updateDoc, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { auth, db, functions } from '../firebase'
import { useDialog } from '../components/Dialogs'
import { MarcoSorteo } from '../components/SorteoLiguilla'
import { PorcentajeTemporadaInput, RepartoTemporada, validarPorcentajeTemporada } from '../components/TemporadaCampos'
import { formatearMXN } from '../utils/premios'

const cerrarTemporadaFn = httpsCallable(functions, 'cerrarTemporada')
const eliminarTemporadaFn = httpsCallable(functions, 'eliminarTemporadaVacia')

function estadoTemporada(t) {
  if (t.cerradaEn) return { texto: 'Cerrada', clase: 'is-out' }
  const jugadas = t.jornadasJugadas ?? 0
  const total = t.totalQuinielas ?? 0
  if (total > 0 && jugadas === total) return { texto: 'Lista para cerrar', clase: 'is-winner' }
  return { texto: 'En curso', clase: '' }
}

// La temporada solo se puede cerrar cuando todas sus jornadas terminaron;
// la Cloud Function lo vuelve a validar.
function motivoNoCerrar(t) {
  const jugadas = t.jornadasJugadas ?? 0
  const total = t.totalQuinielas ?? 0
  if (total === 0) return 'Todavía no tiene jornadas vinculadas.'
  if (jugadas < total) return `Faltan ${total - jugadas} jornada${total - jugadas === 1 ? '' : 's'} por finalizar.`
  return ''
}

function DetalleTemporada({ temporada, ocupado, ejecutar }) {
  const [nombre, setNombre] = useState(temporada.nombre ?? '')
  const [porcentaje, setPorcentaje] = useState(String(temporada.porcentajeTemporada ?? 0))
  const tabla = temporada.tabla ?? []
  const lider = tabla[0]
  const cerrada = Boolean(temporada.cerradaEn)
  const total = temporada.totalQuinielas ?? 0
  const motivo = motivoNoCerrar(temporada)
  const nombreLimpio = nombre.trim()
  const cambioNombre = nombreLimpio !== temporada.nombre
  const cambioPorcentaje = porcentaje !== String(temporada.porcentajeTemporada ?? 0)

  return (
    <>
      <header className="sorteo-header sorteo-header-actions">
        <div>
          <p>Temporada · {estadoTemporada(temporada).texto}</p>
          <h1>{temporada.nombre}</h1>
        </div>
        <Link className="sorteo-button" to={`/temporada/${temporada.id}`}>Ver tabla general</Link>
      </header>

      <section className="sorteo-card">
        <div className="temporada-admin-stats">
          <div><span>Jornadas</span><strong>{temporada.jornadasJugadas ?? 0}/{total}</strong></div>
          <div><span>Jugadores</span><strong>{tabla.length}</strong></div>
          <div><span>Fondo de temporada</span><strong>{formatearMXN(temporada.fondoTemporada ?? 0)}</strong></div>
          <div><span>Líder</span><strong>{lider ? `${lider.nombre} · ${lider.puntos} pts` : '—'}</strong></div>
        </div>
      </section>

      <section className="sorteo-card">
        <h2>Nombre</h2>
        <div className="sorteo-field">
          <label htmlFor="temporada-nombre">Nombre de la temporada</label>
          <input id="temporada-nombre" type="text" maxLength={60} value={nombre}
            disabled={ocupado} onChange={e => setNombre(e.target.value)} />
        </div>
        <div className="sorteo-actions">
          <button className="sorteo-button" type="button"
            disabled={ocupado || !cambioNombre || nombreLimpio.length < 2}
            onClick={() => ejecutar('nombre', { nombre: nombreLimpio })}>Guardar nombre</button>
        </div>
      </section>

      {!cerrada && (
        <section className="sorteo-card">
          <h2>Reparto de cuotas</h2>
          <PorcentajeTemporadaInput id="temporada-porcentaje" value={porcentaje} onChange={setPorcentaje} />
          <RepartoTemporada id="temporada-porcentaje" value={porcentaje} />
          <p className="sorteo-muted">El cambio aplica a las quinielas que se creen después.</p>
          <div className="sorteo-actions">
            <button className="sorteo-button" type="button" disabled={ocupado || !cambioPorcentaje}
              onClick={() => ejecutar('porcentaje', { valor: porcentaje })}>Guardar reparto</button>
          </div>
        </section>
      )}

      <section className="sorteo-card">
        <h2>{cerrada ? 'Temporada cerrada' : total === 0 ? 'Eliminar temporada' : 'Cerrar temporada'}</h2>
        {cerrada ? (
          <p className="sorteo-muted">La clasificación y los premios ya son definitivos.</p>
        ) : total === 0 ? (
          <>
            <p className="sorteo-muted">No tiene jornadas vinculadas, así que se puede eliminar.</p>
            <div className="sorteo-actions">
              <button className="sorteo-button" type="button" disabled={ocupado}
                onClick={() => ejecutar('eliminar')}>Eliminar temporada</button>
            </div>
          </>
        ) : (
          <>
            <p className="sorteo-muted">
              {motivo || 'Todas las jornadas terminaron. Al cerrarla, la clasificación y el premio de temporada quedan definitivos y ya no se pueden agregar jornadas.'}
            </p>
            <div className="sorteo-actions">
              <button className="sorteo-button is-primary" type="button" disabled={ocupado || Boolean(motivo)}
                onClick={() => ejecutar('cerrar')}>Cerrar temporada</button>
            </div>
          </>
        )}
      </section>
    </>
  )
}

export default function AdminTemporadas() {
  const [usuario, setUsuario] = useState(undefined)
  const [lectura, setLectura] = useState(null)
  const [intento, setIntento] = useState(0)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState('')
  const [params] = useSearchParams()
  const navegar = useNavigate()
  const { confirmar } = useDialog()

  useEffect(() => onAuthStateChanged(auth, user => setUsuario(user?.uid ?? null)), [])
  useEffect(() => {
    if (!usuario) return
    const consulta = query(collection(db, 'temporadas'), where('ownerUid', '==', usuario))
    return onSnapshot(consulta, { includeMetadataChanges: true }, snap => {
      if (snap.metadata.fromCache) return
      const temporadas = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(b.creada ?? '').localeCompare(String(a.creada ?? '')))
      setLectura({ usuario, intento, temporadas })
    }, error => setLectura({ usuario, intento, error: error.code || 'unknown' }))
  }, [usuario, intento])

  const resultado = lectura?.usuario === usuario && lectura?.intento === intento ? lectura : null
  const temporadas = resultado?.temporadas
  const seleccionado = params.get('id')
  const temporada = temporadas?.find(t => t.id === seleccionado)
  const avisoLectura = resultado?.error && (
    <div className="sorteo-list-error">
      <p className="sorteo-muted" role="status">No pudimos consultar tus temporadas. Reintenta en un momento.</p>
      <button className="sorteo-button" type="button" onClick={() => setIntento(prev => prev + 1)}>Reintentar</button>
    </div>
  )

  const ejecutar = async (accion, datos = {}) => {
    if (ocupado || !temporada) return
    setOcupado(true)
    setAviso('')
    try {
      if (accion === 'nombre') {
        await updateDoc(doc(db, 'temporadas', temporada.id), { nombre: datos.nombre })
        setAviso('Nombre guardado.')
      } else if (accion === 'porcentaje') {
        const porcentajeTemporada = validarPorcentajeTemporada(datos.valor)
        await updateDoc(doc(db, 'temporadas', temporada.id), { porcentajeTemporada })
        setAviso('Reparto guardado.')
      } else if (accion === 'cerrar') {
        if (!(await confirmar(`¿Cerrar «${temporada.nombre}»? La clasificación y el premio quedarán definitivos. Ya no podrás agregar jornadas a esta temporada.`, {
          titulo: 'Cerrar temporada', confirmar: 'Cerrar temporada', peligro: true,
        }))) return
        await cerrarTemporadaFn({ temporadaId: temporada.id })
        setAviso('Temporada cerrada. El resultado definitivo ya se ve en la tabla general.')
      } else if (accion === 'eliminar') {
        if (!(await confirmar(`¿Eliminar «${temporada.nombre}»? Esta acción no se puede deshacer.`, {
          titulo: 'Eliminar temporada', confirmar: 'Eliminar temporada', peligro: true,
        }))) return
        await eliminarTemporadaFn({ temporadaId: temporada.id })
        navegar('/admin/temporadas', { replace: true })
      }
    } catch (e) {
      setAviso(e?.code === 'app/temporada-porcentaje'
        ? 'Escribe un porcentaje entero entre 0 y 99.'
        : e?.code === 'functions/failed-precondition'
          ? (accion === 'eliminar'
            ? 'La temporada tiene quinielas vinculadas. Solo se pueden eliminar temporadas vacías.'
            : 'Para cerrar la temporada, debe haber al menos una jornada y todas deben estar finalizadas.')
          : 'No se pudo guardar el cambio. Intenta de nuevo.')
    } finally {
      setOcupado(false)
    }
  }

  return (
    <MarcoSorteo volver={seleccionado ? '/admin/temporadas' : '/admin'} etiquetaVolver={seleccionado ? 'Volver a mis temporadas' : 'Volver al panel de administración'}>
      {usuario === undefined ? <p role="status">Cargando sesión…</p>
        : !usuario ? <p className="sorteo-card">Inicia sesión desde el <Link to="/admin">panel de organizadores</Link>.</p>
          : !seleccionado ? (
              <>
                <header className="sorteo-header">
                  <div>
                    <p>Panel de organizadores</p>
                    <h1>Temporadas</h1>
                  </div>
                </header>
                <section className="sorteo-card">
                  <h2>Mis temporadas</h2>
                  {avisoLectura || (!temporadas ? <p className="sorteo-muted" role="status">Consultando temporadas…</p>
                    : temporadas.length ? (
                    <ul className="sorteo-list">
                      {temporadas.map(item => {
                        const estado = estadoTemporada(item)
                        return (
                          <li key={item.id}>
                            <Link to={`?id=${item.id}`}>
                              <strong>{item.nombre}</strong>
                              <span>
                                <span className={`sorteo-status ${estado.clase}`}>{estado.texto}</span>
                                {' '}{item.jornadasJugadas ?? 0}/{item.totalQuinielas ?? 0} jornadas →
                              </span>
                            </Link>
                          </li>
                        )
                      })}
                    </ul>
                  ) : <p className="sorteo-muted">Todavía no tienes temporadas. Se crean al crear una quiniela.</p>)}
                </section>
              </>
            ) : temporada ? (
              <DetalleTemporada key={`${temporada.id}:${temporada.nombre}:${temporada.porcentajeTemporada ?? 0}`}
                {...{ temporada, ocupado, ejecutar }} />
            ) : <section className="sorteo-card">
              {avisoLectura || <p role="status">{temporadas ? 'No se encontró la temporada.' : 'Consultando temporada…'}</p>}
            </section>}
      {ocupado && <p role="status" className="sorteo-muted">Procesando…</p>}
      {aviso && <p role="status" className="sorteo-message">{aviso}</p>}
    </MarcoSorteo>
  )
}
