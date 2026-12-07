import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BrandMark } from './Brand'
import { Footer } from './Footer'
import { AdminCustomSelect } from './AdminCustomSelect'
import { miEquipoSorteo, recordarEquipoSorteo } from '../utils/misQuinielas'
import { bolsaSorteo, consultarAvanceSorteo, fechaSorteo, nombreRondaSorteo } from '../utils/sorteoLiguilla'

export function MarcoSorteo({ volver = '/', etiquetaVolver = 'Volver a inicio', children }) {
  return (
    <div className="sorteo-page">
      <main className="sorteo-shell">
        <nav className="ranking-brand-row sorteo-topbar" aria-label="Navegación">
          <Link className="app-back-button" to={volver} aria-label={etiquetaVolver} title={etiquetaVolver}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5m7 7-7-7 7-7" />
            </svg>
          </Link>
          <Link className="ranking-brand-link" to="/" aria-label="QuinielApp, inicio">
            <BrandMark size={22} />
            <span className="ranking-brand-name">Quiniel<span style={{ color: 'var(--green)' }}>App</span></span>
          </Link>
        </nav>
        {children}
      </main>
      <Footer maxWidth="920px" />
    </div>
  )
}

export function EquipoSorteo({ equipo }) {
  return (
    <span className="sorteo-equipo">
      {equipo.escudo && <img src={equipo.escudo} width="24" height="24" alt="" loading="lazy"
        onError={e => { e.currentTarget.hidden = true }} />}
      <span>{equipo.nombre}</span>
    </span>
  )
}

export function ResultadosSorteo({ sorteo, acciones, personalId }) {
  const [equipoElegido, setEquipoElegido] = useState(() => personalId ? miEquipoSorteo(personalId) : '')
  const [avance, setAvance] = useState(null)
  const { torneo, campeonId } = sorteo
  useEffect(() => {
    if (campeonId || torneo.ronda === 2) return
    let vivo = true
    const consultar = () => consultarAvanceSorteo(torneo)
      .then(datos => { if (vivo) setAvance(datos) })
      .catch(() => { /* Conserva el último avance conocido. */ })
    void consultar()
    const refrescar = setInterval(consultar, 5 * 60 * 1000)
    return () => { vivo = false; clearInterval(refrescar) }
  }, [torneo, campeonId])

  const equipos = new Map(torneo.equipos.map(equipo => [equipo.id, equipo]))
  const ganador = sorteo.jugadores.find(jugador => jugador.equipoId === campeonId)
  return (
    <>
      <header className="sorteo-header">
        <p>Sorteo de Liguilla</p>
        <h1>{sorteo.nombre}</h1>
        <p>{sorteo.modo === 'papelitos' ? 'Sorteo con papelitos' : 'Sorteo automático'} · Cerrado el {fechaSorteo(sorteo.cerradoEn)}</p>
      </header>
      <section className="sorteo-card sorteo-summary">
        <div><span>Bolsa del campeón</span><strong>{bolsaSorteo(sorteo)} <small>MXN</small></strong></div>
        {ganador && (
          <div className="sorteo-winner">
            <span>{sorteo.premioEntregadoEn ? 'Premio entregado' : 'Ganador'}</span>
            <strong>{ganador.nombre}</strong>
            <EquipoSorteo equipo={equipos.get(campeonId)} />
          </div>
        )}
        {acciones}
      </section>
      <section className="sorteo-card">
        <h2>Equipos asignados</h2>
        <p className="sorteo-muted">{campeonId ? 'Torneo terminado' : avance?.fase ?? nombreRondaSorteo(torneo.ronda)}</p>
        {personalId && (
          <div className="sorteo-field sorteo-mi-equipo">
            <label htmlFor="sorteo-mi-equipo">Ver mi equipo</label>
            <AdminCustomSelect id="sorteo-mi-equipo" value={equipoElegido} placeholder="Elige tu nombre"
              opciones={[
                ...sorteo.jugadores.map(jugador => ({ value: jugador.equipoId, label: jugador.nombre })),
                ...(equipoElegido ? [{ value: '', label: 'Quitar selección' }] : []),
              ]}
              onChange={equipoId => {
                recordarEquipoSorteo(personalId, equipoId)
                setEquipoElegido(equipoId)
              }} />
          </div>
        )}
        <ul className="sorteo-asignaciones">
          {sorteo.jugadores.map(jugador => {
            const gano = jugador.equipoId === campeonId
            const eliminado = campeonId ? !gano : avance && !avance.activos.includes(jugador.equipoId)
            const esMiEquipo = jugador.equipoId === equipoElegido
            return (
              <li key={jugador.equipoId} className={esMiEquipo ? 'is-mi-equipo' : undefined}>
                <strong>{jugador.nombre}{esMiEquipo && <span className="sorteo-mi-equipo-badge">Tu equipo</span>}</strong>
                <EquipoSorteo equipo={equipos.get(jugador.equipoId)} />
                <span className={`sorteo-status${gano ? ' is-winner' : eliminado ? ' is-out' : ''}`}>
                  {gano ? 'Campeón' : eliminado ? 'Eliminado' : 'En competencia'}
                </span>
              </li>
            )
          })}
        </ul>
      </section>
    </>
  )
}
