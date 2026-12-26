/**
 * Bible translations: the official download catalogue, third-party catalogues
 * and the "get more" guidance. Everything here talks to the real bible service —
 * installs download, uninstalls delete, and Import files opens a file picker
 * that reads USFM, OSIS, JSON, CSV and plain-text Bibles (bible/import.ts).
 *
 * Removing follows the rule the service enforces, the same one Settings shows:
 * anything but the last installed translation.
 *
 * Licensed translations (NIV, NKJV, …) sit in Official translations beside the
 * free ones, with their publisher and what the store says: Buy, Install once
 * bought, or not yet available — no Buy at all until the publisher's licence
 * is in place. Buy opens Stripe Checkout in the browser; the window then asks
 * the store again when it regains focus and every few seconds, so Install
 * appears as soon as the payment lands, without a restart.
 */
import { appLanguage, appLocale, tr, trn } from '@shared/i18n'
import { fixed } from '@shared/units'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BibleTranslation } from '@shared/types'
import { MAX_STARRED } from '@shared/bible-search'
import { folded } from '@shared/words'
import { APP_STORE } from '@/lib/appStore'
import { useStore } from '@/store'
import { SignInForm } from './SignInForm'
import {
  Badge,
  Button,
  ConfirmDialog,
  Input,
  Modal,
  Select,
  Spinner,
  Tabs,
  useMenu,
  useToast
} from '@/components/ui'
import { bytes } from '@/lib/format'
import s from './overlays.module.css'

type Tab = 'official' | 'third' | 'more'

const SOURCES_URL = 'https://autosermon.app/bibles'
const CATALOGS_URL = 'https://autosermon.app/bibles/catalogs'

/** Friendly names for the language codes the catalogue uses. */
const LANGUAGES: Record<string, string> = {
  eng: 'English',
  en: 'English',
  spa: 'Español',
  es: 'Español',
  fra: 'Français',
  fr: 'Français',
  deu: 'Deutsch',
  de: 'Deutsch',
  por: 'Português',
  pt: 'Português',
  swa: 'Kiswahili',
  yor: 'Yorùbá',
  hau: 'Hausa',
  ibo: 'Igbo',
  get grc() { return tr('Greek (Koine)') },
  get heb() { return tr('Hebrew') },
  get lat() { return tr('Latin') }
}

/** A language by its own name: "Русский". A code no system knows is shown as it is. */
const languageName = (code: string): string => {
  const known = LANGUAGES[code.toLowerCase()]
  if (known) return known
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code)
    return name ? name[0].toLocaleUpperCase(code) + name.slice(1) : code
  } catch {
    return code
  }
}

/** "$12.99" from minor units. */
const price = (minor: number, currency: string): string => {
  try {
    return new Intl.NumberFormat(appLocale(), { style: 'currency', currency: currency.toUpperCase() }).format(minor / 100)
  } catch {
    return `${fixed(minor / 100, 2)} ${currency.toUpperCase()}`
  }
}

/** How often the window asks the store after Buy, and for how long. */
const OWNED_POLL_MS = 5_000
const OWNED_POLL_FOR_MS = 15 * 60_000

/**
 * The catalogue's row with what is installed laid over it. A licensed row only
 * takes a licensed install: an import of the operator's own under the same id
 * is not the translation the store sold.
 */
const withInstalled = (row: BibleTranslation, installed: BibleTranslation | undefined): BibleTranslation => {
  if (!installed || (row.licensed && !installed.licensed)) return row
  return { ...row, ...installed, store: row.store, publisher: installed.publisher ?? row.publisher, copyright: row.copyright || installed.copyright }
}

interface RowProps {
  t: BibleTranslation
  busy: boolean
  buying: boolean
  starred: boolean
  isDefault: boolean
  onInstall: () => void
  onBuy: () => void
  onMenu: (e: React.MouseEvent) => void
}

