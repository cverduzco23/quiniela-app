import { useId, useState } from 'react'
import { esLigaESPN, fetchTablaESPN, indiceGrupoESPN } from '../utils/espn'

import { cargarMesFormaEquipos, consultarCalendarioForma, ultimosCincoPorEquipo } from '../utils/formaEquipos'

const VIGENCIA_TABLA_MS = 5 * 60 * 1000

function Racha({ resultados }) {
  if (!resultados?.length) return '—'
  return (
    <span className="pred-standings-streak">
      {resultados.slice().reverse().map(r => {
        const letra = r.goles > r.enContra ? 'G' : r.goles < r.enContra ? 'P' : 'E'
        const descripcion = { G: 'Ganó', E: 'Empató', P: 'Perdió' }[letra]
        const detalle = `${descripcion} ${r.goles}–${r.enContra} contra ${r.rival}`
        return (
          <span key={r.id} className={`is-${letra.toLowerCase()}`} role="img" aria-label={detalle} title={detalle}>
            {letra}
          </span>
        )
      })}
    </span>
  )
}

function Posiciones({ grupo, torneo, rachas }) {
  return (
    <>
      <p className="pred-standings-meta pred-standings-scroll-hint">Desliza para ver todas las columnas.</p>
      <div className="pred-standings-scroll" tabIndex={0} role="region" aria-label="Posiciones y últimos resultados">
        <table className="pred-standings-table" aria-label={grupo.nombre || torneo || 'Tabla de posiciones'}>
          <thead>
            <tr>
              <th scope="col" aria-label="Posición">Pos.</th>
              <th scope="col">Equipo</th>
              <th scope="col" aria-label="Partidos jugados">PJ</th>
              <th scope="col" aria-label="Diferencia de goles">DG</th>
              <th scope="col" aria-label="Puntos">Pts.</th>
              <th scope="col" aria-label="Últimos cinco partidos">Últ. 5</th>
            </tr>
          </thead>
          <tbody>
            {grupo.equipos.map((equipo, indice) => (
              <tr key={`${equipo.nombre}-${indice}`}>
                <td>{equipo.posicion ?? indice + 1}</td>
                <th scope="row">
                  <div className="pred-standings-team">
                    {equipo.escudo && (
                      <img src={equipo.escudo} alt="" width="20" height="20" loading="lazy"
                        onError={e => { e.currentTarget.hidden = true }} />
                    )}
                    <span>{equipo.nombre}</span>
                  </div>
                </th>
                <td>{equipo.jugados ?? '—'}</td>
                <td>{equipo.diferencia ?? '—'}</td>
                <td><strong>{equipo.puntos ?? '—'}</strong></td>
                <td><Racha resultados={rachas?.get(equipo.id ?? equipo.nombre)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

export function TablaTorneo({ partidos, cardStyle, cacheRef }) {
  const id = useId()
  const torneos = new Map()
  for (const partido of partidos) {
    if (!esLigaESPN(partido.ligaId)) continue
    if (!torneos.has(partido.ligaId)) torneos.set(partido.ligaId, [])
    torneos.get(partido.ligaId).push(partido)
  }

  const [abierta, setAbierta] = useState(false)
  const [seleccion, setSeleccion] = useState('')
  const [tablas, setTablas] = useState({})
  const [indices, setIndices] = useState({})

  if (torneos.size === 0) return null
  const liga = torneos.has(seleccion) ? seleccion : torneos.keys().next().value
  const tabla = tablas[liga]
  const grupos = tabla?.grupos ?? []
  const indice = indices[liga] ?? tabla?.indiceInicial ?? 0
  const grupo = grupos[indice] ?? grupos[0]

  const cargar = async ligaId => {
    const anterior = tablas[ligaId]
    if (anterior?.cargando || Date.now() - (anterior?.consultada ?? 0) < VIGENCIA_TABLA_MS) return
    setTablas(prev => ({ ...prev, [ligaId]: { ...anterior, cargando: true, error: false } }))
    try {
      const datos = await fetchTablaESPN(ligaId)
      const partidosTorneo = torneos.get(ligaId)
      const indiceInicial = indiceGrupoESPN(datos.grupos, partidosTorneo)
      const hayTabla = datos.grupos.length > 0
      setTablas(prev => ({
        ...prev,
        [ligaId]: { ...datos, indiceInicial, consultada: Date.now(), cargandoRachas: hayTabla },
      }))
      if (hayTabla) {
        const equipos = datos.grupos.flatMap(grupo => grupo.equipos)
        const primerPartido = partidosTorneo.filter(p => p.hora)
          .sort((a, b) => a.hora.localeCompare(b.hora))[0]
        if (primerPartido) {
          try {
            const eventos = await consultarCalendarioForma(primerPartido,
              (liga, mes) => cargarMesFormaEquipos(cacheRef.current, liga, mes))
            const rachas = ultimosCincoPorEquipo(equipos, primerPartido, eventos)
            setTablas(prev => ({ ...prev, [ligaId]: { ...prev[ligaId], rachas, cargandoRachas: false } }))
            return
          } catch {
            // La tabla sigue disponible si ESPN no entrega el calendario.
          }
        }
        setTablas(prev => ({ ...prev, [ligaId]: { ...prev[ligaId], cargandoRachas: false, errorRachas: true } }))
      }
    } catch {
      setTablas(prev => ({ ...prev, [ligaId]: { ...anterior, cargando: false, error: true } }))
    }
  }

  return (
    <section className="pred-standings" style={{ ...cardStyle, padding: 0, marginBottom: 14 }}>
      <button type="button" className="pred-standings-toggle" aria-expanded={abierta} aria-controls={id}
        onClick={() => {
          setAbierta(!abierta)
          if (!abierta) void cargar(liga)
        }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 9h18M3 14h18M9 9v11" />
        </svg>
        <span>Tabla de posiciones</span>
        <svg className="pred-standings-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div id={id} className={`app-collapsible-panel${abierta ? ' is-open' : ''}`} inert={!abierta}>
        <div>
          <div className="pred-standings-content" aria-busy={tabla?.cargando}>
            {torneos.size > 1 && (
              <label className="pred-standings-select">
                <span>Competencia</span>
                <select value={liga} onChange={e => {
                  setSeleccion(e.target.value)
                  void cargar(e.target.value)
                }}>
                  {Array.from(torneos, ([ligaId, [partido]]) => (
                    <option value={ligaId} key={ligaId}>
                      {tablas[ligaId]?.nombre || `${partido.local} vs ${partido.visitante}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {tabla?.nombre && <h2>{tabla.nombre}</h2>}
            {grupo && (grupos.length > 1 ? (
              <label className="pred-standings-select">
                <span>Grupo o fase</span>
                <select value={grupos.indexOf(grupo)}
                  onChange={e => setIndices(prev => ({ ...prev, [liga]: Number(e.target.value) }))}>
                  {grupos.map((item, i) => <option key={i} value={i}>{item.nombre || `Grupo ${i + 1}`}</option>)}
                </select>
              </label>
            ) : grupo.nombre && grupo.nombre !== tabla.nombre && (
              <p className="pred-standings-meta">{grupo.nombre}</p>
            ))}
            {tabla?.cargando && <p role="status">Consultando posiciones en ESPN…</p>}
            {tabla?.error && (
              <div className="pred-standings-message">
                <p role="status">{grupo ? 'ESPN no actualizó la tabla. Se muestra la última consulta.' : 'No se pudo consultar la tabla de ESPN.'}</p>
                <button type="button" onClick={() => void cargar(liga)}>Reintentar</button>
              </div>
            )}
            {grupo && (
              <>
                <Posiciones grupo={grupo} torneo={tabla.nombre} rachas={tabla.rachas} />
                {tabla.cargandoRachas && <p className="pred-standings-meta" role="status">Consultando últimos resultados…</p>}
                {tabla.errorRachas && <p className="pred-standings-meta" role="status">No se pudieron cargar los últimos resultados.</p>}
                {tabla.rachas && (
                  <p className="pred-standings-meta">G ganó · E empató · P perdió. El resultado más reciente va al final.</p>
                )}
                <p className="pred-standings-meta">
                  Fuente ESPN · Consultada a las {new Date(tabla.consultada).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' })}
                </p>
              </>
            )}
            {tabla && !grupo && !tabla.cargando && !tabla.error && (
              <p role="status">ESPN no tiene una tabla de posiciones para esta competencia.</p>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
