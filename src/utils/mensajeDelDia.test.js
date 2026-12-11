import { describe, expect, it, vi } from 'vitest'
import { claveMensajeDelDia, crearMensajeDelDia, fechaMensajeDelDia, obtenerMensajeDelDia, planMensajeDelDia } from './mensajeDelDia'

const ahora = new Date('2026-12-11T18:00:00Z')
const partido = { local: 'Azul', visitante: 'Verde', hora: '2026-12-14T02:00:00Z', ligaId: 'mex.1', espnId: '900' }
const quiniela = {
  id: 'grupo', nombre: 'La quiniela del grupo', codigoAcceso: 'AMIGOS',
  creada: '2026-12-10T18:00:00Z', cierre: '2026-12-14T01:00:00Z', partidos: [partido],
}

function evento(id, dia, local = 'Azul', visitante = 'Verde', goles = [2, 1], opciones = {}) {
  return {
    id, date: `2026-12-${dia}T02:00:00Z`,
    status: { type: { state: 'post', completed: true, ...opciones } },
    competitions: [{ competitors: [
      { homeAway: 'home', team: { id: local === 'Azul' ? '10' : '20', displayName: local }, score: goles[0] },
      { homeAway: 'away', team: { id: visitante === 'Verde' ? '20' : '10', displayName: visitante }, score: goles[1] },
    ] }],
  }
}
const eventos = [evento('101', '05'), evento('102', '08'), evento('103', '10')]

describe('edición diaria del mensaje de la quiniela', () => {
  it('cambia de día a medianoche de CDMX, no a medianoche UTC', () => {
    expect(fechaMensajeDelDia(new Date('2026-12-12T05:59:59Z'))).toBe('2026-12-11')
    expect(fechaMensajeDelDia(new Date('2026-12-12T06:00:00Z'))).toBe('2026-12-12')
  })

  it('está disponible desde el instante de creación y hasta antes del cierre', () => {
    expect(planMensajeDelDia(quiniela, new Date('2026-12-10T17:59:59Z')).estado).toBe('pendiente')
    expect(planMensajeDelDia(quiniela, new Date(quiniela.creada)).estado).toBe('abierta')
    expect(planMensajeDelDia(quiniela, new Date('2026-12-14T00:59:59Z')).estado).toBe('abierta')
    expect(planMensajeDelDia(quiniela, new Date(quiniela.cierre)).estado).toBe('cerrada')
  })

  it('respeta Timestamp de Firestore, cierre manual y finalización', () => {
    const q = { ...quiniela, cierre: { toDate: () => new Date(quiniela.cierre) }, creada: { toDate: () => new Date(quiniela.creada) } }
    expect(planMensajeDelDia(q, ahora).estado).toBe('abierta')
    for (const campo of ['cerrada', 'finalizada']) {
      expect(crearMensajeDelDia({ ...q, [campo]: true }, { ahora }).texto).toBeUndefined()
    }
  })

  it('mantiene la misma edición durante el día', () => {
    const manana = crearMensajeDelDia(quiniela, { ahora: new Date('2026-12-11T12:00:00Z'), eventos })
    const noche = crearMensajeDelDia(quiniela, { ahora: new Date('2026-12-12T05:59:00Z'), eventos })
    expect(manana.texto).toBe(noche.texto)
  })

  it('cambia de enfoque cada día aunque solo haya un partido', () => {
    const q = { ...quiniela, cierre: '2027-01-01T00:00:00Z', partidos: [{ ...partido, hora: '2027-01-02T00:00:00Z' }] }
    const planes = Array.from({ length: 6 }, (_, i) => planMensajeDelDia(q, new Date(`2026-12-${11 + i}T18:00:00Z`)))
    expect(new Set(planes.map(p => p.enfoque)).size).toBe(6)
    const textos = Array.from({ length: 10 }, (_, i) => crearMensajeDelDia(q, {
      ahora: new Date(`2026-12-${11 + i}T18:00:00Z`), eventos,
    }).texto)
    expect(new Set(textos).size).toBe(10)
  })

  it('rota por los partidos de la quiniela y excluye cancelados y comenzados', () => {
    const partidos = [partido, { ...partido, local: 'Rojo' }, { ...partido, local: 'Amarillo' }]
    const q = { ...quiniela, partidos }
    const localHoy = planMensajeDelDia(q, ahora).partido.local
    const localManana = planMensajeDelDia(q, new Date('2026-12-12T18:00:00Z')).partido.local
    expect(localHoy).not.toBe(localManana)
    expect(planMensajeDelDia({ ...q, resultados: { 1: { cancelado: true } }, partidos: [
      { ...partido, hora: '2026-12-10T00:00:00Z' }, partidos[1], partidos[2],
    ] }, ahora).partido.local).toBe('Amarillo')
    expect(planMensajeDelDia({ ...q, partidos: [] }, ahora).estado).toBe('sin-partidos')
  })

  it('incluye cierre en CDMX, código, enlace y una invitación para todos', () => {
    const datos = crearMensajeDelDia(quiniela, { ahora, eventos, linkJugadores: 'https://quinielapp.fun/quiniela/grupo' })
    expect(datos.conDatos).toBe(true)
    expect(datos.texto).toContain('cierra el 13 de diciembre a las 7:00 p.m. (CDMX)')
    expect(datos.texto).toContain('🔑 Código: AMIGOS')
    expect(datos.texto).toContain('Si todavía no han capturado, aquí pueden registrar sus pronósticos:')
    expect(datos.texto).toContain('https://quinielapp.fun/quiniela/grupo')
    expect(datos.texto).not.toContain('Fuente: ESPN')
    expect(datos.detalleFuente).toContain('ESPN')
    expect(datos.fuentes.every(f => f.url.startsWith('https://www.espn.com/'))).toBe(true)
  })

  it('destaca el último día sin invitar a capturar después del cierre', () => {
    expect(crearMensajeDelDia(quiniela, { ahora: new Date('2026-12-13T18:00:00Z') }).texto).toContain('La quiniela cierra hoy')
    expect(crearMensajeDelDia(quiniela, { ahora: new Date('2026-12-14T01:00:00Z') }).texto).toBeUndefined()
  })

  it('invalida la edición al cambiar de día, calendario, nombre, código o cierre', () => {
    const clave = claveMensajeDelDia(quiniela, ahora)
    const cambios = [
      { nombre: 'Nuevo nombre' }, { codigoAcceso: 'OTRO' }, { cierre: '2026-12-13T01:00:00Z' },
      { partidos: [{ ...partido, visitante: 'Rojo' }] }, { cerrada: true },
    ]
    for (const cambio of cambios) expect(claveMensajeDelDia({ ...quiniela, ...cambio }, ahora)).not.toBe(clave)
    expect(claveMensajeDelDia(quiniela, new Date('2026-12-12T18:00:00Z'))).not.toBe(clave)
    expect(claveMensajeDelDia(quiniela, new Date('2026-12-11T18:30:00Z'))).toBe(clave)
    expect(claveMensajeDelDia(quiniela, new Date('2026-12-11T19:00:00Z'))).not.toBe(clave)
  })
})

