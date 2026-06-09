import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Pace = 'suave' | 'medio' | 'rapido'

type MeetingPoint = {
  id: string
  name: string
  phone: string
  city: string
  approximateLocation: string
  mapUrl: string
  latitude: number | null
  longitude: number | null
  preferredPace: Pace
  status: 'active' | 'closed'
  arrivedAt: string | null
  leftAt: string | null
  createdAt: string
}

type Runner = {
  id: string
  name: string
  phone: string
  city: string
  approximateLocation: string
  latitude: number | null
  longitude: number | null
  pace: Pace
  status: 'running' | 'assigned'
  assignedPointId: string | null
  createdAt: string
}

type RunnerHistory = Runner & {
  stoppedAt: string
}

type PuntroteData = {
  points: MeetingPoint[]
  runners: Runner[]
  runnerHistory: RunnerHistory[]
}

const port = Number(process.env.PUNTROTE_API_PORT ?? 8789)
const __dirname = dirname(fileURLToPath(import.meta.url))
const dataPath = join(__dirname, 'data', 'puntrote.json')
const city = 'Manizales'
const arrivalRadiusMeters = 120

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.PUNTROTE_ALLOWED_ORIGIN ?? '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

const emptyData: PuntroteData = {
  points: [],
  runners: [],
  runnerHistory: [],
}

const sendJson = (response: ServerResponse, status: number, data: unknown) => {
  response.writeHead(status, {
    'Content-Type': 'application/json',
    ...corsHeaders,
  })
  response.end(JSON.stringify(data))
}

const readBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = []

  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk))
  }

  if (!chunks.length) return {}

  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const readData = async () => {
  try {
    const data = JSON.parse(await readFile(dataPath, 'utf8')) as Partial<PuntroteData>

    return {
      points: data.points || [],
      runners: data.runners || [],
      runnerHistory: data.runnerHistory || [],
    }
  } catch {
    return emptyData
  }
}

const writeData = async (data: PuntroteData) => {
  await mkdir(dirname(dataPath), { recursive: true })
  await writeFile(dataPath, `${JSON.stringify(data, null, 2)}\n`)
}

const createId = (prefix: string) => {
  const timePart = Date.now().toString(36).toUpperCase()
  const randomPart = Math.random().toString(36).slice(2, 7).toUpperCase()

  return `${prefix}-${timePart}-${randomPart}`
}

const cleanText = (value: unknown) => String(value ?? '').trim()

const cleanCoordinate = (value: unknown) => {
  if (value === null || value === undefined || value === '') return null

  const coordinate = Number(value)

  return Number.isFinite(coordinate) ? coordinate : null
}

const getDistanceInMeters = (
  firstLatitude: number,
  firstLongitude: number,
  secondLatitude: number,
  secondLongitude: number,
) => {
  const earthRadiusMeters = 6371000
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180
  const latitudeDelta = toRadians(secondLatitude - firstLatitude)
  const longitudeDelta = toRadians(secondLongitude - firstLongitude)
  const firstLatitudeRadians = toRadians(firstLatitude)
  const secondLatitudeRadians = toRadians(secondLatitude)

  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitudeRadians) *
      Math.cos(secondLatitudeRadians) *
      Math.sin(longitudeDelta / 2) ** 2

  return 2 * earthRadiusMeters * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

const validatePoint = (body: Record<string, unknown>) => {
  const mapUrl = cleanText(body.mapUrl)
  const latitude = cleanCoordinate(body.latitude)
  const longitude = cleanCoordinate(body.longitude)

  if (!mapUrl) {
    return { error: 'El enlace de Google Maps es obligatorio' }
  }

  return { approximateLocation: 'Punto de encuentro', mapUrl, latitude, longitude }
}

const validateRunner = (body: Record<string, unknown>) => {
  const name = cleanText(body.name)
  const phone = cleanText(body.phone)

  if (!name || !phone) {
    return { error: 'Nombre y celular son obligatorios' }
  }

  return { name, phone }
}

const assignRunnerToPoint = (runner: Runner, points: MeetingPoint[]) => {
  const activePoints = points.filter((point) => point.status === 'active')
  const samePacePoint = activePoints.find((point) => point.preferredPace === runner.pace)
  const assignedPoint = samePacePoint || activePoints[0]

  if (!assignedPoint) return runner

  return {
    ...runner,
    status: 'assigned' as const,
    assignedPointId: assignedPoint.id,
  }
}

const buildDashboard = (data: PuntroteData) => {
  const activePoints = data.points.filter((point) => point.status === 'active')
  const runningNow = data.runners

  return {
    counts: {
      runningNow: runningNow.length,
      activePoints: activePoints.length,
    },
    points: activePoints.map((point) => ({
      id: point.id,
      name: point.name,
      city: point.city || city,
      approximateLocation: point.approximateLocation,
      mapUrl: point.mapUrl || '',
      preferredPace: point.preferredPace,
      hasCoordinates: point.latitude !== null && point.longitude !== null,
      runnerCount: runningNow.filter((runner) => runner.assignedPointId === point.id).length,
      arrivedAt: point.arrivedAt || null,
      createdAt: point.createdAt,
    })),
    runners: runningNow.map((runner) => ({
      id: runner.id,
      name: runner.name,
      city: runner.city || city,
      approximateLocation: runner.approximateLocation,
      pace: runner.pace,
      status: runner.status,
      assignedPointName:
        activePoints.find((point) => point.id === runner.assignedPointId)?.name || null,
      createdAt: runner.createdAt,
    })),
  }
}

