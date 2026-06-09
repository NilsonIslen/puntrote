import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Activity, Footprints, MapPin, ShoppingBag } from 'lucide-react'
import { pointCreationAddress, pointCreationFeeXno } from './config/xnoPayment'
import './index.css'

type Dashboard = {
  counts: {
    runningNow: number
    activePoints: number
  }
  points: Array<{
    id: string
    city: string
    approximateLocation: string
    mapUrl: string
    hasCoordinates: boolean
    runnerCount: number
    arrivedAt: string | null
  }>
  runners: Array<{
    id: string
    name: string
    status: 'running' | 'assigned'
    assignedPointName: string | null
  }>
}

const apiUrl = `${window.location.protocol}//${window.location.hostname}:8789/api`
const city = 'Manizales'
const activeRunnerStorageKey = 'puntrote-active-runner-id'

const emptyDashboard: Dashboard = {
  counts: {
    runningNow: 0,
    activePoints: 0,
  },
  points: [],
  runners: [],
}

const initialPointForm = {
  mapUrl: '',
  latitude: null as number | null,
  longitude: null as number | null,
}

const initialRunnerForm = {
  name: '',
  phone: '',
}

const getCurrentPosition = () =>
  new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Este dispositivo no permite capturar GPS.'))
      return
    }

    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 10000,
    })
  })

const extractCoordinatesFromMapUrl = (mapUrl: string) => {
  const coordinateMatch =
    mapUrl.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ||
    mapUrl.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ||
    mapUrl.match(/[?&](?:q|query)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/)

  if (!coordinateMatch) return { latitude: null, longitude: null }

  return {
    latitude: Number(coordinateMatch[1]),
    longitude: Number(coordinateMatch[2]),
  }
}

const xnoToRaw = (xno: number) => `${BigInt(Math.round(xno * 1_000_000))}${'0'.repeat(24)}`