describe('datos verificables para el mensaje', () => {
  it('no usa partidos futuros, en vivo, cancelados, del propio cruce ni de hace más de 90 días', () => {
    const noUsar = [
      evento('futuro', '12', 'Azul', 'Verde', [99, 99]),
      evento('en-vivo', '09', 'Azul', 'Verde', [99, 99], { state: 'in', completed: false }),
      evento('cancelado', '09', 'Azul', 'Verde', [99, 99], { name: 'STATUS_CANCELED', completed: false }),
      { ...evento('viejo', '01', 'Azul', 'Verde', [99, 99]), date: '2026-01-01T00:00:00Z' },
      evento('900', '14', 'Azul', 'Verde', [99, 99]),
    ]
    const datos = crearMensajeDelDia(quiniela, { ahora, eventos: [...eventos, ...noUsar] })
    expect(datos.texto).toBe(crearMensajeDelDia(quiniela, { ahora, eventos }).texto)
    expect(datos.texto).not.toContain('99')
  })

  it('con pocos datos o partidos manuales usa calendario sin atribuir estadísticas a ESPN', () => {
    for (const datos of [
      crearMensajeDelDia(quiniela, { ahora, eventos: [eventos[0]] }),
      crearMensajeDelDia({ ...quiniela, partidos: [{ local: 'Azul', visitante: 'Verde' }] }, { ahora }),
    ]) {
      expect(datos.conDatos).toBe(false)
      expect(datos.fuentes).toEqual([])
      expect(datos.tipoContenido).toBe('calendario')
      expect(datos.detalleFuente).toContain('organizador de esta quiniela')
      expect(datos.texto).not.toContain('Fuente: ESPN')
      expect(datos.texto).not.toContain('Invalid Date')
    }
  })

  it('obtiene resultados por liga y mes sin necesitar un servidor ni una llave privada', async () => {
    const fetchImpl = vi.fn(async url => ({ ok: true, json: async () => url.includes('/news?') ? { articles: [] } : { events: eventos } }))
    const q = { ...quiniela, partidos: [{ ...partido, ligaId: 'test.liga' }] }
    const datos = await obtenerMensajeDelDia(q, { ahora, fetchImpl })
    expect(datos.conDatos).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(4)
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(expect.arrayContaining([
      expect.stringContaining('test.liga/scoreboard?dates=202612'),
      expect.stringContaining('test.liga/scoreboard?dates=202611'),
      expect.stringContaining('test.liga/scoreboard?dates=202610'),
    ]))
  })

  it('si ESPN falla ofrece calendario y permite reintentar, sin datos inventados', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('Sin conexión'))
    const q = { ...quiniela, partidos: [{ ...partido, ligaId: 'sin.conexion' }] }
    const datos = await obtenerMensajeDelDia(q, { ahora, fetchImpl })
    expect(datos.consultaFallida).toBe(true)
    expect(datos.conDatos).toBe(false)
    expect(datos.texto).toContain('programado para el')
    expect(datos.texto).not.toContain('Fuente: ESPN')
  })

  it('no consulta ESPN después del cierre ni para partidos manuales', async () => {
    const fetchImpl = vi.fn()
    expect((await obtenerMensajeDelDia({ ...quiniela, cerrada: true }, { ahora, fetchImpl })).estado).toBe('cerrada')
    await obtenerMensajeDelDia({ ...quiniela, partidos: [{ ...partido, ligaId: '' }] }, { ahora, fetchImpl })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('usa solo la noticia y deja fecha, fuente y detalles fuera del texto de WhatsApp', () => {
    const noticias = [{
      id: 1, headline: 'Azul confirma una baja por lesión para la próxima jornada', published: '2026-12-11T17:00:00Z',
      categories: [{ type: 'team', teamId: 10, sportId: 600, description: 'Azul' }],
      links: { web: { href: 'https://www.espn.com.mx/futbol/mexico/nota/_/id/1/baja-azul' } },
    }]
    const datos = crearMensajeDelDia(quiniela, { ahora, eventos, noticias })
    expect(datos.noticias).toHaveLength(1)
    expect(datos.texto).toContain(noticias[0].headline)
    expect(datos.texto).not.toContain(noticias[0].links.web.href)
    expect(datos.texto).not.toContain('ganó')
    expect(datos.texto).not.toContain('💡')
    expect(datos.conDatos).toBe(false)
    expect(datos.tipoContenido).toBe('noticia')
    expect(datos.detalleFuente).toContain('11 de diciembre a las 11:00 a.m. (CDMX)')
    expect(datos.fuentes).toEqual([{ nombre: 'ESPN · Nota original', url: noticias[0].links.web.href }])
    expect(datos.texto).toContain('¿Esta noticia les cambia el favorito o el marcador?')
    expect(datos.texto.match(/https:\/\/\S+/g)).toHaveLength(1)
  })

  it('genera cinco bloques breves con una sola estadística y el cierre aprobado', () => {
    const q = { ...quiniela, cierre: '2027-01-01T00:00:00Z', partidos: [{ ...partido, hora: '2027-01-02T00:00:00Z' }] }
    for (let dia = 11; dia <= 16; dia++) {
      const datos = crearMensajeDelDia(q, { ahora: new Date(`2026-12-${dia}T18:00:00Z`), eventos })
      const bloques = datos.texto.split('\n\n')
      expect(bloques).toHaveLength(5)
      expect(bloques[0]).toMatch(/^⚽ ¡.+!$/)
      expect(bloques[1]).toMatch(/^⏳ La quiniela cierra /)
      expect(bloques[2]).toMatch(/^👀 \*Azul vs\. Verde:\* /)
      expect(bloques[2]).not.toContain('\n')
      expect(bloques[3]).toMatch(/^💬 ¿.+\?$/)
      expect(bloques[4]).toBe('Si todavía no han capturado, aquí pueden registrar sus pronósticos:\nhttps://quinielapp.fun/quiniela/grupo\n🔑 Código: AMIGOS')
      expect(datos.texto.trim().split(/\s+/).length).toBeLessThanOrEqual(80)
      expect(datos.fuentes).toHaveLength(1)
      expect(datos.noticias).toEqual([])
      expect(datos.texto.match(/https:\/\/\S+/g)).toHaveLength(1)
    }
  })

  it('elige una sola noticia real aunque haya varias y conserva el titular completo', () => {
    const noticias = [
      { id: 1, headline: 'Azul confirma una baja por lesión para la próxima jornada', published: '2026-12-11T17:00:00Z',
        categories: [{ type: 'team', teamId: 10, sportId: 600 }], links: { web: { href: 'https://www.espn.com.mx/futbol/mexico/nota/_/id/1/baja-azul' } } },
      { id: 2, headline: 'Verde recupera a su delantero para la próxima jornada', published: '2026-12-11T16:00:00Z',
        categories: [{ type: 'team', teamId: 20, sportId: 600 }], links: { web: { href: 'https://www.espn.com.mx/futbol/mexico/nota/_/id/2/regreso-verde' } } },
    ]
    const datos = crearMensajeDelDia(quiniela, { ahora, eventos, noticias })
    expect(datos.noticias).toHaveLength(1)
    expect(datos.texto).toContain(noticias[0].headline)
    expect(datos.texto).not.toContain(noticias[1].headline)
    expect(datos.texto.split('\n\n')).toHaveLength(5)
    expect(datos.texto.trim().split(/\s+/).length).toBeLessThanOrEqual(80)
  })

  it('prefiere una estadística a una noticia genérica y no recorta titulares largos', () => {
    const noticia = {
      id: 1, headline: 'Azul presenta las calificaciones del último partido', published: '2026-12-11T17:00:00Z',
      categories: [{ type: 'team', teamId: 10, sportId: 600 }],
      links: { web: { href: 'https://www.espn.com.mx/futbol/mexico/nota/_/id/1/nota' } },
    }
    expect(crearMensajeDelDia(quiniela, { ahora, eventos, noticias: [noticia] }).tipoContenido).toBe('estadistica')
    const larga = { ...noticia, headline: 'Azul confirma una baja por lesión: ' + 'más información importante '.repeat(6) }
    const datos = crearMensajeDelDia(quiniela, { ahora, eventos, noticias: [larga] })
    expect(datos.tipoContenido).toBe('estadistica')
    expect(datos.texto).not.toContain('Azul confirma una baja')
    expect(datos.texto).not.toContain('…')
  })

  it('un fallo de noticias conserva las estadísticas y un fallo estadístico conserva las noticias', async () => {
    const noticia = {
      id: 1, headline: 'Azul confirma una baja por lesión para la próxima jornada', published: '2026-12-11T17:00:00Z',
      categories: [
        { type: 'team', description: 'Azul', sportId: 600 },
        { type: 'league', league: { links: { web: { leagues: { href: 'https://www.espn.com.mx/futbol/liga/_/nombre/solo.noticias' } } } } },
      ],
      links: { web: { href: 'https://www.espn.com.mx/futbol/mexico/nota/_/id/1/baja-azul' } },
    }
    const soloDatos = await obtenerMensajeDelDia({ ...quiniela, partidos: [{ ...partido, ligaId: 'solo.datos' }] }, {
      ahora, fetchImpl: vi.fn(async url => {
        if (url.includes('/news?')) throw new Error('Sin noticias')
        return { ok: true, json: async () => ({ events: eventos }) }
      }),
    })
    expect(soloDatos.conDatos).toBe(true)
    expect(soloDatos.noticiasFallidas).toBe(true)
    expect(soloDatos.noticias).toEqual([])
    const soloNoticias = await obtenerMensajeDelDia({ ...quiniela, partidos: [{ ...partido, ligaId: 'solo.noticias' }] }, {
      ahora, fetchImpl: vi.fn(async url => {
        if (!url.includes('/news?')) throw new Error('Sin resultados')
        return { ok: true, json: async () => ({ articles: [noticia] }) }
      }),
    })
    expect(soloNoticias.conDatos).toBe(false)
    expect(soloNoticias.consultaFallida).toBe(true)
    expect(soloNoticias.noticiasFallidas).toBe(false)
    expect(soloNoticias.noticias).toHaveLength(1)
    expect(soloNoticias.texto).toContain(noticia.headline)
  })
})
