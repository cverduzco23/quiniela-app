import { describe, expect, it, vi } from 'vitest'
import { consultarNoticiasESPN, seleccionarNoticiasEquipos, VENTANA_NOTICIAS_MS } from './noticiasEquipos'

const ahora = new Date('2026-12-11T18:00:00Z')
const partido = { local: 'Azul', visitante: 'Verde', ligaId: 'mex.1', espnId: '900' }
const eventos = [{ id: '900', competitions: [{ competitors: [
  { homeAway: 'home', team: { id: '10', displayName: 'Azul' } },
  { homeAway: 'away', team: { id: '20', displayName: 'Verde' } },
] }] }]

function articulo(id, opciones = {}) {
  return {
    id, headline: 'Azul confirma la baja de su delantero por lesión', published: '2026-12-11T17:00:00Z',
    categories: [
      { type: 'team', teamId: 10, sportId: 600, description: 'Azul' },
      { type: 'league', league: { links: { web: { leagues: { href: 'https://www.espn.com.mx/futbol/liga/_/nombre/mex.1' } } } } },
    ],
    links: { web: { href: `https://www.espn.com.mx/futbol/mexico/nota/_/id/${id}/noticia` } },
    ...opciones,
  }
}
const seleccionar = (articulos, opciones = {}) => seleccionarNoticiasEquipos(partido, articulos, { ahora, eventos, ...opciones })