export default function App() {
  const [dashboard, setDashboard] = useState<Dashboard>(emptyDashboard)
  const [activeForm, setActiveForm] = useState<'point' | 'runner'>('point')
  const [pointForm, setPointForm] = useState(initialPointForm)
  const [runnerForm, setRunnerForm] = useState(initialRunnerForm)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [activeRunnerId, setActiveRunnerId] = useState(() =>
    localStorage.getItem(activeRunnerStorageKey) || '',
  )
  const [arrivalPointId, setArrivalPointId] = useState('')
  const [leavingPointId, setLeavingPointId] = useState('')
  const [gpsMessage, setGpsMessage] = useState('')

  const loadDashboard = async () => {
    const response = await fetch(`${apiUrl}/dashboard`)
    const data = await response.json()

    setDashboard(data)
  }

  useEffect(() => {
    // The dashboard is loaded from the backend once when the app starts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadDashboard().catch(() => {
      setError(`No se pudo conectar con el backend: ${apiUrl}`)
    })
  }, [])

  const submitPoint = async (event: FormEvent) => {
    event.preventDefault()
    setIsSubmitting(true)
    setError('')
    setMessage('')

    try {
      if (!pointCreationAddress) {
        throw new Error('Configura la direccion XNO para cobrar la creacion de puntos.')
      }

      window.location.href = `nano:${pointCreationAddress}?amount=${xnoToRaw(pointCreationFeeXno)}`

      const response = await fetch(`${apiUrl}/points`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pointForm),
      })
      const data = await response.json()

      if (!response.ok) throw new Error(data.error || 'No se pudo crear el punto')

      setMessage(data.message)
      setPointForm(initialPointForm)
      setDashboard(data.dashboard)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'No se pudo crear el punto')
    } finally {
      setIsSubmitting(false)
    }
  }

  const submitRunner = async (event: FormEvent) => {
    event.preventDefault()
    setIsSubmitting(true)
    setError('')
    setMessage('')

    try {
      const response = await fetch(`${apiUrl}/runners`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(runnerForm),
      })
      const data = await response.json()

      if (!response.ok) throw new Error(data.error || 'No se pudo registrar corredor')

      setMessage(data.message)
      setRunnerForm(initialRunnerForm)
      setActiveRunnerId(data.runnerId)
      localStorage.setItem(activeRunnerStorageKey, data.runnerId)
      setDashboard(data.dashboard)
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo registrar corredor',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const stopRunning = async () => {
    if (!activeRunnerId) return

    setIsSubmitting(true)
    setError('')
    setMessage('')

    try {
      const response = await fetch(`${apiUrl}/runners/${activeRunnerId}/stop`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok && response.status !== 404) {
        throw new Error(data.error || 'No se pudo dejar de contar como trotando')
      }

      setActiveRunnerId('')
      localStorage.removeItem(activeRunnerStorageKey)
      setMessage(response.status === 404 ? 'Ya no estabas contando como trotando.' : data.message)
      if (data.dashboard) {
        setDashboard(data.dashboard)
      } else {
        await loadDashboard()
      }
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : 'No se pudo dejar de contar como trotando',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const updateMapUrl = (mapUrl: string) => {
    const coordinates = extractCoordinatesFromMapUrl(mapUrl)

    setPointForm((form) => ({
      ...form,
      mapUrl,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
    }))
    setGpsMessage(
      coordinates.latitude && coordinates.longitude
        ? 'Mapa listo para validar llegada.'
        : '',
    )
  }

  const markArrived = async (pointId: string) => {
    setError('')
    setMessage('')
    setArrivalPointId(pointId)

    try {
      const position = await getCurrentPosition()
      const response = await fetch(`${apiUrl}/points/${pointId}/arrived`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        }),
      })
      const data = await response.json()

      if (!response.ok) throw new Error(data.error || 'No se pudo confirmar llegada')

      setMessage(data.message)
      setDashboard(data.dashboard)
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No se pudo confirmar llegada',
      )
    } finally {
      setArrivalPointId('')
    }
  }

  const markLeft = async (pointId: string) => {
    setError('')
    setMessage('')
    setLeavingPointId(pointId)

    try {
      const response = await fetch(`${apiUrl}/points/${pointId}/left`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) throw new Error(data.error || 'No se pudo retirar el grupo')

      setMessage(data.message)
      setDashboard(data.dashboard)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'No se pudo retirar el grupo')
    } finally {
      setLeavingPointId('')
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <Footprints size={20} aria-hidden="true" />
          </span>
          <span>Puntrote</span>
        </div>

        <nav className="support-actions" aria-label="Acciones XNO">
          <a className="support-button buy" href="#" aria-label="Comprar XNO">
            <ShoppingBag size={18} aria-hidden="true" />
            Comprar XNO
          </a>
        </nav>
      </header>

      <section className="work-area compact">
        <div className="action-panel">
          <div className="tabs" role="tablist" aria-label="Acciones principales">
            <button
              className={activeForm === 'point' ? 'selected' : ''}
              type="button"
              onClick={() => setActiveForm('point')}
            >
              Crear punto
            </button>
            <button
              className={activeForm === 'runner' ? 'selected' : ''}
              type="button"
              onClick={() => setActiveForm('runner')}
            >
              Estoy trotando
            </button>
          </div>

          {activeForm === 'point' ? (
            <form className="runner-form" onSubmit={submitPoint}>
              <Field
                label="Enlace de Google Maps"
                value={pointForm.mapUrl}
                onChange={updateMapUrl}
              />
              <div className="form-actions">
                <a
                  className="secondary-link"
                  href="https://www.google.com/maps/search/?api=1&query=Manizales"
                  target="_blank"
                  rel="noreferrer"
                >
                  Abrir Google Maps
                </a>
              </div>
              <small className="gps-status">
                {pointForm.latitude && pointForm.longitude
                  ? 'Coordenadas listas para validar llegada.'
                  : 'Pega un enlace de Maps para validar llegada con GPS.'}
              </small>
              <button className="primary-action" type="submit" disabled={isSubmitting}>
                Crear punto por {pointCreationFeeXno} XNO
              </button>
            </form>
          ) : activeRunnerId ? (
            <div className="runner-form">
              <p className="runner-active-copy">Estas contando como trotando ahora.</p>
              <button
                className="stop-action"
                type="button"
                disabled={isSubmitting}
                onClick={stopRunning}
              >
                Dejé de trotar
              </button>
            </div>
          ) : (
            <form className="runner-form" onSubmit={submitRunner}>
              <Field
                label="Nombre"
                value={runnerForm.name}
                onChange={(value) => setRunnerForm((form) => ({ ...form, name: value }))}
              />
              <Field
                label="Celular"
                value={runnerForm.phone}
                onChange={(value) => setRunnerForm((form) => ({ ...form, phone: value }))}
              />
              <button className="primary-action" type="submit" disabled={isSubmitting}>
                Compartir que estoy trotando
              </button>
            </form>
          )}

          {message && <p className="form-message success">{message}</p>}
          {gpsMessage && <p className="form-message success">{gpsMessage}</p>}
          {error && <p className="form-message error">{error}</p>}
        </div>
      </section>

      <section className="hero-section">
        <div>
          <p className="eyebrow">{city} · Encuentros activos para trotar</p>
        </div>
      </section>

      <section className="stats-grid" aria-label="Actividad en tiempo real">
        <Metric icon={Activity} label="Trotando ahora" value={dashboard.counts.runningNow} />
        <Metric icon={MapPin} label="Puntos activos" value={dashboard.counts.activePoints} />
      </section>

      {dashboard.runners.length > 0 && (
        <section className="active-runners-strip" aria-label="Personas trotando ahora">
          {dashboard.runners.map((runner) => (
            <article className="active-runner" key={runner.id}>
              <strong>{runner.name}</strong>
              <span>{runner.assignedPointName || 'Trotando ahora'}</span>
            </article>
          ))}
        </section>
      )}

      {dashboard.points.length > 0 && (
        <section className="active-points-strip" aria-label="Detalle de puntos activos">
          {dashboard.points.map((point) => (
            <article className="active-point" key={point.id}>
              <div>
                <strong>{point.approximateLocation}</strong>
                <span>
                  {point.city} · {point.runnerCount} corredor
                  {point.runnerCount === 1 ? '' : 'es'}
                </span>
                {point.mapUrl && (
                  <a className="map-link" href={point.mapUrl} target="_blank" rel="noreferrer">
                    Ver mapa
                  </a>
                )}
              </div>

              {point.arrivedAt ? (
                <div className="point-actions">
                  <small className="arrived-label">Grupo en sitio</small>
                  <button
                    className="departure-action"
                    type="button"
                    disabled={leavingPointId === point.id}
                    onClick={() => markLeft(point.id)}
                  >
                    {leavingPointId === point.id ? 'Cerrando...' : 'Nos retiramos'}
                  </button>
                </div>
              ) : (
                <button
                  className="arrival-action"
                  type="button"
                  disabled={arrivalPointId === point.id || !point.hasCoordinates}
                  onClick={() => markArrived(point.id)}
                >
                  {point.hasCoordinates
                    ? arrivalPointId === point.id
                      ? 'Validando GPS...'
                      : 'Validar llegada con GPS'
                    : 'Agrega enlace de Maps'}
                </button>
              )}
            </article>
          ))}
        </section>
      )}

      <footer className="responsibility-note">
        Los datos personales no son publicos. Puntrote facilita coordinacion; cada participante
        trota bajo su propia responsabilidad.
      </footer>
    </main>
  )
}

type IconComponent = typeof Activity

function Metric({ icon: Icon, label, value }: { icon: IconComponent; label: string; value: number }) {
  return (
    <article className="metric">
      <Icon size={19} aria-hidden="true" />
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  )
}

function Field({
  label,
  value,
  onChange,
  required = true,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  required?: boolean
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
      />
    </label>
  )
}
