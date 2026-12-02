import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export function createStaffApplicationStore(filePath) {
  let writeQueue = Promise.resolve()

  async function readApplications() {
    try {
      const applications = JSON.parse(await readFile(filePath, 'utf8'))
      if (!Array.isArray(applications)) {
        throw new Error('SentiBot staff applications must be stored as a JSON array.')
      }
      return applications
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }

  function updateApplications(update) {
    const operation = writeQueue.then(async () => {
      const applications = await readApplications()
      update(applications)
      await mkdir(dirname(filePath), { recursive: true })
      await writeFile(filePath, `${JSON.stringify(applications, null, 2)}\n`)
    })
    writeQueue = operation.catch(() => {})
    return operation
  }

  return {
    async add(application) {
      return updateApplications((applications) => {
        if (applications.some((item) => item.id === application.id)) {
          throw new Error(`Staff application ${application.id} already exists.`)
        }
        applications.push(application)
      })
    },

    async get(applicationId) {
      await writeQueue
      return (await readApplications()).find((application) => application.id === applicationId)
    },

    async decide(applicationId, decision) {
      if (!['approved', 'rejected'].includes(decision.status)) {
        throw new TypeError('Staff application decisions must be approved or rejected.')
      }
      let updated
      await updateApplications((applications) => {
        const application = applications.find((item) => item.id === applicationId)
        if (!application || application.status !== 'pending') return
        Object.assign(application, decision)
        updated = { ...application }
      })
      return updated
    },
  }
}
