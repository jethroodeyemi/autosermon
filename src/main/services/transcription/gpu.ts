/**
 * What graphics hardware this computer has, and whether whisper can use it.
 *
 * The reason this matters is one measurement: Large v3 Turbo is the most
 * accurate model AutoSermon offers and it runs at 1.8 times real time on the
 * church's laptop, so it falls behind and drops audio. On a machine whose GPU
 * the engine can use it runs at a fraction of real time, and Turbo becomes the
 * right answer instead of Small.
 *
 * Everything here is a guess that has to be confirmed. ggml loads its backends
 * dynamically and, under a release build, says nothing at all when one fails to
 * load — it quietly leaves the CPU in charge. So a machine that looks like it
 * has a usable GPU may still be transcribing on its cores, and the only honest
 * proof is the engine's own greeting on stderr. `provenBackend` is that proof;
 * nothing here should be reported to the operator as fact without it.
 */
import { spawn } from 'node:child_process'
import { app } from 'electron'

/** The vendor of a graphics adapter, as far as the choice of engine cares. */
export type GpuVendor = 'nvidia' | 'amd' | 'intel' | 'apple' | 'none'

export interface GpuReport {
  vendor: GpuVendor
  /** The adapter's name, when anything could say it. */
  name: string | null
  /**
   * NVIDIA's display-driver version, as the number NVIDIA themselves print
   * (576.42), not the Windows WDDM version it is buried in.
   */
  driver: number | null
  /** Whether an accelerated engine is worth downloading for this machine. */
  accelerable: boolean
  /** Why, in a sentence the operator can act on. */
  reason: string
}

/**
 * PCI vendor ids. 0x1414 is Microsoft's Basic Render Driver, which is not a
 * graphics card — it is present on machines that certainly have one, and
 * counting it as an adapter reports a GPU on a machine with none.
 */
const NVIDIA = 0x10de
const AMD = 0x1002
const INTEL = 0x8086
const MICROSOFT_BASIC_RENDER = 0x1414

/**
 * The driver a CUDA 12 build needs.
 *
 * 527.41 is the floor for CUDA 12.x minor-version compatibility, which is what
 * lets a 12.4-built binary run on an older 12.x driver. Below it the CUDA
 * backend will not load and whisper will silently use the CPU after a download
 * of two thirds of a gigabyte.
 */
export const CUDA_DRIVER_FLOOR = 527.41

/**
 * NVIDIA's own version number, dug out of the Windows driver version.
 *
 * Windows reports something like "32.0.15.7642"; NVIDIA calls that 576.42. The
 * last two segments carry it: take the final five digits and put the point
 * three from the left.
 */
export const nvidiaDriverFromWddm = (wddm: string | null | undefined): number | null => {
  if (!wddm) return null
  const digits = wddm.split('.').slice(-2).join('')
  if (digits.length < 5) return null
  const five = digits.slice(-5)
  const value = Number(`${five.slice(0, 3)}.${five.slice(3)}`)
  return Number.isFinite(value) ? value : null
}

/** What `nvidia-smi --query-gpu=name,driver_version` says, if it runs at all. */
export const readNvidiaSmi = (): Promise<{ name: string; driver: number } | null> =>
  new Promise((resolve) => {
    let child
    try {
      child = spawn(
        'nvidia-smi',
        ['--query-gpu=name,driver_version', '--format=csv,noheader,nounits'],
        { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
      )
    } catch {
      resolve(null)
      return
    }
    let out = ''
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      out += chunk
    })
    // It is on PATH wherever a consumer driver is installed, and absent
    // otherwise — which is the strongest single signal there is.
    const giveUp = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* already gone */
      }
      resolve(null)
    }, 3000)
    giveUp.unref?.()
    child.on('error', () => {
      clearTimeout(giveUp)
      resolve(null)
    })
    child.on('exit', () => {
      clearTimeout(giveUp)
      const [name, driver] = (out.split(/\r?\n/)[0] ?? '').split(',').map((p) => p.trim())
      const value = Number(driver)
      resolve(name && Number.isFinite(value) ? { name, driver: value } : null)
    })
  })

