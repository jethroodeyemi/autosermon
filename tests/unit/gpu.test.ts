/**
 * Reading a machine's graphics hardware, and proving what the engine did.
 *
 * The traps here were all measured on real machines rather than imagined, and
 * every one of them would produce the same failure if got wrong: a two thirds
 * of a gigabyte download followed by transcription on the processor, with
 * nothing said about it, because ggml loads its backends silently and says
 * nothing when one fails.
 */
import { describe, expect, it } from 'vitest'
import { CUDA_DRIVER_FLOOR, nvidiaDriverFromWddm, provenBackend } from '../../src/main/services/transcription/gpu'

describe('the driver number NVIDIA actually prints', () => {
  it('digs it out of the Windows version', () => {
    /*
     * Windows says "32.0.15.7642"; NVIDIA calls that driver 576.42, and the
     * CUDA floor is quoted in NVIDIA's numbering, so the two have to be
     * compared in the same units or every machine looks too old.
     */
    expect(nvidiaDriverFromWddm('32.0.15.7642')).toBeCloseTo(576.42, 2)
    expect(nvidiaDriverFromWddm('31.0.15.5222')).toBeCloseTo(552.22, 2)
    expect(nvidiaDriverFromWddm('31.0.15.2698')).toBeCloseTo(526.98, 2)
  })

  it('says nothing rather than guessing', () => {
    expect(nvidiaDriverFromWddm(null)).toBeNull()
    expect(nvidiaDriverFromWddm('')).toBeNull()
    expect(nvidiaDriverFromWddm('32.0')).toBeNull()
  })

  it('puts a real driver on the right side of the CUDA floor', () => {
    // 526.98 predates CUDA 12 minor-version compatibility; 552.22 does not.
    expect(nvidiaDriverFromWddm('31.0.15.2698')!).toBeLessThan(CUDA_DRIVER_FLOOR)
    expect(nvidiaDriverFromWddm('31.0.15.5222')!).toBeGreaterThan(CUDA_DRIVER_FLOOR)
  })
})

describe('what the engine actually loaded', () => {
  /*
   * The only trustworthy answer. Both the CUDA and the Vulkan builds are
   * compiled with backends loaded dynamically, and under a release build a
   * backend that fails to load prints nothing at all — so the app must read
   * the engine's own greeting rather than trust the hardware it detected.
   */
  it('believes the greeting', () => {
    expect(provenBackend('whisper_init: found 1 CUDA devices:\n  Device 0: NVIDIA GeForce RTX 4070')).toBe('cuda')
    expect(provenBackend('ggml_vulkan: Found 1 Vulkan devices:\nggml_vulkan: 0 = AMD Radeon(TM) Graphics')).toBe(
      'vulkan'
    )
    expect(provenBackend('ggml_metal_init: allocating')).toBe('metal')
  })

  it('calls silence what it is', () => {
    // A failed backend load is silent, so an ordinary banner means the
    // processor did the work — however promising the hardware looked.
    expect(provenBackend('whisper_init_with_params_no_state: use gpu = 1\nwhisper_model_load: loading model')).toBe(
      'cpu'
    )
    expect(provenBackend('')).toBe('cpu')
  })

  it('is not fooled by the engine merely saying it would like a GPU', () => {
    /*
     * "use gpu = 1" is what whisper prints when it was *asked* for one, not
     * when it got one. Treating that as proof is exactly the mistake that
     * would report acceleration on a machine transcribing on its cores.
     */
    expect(provenBackend('whisper_init_with_params_no_state: use gpu    = 1')).toBe('cpu')
  })
})