describe('noticias recientes de los equipos', () => {
  it('conserva el titular, fecha, fuente y equipo sin inferir confirmaciones', () => {
    const [noticia] = seleccionar([articulo(1)])
    expect(noticia).toMatchObject({
      titulo: 'Azul confirma la baja de su delantero por lesión', publicada: '2026-12-11T17:00:00.000Z', equipos: ['Azul'],
      url: 'https://www.espn.com.mx/futbol/mexico/nota/_/id/1/noticia',
    })
    expect(noticia).not.toHaveProperty('bajaConfirmada')
  })

  it('prioriza disponibilidad y busca dar espacio a los dos equipos, máximo dos noticias', () => {
    const noticias = seleccionar([
      articulo(1, { headline: 'Azul presenta la previa de su próximo encuentro', published: '2026-12-11T17:59:00Z' }),
      articulo(2, { published: '2026-12-11T15:00:00Z' }),
      articulo(3, { headline: 'Azul recupera a su portero para la jornada', published: '2026-12-11T14:00:00Z' }),
      articulo(4, { headline: 'Verde confirma una ausencia por sanción', categories: [{ type: 'team', teamId: 20, sportId: 600 }] }),
    ])
    expect(noticias.map(n => n.id)).toEqual(['4', '2'])
    expect(noticias).toHaveLength(2)
  })

  it('omite noticias de más de 72 horas, futuras y sin fecha válida', () => {
    const noticias = seleccionar([
      articulo(1, { published: new Date(ahora.getTime() - VENTANA_NOTICIAS_MS - 1).toISOString() }),
      articulo(2, { published: '2026-12-12T00:00:00Z' }),
      articulo(3, { published: 'sin fecha' }),
      articulo(4, { published: new Date(ahora.getTime() - VENTANA_NOTICIAS_MS).toISOString() }),
    ])
    expect(noticias.map(n => n.id)).toEqual(['4'])
  })

  it('omite rumores de bajas y preguntas especulativas; mantiene la negación del titular', () => {
    const noticias = seleccionar([
      articulo(1, { headline: 'Azul podría perder a su delantero por lesión' }),
      articulo(2, { headline: 'Posible baja en Azul para la próxima jornada' }),
      articulo(3, { headline: '¿Azul se queda sin su delantero por lesión?' }),
      articulo(4, { headline: 'Azul descarta lesión de su delantero y entrena completo' }),
    ])
    expect(noticias.map(n => n.id)).toEqual(['4'])
    expect(noticias[0].titulo).toContain('descarta lesión')
  })

  it('exige etiquetas de equipo, no basta mencionarlo en el titular', () => {
    expect(seleccionar([
      articulo(1, { categories: [] }),
      articulo(2, { categories: [{ type: 'team', teamId: 30, sportId: 600, description: 'Rojo' }] }),
    ])).toEqual([])
  })

  it('compara teamId, no el id de la categoría, y evita equipos homónimos o de otro deporte', () => {
    expect(seleccionar([
      articulo(1, { categories: [{ type: 'team', id: 10, teamId: 999, sportId: 600, description: 'Azul' }] }),
      articulo(2, { categories: [{ type: 'team', teamId: 10, sportId: 40, description: 'Azul' }] }),
    ])).toEqual([])
  })

  it('acepta etiquetas del evento exacto y nombres completos cuando no hay calendario ESPN', () => {
    expect(seleccionar([articulo(1, { categories: [{ type: 'event', eventId: 900 }] })])[0].equipos).toEqual(['Azul', 'Verde'])
    expect(seleccionar([articulo(2)], { eventos: [] })[0].equipos).toEqual(['Azul'])
    expect(seleccionar([articulo(3, { categories: [{ type: 'team', description: 'Azul Unido' }] })], { eventos: [] })).toEqual([])
    expect(seleccionar([articulo(4, { categories: [{ type: 'team', description: 'Azul', teamId: 999 }] })], { eventos: [] })).toEqual([])
  })

  it('excluye videos, enlaces inseguros o de otros dominios, y titulares incompletos', () => {
    for (const url of ['javascript:alert(1)', 'https://espn.com.mx.ejemplo.test/futbol/nota/a', 'http://www.espn.com.mx/futbol/nota/a', 'https://www.espn.com.mx/video/clip/_/id/1/a']) {
      expect(seleccionar([articulo(1, { links: { web: { href: url } } })])).toEqual([])
    }
    expect(seleccionar([articulo(1, { headline: 'x'.repeat(221) }), null, {}])).toEqual([])
    expect(seleccionar([articulo(2, { categories: [null, ...articulo(2).categories] })])).toHaveLength(1)
  })

  it('limpia HTML y entidades sin ejecutar ni perder negaciones del titular', () => {
    const [noticia] = seleccionar([articulo(1, { headline: '<b>Azul</b> no confirma bajas &amp; continúa con &quot;plantel completo&quot;' })])
    expect(noticia.titulo).toBe('Azul no confirma bajas & continúa con "plantel completo"')
  })

  it('deduplica por URL y titular y conserva la publicación más reciente', () => {
    const noticias = seleccionar([
      articulo(1, { published: '2026-12-11T10:00:00Z' }),
      articulo(1, { published: '2026-12-11T17:00:00Z' }),
      articulo(2),
    ])
    expect(noticias).toHaveLength(1)
    expect(noticias[0].publicada).toBe('2026-12-11T17:00:00.000Z')
  })

  it('permite seleccionar una sola noticia corta sin truncar titulares', () => {
    const largas = articulo(1, { headline: 'Azul confirma una baja por lesión: ' + 'más información importante '.repeat(6) })
    const noticias = seleccionar([largas, articulo(2), articulo(3, { headline: 'Azul confirma el regreso de su portero a la convocatoria' })], { maxPalabras: 22, maximo: 1 })
    expect(noticias).toHaveLength(1)
    expect(noticias[0].id).toBe('2')
    expect(noticias[0].titulo).toBe(articulo(2).headline)
  })
})

describe('consulta del feed ESPN en español', () => {
  it('usa caché breve y permite forzar una consulta para novedades', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ articles: [articulo(1)] }) })
    const opciones = { ahora, fetchImpl, cache: new Map() }
    await consultarNoticiasESPN('mex.1', opciones)
    await consultarNoticiasESPN('mex.1', opciones)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0][0]).toContain('/mex.1/news?limit=100&lang=es&region=mx')
    await consultarNoticiasESPN('mex.1', { ...opciones, refrescar: true })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    await consultarNoticiasESPN('mex.1', { ...opciones, ahora: new Date(ahora.getTime() + 16 * 60000) })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('no cachea errores ni respuestas malformadas y no consulta ligas inválidas', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ articles: [] }) })
    const opciones = { ahora, fetchImpl, cache: new Map() }
    await expect(consultarNoticiasESPN('mex.1', opciones)).rejects.toThrow('503')
    await expect(consultarNoticiasESPN('mex.1', opciones)).rejects.toThrow('Noticias no disponibles')
    expect(await consultarNoticiasESPN('mex.1', opciones)).toEqual([])
    expect(await consultarNoticiasESPN('../invalida', opciones)).toEqual([])
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })
})
