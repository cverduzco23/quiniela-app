import { useId, useState } from 'react'
import { collection, getDocs, query, orderBy, limit } from 'firebase/firestore'
import { db } from '../firebase'

const marcador = r => !r ? 'Sin resultado' : r.cancelado ? 'Cancelado' : `${r.local}–${r.visitante}`

export function HistorialResultados({ quiniela }) {
  const panelId = useId()
  const [abierto, setAbierto] = useState(false)
  const [datos, setDatos] = useState(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')
  const cargar = async () => {
    setCargando(true)
    setError('')
    try {
      const base = collection(db, 'quinielas', quiniela.id, 'historialResultados')
      const [historial, revisiones] = await Promise.all([
        getDocs(query(base, orderBy('fecha', 'desc'), limit(20))),
        getDocs(collection(db, 'quinielas', quiniela.id, 'revisionResultados')),
      ])
      setDatos({ historial: historial.docs.map(d => ({ id: d.id, ...d.data() })),
        revisiones: revisiones.docs.map(d => ({ id: d.id, ...d.data() })) })
    } catch {
      setError('No se pudo cargar el historial. Intenta de nuevo.')
    } finally { setCargando(false) }
  }
  return (
    <section className="admin-score-history">
      <button
        type="button"
        className="admin-score-history-toggle"
        aria-expanded={abierto}
        aria-controls={panelId}
        onClick={() => {
          setAbierto(!abierto)
          if (!abierto && !datos && !cargando && !error) void cargar()
        }}
      >
        <span>Historial de marcadores</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div id={panelId} className={`app-collapsible-panel${abierto ? ' is-open' : ''}`} inert={!abierto}>
        <div>
          <div className="admin-score-history-content" aria-busy={cargando}>
            {cargando && <p role="status">Cargando historial…</p>}
            {error && <p role="alert">{error}</p>}
            {datos && (
              <>
                {datos.revisiones.map(r => {
                  const p = quiniela.partidos?.[r.id]
                  return (
                    <p key={r.id} className="admin-score-history-review">
                      {p?.local} vs {p?.visitante}: guardado {marcador(r.anterior)}, ESPN {marcador(r.propuesto)}.
                      {' '}{r.estado === 'revisar'
                        ? 'Requiere revisión del organizador: no conocemos el origen del marcador guardado.'
                        : 'Esperando una segunda confirmación antes de corregirlo.'}
                    </p>
                  )
                })}
                {datos.historial.length === 0 ? (
                  <p>No hay cambios registrados todavía.</p>
                ) : (
                  <>
                    <p>Últimos 20 registros. Los cambios anteriores a la activación del historial pueden no estar disponibles.</p>
                    <ul>
                      {datos.historial.map(e => (
                        <li key={e.id}>
                          <time dateTime={e.fecha}>
                            {new Date(e.fecha).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })} (CDMX)
                          </time>
                          {(e.cambios ?? [e]).map(c => {
                            const p = e.partidos?.find(p => String(p.indice) === String(c.indice))?.partido ?? quiniela.partidos?.[c.indice]
                            return (
                              <p key={c.indice}>
                                {p?.local ?? 'Partido'}{p?.visitante && ` vs ${p.visitante}`} ·{' '}
                                <strong>{marcador(c.anterior)} → {marcador(c.nuevo)}</strong>
                              </p>
                            )
                          })}
                          {e.motivo && <small>{e.motivo}</small>}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
            {(datos || error) && (
              <button type="button" onClick={cargar} disabled={cargando}>
                {error ? 'Reintentar' : 'Actualizar historial'}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