const TranslationRow: React.FC<RowProps> = ({ t, busy, buying, starred, isDefault, onInstall, onBuy, onMenu }) => {
  const offer = t.licensed && !t.installed ? t.store : undefined
  return (
    <div className={s.transRow} data-translation={t.id}>
      <span className={s.transMain}>
        <span className={s.transName}>
          {t.name}
          {starred && (
            <span title={tr('Starred')} style={{ color: 'var(--warning)', marginLeft: 6 }}>
              ★
            </span>
          )}
        </span>
        <span className={s.transMeta}>
          {[t.id, t.licensed && t.publisher, t.installed && t.size && bytes(t.size)].filter(Boolean).join(' · ')}
        </span>
        {t.licensed && t.copyright && (t.installed || offer?.state === 'owned') && (
          <span className={s.transNotice}>{t.copyright}</span>
        )}
      </span>
      {isDefault && <Badge>{tr('Default')}</Badge>}
      {t.installed ? (
        <Button size="sm" onClick={onMenu} title={tr('Manage {name}', { name: t.name })}>
          {tr('Installed ▾')}
        </Button>
      ) : busy ? (
        <Button size="sm" disabled>
          <Spinner />
          {tr('Installing…')}
        </Button>
      ) : offer?.state === 'buy' && offer.price !== undefined && !APP_STORE ? (
        <Button size="sm" variant="primary" disabled={buying} onClick={onBuy}>
          {buying ? <Spinner /> : null}
          {tr('Buy {price}', { price: price(offer.price, offer.currency ?? 'usd') })}
        </Button>
      ) : offer?.state === 'unavailable' || (APP_STORE && offer?.state === 'buy') ? (
        <span className={s.transState}>{tr('Not yet available')}</span>
      ) : offer?.state === 'unreachable' ? (
        <span className={s.transState}>{tr('Offline')}</span>
      ) : (
        <Button size="sm" variant="primary" onClick={onInstall}>
          {tr('Install')}
        </Button>
      )}
    </div>
  )
}

