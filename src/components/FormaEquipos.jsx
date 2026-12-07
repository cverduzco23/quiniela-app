import { useId, useState } from 'react'
import { esLigaESPN } from '../utils/espn'
import { cargarMesFormaEquipos, consultarFormaEquipos, rondaEliminatoria } from '../utils/formaEquipos'

const fechaCorta = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric', month: 'short', timeZone: 'America/Mexico_City',
})

const marcador = goles => goles.join('–')

export function FormaEquipos({ partido, cacheRef }) {
  const id = useId()
  const [abierta, setAbierta] = useState(false)
  const [datos, setDatos] = useState(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState(false)
  if (!esLigaESPN(partido.ligaId) || !partido.hora) return null

  const cargar = async () => {
    if (cargando) return
    setCargando(true)
    setError(false)
    try {
      setDatos(await consultarFormaEquipos(partido, (liga, mes) => cargarMesFormaEquipos(cacheRef.current, liga, mes)))
    } catch {
      setError(true)
    } finally {
      setCargando(false)
    }
  }

  const ronda = datos?.ronda ?? rondaEliminatoria(partido.faseESPN)
  const titulo = ronda === 2 ? 'Cómo llegaron a la final' : ronda ? 'Camino en la eliminatoria' : 'Resultados recientes de los equipos'
  return (
    <section className="pred-team-form">
      <button type="button" className="pred-standings-toggle" aria-expanded={abierta} aria-controls={id}
        onClick={() => {
          setAbierta(!abierta)
          if (!abierta && !datos && !error) void cargar()
        }}>
        <span>{titulo}</span>
        <svg className="pred-standings-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div id={id} className={`app-collapsible-panel${abierta ? ' is-open' : ''}`} inert={!abierta}>
        <div>
          <div className="pred-team-form-content" aria-busy={cargando}>
            {cargando && <p role="status">Consultando resultados en ESPN…</p>}
            {error && (
              <div className="pred-standings-message">
                <p role="status">No se pudieron consultar los resultados.</p>
                <button type="button" onClick={() => void cargar()}>Reintentar</button>
              </div>
            )}
            {datos && (
              <>
                <div className="pred-team-form-grid">
                  {datos.equipos.map(equipo => (
                    <div key={equipo.lado} className="pred-team-form-team">
                      <h3>{equipo.escudo && <img src={equipo.escudo} alt="" width="20" height="20" />} {equipo.nombre}</h3>
                      <p className="pred-standings-meta">{equipo.etiqueta}</p>
                      {equipo.resultados.length ? (
                        <ul>
                          {equipo.resultados.map(r => (
                            <li key={r.id}>
                              <div>
                                <span>{r.esLocal ? 'vs.' : 'Visita a'} {r.rival}</span>
                                <small>
                                  {r.idaVuelta && r.juego === 1 && 'Ida · '}
                                  {r.idaVuelta && r.juego === 2 && 'Vuelta · '}
                                  <time dateTime={r.fecha}>{fechaCorta.format(new Date(r.fecha))}</time>
                                </small>
                              </div>
                              <div className="pred-team-form-score">
                                <strong>{marcador([r.goles, r.enContra])}</strong>
                                {r.penales && <small>Penales {marcador(r.penales)}</small>}
                              </div>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="pred-standings-meta">Sin resultados recientes en este torneo.</p>}
                      {equipo.global && <p className="pred-team-form-global">Global <strong>{marcador(equipo.global)}</strong></p>}
                    </div>
                  ))}
                </div>
                <p className="pred-standings-meta">Fuente ESPN</p>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