/** The adapters Chromium can see, with the phantom software one removed. */
const adapters = async (): Promise<Array<{ vendorId: number; driverVersion?: string; deviceString?: string }>> => {
  try {
    const info = (await Promise.race([
      app.getGPUInfo('basic'),
      new Promise((resolve) => setTimeout(() => resolve(null), 2000))
    ])) as { gpuDevice?: Array<{ vendorId: number; driverVersion?: string; deviceString?: string }> } | null
    return (info?.gpuDevice ?? []).filter((d) => d.vendorId !== MICROSOFT_BASIC_RENDER)
  } catch {
    // A wedged GPU process, or --disable-gpu. Neither is worth an error.
    return []
  }
}

/**
 * What this machine has, and whether it is worth an accelerated engine.
 *
 * Deliberately does not trust `auxAttributes.supportsVulkan`: measured on a
 * Radeon 680M it reported false on a GPU that certainly supports Vulkan,
 * because it describes what Chromium is doing rather than what the system can
 * do. The `active` flag is likewise false on every adapter on a real machine.
 */
export const detectGpu = async (): Promise<GpuReport> => {
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    return {
      vendor: 'apple',
      name: 'Apple Silicon',
      driver: null,
      accelerable: true,
      reason: 'Apple Silicon runs the model on its graphics chip through Metal.'
    }
  }

  const found = await adapters()
  const smi = process.platform === 'win32' || process.platform === 'linux' ? await readNvidiaSmi() : null
  const nvidia = found.find((d) => d.vendorId === NVIDIA)

  if (smi || nvidia) {
    const driver = smi?.driver ?? nvidiaDriverFromWddm(nvidia?.driverVersion)
    const name = smi?.name ?? nvidia?.deviceString ?? 'NVIDIA graphics'
    if (process.platform !== 'win32') {
      return {
        vendor: 'nvidia',
        name,
        driver,
        accelerable: false,
        reason: 'There is no published CUDA build for this platform. Build whisper.cpp with CUDA and use “Locate engine”.'
      }
    }
    if (driver !== null && driver < CUDA_DRIVER_FLOOR) {
      return {
        vendor: 'nvidia',
        name,
        driver,
        accelerable: false,
        reason: `The NVIDIA driver is ${driver.toFixed(2)}. ${CUDA_DRIVER_FLOOR} or newer is needed; update it and check again.`
      }
    }
    return {
      vendor: 'nvidia',
      name,
      driver,
      accelerable: true,
      reason: 'This machine can run the model on its NVIDIA graphics card.'
    }
  }

  const amd = found.find((d) => d.vendorId === AMD)
  const intel = found.find((d) => d.vendorId === INTEL)
  if (amd || intel) {
    return {
      vendor: amd ? 'amd' : 'intel',
      name: (amd ?? intel)?.deviceString ?? null,
      driver: null,
      accelerable: false,
      reason:
        'whisper.cpp publishes no build that uses AMD or Intel graphics on Windows. This computer transcribes on its processor.'
    }
  }

  return {
    vendor: 'none',
    name: found[0]?.deviceString ?? null,
    driver: null,
    accelerable: false,
    reason: 'No graphics chip the speech engine can use. This computer transcribes on its processor.'
  }
}

/**
 * Which backend an engine actually loaded, from its own greeting.
 *
 * The only trustworthy answer. ggml prints "found N CUDA devices" or
 * "ggml_vulkan: Found N Vulkan devices" on stderr when a backend comes up, and
 * prints nothing at all when one fails — so absence of the line is the failure,
 * and there is nothing else to read it from.
 */
export const provenBackend = (stderr: string): 'cuda' | 'vulkan' | 'metal' | 'cpu' => {
  if (/found \d+ CUDA device/i.test(stderr)) return 'cuda'
  if (/ggml_vulkan:\s*Found \d+ Vulkan device/i.test(stderr)) return 'vulkan'
  if (/ggml_metal_init|using Metal/i.test(stderr)) return 'metal'
  return 'cpu'
}