createServer(async (request, response) => {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, corsHeaders)
    response.end()
    return
  }

  const url = new URL(request.url ?? '/', `http://${request.headers.host}`)

  try {
    if (request.method === 'GET' && url.pathname === '/api/health') {
      sendJson(response, 200, { ok: true })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/dashboard') {
      sendJson(response, 200, buildDashboard(await readData()))
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/points') {
      const body = (await readBody(request)) as Record<string, unknown>
      const pointData = validatePoint(body)

      if ('error' in pointData) {
        sendJson(response, 400, { error: pointData.error })
        return
      }

      const data = await readData()
      const point: MeetingPoint = {
        id: createId('POINT'),
        name: `Punto ${pointData.approximateLocation}`,
        phone: '',
        city,
        approximateLocation: pointData.approximateLocation,
        mapUrl: pointData.mapUrl,
        latitude: pointData.latitude,
        longitude: pointData.longitude,
        preferredPace: 'medio',
        status: 'active',
        arrivedAt: null,
        leftAt: null,
        createdAt: new Date().toISOString(),
      }

      data.points.unshift(point)
      data.runners = data.runners.map((runner) =>
        runner.status === 'running' ? assignRunnerToPoint(runner, data.points) : runner,
      )
      await writeData(data)

      sendJson(response, 201, {
        message: 'Punto de encuentro creado.',
        dashboard: buildDashboard(data),
      })
      return
    }

    if (
      request.method === 'POST' &&
      url.pathname.startsWith('/api/points/') &&
      url.pathname.endsWith('/arrived')
    ) {
      const pointId = decodeURIComponent(
        url.pathname.replace('/api/points/', '').replace('/arrived', ''),
      )
      const data = await readData()
      const point = data.points.find((item) => item.id === pointId)
      const body = (await readBody(request)) as Record<string, unknown>
      const latitude = cleanCoordinate(body.latitude)
      const longitude = cleanCoordinate(body.longitude)

      if (!point) {
        sendJson(response, 404, { error: 'Punto no encontrado' })
        return
      }

      if (point.latitude === null || point.longitude === null) {
        sendJson(response, 409, { error: 'Este punto no tiene GPS para validar llegada.' })
        return
      }

      if (latitude === null || longitude === null) {
        sendJson(response, 400, { error: 'Activa el GPS para confirmar llegada.' })
        return
      }

      const distanceMeters = getDistanceInMeters(
        point.latitude,
        point.longitude,
        latitude,
        longitude,
      )

      if (distanceMeters > arrivalRadiusMeters) {
        sendJson(response, 403, {
          error: `Estas a ${Math.round(distanceMeters)} metros del punto. Debes estar cerca para confirmar llegada.`,
        })
        return
      }

      point.arrivedAt = point.arrivedAt || new Date().toISOString()
      await writeData(data)

      sendJson(response, 200, {
        message: 'Llegada al sitio confirmada.',
        dashboard: buildDashboard(data),
      })
      return
    }

    if (
      request.method === 'POST' &&
      url.pathname.startsWith('/api/points/') &&
      url.pathname.endsWith('/left')
    ) {
      const pointId = decodeURIComponent(
        url.pathname.replace('/api/points/', '').replace('/left', ''),
      )
      const data = await readData()
      const point = data.points.find((item) => item.id === pointId)

      if (!point) {
        sendJson(response, 404, { error: 'Punto no encontrado' })
        return
      }

      if (!point.arrivedAt) {
        sendJson(response, 409, { error: 'Primero confirma que el grupo llego al sitio.' })
        return
      }

      point.status = 'closed'
      point.leftAt = point.leftAt || new Date().toISOString()
      data.runners = data.runners.map((runner) =>
        runner.assignedPointId === point.id
          ? { ...runner, status: 'running' as const, assignedPointId: null }
          : runner,
      )
      await writeData(data)

      sendJson(response, 200, {
        message: 'El grupo se retiro del punto.',
        dashboard: buildDashboard(data),
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/runners') {
      const body = (await readBody(request)) as Record<string, unknown>
      const person = validateRunner(body)

      if ('error' in person) {
        sendJson(response, 400, { error: person.error })
        return
      }

      const data = await readData()
      const runner = assignRunnerToPoint(
        {
          id: createId('RUN'),
          name: person.name,
          phone: person.phone,
          city,
          approximateLocation: '',
          latitude: null,
          longitude: null,
          pace: 'medio',
          status: 'running',
          assignedPointId: null,
          createdAt: new Date().toISOString(),
        },
        data.points,
      )

      data.runners.unshift(runner)
      await writeData(data)

      sendJson(response, 201, {
        message: runner.assignedPointId
          ? 'Corredor asignado a un punto activo.'
          : 'Corredor disponible hasta que exista un punto cercano.',
        runnerId: runner.id,
        dashboard: buildDashboard(data),
      })
      return
    }

    if (
      request.method === 'POST' &&
      url.pathname.startsWith('/api/runners/') &&
      url.pathname.endsWith('/stop')
    ) {
      const runnerId = decodeURIComponent(
        url.pathname.replace('/api/runners/', '').replace('/stop', ''),
      )
      const data = await readData()
      const runner = data.runners.find((item) => item.id === runnerId)

      if (!runner) {
        sendJson(response, 404, { error: 'Corredor no encontrado' })
        return
      }

      data.runnerHistory.unshift({
        ...runner,
        stoppedAt: new Date().toISOString(),
      })
      data.runners = data.runners.filter((runner) => runner.id !== runnerId)
      await writeData(data)

      sendJson(response, 200, {
        message: 'Dejaste de contar como trotando.',
        dashboard: buildDashboard(data),
      })
      return
    }

    sendJson(response, 404, { error: 'Ruta no encontrada' })
  } catch (error) {
    sendJson(response, 500, {
      error: error instanceof Error ? error.message : 'Error interno',
    })
  }
}).listen(port, '0.0.0.0', () => {
  console.log(`Puntrote API: http://localhost:${port}`)
})
