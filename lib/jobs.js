/**
 * Job runner for long build operations (create, duplicate, export, import).
 *
 * One job at a time by configuration, queued otherwise. Progress is a plain
 * JSON snapshot so the UI can poll it and the WebSocket bridge can stream it
 * without any Node object leaking into the wire format.
 */
export class JobError extends Error {
  constructor(message, code = 'EJOB') {
    super(message)
    this.name = 'JobError'
    this.code = code
  }
}

export class CancelError extends Error {
  constructor(message = 'операция отменена') {
    super(message)
    this.name = 'CancelError'
    this.code = 'ECANCELED'
  }
}

let counter = 0

export class Jobs {
  constructor(options = {}) {
    this.limit = Math.max(1, Number(options.maxParallelJobs) || 1)
    this.jobs = new Map()
    this.queue = []
    this.listeners = new Set()
    this.active = 0
    this.onEvent = options.onEvent
  }

  setLimit(limit) {
    this.limit = Math.max(1, Number(limit) || 1)
    this.#pump()
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  #emit(job, type = 'update') {
    const snapshot = this.snapshot(job)
    for (const listener of this.listeners) {
      try { listener({ type, job: snapshot }) } catch { /* listener errors are not fatal */ }
    }
    this.onEvent?.(type, snapshot)
  }

  snapshot(job) {
    return {
      id: job.id,
      kind: job.kind,
      title: job.title,
      buildId: job.buildId,
      status: job.status,
      phase: job.phase,
      percent: job.percent,
      message: job.message,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      error: job.error,
      result: job.result,
      log: job.log.slice(-60),
    }
  }

  list({ activeOnly = false } = {}) {
    const list = [...this.jobs.values()].filter((job) => !activeOnly || job.status === 'running' || job.status === 'queued')
    return list.sort((a, b) => b.createdAt - a.createdAt).map((job) => this.snapshot(job))
  }

  get(id) {
    const job = this.jobs.get(id)
    return job ? this.snapshot(job) : null
  }

  get activeCount() {
    return [...this.jobs.values()].filter((job) => job.status === 'running').length
  }

  create({ kind, title, buildId = null, total = 4 }) {
    const job = {
      id: `job-${Date.now().toString(36)}-${(counter += 1).toString(36)}`,
      kind,
      title: title || kind,
      buildId,
      status: 'queued',
      phase: 'в очереди',
      percent: 0,
      message: '',
      log: [],
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      error: null,
      result: null,
      canceled: false,
      total,
      steps: 0,
    }
    this.jobs.set(job.id, job)
    this.#pruneJobs()
    this.#emit(job, 'created')
    return job
  }

  #pruneJobs() {
    if (this.jobs.size <= 40) return
    const finished = [...this.jobs.values()].filter((job) => job.status === 'done' || job.status === 'failed' || job.status === 'canceled')
    finished.sort((a, b) => a.createdAt - b.createdAt)
    while (this.jobs.size > 40 && finished.length > 0) {
      const victim = finished.shift()
      this.jobs.delete(victim.id)
    }
  }

  /**
   * Run `work` under the job. `work` receives a controller:
   *   progress({phase, percent, message}), step(), log(line), checkCancel()
   */
  start(job, work) {
    return new Promise((resolve, reject) => {
      const task = { job, work, resolve, reject }
      this.queue.push(task)
      this.#pump()
    })
  }

  #pump() {
    while (this.active < this.limit && this.queue.length > 0) {
      const task = this.queue.shift()
      this.active += 1
      this.#run(task).finally(() => {
        this.active -= 1
        this.#pump()
      })
    }
  }

  async #run({ job, work, resolve, reject }) {
    job.status = 'running'
    job.startedAt = Date.now()
    job.phase = 'старт'
    this.#emit(job)
    const controller = {
      progress: (patch = {}) => {
        if (patch.phase) job.phase = patch.phase
        if (typeof patch.percent === 'number') job.percent = Math.max(0, Math.min(100, Math.round(patch.percent)))
        if (patch.message !== undefined) job.message = String(patch.message).slice(0, 400)
        if (patch.total) job.total = patch.total
        this.#emit(job)
      },
      step: () => {
        job.steps += 1
        job.percent = Math.min(99, Math.round((job.steps / Math.max(1, job.total)) * 100))
        this.#emit(job)
      },
      log: (line) => {
        job.log.push({ at: new Date().toISOString(), line: String(line).slice(0, 600) })
        if (job.log.length > 400) job.log = job.log.slice(-200)
        this.#emit(job, 'log')
      },
      checkCancel: () => {
        if (job.canceled) throw new CancelError()
      },
    }
    try {
      const result = await work(controller)
      job.status = 'done'
      job.percent = 100
      job.phase = 'готово'
      job.result = result ?? null
      job.finishedAt = Date.now()
      this.#emit(job, 'done')
      resolve(result)
    } catch (error) {
      if (error instanceof CancelError || job.canceled) {
        job.status = 'canceled'
        job.phase = 'отменено'
      } else {
        job.status = 'failed'
        job.phase = 'ошибка'
        job.error = error?.message || String(error)
      }
      job.finishedAt = Date.now()
      this.#emit(job, job.status)
      reject(error)
    }
  }

  cancel(id) {
    const job = this.jobs.get(id)
    if (!job) return false
    if (job.status === 'queued') {
      this.queue = this.queue.filter((task) => task.job.id !== id)
      job.status = 'canceled'
      job.finishedAt = Date.now()
      job.phase = 'отменено'
      this.#emit(job, 'canceled')
      return true
    }
    if (job.status === 'running') {
      job.canceled = true
      job.phase = 'отмена…'
      this.#emit(job)
      return true
    }
    return false
  }

  async cancelAll() {
    for (const job of this.jobs.values()) this.cancel(job.id)
  }
}