export const TranslationsModal: React.FC = () => {
  const open = useStore((st) => st.translationsModal)
  // Raised above whichever modal opened it, so it never lands underneath.
  const stacked = useStore((st) => st.onboardingOpen || st.compareOpen !== null)
  const setOverlay = useStore((st) => st.setOverlay)
  const setTranslation = useStore((st) => st.setTranslation)
  const patchSettings = useStore((st) => st.patchSettings)
  const starred = useStore((st) => st.settings?.bible.starred) ?? []
  const defaultTranslation = useStore((st) => st.settings?.bible.defaultTranslation) ?? ''

  const [tab, setTab] = useState<Tab>('official')
  const [catalog, setCatalog] = useState<BibleTranslation[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [installing, setInstalling] = useState<string[]>([])
  const [language, setLanguage] = useState('all')
  const [query, setQuery] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [thirdParty, setThirdParty] = useState<BibleTranslation[] | null>(null)
  const [thirdBusy, setThirdBusy] = useState(false)
  const [thirdError, setThirdError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<BibleTranslation | null>(null)
  const [reload, setReload] = useState(0)
  /** A licensed translation whose checkout is open in the browser. */
  const [awaiting, setAwaiting] = useState<{ id: string; since: number } | null>(null)
  const [buying, setBuying] = useState<string | null>(null)
  /** Buy was pressed while signed out: sign in, then carry on to checkout. */
  const [signInFor, setSignInFor] = useState<BibleTranslation | null>(null)
  const signedIn = useStore((st) => st.account.signedIn)

  const { menu, openUnder } = useMenu()
  const { push } = useToast()

  const close = useCallback(() => setOverlay({ translationsModal: false }), [setOverlay])

  /** The last installed translation cannot be removed. */
  const installedCount = useMemo(() => catalog.filter((t) => t.installed).length, [catalog])

  /** The catalogue with what is installed laid over it. Throws for the caller to report. */
  const readCatalog = useCallback(async (): Promise<BibleTranslation[]> => {
    const [cat, installed] = await Promise.all([
      window.autosermon['bible:catalog'](),
      window.autosermon['bible:translations']()
    ])
    const byId = new Map(installed.map((t) => [t.id, t]))
    const merged = cat.map((t) => withInstalled(t, byId.get(t.id)))
    for (const t of installed) if (!merged.some((m) => m.id === t.id)) merged.push(t)
    return merged
  }, [])

  /* The catalogue is a screen-local read; the store does not carry it. */
  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const merged = await readCatalog()
        if (alive) setCatalog(merged)
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [open, reload, readCatalog])

  /** Asks again without the spinner: after Buy, on focus, and on the poll below. */
  const refreshing = useRef(false)
  const refresh = useCallback(async () => {
    if (refreshing.current) return
    refreshing.current = true
    try {
      setCatalog(await readCatalog())
    } catch {
      // The list on screen stays; the next refresh tries again.
    } finally {
      refreshing.current = false
    }
  }, [readCatalog])

  /*
   * After Buy, the purchase arrives through the store, not through this
   * window: ask again whenever the operator comes back to the app from the
   * browser, and every few seconds while a checkout is open.
   */
  useEffect(() => {
    if (!open) return
    const onFocus = (): void => void refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [open, refresh])

  useEffect(() => {
    if (!open || !awaiting) return
    const timer = setInterval(() => {
      if (Date.now() - awaiting.since > OWNED_POLL_FOR_MS) setAwaiting(null)
      else void refresh()
    }, OWNED_POLL_MS)
    return () => clearInterval(timer)
  }, [open, awaiting, refresh])

  useEffect(() => {
    if (!awaiting) return
    const row = catalog.find((t) => t.id === awaiting.id)
    if (row && (row.installed || row.store?.state === 'owned')) {
      setAwaiting(null)
      push('success', tr('{name} is ready to install.', { name: row.name }))
    }
  }, [catalog, awaiting, push])

  useEffect(() => {
    if (open) return
    setTab('official')
    setQuery('')
    setThirdParty(null)
    setThirdError(null)
    setSignInFor(null)
  }, [open])

  const buy = useCallback(
    async (t: BibleTranslation) => {
      setBuying(t.id)
      try {
        const res = await window.autosermon['bible:buy'](t.id)
        if (res.signIn) {
          setSignInFor(t)
          return
        }
        if (!res.ok) {
          push('error', tr('Could not open checkout. {reason}', { reason: res.error ?? '' }).trim())
          return
        }
        setAwaiting({ id: t.id, since: Date.now() })
        push('info', tr('Finish checkout in your browser.'))
      } catch (err) {
        push('error', tr('Could not open checkout. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
      } finally {
        setBuying(null)
      }
    },
    [push]
  )

  /* Signed in from the Buy prompt: carry straight on to checkout. */
  useEffect(() => {
    if (!signInFor || !signedIn) return
    const t = signInFor
    setSignInFor(null)
    void buy(t)
  }, [signInFor, signedIn, buy])

  const install = useCallback(
    async (t: BibleTranslation) => {
      setInstalling((x) => [...x, t.id])
      try {
        const done = await window.autosermon['bible:install'](t.id)
        setCatalog((list) => list.map((x) => (x.id === done.id ? withInstalled(x, done) : x)))
        setThirdParty((list) => list?.map((x) => (x.id === done.id ? done : x)) ?? null)
        // The main process toasts the download and its result itself.
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        // A failed download was toasted there too; what it refuses before starting (signed out, another install running) only comes back here.
        const said = tr('Could not install {name}: {message}', { name: t.name, message: '\n' }).split('\n')[0]
        if (!message.startsWith(said)) push('error', tr('Could not install {name}. {reason}', { name: t.name, reason: message }).trim())
      } finally {
        setInstalling((x) => x.filter((id) => id !== t.id))
      }
    },
    [push]
  )

  const uninstall = useCallback(
    async (t: BibleTranslation) => {
      try {
        await window.autosermon['bible:uninstall'](t.id)
        // The service refuses the last translation and says why itself, so
        // only a translation that is really gone is shown as removed.
        const still = (await window.autosermon['bible:translations']()).some((x) => x.id === t.id)
        if (still) return
        // An imported file is not in any catalogue, so once it is gone there
        // is nothing to reinstall — the row goes rather than sitting there
        // with an "Install" button that cannot work.
        const drop = t.source === 'import'
        setCatalog((list) =>
          drop
            ? list.filter((x) => x.id !== t.id)
            : list.map((x) => (x.id === t.id ? { ...x, installed: false } : x))
        )
        setThirdParty((list) =>
          drop
            ? (list?.filter((x) => x.id !== t.id) ?? null)
            : (list?.map((x) => (x.id === t.id ? { ...x, installed: false } : x)) ?? null)
        )
        push('info', tr('{name} removed.', { name: t.name }))
      } catch (err) {
        push('error', tr('Could not remove {name}. {reason}', { name: t.name, reason: err instanceof Error ? err.message : '' }).trim())
      }
    },
    [push]
  )

  const toggleStar = useCallback(
    (id: string) => {
      const on = starred.includes(id)
      // The same limit the version picker keeps; a sixth star was saved here and then dropped by the Bible screen.
      if (!on && starred.length >= MAX_STARRED) {
        push('warn', trn(MAX_STARRED, 'You can star up to {n} translation. Unstar one first.', 'You can star up to {n} translations. Unstar one first.'))
        return
      }
      void patchSettings({ bible: { starred: on ? starred.filter((x) => x !== id) : [...starred, id] } })
    },
    [starred, patchSettings, push]
  )

  const rowMenu = useCallback(
    (e: React.MouseEvent, t: BibleTranslation) => {
      openUnder(e, [
        {
          label: tr('Use as default translation'),
          checked: defaultTranslation === t.id,
          disabled: defaultTranslation === t.id,
          onSelect: () => void setTranslation(t.id)
        },
        {
          label: starred.includes(t.id) ? tr('Remove star') : tr('Star this translation'),
          onSelect: () => toggleStar(t.id)
        },
        { sep: true },
        {
          label: tr('Remove'),
          danger: true,
          disabled: installedCount <= 1,
          onSelect: () => setConfirmRemove(t)
        }
      ])
    },
    [openUnder, defaultTranslation, setTranslation, starred, toggleStar, installedCount]
  )

  const addSource = useCallback(async () => {
    const url = sourceUrl.trim()
    if (!url) return
    setThirdBusy(true)
    setThirdError(null)
    try {
      const found = await window.autosermon['bible:catalog'](url)
      setThirdParty(found)
      if (!found.length) push('warn', tr('That catalog listed no translations.'))
    } catch (err) {
      setThirdParty(null)
      setThirdError(err instanceof Error ? err.message : String(err))
    } finally {
      setThirdBusy(false)
    }
  }, [sourceUrl, push])

  const importFile = useCallback(async () => {
    try {
      // The service already names each file as it lands — "Imported X — N
      // verses." or why one did not — so this only updates the list, rather
      // than adding its own "Imported N translations." on top.
      const added = await window.autosermon['bible:importFile']()
      if (added.length) {
        setCatalog((list) => {
          const next = list.slice()
          for (const t of added) {
            const at = next.findIndex((x) => x.id === t.id)
            if (at >= 0) next[at] = t
            else next.push(t)
          }
          return next
        })
        setTab('official')
      }
    } catch (err) {
      push('error', tr('Import failed. {reason}', { reason: err instanceof Error ? err.message : '' }).trim())
    }
  }, [push])

  const languages = useMemo(() => {
    const set = new Map<string, string>()
    for (const t of catalog) set.set(t.language.toLowerCase(), languageName(t.language))
    return [...set.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [catalog])

  const grouped = useMemo(() => {
    const q = folded(query.trim())
    const matches = catalog.filter((t) => {
      if (language !== 'all' && t.language.toLowerCase() !== language) return false
      if (!q) return true
      return (
        folded(t.name).includes(q) ||
        t.id.toLowerCase().includes(q) ||
        folded(languageName(t.language)).includes(q)
      )
    })
    const map = new Map<string, BibleTranslation[]>()
    for (const t of matches) {
      const key = languageName(t.language)
      const list = map.get(key)
      if (list) list.push(t)
      else map.set(key, [t])
    }
    const own = languageName(appLanguage())
    return [...map.entries()]
      .sort((a, b) => (a[0] === own ? -1 : b[0] === own ? 1 : a[0] === 'English' ? -1 : b[0] === 'English' ? 1 : a[0].localeCompare(b[0])))
      .map(([name, list]) => [name, list.sort((a, b) => a.name.localeCompare(b.name))] as const)
  }, [catalog, language, query])

  const renderRow = (t: BibleTranslation): React.ReactNode => (
    <TranslationRow
      key={`${t.source}-${t.id}`}
      t={t}
      busy={installing.includes(t.id)}
      buying={buying === t.id}
      starred={starred.includes(t.id)}
      isDefault={defaultTranslation === t.id}
      onInstall={() => void install(t)}
      onBuy={() => void buy(t)}
      onMenu={(e) => rowMenu(e, t)}
    />
  )

  return (
    <>
      <Modal
        open={open}
        onClose={close}
        width={720}
        align="top"
        zIndex={stacked ? 86 : undefined}
        title={tr('Bible translations')}
        beforeBody={
          <div style={{ padding: '12px 20px 0', borderBottom: '1px solid var(--border)' }}>
            <Tabs
              value={tab}
              onChange={setTab}
              options={[
                { value: 'official', label: tr('Official') },
                { value: 'third', label: tr('Third party') },
                { value: 'more', label: tr('Import') }
              ]}
            />
          </div>
        }
      >
        <div className={s.stack}>
          {tab === 'official' && (
            <>
              <div className={s.filterGrid}>
                <Select
                  size="md"
                  aria-label={tr('Filter by language')}
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="all">{tr('All languages')}</option>
                  {languages.map(([code, name]) => (
                    <option key={code} value={code}>
                      {name}
                    </option>
                  ))}
                </Select>
                <Input
                  size="md"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={tr('Search translations')}
                  aria-label={tr('Search translations')}
                />
              </div>

              {loading && (
                <div className={s.busyRow}>
                  <Spinner />
                  {tr('Loading catalog…')}
                </div>
              )}

              {!loading && error && (
                <div className={s.errorBox}>
                  <span style={{ flex: 1 }}>{tr('Could not load the catalog. {reason}', { reason: error })}</span>
                  <Button size="xs" onClick={() => setReload((n) => n + 1)}>
                    {tr('Retry')}
                  </Button>
                </div>
              )}

              {!loading && !error && grouped.length === 0 && (
                <div className={`${s.noteBox} ${s.noteBoxDashed}`}>
                  {query.trim() ? tr('No translations match “{query}”', { query: query.trim() }) : tr('No translations match that filter')}
                </div>
              )}

              {!loading &&
                grouped.map(([name, list]) => (
                  <React.Fragment key={name}>
                    <div className={s.sectionLabel}>{name}</div>
                    {list.map(renderRow)}
                  </React.Fragment>
                ))}
            </>
          )}

          {tab === 'third' && (
            <>
              <div className={s.rowBetween}>
                <span style={{ fontWeight: 500 }}>{tr('Catalog source URL')}</span>
                <Button size="sm" onClick={() => void window.autosermon['app:openExternal'](CATALOGS_URL)}>
                  {tr('Find third-party catalogs ↗')}
                </Button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Input
                  size="lg"
                  mono
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void addSource()
                  }}
                  placeholder="https://example.com/bibles.json"
                  aria-label={tr('Catalog source URL')}
                  style={{ flex: 1 }}
                />
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!sourceUrl.trim() || thirdBusy}
                  onClick={() => void addSource()}
                >
                  {thirdBusy ? <Spinner /> : null}
                  {tr('Add source')}
                </Button>
              </div>
              <p className={s.copySm}>{tr('Check each source’s license before use')}</p>

              {thirdError && (
                <div className={s.errorBox}>
                  <span style={{ flex: 1 }}>{tr('Could not read that catalog. {reason}', { reason: thirdError })}</span>
                  <Button size="xs" onClick={() => void addSource()}>
                    {tr('Retry')}
                  </Button>
                </div>
              )}

              {!thirdError && !thirdParty && (
                <div className={`${s.noteBox} ${s.noteBoxDashed}`}>{tr('Add a catalog URL to browse its translations')}</div>
              )}

              {thirdParty && thirdParty.length === 0 && !thirdError && (
                <div className={`${s.noteBox} ${s.noteBoxDashed}`}>{tr('This catalog lists no translations')}</div>
              )}

              {thirdParty?.map(renderRow)}
            </>
          )}

          {tab === 'more' && (
            <>
              <p className={s.copy}>{tr('Supported files: USFM, OSIS, Zefania and OpenSong XML, JSON, CSV and text, or a .zip of them')}</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="primary" onClick={() => void window.autosermon['app:openExternal'](SOURCES_URL)}>
                  {tr('Find Bible sources ↗')}
                </Button>
                <Button onClick={() => void importFile()}>{tr('Import files')}</Button>
              </div>
              <div className={s.noteBox}>{tr('Use only Bible files you have rights to')}</div>
            </>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmRemove !== null}
        title={tr('Remove “{name}”?', { name: confirmRemove?.name ?? '' })}
        danger
        confirmLabel={tr('Remove')}
        onConfirm={() => {
          if (confirmRemove) void uninstall(confirmRemove)
        }}
        onClose={() => setConfirmRemove(null)}
      />

      {/* Buy while signed out: the same sign-in as Settings → Account, then on to checkout. */}
      <Modal
        open={open && signInFor !== null}
        onClose={() => setSignInFor(null)}
        width={440}
        zIndex={96}
        title={signInFor ? tr('Sign in to buy {translation}', { translation: signInFor.id }) : tr('Sign in')}
      >
        <SignInForm />
      </Modal>

      {menu}
    </>
  )
}
