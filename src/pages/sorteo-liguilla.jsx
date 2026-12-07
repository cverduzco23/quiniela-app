import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { doc, onSnapshot } from 'firebase/firestore'
import { db } from '../firebase'
import { MarcoSorteo, ResultadosSorteo } from '../components/SorteoLiguilla'

export default function SorteoLiguilla() {
  const { id } = useParams()
  const [lectura, setLectura] = useState(null)
  useEffect(() => onSnapshot(doc(db, 'sorteosLiguilla', id), snap => {
    const sorteo = snap.data()
    setLectura({ id, sorteo: sorteo?.estado === 'publicado' ? sorteo : null })
  }, () => setLectura({ id, sorteo: null })), [id])

  return (
    <MarcoSorteo>
      {lectura?.id !== id ? <p role="status">Cargando sorteo…</p>
        : lectura.sorteo ? <ResultadosSorteo key={id} sorteo={lectura.sorteo} personalId={id} />
          : <p className="sorteo-card">El sorteo todavía no está publicado o el enlace no es válido.</p>}
    </MarcoSorteo>
  )
}
