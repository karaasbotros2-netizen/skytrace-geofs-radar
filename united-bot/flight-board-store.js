import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export function createFlightBoardStore(filePath) {
  let writeQueue = Promise.resolve()

  async function readBoards() {
    try {
      return JSON.parse(await readFile(filePath, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return []
      throw error
    }
  }

  async function writeBoards(boards) {
    await mkdir(dirname(filePath), { recursive: true })
    await writeFile(filePath, `${JSON.stringify(boards, null, 2)}\n`)
  }

  return {
    async list() {
      return readBoards()
    },
    async get(guildId) {
      const boards = await readBoards()
      return boards.find((board) => board.guildId === guildId)
    },
    async set(board) {
      writeQueue = writeQueue.then(async () => {
        const boards = await readBoards()
        const index = boards.findIndex((item) => item.guildId === board.guildId)
        if (index === -1) boards.push(board)
        else boards[index] = board
        await writeBoards(boards)
      })
      await writeQueue
    },
  }
}
