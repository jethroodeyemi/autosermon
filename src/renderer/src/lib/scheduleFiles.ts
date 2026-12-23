/**
 * What the Schedule screen's "From file…" offers to open.
 *
 * A schedule file (written by its Export schedule…), a service file,
 * whose schedule it loads, or a JSON run sheet.
 * The schedule extension is the one the library writes (`DOC_EXTENSIONS` in
 * main/services/formats.ts); the picker once asked for ".asched", one letter
 * short, and hid every saved schedule behind "All files".
 */
export const SCHEDULE_FILE_EXTENSIONS = ['assched', 'assvc', 'json']
