import { Command } from 'commander'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerRunCommand } from './cmd-run'

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  setLevelLogger: vi.fn()
}))

vi.mock('../../core/main', () => ({
  RunManager: class {
    run = mocks.run
  }
}))

vi.mock('../../core/components/handlers/loggers', () => ({
  setLevelLogger: mocks.setLevelLogger
}))

function createProgram(): Command {
  const program = new Command().exitOverride().configureOutput({
    writeOut: () => undefined,
    writeErr: () => undefined
  })
  registerRunCommand(program)
  return program
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('run command', () => {
  it('preserves undefined filters and false boolean defaults', async () => {
    await createProgram().parseAsync(['run'], { from: 'user' })

    expect(mocks.run).toHaveBeenCalledWith({ server: undefined, paths: undefined }, false, false, expect.any(Function))
  })

  it('passes names and decimal identifiers from a variadic path option as strings', async () => {
    await createProgram().parseAsync(['run', '--server', '7', '--path', '42', 'photos', '9007199254740993', '--report'], { from: 'user' })

    expect(mocks.run).toHaveBeenCalledWith({ server: 7, paths: ['42', 'photos', '9007199254740993'] }, true, false, expect.any(Function))
  })

  it('accumulates repeated path options', async () => {
    await createProgram().parseAsync(['run', '-p', '1', 'photos', '-p', '2', 'documents'], { from: 'user' })

    expect(mocks.run).toHaveBeenCalledWith({ server: undefined, paths: ['1', 'photos', '2', 'documents'] }, false, false, expect.any(Function))
  })

  it('enables debug logging before running asynchronously', async () => {
    await createProgram().parseAsync(['run', '--debug', '--async'], { from: 'user' })

    expect(mocks.setLevelLogger).toHaveBeenCalledWith('debug')
    expect(mocks.run).toHaveBeenCalledWith({ server: undefined, paths: undefined }, false, true, expect.any(Function))
  })

  it('writes protocol refusals to stderr and exits with an error', async () => {
    const previousExitCode = process.exitCode
    const message = 'Connection https://server.test: Sync-in Server 3.x is required to connect.'
    const stderr = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      process.exitCode = 0
      mocks.run.mockImplementationOnce(async (_filter, _reportOnly, _async, onIncompatibleProtocol) => {
        onIncompatibleProtocol(message)
      })

      await createProgram().parseAsync(['run', '--server', 'server'], { from: 'user' })

      expect(stderr).toHaveBeenCalledExactlyOnceWith(message)
      expect(process.exitCode).toBe(1)
    } finally {
      process.exitCode = previousExitCode
      stderr.mockRestore()
    }
  })
})
